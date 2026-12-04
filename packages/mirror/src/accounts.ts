// Account facts: info, creator, public key and the accounts that share it (ARCHITECTURE "Facts").
// Each returns plain data; nothing here decides a column.
import { AccountId } from "@kashf/core";
import type { Budget, MirrorClient } from "./client.ts";

export type MirrorKey = { _type: string; key: string } | null;

/** The fields of `/api/v1/accounts/{id}` Kashf reads. */
export type AccountInfo = {
  account: string;
  created_timestamp: string | null;
  key: MirrorKey;
  evm_address?: string | null;
};

type TxRow = { transaction_id: string; entity_id?: string | null };

/** Entity numbers up to 999 (shard 0, realm 0) are system and fee accounts: never a counterparty. */
export function isSystemAccount(account: string): boolean {
  const m = /^0\.0\.([0-9]+)$/.exec(account);
  return m !== null && Number(m[1]) <= 999;
}

/** The payer of a transaction is the account before the first dash of its transaction ID. */
export function payerOf(transactionId: string): string {
  return transactionId.split("-")[0] ?? "";
}

/** IDs go into URL paths, so anything that is not `shard.realm.num` is refused first. */
export function checkAccount(id: string): string {
  if (!AccountId.safeParse(id).success) throw new Error(`not an account ID: ${JSON.stringify(id)}`);
  return id;
}

export function accountInfo(c: MirrorClient, id: string, b?: Budget): Promise<AccountInfo | null> {
  return c.get<AccountInfo>(`/api/v1/accounts/${checkAccount(id)}?transactions=false`, b);
}

/**
 * Creator = payer of the transaction at the account's `created_timestamp` (checked on mainnet
 * Dec 2). A lazily created account (a transfer to an alias) comes from a child record that shares
 * the transfer's transaction ID, so the rule holds (T1.3). Null: unknown (no record found).
 */
export async function creatorOf(
  c: MirrorClient,
  info: AccountInfo,
  b?: Budget,
): Promise<string | null> {
  const at = info.created_timestamp;
  if (!at || !/^\d+\.\d{9}$/.test(at)) return null;
  const page = await c.get<{ transactions?: TxRow[] }>(`/api/v1/transactions?timestamp=${at}`, b);
  const rows = page?.transactions ?? [];
  const row = rows.find((r) => r.entity_id === info.account) ?? rows[0];
  if (!row) return null;
  const payer = payerOf(row.transaction_id);
  return AccountId.safeParse(payer).success && payer !== info.account ? payer : null;
}

const SINGLE_KEY_TYPES = new Set(["ECDSA_SECP256K1", "ED25519"]);

/**
 * The account's single public key as raw hex, which the mirror's `account.publickey` filter takes
 * for both ECDSA and ED25519 (T1.3). Null for a hollow account (no key yet) and for a key list or
 * threshold key, which has no single holder.
 */
export function publicKeyOf(info: AccountInfo | null): string | null {
  const k = info?.key;
  if (!k || !SINGLE_KEY_TYPES.has(k._type) || !/^[0-9a-fA-F]{64,66}$/.test(k.key)) return null;
  return k.key.toLowerCase();
}

/** Every account whose current key is `key` (current state only, so cached 10 minutes). */
export async function keyHolders(
  c: MirrorClient,
  key: string,
  b?: Budget,
  maxPages = 5,
): Promise<{ accounts: string[]; complete: boolean }> {
  if (!/^[0-9a-f]{64,66}$/.test(key)) throw new Error("not a raw public key");
  const r = await c.pages<"accounts", { account: string }>(
    `/api/v1/accounts?account.publickey=${key}&limit=100`,
    "accounts",
    maxPages,
    b,
  );
  const accounts = [...new Set(r.items.map((a) => a.account))].sort(compareIds);
  return { accounts, complete: r.complete };
}

/** Orders `shard.realm.num` IDs numerically, so lists read naturally and never depend on input. */
export function compareIds(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

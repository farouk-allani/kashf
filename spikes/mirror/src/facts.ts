// T1.3 fact gatherers: the mirror-node facts the books engine needs (ARCHITECTURE "Facts").
// Each returns plain data plus enough detail to explain itself; nothing here decides a column.
import { type MirrorClient, payerOf, seconds, ts } from "./client.ts";

export type Key = { _type: string; key: string } | null;

export type AccountInfo = {
  account: string;
  created_timestamp: string | null;
  key: Key;
  evm_address: string | null;
  alias: string | null;
  balance: { balance: number; tokens?: { token_id: string; balance: number }[] } | null;
};

export type Transfer = { account: string; amount: number; is_approval?: boolean };
export type TokenTransfer = { token_id: string; account: string; amount: number };

export type Transaction = {
  consensus_timestamp: string;
  transaction_id: string;
  name: string;
  result: string;
  nonce?: number;
  parent_consensus_timestamp?: string | null;
  charged_tx_fee?: number;
  transfers?: Transfer[];
  token_transfers?: TokenTransfer[];
  entity_id?: string | null;
};

/** Accounts 0.0.1–0.0.999 are system and fee accounts: never a counterparty. */
export function isSystem(id: string): boolean {
  const n = Number(id.split(".")[2]);
  return id.startsWith("0.0.") && n >= 1 && n <= 999;
}

export async function accountInfo(c: MirrorClient, id: string): Promise<AccountInfo | null> {
  return c.get<AccountInfo>(`/api/v1/accounts/${id}?transactions=false`);
}

export type Creator = {
  creator: string | null;
  /** The transaction found at `created_timestamp` (null if the mirror has none). */
  tx: Pick<
    Transaction,
    "transaction_id" | "name" | "nonce" | "parent_consensus_timestamp" | "result"
  > | null;
  /** For a child record (lazy creation), the parent transaction's type. */
  parentName?: string;
};

/**
 * Creator = payer (transaction_id prefix) of the transaction at the account's created_timestamp.
 * A lazily created account (transfer to an alias) is created by a child record (nonce > 0) that
 * shares the parent's transaction_id, so the prefix is still the payer of the parent transfer.
 */
export async function creatorOf(c: MirrorClient, createdTimestamp: string): Promise<Creator> {
  const page = await c.get<{ transactions?: Transaction[] }>(
    `/api/v1/transactions?timestamp=${createdTimestamp}`,
  );
  const tx = page?.transactions?.[0];
  if (!tx) return { creator: null, tx: null };
  const out: Creator = {
    creator: payerOf(tx.transaction_id),
    tx: {
      transaction_id: tx.transaction_id,
      name: tx.name,
      nonce: tx.nonce ?? 0,
      parent_consensus_timestamp: tx.parent_consensus_timestamp ?? null,
      result: tx.result,
    },
  };
  if (tx.parent_consensus_timestamp) {
    const parent = await c.get<{ transactions?: Transaction[] }>(
      `/api/v1/transactions?timestamp=${tx.parent_consensus_timestamp}`,
    );
    const name = parent?.transactions?.[0]?.name;
    if (name) out.parentName = name;
  }
  return out;
}

export type Hub = { creations: number; hub: boolean; pages: number; complete: boolean };

/**
 * Counts accounts created by `id` between its own creation and `asOf` (CRYPTOCREATEACCOUNT rows it
 * paid for), stopping as soon as the count reaches hubMin. Bounding by asOf keeps a statement
 * reproducible while a creator keeps creating.
 *
 * T1.3 finding: for `account.id` queries the mirror scans 60-day windows and returns EMPTY pages
 * with a `next` link, so a page cap alone covers only maxPages × 60 days. The lower bound
 * (`gte:createdTimestamp`) makes the walk end at the account's creation.
 */
export async function hubCount(
  c: MirrorClient,
  id: string,
  asOf: string,
  hubMin: number,
  createdTimestamp?: string | null,
  maxPages = 25,
): Promise<Hub> {
  let next: string | null | undefined =
    `/api/v1/transactions?account.id=${id}&transactiontype=CRYPTOCREATEACCOUNT` +
    (createdTimestamp ? `&timestamp=gte:${createdTimestamp}` : "") +
    `&timestamp=lte:${asOf}&limit=100&order=desc`;
  let creations = 0;
  let pages = 0;
  while (next && pages < maxPages && creations < hubMin) {
    const page: { transactions?: Transaction[]; links?: { next?: string | null } } | null =
      await c.get(next);
    pages++;
    for (const tx of page?.transactions ?? []) {
      if (payerOf(tx.transaction_id) === id && tx.result === "SUCCESS") creations++;
    }
    next = page?.links?.next;
  }
  return { creations, hub: creations >= hubMin, pages, complete: !next || creations >= hubMin };
}

export type KeyMatch = { form: string; accounts: string[]; complete: boolean } | null;

/** DER prefixes of the public key encodings (SubjectPublicKeyInfo), for the lookup variants. */
const DER_PUBLIC_PREFIX: Record<string, string> = {
  ECDSA_SECP256K1: "302d300706052b8104000a032200",
  ED25519: "302a300506032b6570032100",
};

/**
 * Accounts whose current key equals `key` (mirror `account.publickey`). Tries the raw hex first,
 * then the DER form, and reports which form the mirror accepted. A KeyList / threshold key has no
 * single public key and is skipped.
 */
export async function sameKey(c: MirrorClient, key: Key): Promise<KeyMatch> {
  if (!key || !(key._type in DER_PUBLIC_PREFIX)) return null;
  const forms: [string, string][] = [
    ["raw", key.key],
    ["der", `${DER_PUBLIC_PREFIX[key._type]}${key.key}`],
  ];
  for (const [form, value] of forms) {
    const r = await c.pages<"accounts", { account: string }>(
      `/api/v1/accounts?account.publickey=${value}&limit=100`,
      "accounts",
      5,
    );
    if (r.items.length > 0) {
      return { form, accounts: r.items.map((a) => a.account), complete: r.complete };
    }
  }
  return { form: "none", accounts: [], complete: true };
}

export type Funding = {
  /** Debited accounts that credited `account` in the window, with what they sent. */
  senders: { account: string; asset: string; amount: number; timestamp: string }[];
  transactions: number;
  complete: boolean;
};

/**
 * Value received by `account` in the `windowDays` before `before` (one hop). Fee legs and system
 * accounts are ignored; a facilitator fee payer is not a funder (it only pays the network fee).
 */
export async function fundingInto(
  c: MirrorClient,
  account: string,
  before: string,
  windowDays: number,
  feePayers: string[],
  maxPages = 10,
): Promise<Funding> {
  const from = ts(seconds(before) - windowDays * 86_400);
  const r = await c.pages<"transactions", Transaction>(
    `/api/v1/transactions?account.id=${account}&timestamp=gte:${from}&timestamp=lt:${before}` +
      `&limit=100&order=asc`,
    "transactions",
    maxPages,
  );
  const ignore = (id: string) => isSystem(id) || feePayers.includes(id) || id === account;
  const senders: Funding["senders"] = [];
  for (const tx of r.items) {
    if (tx.result !== "SUCCESS") continue;
    const hbarIn = (tx.transfers ?? []).find((t) => t.account === account && t.amount > 0);
    if (hbarIn) {
      for (const t of tx.transfers ?? []) {
        if (t.amount < 0 && !ignore(t.account)) {
          senders.push({
            account: t.account,
            asset: "HBAR",
            amount: -t.amount,
            timestamp: tx.consensus_timestamp,
          });
        }
      }
    }
    for (const tokenIn of (tx.token_transfers ?? []).filter(
      (t) => t.account === account && t.amount > 0,
    )) {
      for (const t of tx.token_transfers ?? []) {
        if (t.token_id === tokenIn.token_id && t.amount < 0 && !ignore(t.account)) {
          senders.push({
            account: t.account,
            asset: t.token_id,
            amount: -t.amount,
            timestamp: tx.consensus_timestamp,
          });
        }
      }
    }
  }
  return { senders, transactions: r.items.length, complete: r.complete };
}

/** Creation lineage up to `hops`, stopping at a hub (the hub itself is reported, not walked). */
export async function lineage(
  c: MirrorClient,
  id: string,
  hops: number,
  asOf: string,
  hubMin: number,
): Promise<{ chain: { account: string; hub: boolean; via?: string }[] }> {
  const chain: { account: string; hub: boolean; via?: string }[] = [];
  let current = id;
  for (let i = 0; i < hops; i++) {
    const info = await accountInfo(c, current);
    if (!info?.created_timestamp) break;
    const cr = await creatorOf(c, info.created_timestamp);
    if (!cr.creator || isSystem(cr.creator)) break;
    const creatorInfo = await accountInfo(c, cr.creator);
    const hub = await hubCount(c, cr.creator, asOf, hubMin, creatorInfo?.created_timestamp);
    chain.push({
      account: cr.creator,
      hub: hub.hub,
      via: cr.parentName ? `${cr.tx?.name} child of ${cr.parentName}` : cr.tx?.name,
    });
    if (hub.hub) break;
    current = cr.creator;
  }
  return { chain };
}

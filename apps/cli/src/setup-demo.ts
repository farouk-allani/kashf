// T1.7: `kashf setup --demo`, the labelled demo entity on Hedera testnet, so one statement shows
// every column. Testnet only. Every memo says "Kashf demo entity". Idempotent: each account and
// flow is looked up first (.env, then the mirror node) and only what is missing is sent.
//   accounts  DEMO_SELLER and DEMO_TREASURY (declared on the entity's ENS name; made in T1.4),
//             DEMO_RELATED created BY DEMO_TREASURY (not declared),
//             DEMO_EXTERNAL created by Farouk's second portal account (a different creator)
//   flows     DEMO_TREASURY → DEMO_SELLER (internal once both are declared), DEMO_SELLER sweeps
//             back to DEMO_TREASURY (its fee is a cost)
// Keys go straight to .env and are never printed.
//   pnpm --filter @kashf/cli setup:demo
import {
  AccountCreateTransaction,
  AccountId,
  Client,
  Hbar,
  PrivateKey,
  TransferTransaction,
} from "@hiero-ledger/sdk";
import { hashscanAccount, hashscanTx } from "@kashf/core";
import { DEMO_MEMO, type Flow, type MirrorTransfer, findFlow } from "./demo.ts";
import { need, optional, saveToEnv } from "./env.ts";

// Testnet by construction (Client.forTestnet, the testnet mirror), whatever KASHF_NETWORK says.
const MIRROR = need("TESTNET_MIRROR_URL");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type MirrorAccount = { account: string; evm_address: string | null; created_timestamp: string };

/** Testnet mirror GET, retried while the mirror catches up with consensus; 404 → null. */
export async function mirror<T>(path: string, tries = 1): Promise<T | null> {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(`${MIRROR}${path}`);
    if (res.ok) return (await res.json()) as T;
    if (res.status !== 404) throw new Error(`mirror ${res.status} on ${path}`);
    if (i + 1 < tries) await sleep(1500);
  }
  return null;
}

export type Party = { role: string; id: string; key: PrivateKey };

export function party(role: string): Party {
  return {
    role,
    id: need(`${role}_ID`),
    key: PrivateKey.fromStringECDSA(need(`${role}_KEY`)),
  };
}

export function clientFor(p: Party): Client {
  return Client.forTestnet().setOperator(AccountId.fromString(p.id), p.key);
}

/** Creates `role` from `creator` (ECDSA with its EVM alias) unless .env already holds it. */
async function ensureAccount(role: string, creator: Party, hbar: number): Promise<Party> {
  const existing = optional(`${role}_ID`);
  if (existing) {
    console.log(`[${role}] already in .env: ${existing}`);
  } else {
    const key = PrivateKey.generateECDSA();
    const client = clientFor(creator);
    const response = await new AccountCreateTransaction()
      .setECDSAKeyWithAlias(key)
      .setInitialBalance(new Hbar(hbar))
      .setAccountMemo(`${DEMO_MEMO}: ${role.toLowerCase().replace("_", " ")} (test fixture)`)
      .execute(client);
    const receipt = await response.getReceipt(client);
    client.close();
    if (receipt.status.toString() !== "SUCCESS" || !receipt.accountId) {
      throw new Error(`${role} create: ${receipt.status.toString()}`);
    }
    // Save before anything else can fail, so a rerun never creates a second account.
    saveToEnv(`${role}_KEY`, key.toStringRaw());
    saveToEnv(`${role}_ID`, receipt.accountId.toString());
    console.log(`[${role}] created ${receipt.accountId.toString()} by ${creator.role}`);
    console.log(`  ${hashscanTx("testnet", response.transactionId.toString())}`);
  }
  const p = party(role);
  const info = await mirror<MirrorAccount>(`/api/v1/accounts/${p.id}`, 10);
  const alias = `0x${p.key.publicKey.toEvmAddress()}`.toLowerCase();
  if ((info?.evm_address ?? "").toLowerCase() !== alias) {
    throw new Error(`${role}: the mirror shows no key-derived EVM alias`);
  }
  console.log(`  ${hashscanAccount("testnet", p.id)} · EVM alias ✓`);
  return p;
}

/** The account's recent transfers (newest first); a demo account is days old, one page holds them. */
async function transfersOf(account: string): Promise<MirrorTransfer[]> {
  const page = await mirror<{ transactions?: MirrorTransfer[] }>(
    `/api/v1/transactions?account.id=${account}&transactiontype=CRYPTOTRANSFER&limit=100&order=desc`,
  );
  return page?.transactions ?? [];
}

/** Waits until the mirror shows the flow (it lags consensus by a few seconds). */
export async function awaitFlow(account: string, flow: Flow): Promise<MirrorTransfer> {
  for (let i = 0; i < 20; i++) {
    const found = findFlow(await transfersOf(account), flow);
    if (found) return found;
    await sleep(2000);
  }
  throw new Error(`the mirror never showed ${flow.from} → ${flow.to}`);
}

/** A labelled HBAR transfer, sent only if the mirror does not show it yet. */
async function ensureTransfer(label: string, from: Party, to: Party, tinybars: number) {
  const memo = `${DEMO_MEMO}: ${label}`;
  const flow: Flow = { feePayer: from.id, from: from.id, to: to.id, memo };
  const seen = findFlow(await transfersOf(from.id), flow);
  if (seen) {
    console.log(`[${label}] already on the ledger: ${hashscanTx("testnet", seen.transaction_id)}`);
    return;
  }
  const client = clientFor(from);
  const response = await new TransferTransaction()
    .addHbarTransfer(from.id, Hbar.fromTinybars(-tinybars))
    .addHbarTransfer(to.id, Hbar.fromTinybars(tinybars))
    .setTransactionMemo(memo)
    .execute(client);
  const receipt = await response.getReceipt(client);
  client.close();
  if (receipt.status.toString() !== "SUCCESS") {
    throw new Error(`${label}: ${receipt.status.toString()}`);
  }
  const done = await awaitFlow(from.id, flow);
  console.log(`[${label}] ${from.role} → ${to.role}, ${tinybars} tinybars`);
  console.log(`  ${hashscanTx("testnet", done.transaction_id)}`);
}

const seller = party("DEMO_SELLER");
const treasury = party("DEMO_TREASURY");
const secondPortal = party("TESTNET_SECOND_PORTAL");
console.log(`[DEMO_SELLER] ${hashscanAccount("testnet", seller.id)}`);
console.log(`[DEMO_TREASURY] ${hashscanAccount("testnet", treasury.id)}`);
await ensureAccount("DEMO_RELATED", treasury, 2);
await ensureAccount("DEMO_EXTERNAL", secondPortal, 3);

await ensureTransfer("internal transfer", treasury, seller, 100_000_000);
await ensureTransfer("sweep to treasury", seller, treasury, 20_000_000);

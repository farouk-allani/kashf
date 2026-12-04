// T1.3: lazily created accounts on testnet. Does the creator lookup still name the payer, and
// does the creation count toward the payer's hub count?
//   (a) transfer to a fresh ECDSA key's EVM address  → a hollow account (no key until it signs)
//   (b) transfer to the same kind of key as an alias  → an account with its key and EVM alias
// Payer: TESTNET_SECOND_PORTAL (testnet only). The fresh keys are thrown away, never printed.
import {
  AccountId,
  Client,
  Hbar,
  PrivateKey,
  TransactionId,
  TransferTransaction,
} from "@hiero-ledger/sdk";
import { MirrorClient } from "./client.ts";
import { hashscan, maxRps, networkConfig } from "./env.ts";
import { accountInfo, creatorOf, type Transaction } from "./facts.ts";

if ((process.env["KASHF_NETWORK"] ?? "testnet") !== "testnet") {
  throw new Error("alias.ts runs on testnet only (KASHF_NETWORK=testnet)");
}
const payerId = process.env["TESTNET_SECOND_PORTAL_ID"]?.trim();
const payerKey = process.env["TESTNET_SECOND_PORTAL_KEY"]?.trim();
if (!payerId || !payerKey) throw new Error("TESTNET_SECOND_PORTAL_ID/KEY are empty in .env");

const cfg = networkConfig("testnet");
const mirror = new MirrorClient(cfg.mirrorUrl, maxRps());
const client = Client.forTestnet().setOperator(payerId, PrivateKey.fromStringECDSA(payerKey));

async function lazyCreate(label: string, to: AccountId): Promise<string> {
  const txId = TransactionId.generate(payerId ?? "");
  const resp = await new TransferTransaction()
    .setTransactionId(txId)
    .addHbarTransfer(payerId ?? "", new Hbar(-0.5))
    .addHbarTransfer(to, new Hbar(0.5))
    .setTransactionMemo("Kashf T1.3 spike: lazy account creation")
    .execute(client);
  const receipt = await resp.getReceipt(client);
  console.log(
    `(${label}) transfer ${receipt.status.toString()} · ${hashscan("testnet", "transaction", txId.toString())}`,
  );
  return txId.toString();
}

async function waitForAccount(
  evm: string,
): Promise<NonNullable<Awaited<ReturnType<typeof accountInfo>>>> {
  for (let i = 0; i < 20; i++) {
    const info = await accountInfo(mirror, `0x${evm}`);
    if (info?.created_timestamp) return info;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`mirror never showed 0x${evm}`);
}

async function check(label: string, evm: string): Promise<void> {
  const info = await waitForAccount(evm);
  const cr = await creatorOf(mirror, info.created_timestamp ?? "");
  console.log(
    `(${label}) account ${info.account} · key ${info.key?._type ?? "none (hollow)"} · ` +
      `evm alias ${info.evm_address ? "yes" : "no"} · ${hashscan("testnet", "account", info.account)}`,
  );
  console.log(
    `(${label}) creator lookup → ${cr.creator} via ${cr.tx?.name} nonce ${cr.tx?.nonce} ` +
      `parent ${cr.tx?.parent_consensus_timestamp ?? "null"}${cr.parentName ? ` (${cr.parentName})` : ""} · ` +
      `creator is payer: ${cr.creator === payerId ? "YES" : "NO"}`,
  );
  // Does the payer's hub query (transactiontype=CRYPTOCREATEACCOUNT) see this creation?
  const page = await mirror.get<{ transactions?: Transaction[] }>(
    `/api/v1/transactions?account.id=${payerId}&transactiontype=CRYPTOCREATEACCOUNT` +
      `&timestamp=${info.created_timestamp}`,
  );
  const row = page?.transactions?.find((t) => t.entity_id === info.account);
  console.log(
    `(${label}) payer's CRYPTOCREATEACCOUNT query lists it: ${row ? `YES (${row.transaction_id})` : "NO"}`,
  );
}

const hollowKey = PrivateKey.generateECDSA();
const hollowEvm = hollowKey.publicKey.toEvmAddress();
await lazyCreate("a: EVM address", AccountId.fromEvmAddress(0, 0, hollowEvm));
await check("a: EVM address", hollowEvm);

const aliasKey = PrivateKey.generateECDSA();
await lazyCreate("b: key alias", aliasKey.publicKey.toAccountId(0, 0));
await check("b: key alias", aliasKey.publicKey.toEvmAddress());

console.log(`mirror requests: ${mirror.requests}`);
client.close();

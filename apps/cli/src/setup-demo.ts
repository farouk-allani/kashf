// T1.7: `kashf setup --demo`, the labelled demo entity on Hedera testnet, so one statement shows
// every column. Testnet only. Every memo says "Kashf demo entity". Idempotent: each account and
// flow is looked up first (.env, then the mirror node) and only what is missing is sent.
//   accounts  DEMO_SELLER and DEMO_TREASURY (declared on the entity's ENS name; made in T1.4),
//             DEMO_RELATED created BY DEMO_TREASURY (not declared),
//             DEMO_EXTERNAL created by Farouk's second portal account (a different creator)
//   flows     DEMO_TREASURY → DEMO_SELLER (internal once both are declared), DEMO_SELLER sweeps
//             back to DEMO_TREASURY (its fee is a cost)
//   sales     x402 through the testnet facilitator, in HBAR, to a demo service DEMO_SELLER runs
//             here for the duration of the script: DEMO_RELATED pays $0.05, DEMO_EXTERNAL $0.10
//   statement DEMO_SELLER with DEMO_TREASURY declared: every column, each line with its reason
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
import { buildStatement, statementHash } from "@kashf/books";
import {
  PERIOD_END_MARGIN_SECONDS,
  hashscanAccount,
  hashscanTx,
  isoToConsensus,
} from "@kashf/core";
import { HubCache, MirrorClient, gatherStatementInput } from "@kashf/mirror";
import { x402Client } from "@x402/core/client";
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { paymentMiddleware } from "@x402/express";
import { wrapFetchWithPayment } from "@x402/fetch";
import { HBAR_ASSET_ID, createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme as BuyerScheme } from "@x402/hedera/exact/client";
import { ExactHederaScheme as SellerScheme } from "@x402/hedera/exact/server";
import express from "express";
import type { AddressInfo } from "node:net";
import {
  DEMO_MEMO,
  type Flow,
  type MirrorTransfer,
  columnsView,
  findFlow,
  missingColumns,
} from "./demo.ts";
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
const related = await ensureAccount("DEMO_RELATED", treasury, 2);
const external = await ensureAccount("DEMO_EXTERNAL", secondPortal, 3);

await ensureTransfer("internal transfer", treasury, seller, 100_000_000);
await ensureTransfer("sweep to treasury", seller, treasury, 20_000_000);

// --- x402 sales -------------------------------------------------------------------------------

const NETWORK = "hedera:testnet";
const ROUTE = "/demo/service";
const MAX_USD = 0.25;
const feePayer = need("TESTNET_FACILITATOR_FEE_PAYERS").split(",")[0]?.trim() ?? "";

/** USD → tinybars at the network rate on the mirror node (ADR-016), rounded up. */
async function tinybarsFor(usd: number): Promise<string> {
  const rate = await mirror<{ current_rate: { cent_equivalent: number; hbar_equivalent: number } }>(
    "/api/v1/network/exchangerate",
  );
  if (!rate) throw new Error("no exchange rate on the mirror node");
  const usdPerHbar = rate.current_rate.cent_equivalent / rate.current_rate.hbar_equivalent / 100;
  return String(Math.ceil((usd / usdPerHbar) * 1e8));
}

/** DEMO_SELLER's paid demo route on a free local port; the price (≤ $0.25) is in the body. */
async function startDemoService(): Promise<{ url: string; close: () => void }> {
  const server = new x402ResourceServer(
    new HTTPFacilitatorClient({ url: need("TESTNET_FACILITATOR_URL") }),
  ).register(NETWORK, new SellerScheme());
  const app = express();
  app.use(express.json());
  app.use(
    paymentMiddleware(
      {
        [`POST ${ROUTE}`]: {
          description: `${DEMO_MEMO}: a labelled test sale`,
          mimeType: "application/json",
          accepts: [
            {
              scheme: "exact",
              network: NETWORK,
              payTo: seller.id,
              price: async (ctx) => {
                const body = ctx.adapter.getBody?.() as { usd?: number } | undefined;
                const usd = Math.min(MAX_USD, Math.max(0.01, Number(body?.usd ?? 0.01)));
                return { asset: HBAR_ASSET_ID, amount: await tinybarsFor(usd) };
              },
            },
          ],
        },
      },
      server,
    ),
  );
  app.post(ROUTE, (_req, res) => {
    res.json({ service: `${DEMO_MEMO}: a labelled test sale` });
  });
  const listener = app.listen(0);
  await new Promise<void>((r) => listener.once("listening", () => r()));
  const { port } = listener.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}${ROUTE}`, close: () => listener.close() };
}

/**
 * The buyer pays the demo service once in HBAR (opted in, capped at 3 HBAR a payment: testnet
 * prices HBAR near $0.044 on Dec 5, 2026, so $0.10 is about 2.3 testnet HBAR).
 */
async function buy(url: string, buyer: Party, usd: number): Promise<void> {
  const signer = createClientHederaSigner(buyer.id, buyer.key, { network: NETWORK });
  const client = new x402Client().register(NETWORK, new BuyerScheme(signer)).setSpendControls({
    allowedAssets: [{ network: NETWORK, asset: HBAR_ASSET_ID, maxAmountPerPayment: "300000000" }],
  });
  const res = await wrapFetchWithPayment(fetch, client)(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ usd }),
  });
  if (res.status !== 200) throw new Error(`${buyer.role}'s payment: HTTP ${res.status}`);
}

const sales: { buyer: Party; usd: number }[] = [
  { buyer: related, usd: 0.05 },
  { buyer: external, usd: 0.1 },
];
const todo: typeof sales = [];
for (const sale of sales) {
  const flow: Flow = { feePayer, from: sale.buyer.id, to: seller.id };
  const seen = findFlow(await transfersOf(sale.buyer.id), flow);
  if (seen) {
    const at = hashscanTx("testnet", seen.transaction_id);
    console.log(`[x402 sale] ${sale.buyer.role} → DEMO_SELLER already on the ledger: ${at}`);
  } else todo.push(sale);
}
if (todo.length) {
  const service = await startDemoService();
  try {
    for (const sale of todo) {
      await buy(service.url, sale.buyer, sale.usd);
      const done = await awaitFlow(sale.buyer.id, { feePayer, from: sale.buyer.id, to: seller.id });
      console.log(`[x402 sale] ${sale.buyer.role} → DEMO_SELLER, $${sale.usd} in HBAR`);
      console.log(`  ${hashscanTx("testnet", done.transaction_id)}`);
    }
  } finally {
    service.close();
  }
}

// --- the statement ----------------------------------------------------------------------------
// DEMO_SELLER's books from its creation to now, built by the same engine as every paid statement,
// with DEMO_TREASURY declared beside it (T3.1 reads that declaration from the entity's ENS name).
// Read-only. Every demo column must have a line, else the script fails.

const info = await mirror<MirrorAccount>(`/api/v1/accounts/${seller.id}`);
if (!info) throw new Error("DEMO_SELLER is not on the mirror node");
const to = isoToConsensus(new Date(Date.now() - PERIOD_END_MARGIN_SECONDS * 1000).toISOString());
const { input, requests } = await gatherStatementInput({
  client: new MirrorClient({ baseUrl: MIRROR, maxRps: Number(need("MIRROR_MAX_RPS")) }),
  hubCache: new HubCache(),
  subject: seller.id,
  network: "testnet",
  perimeter: [
    { account: seller.id, source: "subject" },
    { account: treasury.id, source: "ensip28" },
  ],
  period: { from: info.created_timestamp, to },
  asOf: to,
  params: {
    hops: Number(need("LINEAGE_HOPS")),
    hubMin: Number(need("HUB_MIN_CREATIONS")),
    fundingWindowDays: Number(need("FUNDING_WINDOW_DAYS")),
    facilitatorFeePayers: need("TESTNET_FACILITATOR_FEE_PAYERS")
      .split(",")
      .map((s) => s.trim()),
  },
  requestBudget: Number(need("MIRROR_REQUEST_BUDGET")),
});
const statement = buildStatement(input);
const names = new Map<string, string>([
  [seller.id, "DEMO_SELLER"],
  [treasury.id, "DEMO_TREASURY"],
  [related.id, "DEMO_RELATED"],
  [external.id, "DEMO_EXTERNAL"],
  [need("TESTNET_OPERATOR_ID"), "the owner (Farouk's testnet operator)"],
  [secondPortal.id, "Farouk's second portal account"],
]);
console.log(
  `\n[statement] DEMO_SELLER + DEMO_TREASURY (declared), ${statement.lines.length} lines, ` +
    `${requests} mirror requests, hash ${statementHash(statement)}`,
);
const view = columnsView(statement, names);
for (const v of view) {
  if (!v.lines.length) continue;
  console.log(`  ${v.column}`);
  for (const l of v.lines) console.log(`    ${l.text}${l.why ? ` · ${l.why}` : ""}`);
}
const missing = missingColumns(view);
if (missing.length) {
  console.log(`\n✗ no line yet in: ${missing.join(", ")}`);
  process.exitCode = 1;
} else console.log("\n✓ every demo column has a line: external, related, internal, owner, cost");

// T3.1: the demo entity's consolidated statement, paid for through Kashf's own API, on top of the
// accounts `setup:demo` made. Testnet and Sepolia only; every payment is a labelled test payment
// from accounts Farouk created, so Kashf's own books put it in the related column, never revenue.
//   1. resolve the entity's ENS name: accounts[<testnet chain>] with each ENSIP-28 consent ✓/✗
//   2. DEMO_SELLER gets testnet USDC when it holds under 0.25: it associates the token once, and
//      Farouk's testnet operator (its creator) sends 1 USDC with a labelled memo (owner capital)
//   3. DEMO_SELLER pays POST /v1/statement with `ens` (x402, testnet USDC)
//   4. the statement by column with role names, the acceptance checks, the note
//   5. the same statement rebuilt from public facts and the same perimeter: same hash
//   6. the `kashf` record Kashf wrote on the name: the Sepolia transaction, then the record read back
// The full reply goes to logs/ (git-ignored). Keys are read from .env and never printed.
//   pnpm --filter @kashf/cli demo:entity [-- --api <url>] [-- --from <iso>]
// Public defaults (ENS deployments, RPC URLs) come from .env.example; .env wins over it.
import { mkdirSync, writeFileSync } from "node:fs";
import {
  AccountId,
  Client,
  PrivateKey,
  TokenAssociateTransaction,
  TokenId,
  TransferTransaction,
} from "@hiero-ledger/sdk";
import { buildStatement, statementHash } from "@kashf/books";
import { StatementResponse, hashscanTx } from "@kashf/core";
import { ensEntityService, parseKashfRecord, perimeterOf } from "@kashf/ens";
import { HubCache, MirrorClient, gatherStatementInput } from "@kashf/mirror";
import { x402Client } from "@x402/core/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { createPublicClient, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { DEMO_MEMO, columnsView, entityChecks } from "./demo.ts";
import { need } from "./env.ts";

const MIRROR = need("TESTNET_MIRROR_URL");
const USDC = need("TESTNET_USDC_TOKEN_ID");
const NAME = need("DEMO_ENTITY_ENS_NAME");
const NETWORK = "hedera:testnet";
const MAX_USDC = 1_000_000n; // Kashf's price cap is $1.00
/** A demo entity statement is priced at 0.10 (under 100 transactions): top up below 0.25 only. */
const FUND_BELOW = 250_000n;
const opt = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const api = (opt("--api") ?? `http://localhost:${need("API_PORT")}`).replace(/\/+$/, "");
const from = opt("--from") ?? "2026-12-05T00:00:00Z";
const hexKey = (k: string) => (k.startsWith("0x") ? k : `0x${k}`) as Hex;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Party = { role: string; id: string; key: PrivateKey };
const party = (role: string): Party => ({
  role,
  id: need(`${role}_ID`),
  key: PrivateKey.fromStringECDSA(need(`${role}_KEY`)),
});
const clientFor = (p: Party) => Client.forTestnet().setOperator(AccountId.fromString(p.id), p.key);

async function mirror<T>(path: string): Promise<T | null> {
  const res = await fetch(`${MIRROR}${path}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`mirror ${res.status} on ${path}`);
  return (await res.json()) as T;
}

const seller = party("DEMO_SELLER");
const treasury = party("DEMO_TREASURY");
const operator = party("TESTNET_OPERATOR");
const roles = {
  treasury: treasury.id,
  related: need("DEMO_RELATED_ID"),
  external: need("DEMO_EXTERNAL_ID"),
};
const names = new Map<string, string>([
  [seller.id, "DEMO_SELLER"],
  [treasury.id, "DEMO_TREASURY"],
  [roles.related, "DEMO_RELATED"],
  [roles.external, "DEMO_EXTERNAL"],
  [operator.id, "the owner (Farouk's testnet operator)"],
  [need("KASHF_TESTNET_ID"), "Kashf (testnet)"],
]);
const role = (id: string | null) => (id ? (names.get(id) ?? "an outside account") : "none");

// --- 1. the entity on ENS --------------------------------------------------------------------

const entities = ensEntityService({
  ensRpcUrl: need("ENS_RPC_URL"),
  universalResolver: need("ENS_UNIVERSAL_RESOLVER") as Address,
  accountsChainId: Number(need("HEDERA_TESTNET_EVM_CHAIN_ID")),
  hederaRpcUrl: need("HEDERA_TESTNET_RPC_URL"),
  hederaId: async (evm) =>
    (await mirror<{ account: string }>(`/api/v1/accounts/${evm}`))?.account ?? null,
  cacheSeconds: 0,
  // Read-only here: the grant and the record, for Kashf's ENS wallet (its address, not its key).
  reader: {
    wallet: privateKeyToAccount(hexKey(need("KASHF_ENS_PRIVATE_KEY"))).address,
    recordKey: need("ENS_RECORD_KEY"),
  },
});
const entity = await entities.resolve(NAME);
console.log(`[ens] ${entity.name} (labelled demo entity) → resolver ${entity.resolver ?? "none"}`);
for (const a of entity.accounts) {
  console.log(
    `  accounts[${a.chainId}] ${a.evm} = ${role(a.hederaId)} ${a.hederaId ?? ""}  ` +
      (a.verified ? "consent ✓" : `consent ✗ ${a.reason}`),
  );
}
console.log(
  `  grant: Kashf may write "${need("ENS_RECORD_KEY")}" ${entity.kashfGrant ? "✓" : "✗"}`,
);
if (!perimeterOf(entity).includes(seller.id)) {
  throw new Error("DEMO_SELLER is not a verified account of the entity: nothing to pay for");
}

// --- 2. testnet USDC for DEMO_SELLER ---------------------------------------------------------

type TokenRows = { tokens: { token_id: string; balance: number }[] };
const usdcOf = async (id: string) =>
  (await mirror<TokenRows>(`/api/v1/accounts/${id}/tokens?token.id=${USDC}`))?.tokens[0];
let held = await usdcOf(seller.id);
if (!held) {
  const c = clientFor(seller);
  const tx = await new TokenAssociateTransaction()
    .setAccountId(seller.id)
    .setTokenIds([TokenId.fromString(USDC)])
    .setTransactionMemo(`${DEMO_MEMO}: associate testnet USDC`)
    .freezeWith(c)
    .sign(seller.key);
  const r = await (await tx.execute(c)).getReceipt(c);
  if (r.status.toString() !== "SUCCESS") throw new Error(`association: ${r.status.toString()}`);
  console.log(
    `[usdc] DEMO_SELLER associated testnet USDC: ${hashscanTx("testnet", tx.transactionId!.toString())}`,
  );
  c.close();
}
if (!held || BigInt(held.balance) < FUND_BELOW) {
  const c = clientFor(operator);
  const resp = await new TransferTransaction()
    .addTokenTransfer(USDC, operator.id, -1_000_000)
    .addTokenTransfer(USDC, seller.id, 1_000_000)
    .setTransactionMemo(`${DEMO_MEMO}: owner sends 1 testnet USDC to pay for a statement`)
    .execute(c);
  const r = await resp.getReceipt(c);
  if (r.status.toString() !== "SUCCESS") throw new Error(`USDC transfer: ${r.status.toString()}`);
  console.log(
    `[usdc] owner → DEMO_SELLER 1 testnet USDC (labelled): ${hashscanTx("testnet", resp.transactionId.toString())}`,
  );
  c.close();
  for (let i = 0; i < 20 && !(held && BigInt(held.balance) >= FUND_BELOW); i++) {
    await sleep(1500);
    held = await usdcOf(seller.id);
  }
}
console.log(`[usdc] DEMO_SELLER holds ${Number(held?.balance ?? 0) / 1e6} testnet USDC`);

// --- 3. DEMO_SELLER pays for the entity's statement ------------------------------------------

const signer = createClientHederaSigner(seller.id, seller.key, { network: NETWORK });
const x402 = new x402Client()
  .register(NETWORK, new ExactHederaScheme(signer))
  .onBeforePaymentCreation(({ selectedRequirements: r }) => {
    console.log(`[pay] ${r.amount} of ${r.asset} to ${role(r.payTo)} (labelled demo payment)`);
    if (BigInt(r.amount) > MAX_USDC) return Promise.resolve({ abort: true, reason: "over $1" });
    return Promise.resolve();
  });
const to = new Date().toISOString();
const request = { account: seller.id, from, to, network: "testnet", ens: NAME };
console.log(
  `[pay] POST ${api}/v1/statement ${JSON.stringify({ ...request, account: "DEMO_SELLER" })}`,
);
const started = Date.now();
const res = await wrapFetchWithPayment(fetch, x402)(`${api}/v1/statement`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(request),
});
const text = await res.text();
mkdirSync(new URL("../../../logs/", import.meta.url), { recursive: true });
const logFile = new URL(`../../../logs/t31-entity-${Date.now()}.json`, import.meta.url);
writeFileSync(logFile, text);
console.log(`[pay] HTTP ${res.status} in ${Date.now() - started} ms (reply in logs/)`);
if (res.status !== 200) {
  console.log(text.slice(0, 400));
  process.exit(1);
}
const body = StatementResponse.parse(JSON.parse(text));
const s = body.statement;

// --- 4. the statement ------------------------------------------------------------------------

console.log(`\n[statement] ${s.entity} · ${s.lines.length} lines · hash ${body.hash}`);
console.log(
  `  perimeter: ${s.perimeter.map((p) => `${role(p.account)} (${p.source})`).join(", ")}`,
);
for (const v of columnsView(s, names)) {
  if (!v.lines.length) continue;
  console.log(`  ${v.column}`);
  for (const l of v.lines) console.log(`    ${l.text}${l.why ? ` · ${l.why}` : ""}`);
}
console.log(`\n[note] ${body.note}`);
console.log(`[links] settlement ${body.links.settlement}`);
console.log(`        ATTEST ${body.links.attest ?? "not published"}`);
console.log(`        kashf record ${body.links.ensRecord ?? "not written"}`);
const checks = entityChecks(s, entity.name, roles);
for (const c of checks) console.log(`  ${c.ok ? "✓" : "✗"} ${c.label}`);

// --- 5. rebuilt from public facts ------------------------------------------------------------

const { input } = await gatherStatementInput({
  client: new MirrorClient({ baseUrl: MIRROR, maxRps: Number(need("MIRROR_MAX_RPS")) }),
  hubCache: new HubCache(),
  subject: s.subject,
  network: "testnet",
  entity: s.entity ?? NAME,
  perimeter: s.perimeter,
  period: s.period,
  asOf: s.asOf,
  params: {
    hops: s.params.hops,
    hubMin: s.params.hubMin,
    fundingWindowDays: s.params.fundingWindowDays,
    facilitatorFeePayers: s.params.facilitators,
  },
  requestBudget: Number(need("MIRROR_REQUEST_BUDGET")),
});
const rebuilt = statementHash(buildStatement({ ...input, method: s.method }));
const same = rebuilt === body.hash;
console.log(`\n[rebuild] ${same ? "✓ same hash" : `✗ hash differs: ${rebuilt}`}`);

// --- 6. the kashf record on Sepolia ----------------------------------------------------------

let recordOk = false;
const hash = body.links.ensRecord?.split("/tx/")[1] as Hex | undefined;
if (hash) {
  const sep = createPublicClient({ chain: sepolia, transport: http(need("ENS_RPC_URL")) });
  const receipt = await sep.waitForTransactionReceipt({ hash, confirmations: 2, timeout: 120_000 });
  console.log(`[record] Sepolia tx ${receipt.status} in block ${receipt.blockNumber}`);
  const record = parseKashfRecord((await entities.resolve(NAME)).kashfRecord);
  recordOk = receipt.status === "success" && record?.attest === body.links.attest;
  console.log(`[record] ${need("ENS_RECORD_KEY")} = ${JSON.stringify(record)}`);
  console.log(`  ${recordOk ? "✓" : "✗"} the record on ${NAME} points to this statement's ATTEST`);
}

const ok = checks.every((c) => c.ok) && same && recordOk;
console.log(ok ? "\n✓ T3.1 demo: consolidated, rebuilt, recorded" : "\n✗ T3.1 demo: see above");
process.exitCode = ok ? 0 : 1;

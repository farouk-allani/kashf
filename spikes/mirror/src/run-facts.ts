// T1.3: prints creator, hub flag, key matches and funding hits for each account given.
//   node --env-file=../../.env src/run-facts.ts testnet env:TESTNET_OPERATOR_ID 0.0.x ...
//   node --env-file=../../.env src/run-facts.ts mainnet env:FAROUK_MAINNET_WALLET_ID 0.0.x ...
// Options: --asof <ISO date or seconds.nanos> (default now). Mainnet output is anonymized
// (acct-N); account IDs are arguments only, never written to a committed file.
import { Labels } from "./anon.ts";
import { MirrorClient, ts } from "./client.ts";
import { bookParams, maxRps, type Network, networkConfig } from "./env.ts";
import { accountInfo, creatorOf, fundingInto, hubCount, lineage, sameKey } from "./facts.ts";

function parseArgs(argv: string[]): { network: Network; accounts: string[]; asOf: string } {
  const [network, ...rest] = argv;
  if (network !== "mainnet" && network !== "testnet") {
    throw new Error("usage: run-facts.ts <mainnet|testnet> <0.0.x | env:NAME>... [--asof <date>]");
  }
  let asOf = ts(Date.now() / 1000);
  const accounts: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] ?? "";
    if (arg === "--asof") {
      const v = rest[++i] ?? "";
      asOf = /^\d+(\.\d+)?$/.test(v) ? v : ts(new Date(v).getTime() / 1000);
    } else if (arg.startsWith("env:")) {
      const id = process.env[arg.slice(4)]?.trim();
      if (!id) throw new Error(`${arg.slice(4)} is empty in .env`);
      accounts.push(id);
    } else {
      accounts.push(arg);
    }
  }
  return { network, accounts, asOf };
}

const { network, accounts, asOf } = parseArgs(process.argv.slice(2));
const cfg = networkConfig(network);
const params = bookParams();
const labels = new Labels(network === "mainnet", cfg.feePayers);
const own = process.env["FAROUK_MAINNET_WALLET_ID"]?.trim();
if (own) labels.name(own, "farouk-wallet");
const c = new MirrorClient(cfg.mirrorUrl, maxRps());
const L = (id: string | null | undefined) => labels.of(id);

console.log(
  `${network} · asOf ${asOf} · hops ${params.hops} · hubMin ${params.hubMin} · ` +
    `funding ${params.fundingWindowDays} d · ${maxRps()} req/s max`,
);
const runStart = Date.now();

for (const id of accounts) {
  const startReq = c.requests;
  const start = Date.now();
  const info = await accountInfo(c, id);
  if (!info) {
    console.log(`\n[${L(id)}] not found`);
    continue;
  }
  const created = info.created_timestamp ?? "";
  console.log(
    `\n[${L(id)}] created ${created ? new Date(Number(created.split(".")[0]) * 1000).toISOString() : "?"} · ` +
      `key ${info.key?._type ?? "none"} · evm alias ${info.evm_address ? "yes" : "no"}`,
  );

  const cr = created ? await creatorOf(c, created) : { creator: null, tx: null };
  const via = cr.tx
    ? `${cr.tx.name} nonce ${cr.tx.nonce}${"parentName" in cr && cr.parentName ? ` (child of ${cr.parentName})` : ""}`
    : "no transaction at created_timestamp";
  console.log(`  creator: ${L(cr.creator)} via ${via}`);

  const self = await hubCount(c, id, asOf, params.hubMin, info.created_timestamp);
  console.log(
    `  hub (creations by this account ≤ asOf): ${self.creations}${self.complete ? "" : "+"} → ` +
      `${self.hub ? "HUB" : "not a hub"} (${self.pages} page(s))`,
  );

  const chain = await lineage(c, id, params.hops, asOf, params.hubMin);
  console.log(
    `  lineage: ${chain.chain.map((h) => `${L(h.account)}${h.hub ? " [hub, stop]" : ""}`).join(" → ") || "none (system or unknown creator)"}`,
  );

  const km = await sameKey(c, info.key);
  console.log(
    km
      ? `  same key (${info.key?._type}, form ${km.form}): ${km.accounts.length} account(s) ` +
          `[${km.accounts.map(L).join(", ")}]${km.complete ? "" : " (more)"}`
      : `  same key: skipped (key type ${info.key?._type ?? "none"})`,
  );

  const f = await fundingInto(c, id, asOf, params.fundingWindowDays, cfg.feePayers);
  const bySender = new Map<string, number>();
  for (const s of f.senders) bySender.set(s.account, (bySender.get(s.account) ?? 0) + 1);
  console.log(
    `  funding ${params.fundingWindowDays} d before asOf: ${f.senders.length} credit(s) from ` +
      `${bySender.size} sender(s) [${[...bySender].map(([a, n]) => `${L(a)}×${n}`).join(", ")}] ` +
      `over ${f.transactions} tx${f.complete ? "" : " (truncated)"}`,
  );
  console.log(`  cost: ${c.requests - startReq} requests · ${Date.now() - start} ms`);
}

console.log(
  `\ntotal: ${accounts.length} account(s) · ${c.requests} requests · ${c.retries} retries · ` +
    `${((Date.now() - runStart) / 1000).toFixed(1)} s`,
);

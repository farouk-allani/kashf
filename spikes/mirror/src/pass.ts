// T1.3: one full fact-gathering pass, as a statement would run it, for a ~100-transaction account.
//   node --env-file=../../.env src/pass.ts <mainnet|testnet> <0.0.x | env:NAME> [--last 100] [--record <file>]
// Period = the account's latest N transactions. For every counterparty: account info, creation
// lineage (3 hops, hub stop), key equality with the subject; for every payer of a sale: funding in
// the 7 days before the sale. Prints anonymized counts, requests and seconds against the budget.
// --record writes every mirror response to a JSON file (for step 5's anonymized fixtures; keep it
// under logs/, which git ignores).
import { readFileSync, writeFileSync } from "node:fs";
import { Labels } from "./anon.ts";
import { MirrorClient, payerOf } from "./client.ts";
import { bookParams, maxRps, type Network, networkConfig } from "./env.ts";
import {
  type AccountInfo,
  type Creator,
  type Funding,
  type Hub,
  type Transaction,
  accountInfo,
  creatorOf,
  fundingInto,
  hubCount,
  isSystem,
} from "./facts.ts";

const argv = process.argv.slice(2);
const network = argv[0] as Network;
if (network !== "mainnet" && network !== "testnet") {
  throw new Error("usage: pass.ts <mainnet|testnet> <0.0.x | env:NAME> [--last N] [--record f]");
}
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i > 0 ? argv[i + 1] : undefined;
};
const last = Number(opt("--last") ?? "100");
const recordFile = opt("--record");
// --replay <fixture.json>: run the same pass from a committed fixture (subject comes from it).
const replayFile = opt("--replay");
const fixture = replayFile
  ? (JSON.parse(readFileSync(replayFile, "utf8")) as {
      subject: string;
      responses: Record<string, unknown>;
    })
  : undefined;
const rawSubject = argv[1] ?? "";
const subject =
  fixture?.subject ??
  (rawSubject.startsWith("env:") ? (process.env[rawSubject.slice(4)]?.trim() ?? "") : rawSubject);

const cfg = networkConfig(network);
const params = bookParams();
const budget = Number(process.env["MIRROR_REQUEST_BUDGET"] ?? "400");
const c = new MirrorClient(cfg.mirrorUrl, maxRps(), Boolean(recordFile), fixture?.responses);
const labels = new Labels(network === "mainnet", cfg.feePayers);
const L = (id: string | null | undefined) => labels.of(id);
const started = Date.now();
const phase: Record<string, number> = {};
const mark = (name: string, before: number) => (phase[name] = c.requests - before);

// --- Caches, as packages/mirror will hold them for one statement. Promises, so concurrent
// lookups of the same account share one request.
const infos = new Map<string, Promise<AccountInfo | null>>();
const creators = new Map<string, Promise<Creator>>();
const hubs = new Map<string, Promise<Hub>>();
let cacheHits = 0;
function memo<T>(m: Map<string, Promise<T>>, id: string, load: () => Promise<T>): Promise<T> {
  const known = m.get(id);
  if (known) return (cacheHits++, known);
  const p = load();
  m.set(id, p);
  return p;
}
const info = (id: string) => memo(infos, id, () => accountInfo(c, id));
const creator = (id: string) =>
  memo(creators, id, async () => {
    const i = await info(id);
    return i?.created_timestamp ? creatorOf(c, i.created_timestamp) : { creator: null, tx: null };
  });
const hub = (id: string, asOf: string) =>
  memo(hubs, id, async () =>
    hubCount(c, id, asOf, params.hubMin, (await info(id))?.created_timestamp),
  );
/** Runs `fn` over `items` with at most `limit` in flight (the client still paces requests). */
async function eachLimit<T>(items: T[], limit: number, fn: (x: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(limit, queue.length) }, async () => {
      for (let x = queue.shift(); x !== undefined; x = queue.shift()) await fn(x);
    }),
  );
}
const concurrency = Number(opt("--concurrency") ?? "8");

/** Creation chain up to `hops`, stopping at system accounts and hubs (the hub is kept). */
async function chain(id: string, asOf: string): Promise<{ account: string; hub: boolean }[]> {
  const out: { account: string; hub: boolean }[] = [];
  let cur = id;
  for (let i = 0; i < params.hops; i++) {
    const cr = (await creator(cur)).creator;
    if (!cr || isSystem(cr)) break;
    const h = (await hub(cr, asOf)).hub;
    out.push({ account: cr, hub: h });
    if (h) break;
    cur = cr;
  }
  return out;
}

// --- 1. The period: the latest N transactions (paged: the mirror answers account.id queries in
// 60-day windows, even with no timestamp filter), then fetched asc as a statement would.
let before = c.requests;
const rows: Transaction[] = [];
let nextLatest: string | null | undefined =
  `/api/v1/transactions?account.id=${subject}&limit=100&order=desc`;
for (let pages = 0; nextLatest && rows.length < last && pages < 50; pages++) {
  const page: { transactions?: Transaction[]; links?: { next?: string | null } } | null =
    await c.get(nextLatest);
  rows.push(...(page?.transactions ?? []));
  nextLatest = page?.links?.next;
}
rows.splice(last);
const to = rows[0]?.consensus_timestamp;
const from = rows.at(-1)?.consensus_timestamp;
if (!to || !from) throw new Error("no transactions");
const period = await c.pages<"transactions", Transaction>(
  `/api/v1/transactions?account.id=${subject}&timestamp=gte:${from}&timestamp=lte:${to}` +
    `&order=asc&limit=100`,
  "transactions",
  50,
);
const asOf = to;
mark("period", before);

// --- 2. Lines: counterparties, sales (paid by a facilitator fee payer), payers of sales.
const skip = (a: string) => isSystem(a) || cfg.feePayers.includes(a) || a === subject;
const counterparties = new Set<string>();
const salePayers: { payer: string; at: string }[] = [];
let sales = 0;
let failed = 0;
for (const tx of period.items) {
  if (tx.result !== "SUCCESS") {
    failed++;
    continue;
  }
  const isSale = cfg.feePayers.includes(payerOf(tx.transaction_id));
  const legs = [...(tx.transfers ?? []), ...(tx.token_transfers ?? [])];
  const subjectIn = legs.some((l) => l.account === subject && l.amount > 0);
  if (isSale && subjectIn) sales++;
  for (const l of legs) {
    if (skip(l.account)) continue;
    counterparties.add(l.account);
    if (isSale && subjectIn && l.amount < 0)
      salePayers.push({ payer: l.account, at: tx.consensus_timestamp });
  }
}

// --- 3. Facts for the subject and every counterparty.
before = c.requests;
const subjectInfo = await info(subject);
const subjectChain = await chain(subject, asOf);
mark("subject", before);

before = c.requests;
const linked = { lineage: 0, sharedKey: 0, funding: 0 };
const linkedAccounts = new Set<string>();
const subjectAncestors = new Set(subjectChain.filter((h) => !h.hub).map((h) => h.account));
await eachLimit([...counterparties], concurrency, async (cp) => {
  const cpInfo = await info(cp);
  const cpChain = await chain(cp, asOf);
  const cpAncestors = cpChain.filter((h) => !h.hub).map((h) => h.account);
  const lineageHit =
    subjectAncestors.has(cp) ||
    cpAncestors.includes(subject) ||
    cpAncestors.some((a) => subjectAncestors.has(a));
  if (lineageHit) {
    linked.lineage++;
    linkedAccounts.add(cp);
  }
  if (cpInfo?.key?.key && cpInfo.key.key === subjectInfo?.key?.key) {
    linked.sharedKey++;
    linkedAccounts.add(cp);
  }
});
mark("lineage+keys", before);

// --- 4. Funding into each payer of a sale, 7 days before the sale (one window per payer, the
// widest, then filtered per sale: one scan per payer instead of one per sale).
before = c.requests;
const byPayer = new Map<string, string[]>();
for (const s of salePayers) byPayer.set(s.payer, [...(byPayer.get(s.payer) ?? []), s.at]);
const perimeter = new Set([subject, ...subjectAncestors]);
let fundingTruncated = 0;
await eachLimit([...byPayer], concurrency, async ([payer, times]) => {
  const latestSale = times.reduce((a, b) => (a > b ? a : b));
  const earliest = times.reduce((a, b) => (a < b ? a : b));
  const spanDays =
    params.fundingWindowDays +
    (Number(latestSale.split(".")[0]) - Number(earliest.split(".")[0])) / 86_400;
  const f: Funding = await fundingInto(c, payer, latestSale, Math.ceil(spanDays), cfg.feePayers);
  if (!f.complete) fundingTruncated++;
  if (f.senders.some((s) => perimeter.has(s.account))) {
    linked.funding++;
    linkedAccounts.add(payer);
  }
});
mark("funding", before);

const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log(
  `${network} pass on ${L(subject)} · period ${new Date(Number(from.split(".")[0]) * 1000).toISOString()} → ` +
    `${new Date(Number(to.split(".")[0]) * 1000).toISOString()}`,
);
console.log(
  `  transactions ${period.items.length} (${failed} failed) · sales ${sales} · counterparties ` +
    `${counterparties.size} · sale payers ${byPayer.size}`,
);
console.log(
  `  subject lineage: ${subjectChain.map((h) => `${L(h.account)}${h.hub ? " [hub]" : ""}`).join(" → ") || "none"}`,
);
console.log(
  `  linked counterparties ${linkedAccounts.size}: lineage ${linked.lineage} · shared key ` +
    `${linked.sharedKey} · funding ${linked.funding}${fundingTruncated ? ` (${fundingTruncated} scans truncated)` : ""}`,
);
console.log(
  `  requests ${c.requests} (budget ${budget}${c.requests > budget ? ", OVER → partial" : ""}) · ` +
    `retries ${c.retries} · cache hits ${cacheHits} · ${seconds} s (concurrency ${concurrency}, ` +
    `mirror wait ${(c.waitMs / 1000).toFixed(1)} s summed) · by phase ${JSON.stringify(phase)}`,
);
const kind = (p: string) =>
  p.includes("CRYPTOCREATEACCOUNT") ? "hub scan" : p.includes("/accounts/") ? "account" : "other";
console.log(`  slowest: ${c.slowest.map((x) => `${x.ms} ms ${kind(x.path)}`).join(" · ")}`);

if (recordFile) {
  writeFileSync(
    recordFile,
    JSON.stringify({ network, subject, asOf, responses: Object.fromEntries(c.recorded) }, null, 1),
  );
  console.log(`  recorded ${c.recorded.size} responses → ${recordFile} (raw, not anonymized)`);
}

// T2.2 live check: gathers one statement's facts from the mirror node and builds the statement.
//   node --env-file=../../.env scripts/live.ts <mainnet|testnet> <0.0.x | env:NAME> [--to <iso>]
//        [--budget N] [--record <logs/raw.json>]
//   node scripts/live.ts replay <fixture.json> [--budget N]
// Period: from the account's creation to `--to` (default now); asOf = the period's end. Prints
// totals and counts only, never a counterparty's account ID. --record writes every mirror answer
// (raw, NOT anonymized: keep it under logs/, then run the spike's fixture.ts on it).
import { readFileSync, writeFileSync } from "node:fs";
import { buildStatement, statementHash } from "@kashf/books";
import { isoToConsensus, type Network } from "@kashf/core";
import { loadConfig } from "@kashf/core/config";
import { gatherStatementInput, HubCache, MirrorClient, replayFetch } from "../src/index.ts";

const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const mode = argv[0];
type Recording = {
  network: Network;
  subject: string;
  asOf: string;
  responses: Record<string, unknown>;
};
const fixture =
  mode === "replay" ? (JSON.parse(readFileSync(argv[1] ?? "", "utf8")) as Recording) : undefined;
const network = (fixture?.network ?? mode) as Network;
if (network !== "mainnet" && network !== "testnet") {
  throw new Error("usage: live.ts <mainnet|testnet> <0.0.x | env:NAME> | live.ts replay <fixture>");
}
const cfg = loadConfig({ ...process.env, KASHF_NETWORK: network });
const raw = argv[1] ?? "";
const subject =
  fixture?.subject ?? (raw.startsWith("env:") ? (process.env[raw.slice(4)]?.trim() ?? "") : raw);

const recorded: Record<string, unknown> = {};
const client = new MirrorClient({
  baseUrl: cfg.mirrorUrl,
  maxRps: cfg.mirror.maxRps,
  ...(fixture ? { fetch: replayFetch(fixture.responses) } : {}),
  onRead: (path, body) => (recorded[path] = body),
});
const info = await client.get<{ created_timestamp: string | null }>(
  `/api/v1/accounts/${subject}?transactions=false`,
);
const to = fixture?.asOf ?? isoToConsensus(opt("--to") ?? new Date().toISOString());
const from = info?.created_timestamp ?? to;

const started = performance.now();
const { input, requests } = await gatherStatementInput({
  client,
  hubCache: new HubCache(),
  subject,
  network,
  period: { from, to },
  asOf: to,
  params: { ...cfg.books, facilitatorFeePayers: cfg.facilitatorFeePayers },
  requestBudget: Number(opt("--budget") ?? cfg.mirror.requestBudget),
});
const seconds = ((performance.now() - started) / 1000).toFixed(1);
const s = buildStatement(input);

const byColumn = new Map<string, number>();
for (const l of s.lines) byColumn.set(l.column, (byColumn.get(l.column) ?? 0) + 1);
console.log(
  `${network} statement · ${fixture ? "replayed fixture" : "live mirror"} · ${seconds} s`,
);
console.log(
  `  transactions ${input.transactions.length} · lines ${s.lines.length} ${JSON.stringify(Object.fromEntries(byColumn))}`,
);
for (const [asset, t] of Object.entries(s.totals)) console.log(`  ${asset} ${JSON.stringify(t)}`);
console.log(
  `  customers ${s.customers.length} · requests ${requests + 1} (budget ${opt("--budget") ?? cfg.mirror.requestBudget}) · cache hits ${client.hits}`,
);
console.log(
  `  partial: ${s.partial ? `${s.partial.reason} · skipped ${s.partial.skipped.length}` : "no"}`,
);
console.log(`  hash ${statementHash(s)}`);

const out = opt("--record");
if (out && !fixture) {
  writeFileSync(out, JSON.stringify({ network, subject, asOf: to, responses: recorded }, null, 1));
  console.log(
    `  recorded ${Object.keys(recorded).length} answers → ${out} (raw: anonymize before committing)`,
  );
}

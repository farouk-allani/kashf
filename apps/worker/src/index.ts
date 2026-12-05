// Kashf's own books: `pnpm --filter worker dev` runs a pass every WORKER_INTERVAL_SECONDS;
// `pnpm --filter worker once` runs one pass and exits (non-zero if it failed). Reads .env through
// the core loader. Prints links and counts only, never a key.
import { hashscanAccount, hashscanTopic, hashscanTx } from "@kashf/core";
import { ConfigError, loadConfigOrExit } from "@kashf/core/config";
import { TopicCap, kashfMessagesOn, sdkSubmitter } from "@kashf/hcs";
import { HubCache, MirrorClient, cacheTtl } from "@kashf/mirror";
import { loadWorkerEnv, type WorkerEnv } from "./env.ts";
import { LedgerState } from "./ledger.ts";
import { runPass } from "./run.ts";

const once = process.argv.includes("--once");
const cfg = loadConfigOrExit({ signer: true, service: true });
let env: WorkerEnv;
try {
  env = loadWorkerEnv(process.env);
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  process.stderr.write(`${err.message}\nFix these in .env (see .env.example), then run again.\n`);
  process.exit(1);
}
const signer = cfg.signer;
const service = cfg.service;
if (!signer || !service)
  throw new Error("the config loader returned no signer or service settings");
if (cfg.network === "mainnet" && !env.mainnetApproved) {
  process.stderr.write(
    "KASHF_NETWORK is mainnet but WORKER_MAINNET_APPROVED is false: the worker posts to the mainnet " +
      "ledger only after Farouk approves it (ADR-007, T2.10).\n",
  );
  process.exit(1);
}

const net = cfg.network;
const kashfAccount = signer.accountId;
const ledgerTopic = signer.ledgerTopic;
// Topic reads must see new messages: never cached. Everything else uses the default lifetimes.
const client = new MirrorClient({
  baseUrl: cfg.mirrorUrl,
  maxRps: cfg.mirror.maxRps,
  ttl: (path) => (path.includes("/topics/") ? 0 : cacheTtl(path)),
});
const submitter = sdkSubmitter({ network: net, accountId: signer.accountId, key: signer.key });
const ledger = new LedgerState(signer.accountId);
const hubCache = new HubCache();
// ADR-007: one daily cap across the API and the worker, counted on both topics (T2.10).
const cap = new TopicCap({
  max: service.envelope.maxHcsMessagesPerDay,
  count: kashfMessagesOn(client, {
    topics: [signer.attestTopic, signer.ledgerTopic],
    kashfAccount: signer.accountId,
  }),
});
const log = (line: string) => console.log(`[worker] ${line}`);

log(`Kashf's books for ${hashscanAccount(net, signer.accountId)} (${net})`);
log(`ledger ${hashscanTopic(net, signer.ledgerTopic)} (${net})`);

async function pass(): Promise<void> {
  const started = Date.now();
  const r = await runPass({
    client,
    hubCache,
    network: net,
    kashfAccount,
    ledgerTopic,
    usdcTokenId: cfg.usdcTokenId,
    params: { ...cfg.books, facilitatorFeePayers: cfg.facilitatorFeePayers },
    requestBudget: cfg.mirror.requestBudget,
    ledger,
    cap,
    submit: submitter.submit,
    nowMs: started,
    log,
  });
  for (const p of r.posted) log(`${p.t} ${p.day} ${hashscanTx(net, p.txId)} (${net})`);
  const entries = r.posted.filter((p) => p.t === "ENTRY").length;
  const dailies = r.posted.length - entries;
  log(
    `pass done in ${Date.now() - started} ms: posted ${entries} ENTRY, ${dailies} DAILY · ` +
      `${r.skippedDays} closed day(s) already on the ledger · ` +
      `partial: ${r.partialDays.length ? r.partialDays.join(", ") : "none"} · ` +
      `invalid messages on the ledger: ${ledger.invalid} · HCS slots left today: ${cap.remaining()}`,
  );
}

if (once) {
  try {
    await pass();
  } catch (err) {
    log(`pass failed: ${(err as Error).message}`);
    process.exitCode = 1;
  } finally {
    submitter.close();
  }
} else {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const loop = async () => {
    try {
      await pass();
    } catch (err) {
      // A failed pass is retried at the next interval; whatever it posted is on the ledger already.
      log(`pass failed, retrying in ${env.intervalSeconds} s: ${(err as Error).message}`);
    }
    timer = setTimeout(() => void loop(), env.intervalSeconds * 1000);
  };
  const stop = () => {
    if (timer) clearTimeout(timer);
    submitter.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  log(`a pass every ${env.intervalSeconds} s`);
  void loop();
}

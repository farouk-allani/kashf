// Kashf's API server: `pnpm --filter api dev` (http://localhost:API_PORT). Reads .env through the
// core loader (network, KASHF's signer and topics, prices, ADR-007 caps) and the API's own variables.
// Prints links and settings only, never a key.
import { hashscanAccount, hashscanTopic } from "@kashf/core";
import { ConfigError } from "@kashf/core/config";
import { passSummary } from "./books.ts";
import { MainnetNotApproved, composeApi, type ApiService } from "./service.ts";

const log = (line: string) => console.error(`[api] ${line}`);
let api: ApiService;
try {
  api = await composeApi(process.env, log);
} catch (err) {
  if (err instanceof ConfigError) {
    process.stderr.write(`${err.message}\nFix these in .env (see .env.example), then run again.\n`);
    process.exit(1);
  }
  if (err instanceof MainnetNotApproved) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
  throw err;
}
const { config: cfg, signer, service, cap } = api;
const port = api.env.port ?? service.api.port; // a host's PORT wins over API_PORT

const server = api.app.listen(port, () => {
  console.log(`Kashf API on http://localhost:${port} · Hedera ${cfg.network}`);
  console.log(`  paid to ${hashscanAccount(cfg.network, signer.accountId)} (${cfg.network})`);
  console.log(`  ATTEST on ${hashscanTopic(cfg.network, signer.attestTopic)} (${cfg.network})`);
  console.log(
    `  HCS cap ${service.envelope.maxHcsMessagesPerDay}/day (${cap.remaining()} left today, read back from both topics) · ` +
      `${service.api.rateLimitPerIpPerHour} requests/hour per IP`,
  );
});
// API_RUN_BOOKS=true: this process also keeps Kashf's own books (one service, one writer).
let timer: ReturnType<typeof setTimeout> | undefined;
const books = api.env.runBooks ? api.books : undefined;
if (books) {
  const loop = async () => {
    try {
      const s = passSummary(await books.runner.pass());
      log(
        `books pass: ${s.entries} ENTRY, ${s.dailies} DAILY · partial: ${s.partialDays.join(", ") || "none"} · ` +
          `HCS slots left today: ${cap.remaining()}`,
      );
    } catch (err) {
      log(`books pass failed, retrying in ${books.intervalSeconds} s: ${(err as Error).message}`);
    }
    timer = setTimeout(() => void loop(), books.intervalSeconds * 1000);
  };
  log(`Kashf's own books: a pass every ${books.intervalSeconds} s in this process`);
  void loop();
}
const stop = () => {
  if (timer) clearTimeout(timer);
  server.close();
  api.close();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

// Kashf's API server: `pnpm --filter api dev` (http://localhost:API_PORT). Reads .env through the
// core loader (network, KASHF's signer and topics, prices, ADR-007 caps) and the API's own variables.
// Prints links and settings only, never a key.
import { hashscanAccount, hashscanTopic } from "@kashf/core";
import { ConfigError } from "@kashf/core/config";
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

const server = api.app.listen(service.api.port, () => {
  console.log(`Kashf API on http://localhost:${service.api.port} · Hedera ${cfg.network}`);
  console.log(`  paid to ${hashscanAccount(cfg.network, signer.accountId)} (${cfg.network})`);
  console.log(`  ATTEST on ${hashscanTopic(cfg.network, signer.attestTopic)} (${cfg.network})`);
  console.log(
    `  HCS cap ${service.envelope.maxHcsMessagesPerDay}/day (${cap.remaining()} left today, read back from both topics) · ` +
      `${service.api.rateLimitPerIpPerHour} requests/hour per IP`,
  );
});
const stop = () => {
  server.close();
  api.close();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

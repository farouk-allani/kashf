// Kashf's API server: `pnpm --filter api dev` (http://localhost:API_PORT). Reads .env through the
// core loader (network, KASHF's signer and topics, prices, ADR-007 caps) and the API's own variables.
// Prints links and settings only, never a key.
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { hashscanAccount, hashscanTopic } from "@kashf/core";
import { ConfigError, loadConfigOrExit } from "@kashf/core/config";
import { TopicCap, kashfMessagesOn, sdkSubmitter } from "@kashf/hcs";
import { HubCache, MirrorClient, cacheTtl } from "@kashf/mirror";
import { createApp } from "./app.ts";
import { AttestationIndex } from "./attestations.ts";
import { loadApiEnv, type ApiEnv } from "./env.ts";
import { attestPublisher } from "./hcs.ts";
import { Quoter, type Policy } from "./quote.ts";

const cfg = loadConfigOrExit({ signer: true, service: true });
let env: ApiEnv;
try {
  env = loadApiEnv(process.env);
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
    "KASHF_NETWORK is mainnet but API_MAINNET_APPROVED is false: the mainnet API starts only after " +
      "Farouk approves the deploy and its envelope (ADR-007, T2.10).\n",
  );
  process.exit(1);
}

// Topic reads must see new messages: never cached. Everything else uses the default lifetimes.
const client = new MirrorClient({
  baseUrl: cfg.mirrorUrl,
  maxRps: cfg.mirror.maxRps,
  ttl: (path) => (path.includes("/topics/") ? 0 : cacheTtl(path)),
});
// The adaptive policy (packages/policy, T2.12) replaces this: until then Kashf is always Healthy.
const policy = (): Policy => ({ state: "Healthy", priceFactor: 1 });
const quoter = new Quoter({
  client,
  network: cfg.network,
  usdcTokenId: cfg.usdcTokenId,
  price: service.price,
  acceptHbar: service.price.acceptHbarMainnet,
  policy,
});
const resourceServer = new x402ResourceServer(
  new HTTPFacilitatorClient({ url: cfg.facilitatorUrl }),
).register(
  cfg.network === "mainnet" ? "hedera:mainnet" : "hedera:testnet",
  new ExactHederaScheme(),
);
const submitter = sdkSubmitter({
  network: cfg.network,
  accountId: signer.accountId,
  key: signer.key,
});
const index = new AttestationIndex({
  client,
  topicId: signer.attestTopic,
  network: cfg.network,
  kashfAccount: signer.accountId,
});
const log = (line: string) => console.error(`[api] ${line}`);
// ADR-007: the daily HCS cap counts Kashf's messages on both topics (ATTEST here, ENTRY and DAILY
// from the worker), read back now and again before slots, so a restart never resets it (T2.10).
const cap = new TopicCap({
  max: service.envelope.maxHcsMessagesPerDay,
  count: kashfMessagesOn(client, {
    topics: [signer.attestTopic, signer.ledgerTopic],
    kashfAccount: signer.accountId,
  }),
});
try {
  await cap.read();
} catch (err) {
  log(
    `could not read today's HCS count back (${(err as Error).message}); the first ATTEST retries`,
  );
}

const app = createApp({
  trustProxy: env.trustProxy,
  rateLimitPerHour: service.api.rateLimitPerIpPerHour,
  quoter,
  log,
  about: { network: cfg.network, webUrl: env.webPublicUrl },
  attestations: { index, network: cfg.network, usdcTokenId: cfg.usdcTokenId },
  statement: {
    quoter,
    resourceServer,
    client,
    hubCache: new HubCache(),
    network: cfg.network,
    payTo: signer.accountId,
    usdcTokenId: cfg.usdcTokenId,
    acceptHbar: service.price.acceptHbarMainnet,
    params: { ...cfg.books, facilitatorFeePayers: cfg.facilitatorFeePayers },
    requestBudget: cfg.mirror.requestBudget,
    publish: attestPublisher({
      topicId: signer.attestTopic,
      cap,
      submit: submitter.submit,
    }),
    webUrl: env.webPublicUrl,
    log,
  },
});

const server = app.listen(service.api.port, () => {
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
  submitter.close();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

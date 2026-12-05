// Kashf's API as one object, built from the environment: the config loaders, the ADR-007 mainnet
// gate, the mirror client, the x402 resource server, KASHF's HCS submitter, the topic-counted daily
// cap (read back here, T2.10) and the Express app. The local server (index.ts) and the hosted entry
// both start from here, so they enforce the same gate and caps. Never logs a key.
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { bazaarResourceServerExtension } from "@x402/extensions/bazaar";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { loadConfig, type Config, type Signer } from "@kashf/core/config";
import { ensEntityService } from "@kashf/ens";
import { TopicCap, kashfMessagesOn, sdkSubmitter, type Submit } from "@kashf/hcs";
import { accountInfo, HubCache, MirrorClient, cacheTtl } from "@kashf/mirror";
import { CustomerLedger, SpendReader, writeNote, x402NoteBuyer } from "@kashf/note";
import { loadWorkerEnv } from "@kashf/worker/books";
import type { Express } from "express";
import { createApp } from "./app.ts";
import { AttestationIndex } from "./attestations.ts";
import { booksRunner, type BooksRunner } from "./books.ts";
import { loadApiEnv, loadEnsEnv, type ApiEnv } from "./env.ts";
import { attestPublisher } from "./hcs.ts";
import { Quoter, type Policy } from "./quote.ts";

/** KASHF_NETWORK is mainnet but Farouk has not approved the mainnet deploy (ADR-007, T2.10). */
export class MainnetNotApproved extends Error {}

export type ApiService = {
  app: Express;
  config: Config;
  signer: Signer;
  service: NonNullable<Config["service"]>;
  env: ApiEnv;
  client: MirrorClient;
  hubCache: HubCache;
  cap: TopicCap;
  submit: Submit;
  /** Kashf's own books pass, when this process hosts it (API_RUN_BOOKS or CRON_SECRET). */
  books: { runner: BooksRunner; intervalSeconds: number } | undefined;
  close: () => void;
};

/**
 * Builds the API from `processEnv`. Throws ConfigError (names only, never a value) for a bad
 * environment, and MainnetNotApproved on mainnet without API_MAINNET_APPROVED=true.
 */
export async function composeApi(
  processEnv: Record<string, string | undefined>,
  log: (line: string) => void,
): Promise<ApiService> {
  const cfg = loadConfig(processEnv, { signer: true, service: true });
  const env = loadApiEnv(processEnv);
  const ensEnv = loadEnsEnv(processEnv, cfg.network);
  const signer = cfg.signer;
  const service = cfg.service;
  if (!signer || !service) {
    throw new Error("the config loader returned no signer or service settings");
  }
  if (cfg.network === "mainnet" && !env.mainnetApproved) {
    throw new MainnetNotApproved(
      "KASHF_NETWORK is mainnet but API_MAINNET_APPROVED is false: the mainnet API starts only " +
        "after Farouk approves the deploy and its envelope (ADR-007, T2.10).",
    );
  }
  // Hosting the books pass brings the worker's own settings and its own mainnet approval.
  const booksEnv = env.runBooks || env.cronSecret ? loadWorkerEnv(processEnv) : undefined;
  if (booksEnv && cfg.network === "mainnet" && !booksEnv.mainnetApproved) {
    throw new MainnetNotApproved(
      "API_RUN_BOOKS or CRON_SECRET is set on mainnet but WORKER_MAINNET_APPROVED is false: Kashf's " +
        "books post to the mainnet ledger only after Farouk approves it (ADR-007, T2.10).",
    );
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
  )
    .register(
      cfg.network === "mainnet" ? "hedera:mainnet" : "hedera:testnet",
      new ExactHederaScheme(),
    )
    .registerExtension(bazaarResourceServerExtension);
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
  const hubCache = new HubCache();
  // ENS entity statements (T3.1): the Hedera account behind a listed EVM address is the mirror's.
  const entities = ensEnv
    ? ensEntityService({
        ensRpcUrl: ensEnv.rpcUrl,
        universalResolver: ensEnv.universalResolver,
        accountsChainId: ensEnv.accountsChainId,
        hederaRpcUrl: ensEnv.hederaRpcUrl,
        hederaId: async (evm) =>
          (await client.get<{ account?: string }>(`/api/v1/accounts/${evm}`))?.account ?? null,
        cacheSeconds: ensEnv.cacheSeconds,
        ...(ensEnv.writer ? { writer: ensEnv.writer } : {}),
      })
    : undefined;
  if (entities) {
    log(
      `ENS entity statements on (accounts[${ensEnv?.accountsChainId}]); kashf record ` +
        (entities.wallet ? `written by ${entities.wallet}` : "not written (no ENS wallet)"),
    );
  }
  // The examiner's note (T2.9): bought from the ADR-008 supplier only when one is configured AND
  // allowlisted for this network (mainnet's list stays empty until Farouk's yes, ADR-007).
  const supplier = service.supplier;
  const allowlist = service.envelope.supplierAllowlist;
  const noteBuyer =
    supplier && allowlist.length
      ? x402NoteBuyer({
          url: supplier.url,
          model: supplier.model,
          envelope: {
            network: cfg.network === "mainnet" ? "hedera:mainnet" : "hedera:testnet",
            usdcTokenId: cfg.usdcTokenId,
            allowlist,
            maxPrice: service.envelope.maxInputPrice,
            maxPerDay: service.envelope.maxInputSpendPerDay,
            minBalanceTinybar: service.envelope.minBalanceTinybar,
            noteMinBalance: service.policy.noteMinBalance,
          },
          kashf: { accountId: signer.accountId, key: signer.key },
          spend: new SpendReader({
            client,
            kashf: signer.accountId,
            usdcTokenId: cfg.usdcTokenId,
            suppliers: allowlist,
          }),
          customers: new CustomerLedger({
            client,
            kashfAccount: signer.accountId,
            createdTimestamp: async () => {
              const at = (await accountInfo(client, signer.accountId))?.created_timestamp;
              if (!at) throw new Error("Kashf's creation time could not be read");
              return at;
            },
          }),
        })
      : undefined;
  log(
    noteBuyer
      ? `notes: inference bought over x402 from ${supplier?.url} (${supplier?.model}), ` +
          `${allowlist.length} allowlisted supplier account(s)`
      : "notes: template only (no supplier configured or allowlisted on this network)",
  );
  const runner = booksEnv
    ? booksRunner({
        client,
        hubCache,
        network: cfg.network,
        kashfAccount: signer.accountId,
        ledgerTopic: signer.ledgerTopic,
        usdcTokenId: cfg.usdcTokenId,
        params: { ...cfg.books, facilitatorFeePayers: cfg.facilitatorFeePayers },
        requestBudget: cfg.mirror.requestBudget,
        cap,
        submit: submitter.submit,
        log,
      })
    : undefined;

  const app = createApp({
    trustProxy: env.trustProxy,
    rateLimitPerHour: service.api.rateLimitPerIpPerHour,
    quoter,
    log,
    about: { network: cfg.network, webUrl: env.webPublicUrl, facilitatorUrl: cfg.facilitatorUrl },
    ...(env.marketChallenge ? { marketChallenge: env.marketChallenge } : {}),
    books: runner && env.cronSecret ? { runner, cronSecret: env.cronSecret } : undefined,
    attestations: { index, network: cfg.network, usdcTokenId: cfg.usdcTokenId },
    statement: {
      quoter,
      resourceServer,
      client,
      hubCache,
      network: cfg.network,
      payTo: signer.accountId,
      usdcTokenId: cfg.usdcTokenId,
      acceptHbar: service.price.acceptHbarMainnet,
      params: { ...cfg.books, facilitatorFeePayers: cfg.facilitatorFeePayers },
      requestBudget: cfg.mirror.requestBudget,
      ...(env.marketExample ? { example: { ...env.marketExample, network: cfg.network } } : {}),
      publish: attestPublisher({
        topicId: signer.attestTopic,
        cap,
        submit: submitter.submit,
      }),
      attestations: index,
      webUrl: env.webPublicUrl,
      ...(entities ? { entities } : {}),
      ...(noteBuyer
        ? {
            writeNote: (statement, template) =>
              writeNote(statement, { usdcTokenId: cfg.usdcTokenId, template, buyer: noteBuyer }),
          }
        : {}),
      log,
    },
  });

  return {
    app,
    config: cfg,
    signer,
    service,
    env,
    client,
    hubCache,
    cap,
    submit: submitter.submit,
    books: runner && booksEnv ? { runner, intervalSeconds: booksEnv.intervalSeconds } : undefined,
    close: submitter.close,
  };
}

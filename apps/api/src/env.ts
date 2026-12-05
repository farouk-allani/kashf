// The API's own environment, on top of @kashf/core/config (network, signer, prices, caps). Like the
// core loader: no defaults in code, one line per problem, never a value in a message.
import { z } from "zod";
import { AccountId, compareTimestamps, isoToConsensus } from "@kashf/core";
import { ConfigError } from "@kashf/core/config";

const text = z.string().trim().min(1, { error: "is empty", abort: true });
const optional = z
  .string()
  .trim()
  .optional()
  .transform((v) => v || undefined);
const MARKET = ["H402_TEST_BUYER", "H402_EXAMPLE_FROM", "H402_EXAMPLE_TO"] as const;

const ApiEnvSchema = z.object({
  /** The public page (apps/web): every statement links to it. */
  WEB_PUBLIC_URL: text.pipe(z.url({ protocol: /^https?$/, error: "must be an http(s) URL" })),
  /** Proxies in front of the API (0 locally, 1 behind a host's load balancer): the per-IP limit. */
  API_TRUST_PROXY: text.regex(/^[0-9]+$/, "must be a whole number").transform(Number),
  /**
   * ADR-007: on mainnet the API signs HCS messages with KASHF's key. It starts there only once
   * Farouk has approved the deploy and its envelope (T2.10) and set this to true.
   */
  API_MAINNET_APPROVED: text.pipe(z.enum(["true", "false"], { error: "must be true or false" })),
  /**
   * Optional (absent: false). On a long-running host, the API process also runs Kashf's own books
   * pass every WORKER_INTERVAL_SECONDS (T2.10): one service, one writer, an exact daily HCS cap.
   */
  API_RUN_BOOKS: z
    .string()
    .trim()
    .optional()
    .pipe(z.enum(["true", "false", ""], { error: "must be true or false" }).optional()),
  /**
   * Optional (absent: off). On a serverless host, its cron calls GET /internal/books with
   * `Authorization: Bearer <CRON_SECRET>` (Vercel sends it when the project has this variable).
   */
  CRON_SECRET: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || v.length >= 32, "must be at least 32 characters"),
  /** Optional: the port a long-running host tells the process to listen on (wins over API_PORT). */
  PORT: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || /^[0-9]+$/.test(v), "must be a whole number"),
  /**
   * Optional, all three or none (T2.15): the h402 marketplace's test buyer and a fixed past period.
   * Together they are the Bazaar example input; an empty `{}` body is quoted as it.
   */
  H402_TEST_BUYER: optional.pipe(AccountId.optional()),
  H402_EXAMPLE_FROM: optional,
  H402_EXAMPLE_TO: optional,
  /**
   * Optional (T2.15): the token h402 gave when Kashf registered as a merchant. Served at
   * GET /.well-known/market-challenge to prove this origin is Kashf's. Public, not a key.
   */
  MARKET_CHALLENGE: optional.pipe(
    z
      .string()
      .regex(/^[A-Za-z0-9_-]+$/, "must be one token (letters, digits, - and _)")
      .optional(),
  ),
});

export type ApiEnv = {
  webPublicUrl: string;
  trustProxy: number;
  mainnetApproved: boolean;
  runBooks: boolean;
  cronSecret: string | undefined;
  port: number | undefined;
  /** The marketplace example input's account and period (ISO, as the example shows them). */
  marketExample: { account: string; from: string; to: string } | undefined;
  /** h402's merchant challenge, served at GET /.well-known/market-challenge. */
  marketChallenge: string | undefined;
};

/** All three H402_* names or none; the period must be two date-times in order. */
function marketExampleOf(d: {
  H402_TEST_BUYER?: string | undefined;
  H402_EXAMPLE_FROM?: string | undefined;
  H402_EXAMPLE_TO?: string | undefined;
}): { problems: string[]; example?: ApiEnv["marketExample"] } {
  const missing = MARKET.filter((n) => !d[n]);
  if (missing.length === MARKET.length) return { problems: [] };
  if (missing.length) {
    return { problems: [`${missing.join(", ")}: set all three H402_* names, or none`] };
  }
  const [account = "", from = "", to = ""] = MARKET.map((n) => d[n] ?? "");
  const consensus = (v: string) => {
    try {
      return isoToConsensus(v);
    } catch {
      return undefined;
    }
  };
  const f = consensus(from);
  const t = consensus(to);
  if (!f || !t) {
    const bad = [...(f ? [] : ["H402_EXAMPLE_FROM"]), ...(t ? [] : ["H402_EXAMPLE_TO"])];
    return { problems: bad.map((n) => `${n}: must be an ISO date-time with a zone`) };
  }
  if (compareTimestamps(f, t) >= 0) {
    return { problems: ["H402_EXAMPLE_TO: must be after H402_EXAMPLE_FROM"] };
  }
  return { problems: [], example: { account, from, to } };
}

export function loadApiEnv(env: Record<string, string | undefined>): ApiEnv {
  const r = ApiEnvSchema.safeParse(env);
  if (!r.success) {
    throw new ConfigError(
      r.error.issues.map((i) => {
        const name = String(i.path[0] ?? "?");
        return env[name] === undefined
          ? `${name} is missing (see .env.example)`
          : `${name}: ${i.message}`;
      }),
    );
  }
  const market = marketExampleOf(r.data);
  if (market.problems.length) throw new ConfigError(market.problems);
  return {
    webPublicUrl: r.data.WEB_PUBLIC_URL.replace(/\/+$/, ""),
    trustProxy: r.data.API_TRUST_PROXY,
    mainnetApproved: r.data.API_MAINNET_APPROVED === "true",
    runBooks: r.data.API_RUN_BOOKS === "true",
    cronSecret: r.data.CRON_SECRET || undefined,
    port: r.data.PORT ? Number(r.data.PORT) : undefined,
    marketExample: market.example,
    marketChallenge: r.data.MARKET_CHALLENGE,
  };
}

// Kashf's HTTP API (ARCHITECTURE "API"). createApp wires the routes to their dependencies, so tests
// run the same app with a stand-in mirror node, facilitator and HCS publisher.
import type { Network } from "@kashf/core";
import express, { Router, type ErrorRequestHandler, type Express } from "express";
import { sendError } from "./http.ts";
import type { Quoter } from "./quote.ts";
import { RateLimiter, rateLimit } from "./rate-limit.ts";
import type { AttestationIndex } from "./attestations.ts";
import { booksRoutes, type BooksRunner } from "./books.ts";
import { aboutRoutes, type About } from "./routes/about.ts";
import { attestationRoutes } from "./routes/attestations.ts";
import { badgeRoutes } from "./routes/badge.ts";
import { marketRoutes } from "./routes/market.ts";
import { quoteRoutes } from "./routes/quote.ts";
import { statementRoutes, type StatementRouteOptions } from "./routes/statement.ts";

export type AppOptions = {
  /** Proxies in front of the API: req.ip is then the client's address (API_TRUST_PROXY). */
  trustProxy: number;
  /** RATE_LIMIT_PER_IP_PER_HOUR, over every /v1 route. */
  rateLimitPerHour: number;
  now?: () => number;
  /** Prices and quotes (GET /v1/quote, the 402 of POST /v1/statement). */
  quoter?: Quoter;
  /** POST /v1/statement (x402); needs the quoter it names. */
  statement?: StatementRouteOptions;
  /** GET / (what this Kashf is, its routes) and GET /healthz. */
  about?: About;
  /** GET /.well-known/market-challenge: h402's merchant challenge (MARKET_CHALLENGE, T2.15). */
  marketChallenge?: string;
  /** GET /internal/books for a serverless host's cron (CRON_SECRET), T2.10. */
  books?: { runner: BooksRunner; cronSecret: string };
  /** GET /v1/attestations/:account and the badge. */
  attestations?: { index: AttestationIndex; network: Network; usdcTokenId: string };
  /** Where unexpected errors are reported (never with a key: none reaches a request). */
  log?: (line: string) => void;
};

export function createApp(o: AppOptions): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", o.trustProxy);
  app.use("/v1", rateLimit(new RateLimiter(o.rateLimitPerHour, o.now)));
  app.use(express.json({ limit: "16kb" }));

  const router = Router();
  if (o.about) aboutRoutes(router, o.about);
  if (o.marketChallenge) marketRoutes(router, { challenge: o.marketChallenge });
  if (o.quoter) quoteRoutes(router, o.quoter);
  if (o.statement) statementRoutes(router, o.statement);
  if (o.attestations) {
    attestationRoutes(router, o.attestations);
    badgeRoutes(router, o.attestations);
  }
  if (o.books) booksRoutes(router, { ...o.books, log: o.log ?? console.error });
  app.use(router);

  app.use((_req, res) => {
    sendError(res, 404, "not_found", "No such route. See GET /v1/quote and POST /v1/statement.");
  });

  const onError: ErrorRequestHandler = (err: unknown, _req, res, next) => {
    if (res.headersSent) return next(err);
    const e = err as { type?: string; status?: number; message?: string };
    if (e.type === "entity.parse.failed") {
      return sendError(res, 400, "bad_request", "The body is not valid JSON.");
    }
    if (e.type === "entity.too.large") {
      return sendError(res, 413, "bad_request", "The body is too large.");
    }
    (o.log ?? console.error)(`unexpected error: ${e.message ?? String(err)}`);
    sendError(res, 500, "upstream_unavailable", "Something failed on Kashf's side. Try again.");
  };
  app.use(onError);
  return app;
}

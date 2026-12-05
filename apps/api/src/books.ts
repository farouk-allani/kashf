// Kashf's own books inside the API process (T2.10): the worker's pass (apps/worker) run with the
// API's mirror client, hub cache, KASHF submitter and TopicCap, so one process writes both topics
// and the ADR-007 daily cap is exact. A long-running host runs it every WORKER_INTERVAL_SECONDS
// (API_RUN_BOOKS=true, one service instead of two); a serverless host's cron calls
// GET /internal/books with CRON_SECRET. Mainnet needs WORKER_MAINNET_APPROVED as well.
import { timingSafeEqual } from "node:crypto";
import { LedgerState, runPass, type PassOptions, type PassResult } from "@kashf/worker/books";
import type { Router } from "express";
import { route, sendError } from "./http.ts";
import { mirrorTimer } from "./timing.ts";

export type BooksRunner = { pass(): Promise<PassResult> };

/** One books pass at a time; a call while a pass runs gets that pass's result. */
export function booksRunner(
  o: Omit<PassOptions, "ledger" | "nowMs">,
  run: (p: PassOptions) => Promise<PassResult> = runPass,
): BooksRunner {
  const ledger = new LedgerState(o.kashfAccount);
  let running: Promise<PassResult> | undefined;
  return {
    pass: () => {
      const took = mirrorTimer(o.client);
      running ??= run({ ...o, ledger, nowMs: Date.now() }).finally(() => {
        running = undefined;
        o.log(`books pass took ${took()}`);
      });
      return running;
    },
  };
}

/** Counts of what a pass posted, for logs and the cron reply (no account IDs, no keys). */
export function passSummary(r: PassResult): {
  entries: number;
  dailies: number;
  skippedDays: number;
  partialDays: string[];
} {
  const entries = r.posted.filter((p) => p.t === "ENTRY").length;
  return {
    entries,
    dailies: r.posted.length - entries,
    skippedDays: r.skippedDays,
    partialDays: r.partialDays,
  };
}

const sameSecret = (given: string, expected: string): boolean => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** GET /internal/books: the host's cron runs one pass. Without the right secret it does not exist. */
export function booksRoutes(
  router: Router,
  o: { runner: BooksRunner; cronSecret: string; log: (line: string) => void },
): void {
  router.get(
    "/internal/books",
    route(async (req, res) => {
      if (!sameSecret(req.get("authorization") ?? "", `Bearer ${o.cronSecret}`)) {
        return sendError(res, 404, "not_found", "No such route.");
      }
      const summary = passSummary(await o.runner.pass());
      o.log(
        `books pass: ${summary.entries} ENTRY, ${summary.dailies} DAILY, ` +
          `partial: ${summary.partialDays.join(", ") || "none"}`,
      );
      res.json(summary);
    }),
  );
}

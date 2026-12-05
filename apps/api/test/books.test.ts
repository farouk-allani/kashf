import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TopicCap } from "@kashf/hcs";
import { HubCache } from "@kashf/mirror";
import type { PassOptions, PassResult } from "@kashf/worker/books";
import { createApp } from "../src/app.ts";
import { booksRunner, passSummary, type BooksRunner } from "../src/books.ts";
import { serve } from "./serve.ts";
import { Mirror } from "./stubs.ts";

const RESULT: PassResult = {
  posted: [
    { t: "ENTRY", day: "2026-12-05", txId: "0.0.5100@1796457600.000000001" },
    { t: "ENTRY", day: "2026-12-05", txId: "0.0.5100@1796457601.000000001" },
    { t: "DAILY", day: "2026-12-04", txId: "0.0.5100@1796457602.000000001" },
  ],
  partialDays: [],
  skippedDays: 1,
};

describe("booksRunner", () => {
  it("runs one pass at a time with a ledger it keeps, and shares a running pass", async () => {
    const seen: PassOptions[] = [];
    let finish: (r: PassResult) => void = () => {};
    const runner = booksRunner(
      {
        client: new Mirror().client(),
        hubCache: new HubCache(),
        network: "testnet",
        kashfAccount: "0.0.5100",
        ledgerTopic: "0.0.5300",
        usdcTokenId: "0.0.8001",
        params: { hops: 3, hubMin: 25, fundingWindowDays: 7, facilitatorFeePayers: [] },
        requestBudget: 400,
        cap: new TopicCap({ max: 500, count: () => Promise.resolve(0) }),
        submit: () => Promise.resolve("x"),
        log: () => {},
      },
      (p) => {
        seen.push(p);
        return new Promise((resolve) => (finish = resolve));
      },
    );
    const a = runner.pass();
    const b = runner.pass();
    finish(RESULT);
    expect(await a).toBe(await b);
    expect(seen.length).toBe(1);
    const c = runner.pass();
    finish(RESULT);
    await c;
    expect(seen.length).toBe(2);
    expect(seen[1]?.ledger).toBe(seen[0]?.ledger); // the cursor into kashf-ledger survives passes
  });

  it("summarises a pass in counts only", () => {
    expect(passSummary(RESULT)).toEqual({
      entries: 2,
      dailies: 1,
      skippedDays: 1,
      partialDays: [],
    });
  });
});

describe("GET /internal/books", () => {
  const SECRET = "k".repeat(40);
  let passes = 0;
  const runner: BooksRunner = {
    pass: () => {
      passes++;
      return Promise.resolve(RESULT);
    },
  };
  let s: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => {
    s = await serve(
      createApp({
        trustProxy: 0,
        rateLimitPerHour: 100,
        books: { runner, cronSecret: SECRET },
        log: () => {},
      }),
    );
  });
  afterAll(() => s.close());

  it("does not exist without the cron secret, and runs nothing", async () => {
    for (const authorization of [undefined, "Bearer nope", `Bearer ${SECRET}x`, SECRET]) {
      const r = await fetch(`${s.url}/internal/books`, {
        headers: authorization ? { authorization } : {},
      });
      expect(r.status).toBe(404);
    }
    expect(passes).toBe(0);
  });

  it("runs one pass for the host's cron and answers with counts", async () => {
    const r = await fetch(`${s.url}/internal/books`, {
      headers: { authorization: `Bearer ${SECRET}` },
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ entries: 2, dailies: 1, skippedDays: 1, partialDays: [] });
    expect(passes).toBe(1);
  });
});

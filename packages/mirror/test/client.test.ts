import { describe, expect, it } from "vitest";
import { Budget, BudgetExhausted, cacheTtl, MirrorClient, MirrorError } from "../src/client.ts";
import { BASE, FakeMirror } from "./fake.ts";

const client = (m: FakeMirror, maxRps = 20) =>
  new MirrorClient({ baseUrl: `${BASE}/`, maxRps, fetch: m.fetch, sleep: m.sleep, now: m.now });

describe("MirrorClient.get", () => {
  it("returns the JSON body on 200 and null on 404", async () => {
    const m = new FakeMirror()
      .ok("/api/v1/accounts/0.0.5001", { account: "0.0.5001" })
      .on("/api/v1/accounts/0.0.5002", { status: 404 });
    const c = client(m);
    expect(await c.get("/api/v1/accounts/0.0.5001")).toEqual({ account: "0.0.5001" });
    expect(await c.get("/api/v1/accounts/0.0.5002")).toBeNull();
    expect(m.calls).toEqual(["/api/v1/accounts/0.0.5001", "/api/v1/accounts/0.0.5002"]);
  });

  it("retries 429, 5xx and network errors after 1, 2 and 4 s, then succeeds", async () => {
    let n = 0;
    const m = new FakeMirror().on(
      "/api/v1/x",
      { status: 429 },
      { status: 503 },
      () => {
        n++;
        throw new Error("socket hang up");
      },
      { status: 200, body: { ok: true } },
    );
    const c = client(m);
    expect(await c.get("/api/v1/x")).toEqual({ ok: true });
    expect(n).toBe(1);
    expect(c.retries).toBe(3);
    expect(c.requests).toBe(4);
    expect(m.sleeps.filter((ms) => ms >= 1000)).toEqual([1000, 2000, 4000]);
  });

  it("throws a MirrorError after the last retry, and at once on a 400", async () => {
    const m = new FakeMirror()
      .on("/api/v1/down", { status: 500, body: { _status: "down" } })
      .on("/api/v1/bad", { status: 400, body: { _status: "bad" } });
    const c = client(m);
    await expect(c.get("/api/v1/down")).rejects.toThrow(MirrorError);
    expect(m.calls.filter((p) => p === "/api/v1/down")).toHaveLength(4);
    const err = await c.get("/api/v1/bad").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MirrorError);
    expect((err as MirrorError).status).toBe(400);
    expect(m.calls.filter((p) => p === "/api/v1/bad")).toHaveLength(1);
  });

  it("refuses anything but a mirror API path", async () => {
    const c = client(new FakeMirror());
    await expect(c.get("https://elsewhere.test/api/v1/x")).rejects.toThrow("not a mirror path");
  });

  it("spaces requests 1000/maxRps ms apart, also when called concurrently", async () => {
    const m = new FakeMirror();
    for (let i = 0; i < 5; i++) m.ok(`/api/v1/n/${i}`, { i });
    const c = client(m, 20);
    await Promise.all([0, 1, 2, 3, 4].map((i) => c.get(`/api/v1/n/${i}`)));
    // Five requests at 20/s: the last one starts 200 ms after the first.
    expect(m.sleeps).toEqual([50, 100, 150, 200]);
  });
});

describe("MirrorClient.pages", () => {
  it("follows links.next through empty pages and reports completeness", async () => {
    const m = new FakeMirror()
      .ok("/api/v1/t?a=1", { transactions: [{ id: 1 }], links: { next: "/api/v1/t?a=2" } })
      .ok("/api/v1/t?a=2", { transactions: [], links: { next: "/api/v1/t?a=3" } })
      .ok("/api/v1/t?a=3", { transactions: [{ id: 3 }], links: { next: null } });
    const all = await client(m).pages<"transactions", { id: number }>(
      "/api/v1/t?a=1",
      "transactions",
      10,
    );
    expect(all).toEqual({ items: [{ id: 1 }, { id: 3 }], complete: true, next: null });
  });

  it("stops at maxPages and returns where it stopped", async () => {
    const m = new FakeMirror()
      .ok("/api/v1/t?a=1", { transactions: [{ id: 1 }], links: { next: "/api/v1/t?a=2" } })
      .ok("/api/v1/t?a=2", { transactions: [{ id: 2 }], links: { next: "/api/v1/t?a=3" } });
    const some = await client(m).pages("/api/v1/t?a=1", "transactions", 2);
    expect(some.complete).toBe(false);
    expect(some.next).toBe("/api/v1/t?a=3");
    expect(some.items).toHaveLength(2);
  });
});

describe("cache, shared reads and the request budget", () => {
  const withTtl = (m: FakeMirror, ttl?: (p: string) => number) =>
    new MirrorClient({
      baseUrl: BASE,
      maxRps: 20,
      fetch: m.fetch,
      sleep: m.sleep,
      now: m.now,
      ...(ttl ? { ttl } : {}),
    });

  it("keeps a creator lookup forever and other reads for 10 minutes", () => {
    expect(cacheTtl("/api/v1/transactions?timestamp=1796382427.401446640")).toBe(Infinity);
    expect(cacheTtl("/api/v1/accounts/0.0.5001?transactions=false")).toBe(600_000);
    expect(cacheTtl("/api/v1/transactions?account.id=0.0.5001&limit=100")).toBe(600_000);
  });

  it("answers a repeated read from the cache until it expires", async () => {
    const m = new FakeMirror().ok("/api/v1/accounts/0.0.5001", { n: 1 });
    const c = withTtl(m);
    await c.get("/api/v1/accounts/0.0.5001");
    await c.get("/api/v1/accounts/0.0.5001");
    expect(m.calls).toHaveLength(1);
    expect(c.hits).toBe(1);
    m.clock += 600_001;
    await c.get("/api/v1/accounts/0.0.5001");
    expect(m.calls).toHaveLength(2);
  });

  it("caches a 404 but never a failure", async () => {
    const m = new FakeMirror()
      .on("/api/v1/gone", { status: 404 })
      .on("/api/v1/flaky", { status: 400 }, { status: 200, body: { ok: 1 } });
    const c = withTtl(m);
    expect(await c.get("/api/v1/gone")).toBeNull();
    expect(await c.get("/api/v1/gone")).toBeNull();
    await expect(c.get("/api/v1/flaky")).rejects.toThrow(MirrorError);
    expect(await c.get("/api/v1/flaky")).toEqual({ ok: 1 });
    expect(m.calls).toEqual(["/api/v1/gone", "/api/v1/flaky", "/api/v1/flaky"]);
  });

  it("sends one request for concurrent reads of the same path", async () => {
    const m = new FakeMirror().ok("/api/v1/accounts/0.0.5001", { n: 1 });
    const c = withTtl(m, () => 0);
    const all = await Promise.all([1, 2, 3].map(() => c.get("/api/v1/accounts/0.0.5001")));
    expect(all).toEqual([{ n: 1 }, { n: 1 }, { n: 1 }]);
    expect(m.calls).toHaveLength(1);
  });

  it("charges new reads to the budget, lets cache hits through free, then refuses", async () => {
    const m = new FakeMirror().ok("/api/v1/a", {}).ok("/api/v1/b", {}).ok("/api/v1/c", {});
    const c = withTtl(m);
    const budget = new Budget(2);
    await c.get("/api/v1/a", budget);
    await c.get("/api/v1/a", budget);
    await c.get("/api/v1/b", budget);
    expect(budget.used).toBe(2);
    expect(budget.exhausted).toBe(true);
    const err = await c.get("/api/v1/c", budget).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BudgetExhausted);
    expect((err as BudgetExhausted).path).toBe("/api/v1/c");
    expect(await c.get("/api/v1/a", budget)).toEqual({});
    expect(m.calls).toEqual(["/api/v1/a", "/api/v1/b"]);
  });
});

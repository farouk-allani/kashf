import { describe, expect, it } from "vitest";
import { Budget, BudgetExhausted, MirrorClient } from "../src/client.ts";
import { HubCache, isHubAt, predictedLinks } from "../src/hubs.ts";
import { BASE, FakeMirror } from "./fake.ts";

const CREATOR = "0.0.6001";
const CREATED = "1700000000.000000001";
const scan = (lower: string, asOf: string) =>
  `/api/v1/transactions?account.id=${CREATOR}&transactiontype=CRYPTOCREATEACCOUNT` +
  `&timestamp=${lower}&timestamp=lte:${asOf}&limit=100&order=asc`;
const row = (secs: number, payer = CREATOR, result = "SUCCESS") => ({
  transaction_id: `${payer}-${secs - 3}-000000000`,
  consensus_timestamp: `${secs}.000000000`,
  result,
});
const client = (m: FakeMirror) =>
  new MirrorClient({
    baseUrl: BASE,
    maxRps: 20,
    fetch: m.fetch,
    sleep: m.sleep,
    now: m.now,
    ttl: () => 0,
  });

describe("isHubAt", () => {
  it("counts only successful creations the account paid for, through empty 60-day pages", async () => {
    const asOf = "1800000000.000000000";
    const m = new FakeMirror()
      .ok(scan(`gte:${CREATED}`, asOf), {
        transactions: [
          row(1700000100),
          row(1700000200, "0.0.6999"),
          row(1700000300, CREATOR, "INSUFFICIENT_PAYER_BALANCE"),
        ],
        links: { next: "/api/v1/p2" },
      })
      .ok("/api/v1/p2", { transactions: [], links: { next: "/api/v1/p3" } })
      .ok("/api/v1/p3", { transactions: [row(1700000400)], links: { next: null } });
    const cache = new HubCache();
    const o = { id: CREATOR, createdTimestamp: CREATED, asOf, hubMin: 3, cache };
    expect(await isHubAt(client(m), o)).toBe(false);
    expect(await isHubAt(client(m), { ...o, hubMin: 2 })).toBe(true);
  });

  it("knows the answer for any asOf once the hubMin-th creation is found", async () => {
    const asOf = "1800000000.000000000";
    const m = new FakeMirror().ok(scan(`gte:${CREATED}`, asOf), {
      transactions: [row(1700000100), row(1700000200), row(1700000300)],
    });
    const c = client(m);
    const cache = new HubCache();
    const o = { id: CREATOR, createdTimestamp: CREATED, hubMin: 2, cache };
    expect(await isHubAt(c, { ...o, asOf })).toBe(true);
    // Became a hub at its 2nd creation: before that moment it was not one. No new requests.
    expect(await isHubAt(c, { ...o, asOf: "1700000199.000000000" })).toBe(false);
    expect(await isHubAt(c, { ...o, asOf: "1700000200.000000000" })).toBe(true);
    expect(await isHubAt(c, { ...o, asOf: "1900000000.000000000" })).toBe(true);
    expect(m.calls).toHaveLength(1);
  });

  it("scans only the records after the last scan for a later asOf", async () => {
    const first = "1750000000.000000000";
    const later = "1800000000.000000000";
    const m = new FakeMirror()
      .ok(scan(`gte:${CREATED}`, first), { transactions: [row(1700000100)] })
      .ok(scan(`gt:${first}`, later), { transactions: [row(1760000000)] });
    const c = client(m);
    const cache = new HubCache();
    const o = { id: CREATOR, createdTimestamp: CREATED, hubMin: 2, cache };
    expect(await isHubAt(c, { ...o, asOf: first })).toBe(false);
    expect(await isHubAt(c, { ...o, asOf: "1740000000.000000000" })).toBe(false);
    expect(await isHubAt(c, { ...o, asOf: later })).toBe(true);
    expect(m.calls).toEqual([scan(`gte:${CREATED}`, first), scan(`gt:${first}`, later)]);
  });

  it("returns null with no creation time or when the page cap is reached", async () => {
    const asOf = "1800000000.000000000";
    const m = new FakeMirror()
      .ok(scan(`gte:${CREATED}`, asOf), { transactions: [], links: { next: "/api/v1/p2" } })
      .ok("/api/v1/p2", { transactions: [], links: { next: "/api/v1/p3" } });
    const c = client(m);
    const o = { id: CREATOR, asOf, hubMin: 2, cache: new HubCache() };
    expect(await isHubAt(c, { ...o, createdTimestamp: null })).toBeNull();
    expect(await isHubAt(c, { ...o, createdTimestamp: CREATED, maxPages: 2 })).toBeNull();
  });

  it("passes the budget through, so a spent budget stops the scan", async () => {
    const asOf = "1800000000.000000000";
    const m = new FakeMirror().ok(scan(`gte:${CREATED}`, asOf), { transactions: [] });
    const budget = new Budget(0);
    const o = {
      id: CREATOR,
      createdTimestamp: CREATED,
      asOf,
      hubMin: 2,
      cache: new HubCache(),
      budget,
    };
    await expect(isHubAt(client(m), o)).rejects.toThrow(BudgetExhausted);
  });

  it("reads the predicted windows ahead after a sparse page, each once, with the same answer", async () => {
    const asOf = `${1_700_000_000 + 3 * 5_184_000 + 500}.000000000`;
    const after = (gt: number) =>
      `/api/v1/transactions?account.id=${CREATOR}&transactiontype=CRYPTOCREATEACCOUNT` +
      `&timestamp=lte:${asOf}&timestamp=gt:${gt}.000000000&limit=100&order=asc`;
    const w = (k: number) => 1_700_000_000 + k * 5_184_000;
    const m = new FakeMirror()
      .ok(scan(`gte:${CREATED}`, asOf), {
        transactions: [row(1700000100)],
        links: { next: after(w(1)) },
      })
      .ok(after(w(1)), { transactions: [], links: { next: after(w(2)) } })
      .ok(after(w(2)), { transactions: [row(w(2) + 50)], links: { next: after(w(3)) } })
      .ok(after(w(3)), { transactions: [], links: { next: null } });
    const o = { id: CREATOR, createdTimestamp: CREATED, asOf, hubMin: 3, cache: new HubCache() };
    // Cached like the hosted clients (10 minutes), so a page read ahead is not read again.
    const cached = new MirrorClient({
      baseUrl: BASE,
      maxRps: 20,
      fetch: m.fetch,
      sleep: m.sleep,
      now: m.now,
      ttl: () => 600_000,
    });
    expect(await isHubAt(cached, o)).toBe(false);
    // The first page, then windows 2 and 3 read ahead while the scan reads window 1: each page once.
    expect(m.calls[0]).toBe(scan(`gte:${CREATED}`, asOf));
    expect([...m.calls].sort()).toEqual(
      [scan(`gte:${CREATED}`, asOf), after(w(1)), after(w(2)), after(w(3))].sort(),
    );
    expect(await isHubAt(client(m), { ...o, hubMin: 2, cache: new HubCache() })).toBe(true);
  });
});

describe("predictedLinks", () => {
  it("moves the mirror's gt bound 60 days at a time, up to asOf", () => {
    const q = "/api/v1/transactions?account.id=0.0.9&transactiontype=CRYPTOCREATEACCOUNT";
    const link = `${q}&timestamp=lte:1830000886.598000000&timestamp=gt:1796793408.933393999&limit=100&order=asc`;
    const got = predictedLinks(link, "1830000886.598000000");
    expect(got).toHaveLength(6);
    expect(got[0]).toBe(link.replace("gt:1796793408.933393999", "gt:1801977408.933393999"));
    expect(got[5]).toBe(link.replace("gt:1796793408.933393999", "gt:1827897408.933393999"));
    expect(predictedLinks(link, "1830000886.598000000", 2)).toHaveLength(2);
  });

  it("predicts nothing for a link without a gt bound", () => {
    expect(predictedLinks("/api/v1/p2", "1830000886.598000000")).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { Budget, BudgetExhausted, MirrorClient } from "../src/client.ts";
import { HubCache, isHubAt } from "../src/hubs.ts";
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
});

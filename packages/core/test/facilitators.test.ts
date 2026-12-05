import { describe, expect, it } from "vitest";
import { FacilitatorEntry, facilitatorAccounts, facilitatorsAt } from "../src/facilitators.ts";
import { isoToConsensus } from "../src/time.ts";

// Made-up IDs: 0.0.7xxx facilitators.
const SINCE = isoToConsensus("2026-12-05T18:00:00Z");

describe("FacilitatorEntry", () => {
  it("keeps a plain account ID", () => {
    expect(FacilitatorEntry.parse("0.0.7001")).toBe("0.0.7001");
  });

  it("writes an ISO `since` as a consensus timestamp, and keeps a consensus one", () => {
    expect(FacilitatorEntry.parse("0.0.7002@2026-12-05T18:00:00Z")).toBe(`0.0.7002@${SINCE}`);
    expect(FacilitatorEntry.parse(`0.0.7002@${SINCE}`)).toBe(`0.0.7002@${SINCE}`);
  });

  it("refuses a bad account, an empty or unreadable `since`, and a second @", () => {
    for (const bad of ["7002", "0.0.7002@", "0.0.7002@tomorrow", "0.0.7002@1.0@2.0", "@" + SINCE]) {
      expect(FacilitatorEntry.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("facilitatorsAt", () => {
  const entries = ["0.0.7001", `0.0.7002@${SINCE}`];

  it("leaves out a facilitator added after the statement's asOf", () => {
    expect(facilitatorsAt(entries, "1796493599.999999999")).toEqual(["0.0.7001"]);
  });

  it("includes it from its `since` on, inclusive", () => {
    expect(facilitatorsAt(entries, SINCE)).toEqual(["0.0.7001", "0.0.7002"]);
    expect(facilitatorsAt(entries, "1796600000.000000000")).toEqual(["0.0.7001", "0.0.7002"]);
  });

  it("returns each account once, sorted, whatever the order and dates of its entries", () => {
    const list = [`0.0.7002@${SINCE}`, "0.0.7001", "0.0.7002", "0.0.7001"];
    expect(facilitatorsAt(list, "1.000000000")).toEqual(["0.0.7001", "0.0.7002"]);
  });

  it("reads an ISO `since` as written in .env, and throws on an unreadable entry", () => {
    expect(facilitatorsAt(["0.0.7002@2026-12-05T18:00:00Z"], SINCE)).toEqual(["0.0.7002"]);
    expect(() => facilitatorsAt(["0.0.7002@soon"], SINCE)).toThrow(/soon/);
  });

  it("is the plain list unchanged when no entry has a date", () => {
    expect(facilitatorsAt(["0.0.7002", "0.0.7001"], "1.000000000")).toEqual([
      "0.0.7001",
      "0.0.7002",
    ]);
  });
});

describe("facilitatorAccounts", () => {
  it("names every facilitator account, dated or not, once", () => {
    expect(facilitatorAccounts([`0.0.7002@${SINCE}`, "0.0.7001", "0.0.7002"])).toEqual([
      "0.0.7001",
      "0.0.7002",
    ]);
  });
});

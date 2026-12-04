import { describe, expect, it } from "vitest";
import { fundingLink, sharedKeyLink } from "../src/links.ts";
import type { Facts } from "../src/input.ts";
import { DAY, T0, emptyFacts, ts } from "./build.ts";

const SELLER = "0.0.5001";
const CREATOR = "0.0.5900";
const PAYER = "0.0.6001";
const OTHER = "0.0.6002";

describe("sharedKeyLink", () => {
  const withKeys = (keys: Facts["keys"], keyHolders: Facts["keyHolders"] = {}): Facts => ({
    ...emptyFacts(),
    keys,
    keyHolders,
  });

  it("links two accounts with the same public key", () => {
    expect(sharedKeyLink(PAYER, SELLER, withKeys({ [PAYER]: "k1", [SELLER]: "k1" }))).toEqual({
      signal: "sharedKey",
      path: [PAYER, "same public key as", SELLER],
      detail: "same public key",
    });
  });

  it("links through the key holders list when only one key is known", () => {
    const f = withKeys({ [SELLER]: "k1" }, { k1: [SELLER, PAYER] });
    expect(sharedKeyLink(PAYER, SELLER, f)?.signal).toBe("sharedKey");
  });

  it("never links hollow accounts (no key) or different keys", () => {
    expect(sharedKeyLink(PAYER, SELLER, withKeys({ [PAYER]: null, [SELLER]: null }))).toBeNull();
    expect(sharedKeyLink(PAYER, SELLER, withKeys({ [PAYER]: "k1", [SELLER]: "k2" }))).toBeNull();
  });
});

describe("fundingLink", () => {
  const sources = new Map([
    [SELLER, "the subject"],
    [CREATOR, "a creator of the subject"],
  ]);
  const paidAt = ts(T0 + 10 * DAY);
  const funded = (...events: [from: string, secs: number][]): Facts => ({
    ...emptyFacts(),
    fundingInto: { [PAYER]: events.map(([from, secs]) => ({ from, ts: ts(secs) })) },
  });

  it("links a payer funded by the subject 2 days before paying", () => {
    expect(fundingLink(PAYER, sources, paidAt, funded([SELLER, T0 + 8 * DAY]), 7)).toEqual({
      signal: "funding",
      path: [SELLER, "funded", PAYER],
      detail: "received value from the subject 2 days before this line (window 7 days)",
    });
  });

  it("links funding from a creator of the subject", () => {
    const link = fundingLink(PAYER, sources, paidAt, funded([CREATOR, T0 + 10 * DAY - 60]), 7);
    expect(link?.detail).toContain("a creator of the subject less than a day before");
  });

  it("does not link funding 9 days before (outside the window)", () => {
    expect(fundingLink(PAYER, sources, paidAt, funded([SELLER, T0 + DAY]), 7)).toBeNull();
  });

  it("does not link funding after the line, or from anyone else", () => {
    expect(fundingLink(PAYER, sources, paidAt, funded([SELLER, T0 + 11 * DAY]), 7)).toBeNull();
    expect(fundingLink(PAYER, sources, paidAt, funded([OTHER, T0 + 9 * DAY]), 7)).toBeNull();
  });

  it("takes the latest funding in the window as the evidence", () => {
    const f = funded([SELLER, T0 + 4 * DAY], [CREATOR, T0 + 9 * DAY]);
    expect(fundingLink(PAYER, sources, paidAt, f, 7)?.path[0]).toBe(CREATOR);
  });
});

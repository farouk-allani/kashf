import { describe, expect, it } from "vitest";
import type { Attest } from "@kashf/core";
import type { StoredAttest } from "../src/attestations.ts";
import { RETRY_WINDOW_MS, findPaidRetry } from "../src/retry.ts";

const PAYER = "0.0.5001";
const T = 1796420000; // seconds
const NOW_MS = T * 1000;
const FROM = "1796342400.000000000";
const TO = "1796385600.000000000"; // fixed, well before now − 30 s

function stored(seq: number, at: number, o: Partial<Attest> = {}): StoredAttest {
  return {
    sequence: seq,
    consensusTimestamp: `${at}.000000123`,
    message: {
      v: 1,
      t: "ATTEST",
      subject: PAYER,
      net: "testnet",
      from: FROM,
      to: TO,
      asOf: o.to ?? TO,
      method: "kashf-2",
      ext: {},
      rel: {},
      cost: {},
      customers: 0,
      payers: 0,
      hash: "a".repeat(64),
      payTx: `0.0.7162784@${at - 5}.000000001`,
      ...o,
    },
  };
}

const ask = { account: PAYER, from: FROM, to: TO, network: "testnet" as const };

describe("findPaidRetry", () => {
  it("finds an ATTEST for the same payer, account, period and network made in the last 10 minutes", () => {
    const a = stored(4, T - 60);
    expect(findPaidRetry([a], { ask, payer: PAYER, nowMs: NOW_MS })).toBe(a);
  });

  it("takes the newest when several match", () => {
    const older = stored(2, T - 300);
    const newer = stored(3, T - 30);
    expect(findPaidRetry([older, newer], { ask, payer: PAYER, nowMs: NOW_MS })).toBe(newer);
  });

  it("ignores an ATTEST older than 10 minutes", () => {
    const at = T - RETRY_WINDOW_MS / 1000 - 1;
    expect(findPaidRetry([stored(4, at)], { ask, payer: PAYER, nowMs: NOW_MS })).toBeUndefined();
    const edge = stored(5, T - RETRY_WINDOW_MS / 1000 + 1);
    expect(findPaidRetry([edge], { ask, payer: PAYER, nowMs: NOW_MS })).toBe(edge);
  });

  it.each([
    ["another subject", { subject: "0.0.5002" }],
    ["another network", { net: "mainnet" as const }],
    ["another start", { from: "1796342401.000000000" }],
    ["another end", { to: "1796385500.000000000" }],
    ["an ENS entity", { entity: "demo-entity.eth" }],
  ])("ignores an ATTEST for %s", (_label, o) => {
    expect(
      findPaidRetry([stored(4, T - 60, o)], { ask, payer: PAYER, nowMs: NOW_MS }),
    ).toBeUndefined();
  });

  it("never matches when the payer is not the account asked for", () => {
    const a = stored(4, T - 60);
    expect(findPaidRetry([a], { ask, payer: "0.0.6100", nowMs: NOW_MS })).toBeUndefined();
  });

  describe("an open-ended request (its `to` is later than now − 30 s)", () => {
    // The first call covered up to its own now − 30 s; the retry asks again with a later `to`.
    const openAsk = { ...ask, to: `${T}.000000000` };
    const coveredFirst = `${T - 90}.500000000`;

    it("matches the earlier statement, whose end Kashf pulled back", () => {
      const a = stored(4, T - 45, { to: coveredFirst });
      expect(findPaidRetry([a], { ask: openAsk, payer: PAYER, nowMs: NOW_MS })).toBe(a);
    });

    it("never matches an ATTEST that ends after the requested end", () => {
      const a = stored(4, T - 45, { to: `${T + 10}.000000000` });
      expect(findPaidRetry([a], { ask: openAsk, payer: PAYER, nowMs: NOW_MS })).toBeUndefined();
    });

    it("is not open-ended when `to` is already in the past: then only the exact end matches", () => {
      const a = stored(4, T - 45, { to: "1796385500.000000000" });
      expect(findPaidRetry([a], { ask, payer: PAYER, nowMs: NOW_MS })).toBeUndefined();
    });
  });
});

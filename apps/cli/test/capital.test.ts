import { describe, expect, it } from "vitest";
import { type CapitalFacts, checkCapital, creditsFrom } from "../src/capital.ts";

const OWNER = "0.0.70001";
const KASHF = "0.0.80001";
const USDC = "0.0.90001";

const base: CapitalFacts = {
  account: KASHF,
  creator: OWNER,
  owner: OWNER,
  evmAliasMatchesKey: true,
  credits: [{ from: OWNER, asset: "HBAR", amount: 200n * 100_000_000n, at: "1.0" }],
  capHbarTinybars: 200n * 100_000_000n,
  capUsdcUnits: 2_000_000n,
  usdcTokenId: USDC,
};

describe("checkCapital (ADR-007: KASHF is created and funded only by Farouk's wallet)", () => {
  it("accepts the owner's capital at the cap", () => {
    const r = checkCapital(base);
    expect(r.problems).toEqual([]);
    expect(r.hbarTinybars).toBe(20_000_000_000n);
  });

  it("refuses a creator that is not the owner wallet", () => {
    expect(checkCapital({ ...base, creator: "0.0.70002" }).problems.join()).toMatch(/creator/);
  });

  it("refuses capital above the HBAR or USDC cap", () => {
    const over = checkCapital({
      ...base,
      credits: [
        ...base.credits,
        { from: OWNER, asset: "HBAR", amount: 1n, at: "2.0" },
        { from: OWNER, asset: USDC, amount: 2_000_001n, at: "3.0" },
      ],
    });
    expect(over.problems.join()).toMatch(/HBAR above the cap/);
    expect(over.problems.join()).toMatch(/USDC above the cap/);
  });

  it("reports third-party dust as unsolicited, not capital (a bot sent 1 tinybar on mainnet)", () => {
    const dust = { from: "0.0.70003", asset: "HBAR", amount: 1n, at: "4.0" };
    const r = checkCapital({ ...base, credits: [...base.credits, dust] });
    expect(r.problems).toEqual([]);
    expect(r.unsolicited).toEqual([dust]);
    expect(r.hbarTinybars).toBe(20_000_000_000n);
  });

  it("stops on third-party HBAR above dust, or any third-party USDC", () => {
    const r = checkCapital({
      ...base,
      credits: [
        ...base.credits,
        { from: "0.0.70003", asset: "HBAR", amount: 100_001n, at: "4.0" },
        { from: "0.0.70004", asset: USDC, amount: 1n, at: "4.5" },
      ],
    });
    expect(r.problems.join()).toMatch(/more than dust/);
    expect(r.problems.join()).toMatch(/USDC at 4\.5 is not from the owner wallet/);
  });

  it("flags another token, and a missing EVM alias", () => {
    const r = checkCapital({
      ...base,
      evmAliasMatchesKey: false,
      credits: [...base.credits, { from: OWNER, asset: "0.0.90002", amount: 1n, at: "5.0" }],
    });
    expect(r.problems.join()).toMatch(/token 0\.0\.90002/);
    expect(r.problems.join()).toMatch(/EVM alias/);
  });
});

describe("creditsFrom (mirror transactions → credits into the account)", () => {
  it("reads HBAR and token credits, skipping fees, failures and the child creation record", () => {
    const credits = creditsFrom(KASHF, [
      {
        consensus_timestamp: "10.1",
        name: "CRYPTOCREATEACCOUNT",
        result: "SUCCESS",
        transfers: [{ account: OWNER, amount: -102 }],
      },
      {
        consensus_timestamp: "10.2",
        name: "CRYPTOTRANSFER",
        result: "SUCCESS",
        transfers: [
          { account: OWNER, amount: -205 },
          { account: KASHF, amount: 200 },
          { account: "0.0.98", amount: 5 },
        ],
      },
      {
        consensus_timestamp: "11.0",
        name: "CRYPTOTRANSFER",
        result: "SUCCESS",
        token_transfers: [
          { token_id: USDC, account: OWNER, amount: -2 },
          { token_id: USDC, account: KASHF, amount: 2 },
        ],
      },
      {
        consensus_timestamp: "12.0",
        name: "CRYPTOTRANSFER",
        result: "INSUFFICIENT_PAYER_BALANCE",
        transfers: [{ account: KASHF, amount: 999 }],
      },
    ]);
    expect(credits).toEqual([
      { from: OWNER, asset: "HBAR", amount: 200n, at: "10.2" },
      { from: OWNER, asset: USDC, amount: 2n, at: "11.0" },
    ]);
  });
});

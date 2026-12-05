import { describe, expect, it } from "vitest";
import {
  offerRefusal,
  pickOffer,
  type Envelope,
  type EnvelopeFacts,
  type Offer,
} from "../src/envelope.ts";

// The ADR-007 caps in smallest units: 0.05 USDC per call, 2 USDC a day, 10 HBAR floor, 0.50 USDC note floor.
const ENV: Envelope = {
  network: "hedera:testnet",
  usdcTokenId: "0.0.8001",
  allowlist: ["0.0.6200"],
  maxPrice: "50000",
  maxPerDay: "2000000",
  minBalanceTinybar: "1000000000",
  noteMinBalance: "500000",
};
const FACTS: EnvelopeFacts = { spentToday: "0", hbarTinybar: "5000000000", usdc: "3000000" };
const OFFER: Offer = {
  network: "hedera:testnet",
  asset: "0.0.8001",
  amount: "3000",
  payTo: "0.0.6200",
};

describe("offerRefusal (ADR-007 envelope)", () => {
  it("allows a 0.003 USDC note from the allowlisted supplier", () => {
    expect(offerRefusal(OFFER, ENV, FACTS)).toBeUndefined();
  });

  it.each([
    ["another network", { ...OFFER, network: "hedera:mainnet" }, FACTS, /network/],
    ["HBAR", { ...OFFER, asset: "0.0.0" }, FACTS, /USDC only/],
    ["an account off the allowlist", { ...OFFER, payTo: "0.0.6300" }, FACTS, /allowlist/],
    ["a zero amount", { ...OFFER, amount: "0" }, FACTS, /amount/],
    ["more than 0.05 USDC", { ...OFFER, amount: "50001" }, FACTS, /MAX_INPUT_PRICE_USDC/],
    ["a day already at 2 USDC", OFFER, { ...FACTS, spentToday: "1998000" }, /PER_DAY/],
    ["HBAR under the floor", OFFER, { ...FACTS, hbarTinybar: "999999999" }, /MIN_BALANCE_HBAR/],
    ["USDC going under the note floor", OFFER, { ...FACTS, usdc: "502999" }, /NOTE_MIN_BALANCE/],
  ])("refuses %s", (_label, offer, facts, why) => {
    expect(offerRefusal(offer, ENV, facts)).toMatch(why);
  });

  it("allows the purchase that reaches the daily cap exactly, not one more", () => {
    expect(offerRefusal(OFFER, ENV, { ...FACTS, spentToday: "1997000" })).toBeUndefined();
    expect(offerRefusal(OFFER, ENV, { ...FACTS, spentToday: "1997001" })).toMatch(/PER_DAY/);
  });

  it("picks the USDC offer on Kashf's network out of a 402's list", () => {
    const hbar = { ...OFFER, asset: "0.0.0", amount: "6679036" };
    const mainnet = { ...OFFER, network: "hedera:mainnet", asset: "0.0.9001" };
    expect(pickOffer([mainnet, hbar, OFFER], ENV, FACTS)).toEqual(OFFER);
    expect(pickOffer([mainnet, hbar], ENV, FACTS)).toBeUndefined();
  });
});

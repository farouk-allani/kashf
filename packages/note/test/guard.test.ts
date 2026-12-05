import { describe, expect, it } from "vitest";
import { bannedWordsIn } from "../lexicon.ts";
import { guardNote, MAX_NOTE_WORDS, numbersIn } from "../src/guard.ts";

const FACTS = [
  "Period: 2026-12-03 to 2026-12-06 (Hedera testnet).",
  "External revenue: 0.64 USDC from 2 distinct customers.",
  "Related-party receipts: 0.50 USDC from 1 linked payer (lineage 1).",
  "Costs: 2.3557 HBAR. Lines: 1,024.",
].join("\n");

describe("numbersIn", () => {
  it("reads numbers in one canonical form", () => {
    expect(numbersIn("0.10 USDC, 1,024 lines, day 03, 2 customers")).toEqual([
      "0.1",
      "1024",
      "3",
      "2",
    ]);
  });
  it("splits a date but keeps an account-shaped run whole", () => {
    expect(numbersIn("2026-12-03")).toEqual(["2026", "12", "3"]);
    expect(numbersIn("paid 0.0.4242")).toEqual(["0.0.4242"]);
  });
});

describe("guardNote (number guard, ADR-014)", () => {
  it("accepts a note whose every number is in the facts, in any written form", () => {
    const r = guardNote(
      "From December 3 to 6, 2026 the agent earned 0.640 USDC from 2 customers; 0.5 USDC came from 1 linked payer.",
      FACTS,
    );
    expect(r.ok).toBe(true);
  });

  it("rejects an invented number", () => {
    expect(guardNote("External revenue grew 40% to 0.64 USDC.", FACTS)).toEqual({
      ok: false,
      reason: "number not in the statement: 40",
    });
    expect(guardNote("Revenue was 0.65 USDC.", FACTS)).toMatchObject({ ok: false });
  });

  it("rejects a note that names an account, even one in the facts", () => {
    expect(guardNote("Most revenue came from 0.0.4242.", `${FACTS} 0.0.4242`)).toEqual({
      ok: false,
      reason: "names an account",
    });
    expect(guardNote("Paid by 0xabcdef1234.", FACTS)).toMatchObject({ ok: false });
  });

  it(`rejects more than ${MAX_NOTE_WORDS} words and an empty note`, () => {
    expect(guardNote("revenue ".repeat(MAX_NOTE_WORDS + 1), FACTS)).toMatchObject({ ok: false });
    expect(guardNote("revenue ".repeat(MAX_NOTE_WORDS), FACTS)).toMatchObject({ ok: true });
    expect(guardNote("   ", FACTS)).toEqual({ ok: false, reason: "empty note" });
  });

  it("rejects ADR-004's words, checked with the repo's own list", () => {
    const r = guardNote("The 2 customers have a good reputation.", FACTS);
    expect(r).toEqual({ ok: false, reason: 'ADR-004 word "reputation"' });
    expect(bannedWordsIn("The 2 customers have a good reputation.")).not.toEqual([]);
  });
});

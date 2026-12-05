import { describe, expect, it } from "vitest";
import { bannedWordsIn } from "../lexicon.ts";
import { noteMessages, statementFacts, SYSTEM_PROMPT } from "../src/prompt.ts";
import { sampleStatement } from "../../core/test/sample.ts";

const USDC = "0.0.8001";

describe("statementFacts", () => {
  const s = sampleStatement();
  const facts = statementFacts(s, USDC);

  it("states the totals and counts from the statement", () => {
    expect(facts).toContain("Hedera testnet");
    expect(facts).toContain(`Distinct customers: ${s.customers.length}.`);
    expect(facts).toContain("External revenue (sales from accounts with no link found): 0.1 USDC.");
    expect(facts).toContain("No link found within 3 hops is not proof of independence.");
  });

  it("never sends an account ID, a transaction or the entity's name to the supplier", () => {
    const ids = [s.subject, ...s.lines.flatMap((l) => [l.tx, l.counterparty ?? ""])].filter(
      Boolean,
    );
    for (const id of ids) expect(facts).not.toContain(id);
    expect(facts).not.toMatch(/\d+\.\d+\.\d+/);
    const entity = statementFacts({ ...s, entity: "someone.example" }, USDC);
    expect(entity).not.toContain("someone.example");
    expect(entity).toContain("accounts the entity declares");
  });

  it("is the same for the same statement (no clock, no randomness)", () => {
    expect(statementFacts(sampleStatement(), USDC)).toBe(facts);
  });
});

describe("prompt", () => {
  it("uses none of ADR-004's words and asks for fewer words than the guard allows", () => {
    const all = noteMessages(statementFacts(sampleStatement(), USDC))
      .map((m) => m.content)
      .join("\n");
    expect(bannedWordsIn(all)).toEqual([]);
    expect(SYSTEM_PROMPT).toContain("at most 60 words");
  });
});

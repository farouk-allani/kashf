import type { Line, Statement } from "@kashf/core";
import { describe, expect, it } from "vitest";
import { partiesOf, scrubText } from "../src/lib/parties.ts";

// Placeholder IDs; not real accounts.
const SUBJECT = "0.0.100";
const KASHF = "0.0.200";
const FAC = "0.0.300";

function line(cp: string | null, column: Line["column"], path: string[] = []): Line {
  return {
    tx: `0.0.1-${1 + Math.floor(Math.random() * 1e6)}-0`,
    ts: "1800000000.000000000",
    dir: "in",
    counterparty: cp,
    asset: "HBAR",
    amount: "1",
    kind: cp ? "sale" : "fee",
    column,
    evidence: path.length ? [{ signal: "lineage", path, detail: "" }] : [],
  };
}

function statement(lines: Line[], subject = SUBJECT): Statement {
  return {
    v: 1,
    method: "kashf-1",
    subject,
    network: "testnet",
    perimeter: [{ account: subject, source: "subject" }],
    period: { from: "1", to: "2" },
    asOf: "2",
    params: { hops: 3, hubMin: 10, fundingWindowDays: 7, facilitators: [] },
    lines,
    customers: [],
    totals: {},
    limits: ["x"],
  } as unknown as Statement;
}

describe("partiesOf", () => {
  it("names the subject, Kashf, roles and letters, never a third-party ID", () => {
    const s = statement([
      line("0.0.501", "owner"),
      line("0.0.777", "related", ["0.0.777", "created by", "0.0.888", "created", SUBJECT]),
      line("0.0.999", "external"),
      line(KASHF, "cost"),
      line(FAC, "cost"),
      line(null, "cost"),
    ]);
    const p = partiesOf(s, { kashfAccount: KASHF, facilitators: [FAC] });
    expect(p.label(SUBJECT)).toBe("this account");
    expect(p.label(KASHF)).toBe("Kashf");
    expect(p.label(FAC)).toBe("x402 facilitator");
    expect(p.label("0.0.501")).toBe("creator");
    expect(p.label("0.0.777")).toBe("Counterparty A");
    expect(p.label("0.0.999")).toBe("Counterparty B");
    expect(p.path(["0.0.777", "created by", "0.0.888", "created", SUBJECT])).toEqual([
      "Counterparty A",
      "created by",
      "Counterparty C",
      "created",
      "this account",
    ]);
    expect(scrubText("shares a key with 0.0.888 and 0.0.12345", p)).toBe(
      "shares a key with Counterparty C and Counterparty D",
    );
  });

  it("names a dated facilitator entry by its account (ADR-029)", () => {
    const s = statement([line(FAC, "cost")]);
    const p = partiesOf(s, { kashfAccount: KASHF, facilitators: [`${FAC}@1796493600.000000000`] });
    expect(p.label(FAC)).toBe("x402 facilitator");
  });

  it("calls the subject Kashf on Kashf's own books", () => {
    const p = partiesOf(statement([], KASHF), { kashfAccount: KASHF, facilitators: [] });
    expect(p.label(KASHF)).toBe("Kashf");
  });

  it("keeps letters going past Z", () => {
    const s = statement(Array.from({ length: 28 }, (_, i) => line(`0.0.${1000 + i}`, "external")));
    const p = partiesOf(s, { kashfAccount: KASHF, facilitators: [] });
    expect(p.label("0.0.1025")).toBe("Counterparty Z");
    expect(p.label("0.0.1026")).toBe("Counterparty AA");
  });
});

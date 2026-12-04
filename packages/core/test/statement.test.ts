import { describe, expect, it } from "vitest";
import { compareTimestamps } from "../src/ids.ts";
import { Column, MAX_ENTITY_CHARS, Statement, statementHash } from "../src/statement.ts";
import { sampleStatement } from "./sample.ts";

const issues = (value: unknown) => {
  const result = Statement.safeParse(value);
  return result.success ? [] : result.error.issues.map((i) => i.message);
};

describe("Statement schema", () => {
  it("accepts the sample", () => {
    expect(issues(sampleStatement())).toEqual([]);
  });

  it("round-trips through JSON with the same value and the same hash", () => {
    const s = sampleStatement();
    const back = Statement.parse(JSON.parse(JSON.stringify(s)));
    expect(back).toEqual(s);
    expect(statementHash(back)).toBe(statementHash(s));
    expect(statementHash(s)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("hashes the same whatever the key order of the JSON it came from", () => {
    const s = sampleStatement();
    const reversed = JSON.parse(
      JSON.stringify(s, (_k, v: unknown) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).reverse())
          : v,
      ),
    ) as unknown;
    expect(statementHash(Statement.parse(reversed))).toBe(statementHash(s));
  });

  it("changes the hash when one amount changes by one unit", () => {
    const s = sampleStatement();
    const t = sampleStatement();
    t.lines[0]!.amount = "100001";
    expect(statementHash(t)).not.toBe(statementHash(s));
  });

  it("has the six columns, including other (ADR-020)", () => {
    expect(Column.options).toEqual(["external", "related", "internal", "owner", "other", "cost"]);
  });

  it("refuses an unknown field (it would change the hash, not the meaning)", () => {
    expect(issues({ ...sampleStatement(), score: 1 })).not.toEqual([]);
  });

  it("refuses an unknown column", () => {
    const s = sampleStatement() as unknown as { lines: { column: string }[] };
    s.lines[0]!.column = "suspicious";
    expect(issues(s)).not.toEqual([]);
  });

  it("refuses a negative line amount and a decimal amount", () => {
    const s = sampleStatement();
    s.lines[0]!.amount = "-1";
    expect(issues(s)).not.toEqual([]);
    s.lines[0]!.amount = "0.1";
    expect(issues(s)).not.toEqual([]);
  });

  it("refuses lines out of canonical order", () => {
    const s = sampleStatement();
    s.lines.reverse();
    expect(issues(s)).toContain("lines must be in canonical order, without duplicates");
  });

  it("refuses a fee line with a counterparty, and a sale without one", () => {
    const s = sampleStatement();
    s.lines[2]!.counterparty = "0.0.6009";
    expect(issues(s)).toContain("a fee line has no counterparty, and every other line has one");
    const t = sampleStatement();
    t.lines[0]!.counterparty = null;
    expect(issues(t)).toContain("a fee line has no counterparty, and every other line has one");
  });

  it("refuses a statement whose subject is not in its perimeter", () => {
    const s = sampleStatement();
    s.perimeter = [{ account: "0.0.5002", source: "ensip28" }];
    expect(issues(s)).toContain("the subject must be in its own perimeter");
  });

  it("refuses a period that ends before it starts, and asOf after the end", () => {
    const s = sampleStatement();
    s.period = { from: s.period.to, to: s.period.from };
    expect(issues(s)).toContain("period.from is after period.to");
    expect(issues(s)).toContain("asOf is after the end of the period");
  });

  it("refuses a statement without the no-link limit", () => {
    const s = sampleStatement();
    s.limits = ["something else"];
    expect(issues(s)).toContain("limits must include the no-link limit");
  });

  it(`caps the entity name at ${MAX_ENTITY_CHARS} characters (ADR-019)`, () => {
    const ok = { ...sampleStatement(), entity: `${"a".repeat(MAX_ENTITY_CHARS - 4)}.eth` };
    expect(issues(ok)).toEqual([]);
    const long = { ...sampleStatement(), entity: `${"a".repeat(MAX_ENTITY_CHARS - 3)}.eth` };
    expect(issues(long).join()).toMatch(/capped at 128/);
  });

  it("accepts a partial statement with its skipped list", () => {
    const s = {
      ...sampleStatement(),
      partial: { reason: "request budget reached", skipped: ["funding scan for 1 payer"] },
    };
    expect(issues(s)).toEqual([]);
  });
});

describe("compareTimestamps", () => {
  it("orders numerically, not as text", () => {
    expect(compareTimestamps("9.000000000", "10.000000000")).toBe(-1);
    expect(compareTimestamps("10.000000001", "10.000000000")).toBe(1);
    expect(compareTimestamps("10.000000000", "10.000000000")).toBe(0);
  });
});

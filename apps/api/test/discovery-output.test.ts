import { statementHash } from "@kashf/books";
import { StatementResponse, canonicalJSON } from "@kashf/core";
import { describe, expect, it } from "vitest";
import example from "../fixtures/discovery-output.json" with { type: "json" };
import { findBannedWords } from "../../../test/helpers/guards.ts";

// The sample reply a marketplace shows next to POST /v1/statement (Bazaar output example, T2.15).
describe("the discovery output example", () => {
  it("is a StatementResponse as the route sends it", () => {
    expect(() => StatementResponse.parse(example)).not.toThrow();
  });

  it("carries the hash of its own statement, also in its ATTEST", () => {
    const r = StatementResponse.parse(example);
    expect(r.hash).toBe(statementHash(r.statement));
    expect(r.attest?.hash).toBe(r.hash);
  });

  it("puts payments in columns: an external sale, a related receipt and a cost", () => {
    const r = StatementResponse.parse(example);
    expect(new Set(r.statement.lines.map((l) => l.column))).toEqual(
      new Set(["external", "related", "cost"]),
    );
  });

  it("names only made-up 0.0.9xxx accounts (ADR-005)", () => {
    const ids = canonicalJSON(example).match(/\b\d+\.\d+\.\d+\b/g) ?? [];
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !/^0\.0\.9\d{3}$/.test(id))).toEqual([]);
  });

  it("uses none of the banned words (ADR-004)", () => {
    expect(findBannedWords(canonicalJSON(example))).toEqual([]);
  });
});

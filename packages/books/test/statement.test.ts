import { Statement } from "@kashf/core";
import { describe, expect, it } from "vitest";
import { buildStatement, statementHash } from "../src/index.ts";
import { ROUND_TRIP_LIMIT } from "../src/totals.ts";
import type { Facts, StatementInput } from "../src/input.ts";
import {
  DAY,
  FACILITATOR,
  SUBJECT,
  T0,
  TREASURY,
  USDC,
  input,
  sale,
  send,
  ts,
  tx,
} from "./build.ts";

const OWNER = "0.0.5900";
const A = "0.0.6001";
const B = "0.0.6002";
const C = "0.0.6003";

/** A month with every kind of line: sales, a related sale, capital, dust, a cost and a fee. */
function month(): StatementInput {
  const facts: Facts = {
    creators: { [SUBJECT]: OWNER, [B]: SUBJECT, [A]: null, [C]: null },
    hubs: {},
    keys: { [A]: "ka", [B]: "kb", [SUBJECT]: "ks" },
    keyHolders: {},
    fundingInto: {},
  };
  return input({
    facts,
    transactions: [
      send(OWNER, SUBJECT, 20_000_000_000, T0 + 1 * DAY),
      sale(A, SUBJECT, 10_000, T0 + 2 * DAY),
      sale(B, SUBJECT, 10_000, T0 + 3 * DAY),
      sale(A, SUBJECT, 5_000, T0 + 4 * DAY),
      send(C, SUBJECT, 1, T0 + 5 * DAY),
      send(SUBJECT, "0.0.6500", 2_000_000, T0 + 6 * DAY),
    ],
  });
}

/** The same facts in another order: transactions reversed, object keys reversed. */
function shuffled(i: StatementInput): StatementInput {
  const rev = <T>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).reverse());
  return {
    ...i,
    transactions: [...i.transactions].reverse(),
    perimeter: [...i.perimeter].reverse(),
    params: { ...i.params, facilitatorFeePayers: [...i.params.facilitatorFeePayers].reverse() },
    facts: {
      creators: rev(i.facts.creators),
      hubs: rev(i.facts.hubs),
      keys: rev(i.facts.keys),
      keyHolders: rev(i.facts.keyHolders),
      fundingInto: rev(i.facts.fundingInto),
    },
  };
}

describe("buildStatement", () => {
  it("returns a statement the schema accepts", () => {
    const s = buildStatement(month());
    expect(Statement.safeParse(s).success).toBe(true);
    expect(s.lines.map((l) => [l.kind, l.column])).toEqual([
      ["transfer", "owner"],
      ["sale", "external"],
      ["sale", "related"],
      ["sale", "external"],
      ["transfer", "other"],
      ["fee", "cost"],
      ["transfer", "cost"],
    ]);
    expect(s.customers).toEqual([{ id: A, payers: [A], payments: 2 }]);
    expect(s.totals[USDC]).toMatchObject({ external: "15000", related: "10000", net: "15000" });
    expect(s.totals.HBAR).toMatchObject({
      ownerIn: "20000000000",
      other: "1",
      costs: "2100000",
      net: "-2100000",
    });
  });

  it("gives the same hash for the same input, twice", () => {
    expect(statementHash(buildStatement(month()))).toBe(statementHash(buildStatement(month())));
  });

  it("gives the same hash when the input arrives in another order", () => {
    expect(statementHash(buildStatement(shuffled(month())))).toBe(
      statementHash(buildStatement(month())),
    );
  });

  it("gives a different hash when a fact changes", () => {
    const changed = month();
    changed.facts.creators[A] = SUBJECT;
    expect(statementHash(buildStatement(changed))).not.toBe(statementHash(buildStatement(month())));
  });

  it("does not change its input", () => {
    const i = month();
    const before = JSON.stringify(i);
    buildStatement(i);
    expect(JSON.stringify(i)).toBe(before);
  });

  it("records the method parameters, with facilitators sorted", () => {
    const i = input({
      params: {
        hops: 3,
        hubMin: 25,
        fundingWindowDays: 7,
        facilitatorFeePayers: ["0.0.7002", FACILITATOR, FACILITATOR],
      },
    });
    expect(buildStatement(i).params).toEqual({
      hops: 3,
      hubMin: 25,
      fundingWindowDays: 7,
      facilitators: [FACILITATOR, "0.0.7002"],
    });
  });

  it("always puts the subject in its perimeter, sorted, without duplicates", () => {
    const i = input({
      perimeter: [
        { account: TREASURY, source: "ensip28" },
        { account: TREASURY, source: "ensip28" },
      ],
    });
    expect(buildStatement(i).perimeter).toEqual([
      { account: SUBJECT, source: "subject" },
      { account: TREASURY, source: "ensip28" },
    ]);
  });

  it("merges a payment split across two declared accounts into one line", () => {
    const split = tx({
      payer: FACILITATOR,
      at: T0 + DAY,
      tokens: [
        [USDC, A, -100],
        [USDC, SUBJECT, 60],
        [USDC, TREASURY, 40],
      ],
    });
    const s = buildStatement(
      input({ perimeter: [{ account: TREASURY, source: "ensip28" }], transactions: [split] }),
    );
    expect(s.lines.map((l) => [l.counterparty, l.amount])).toEqual([[A, "100"]]);
    expect(s.totals[USDC]?.external).toBe("100");
  });

  it("carries the entity name and a partial read into the statement", () => {
    const s = buildStatement(
      input({ entity: "demo entity", partial: { reason: "request budget reached", skipped: [A] } }),
    );
    expect(s.entity).toBe("demo entity");
    expect(s.partial).toEqual({ reason: "request budget reached", skipped: [A] });
    expect(s.limits.some((l) => l.startsWith("partial: request budget reached"))).toBe(true);
  });

  it("refuses an asOf after the end of the period", () => {
    expect(() => buildStatement(input({ asOf: ts(T0 + 40 * DAY, 0) }))).toThrow(/asOf/);
  });

  describe("method (ADR-027)", () => {
    // A swap: A buys from the subject, the subject buys from A three days later.
    const swap = () =>
      input({
        transactions: [
          sale(A, SUBJECT, 10_000, T0 + 2 * DAY),
          sale(SUBJECT, A, 10_000, T0 + 5 * DAY),
        ],
      });

    it("builds kashf-2 by default: the round trip puts the sale in related", () => {
      const s = buildStatement(swap());
      expect(s.method).toBe("kashf-2");
      expect(s.lines.find((l) => l.dir === "in")?.column).toBe("related");
      expect(s.limits).toContain(ROUND_TRIP_LIMIT);
    });

    it("rebuilds kashf-1 without the round trip, as statements were published before it", () => {
      const s = buildStatement({ ...swap(), method: "kashf-1" });
      expect(s.method).toBe("kashf-1");
      expect(s.lines.find((l) => l.dir === "in")?.column).toBe("external");
      expect(s.limits).not.toContain(ROUND_TRIP_LIMIT);
    });

    it("gives each method its own hash, even with no round trip in the facts", () => {
      const quiet = input({ transactions: [sale(A, SUBJECT, 10_000, T0 + 2 * DAY)] });
      const one = statementHash(buildStatement({ ...quiet, method: "kashf-1" }));
      expect(statementHash(buildStatement(quiet))).not.toBe(one);
      expect(statementHash(buildStatement({ ...quiet, method: "kashf-1" }))).toBe(one);
    });
  });
});

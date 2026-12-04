import { describe, expect, it } from "vitest";
import type { ClassifiedLine } from "../src/columns.ts";
import { distinctCustomers } from "../src/customers.ts";
import type { Facts } from "../src/input.ts";
import { DAY, SUBJECT, T0, USDC, emptyFacts, ts } from "./build.ts";

const A = "0.0.6001";
const B = "0.0.6002";
const C = "0.0.6003";
const X = "0.0.6100";
const HUB = "0.0.6900";
const params = { hops: 3, fundingWindowDays: 7 };

let n = 0;
function paid(
  payer: string,
  at = T0 + 10 * DAY,
  column: ClassifiedLine["column"] = "external",
): ClassifiedLine {
  n += 1;
  return {
    tx: `${payer}-${T0}-${String(n).padStart(9, "0")}`,
    ts: ts(at, n),
    dir: "in",
    account: SUBJECT,
    counterparty: payer,
    asset: USDC,
    amount: 10_000n,
    kind: "sale",
    column,
    evidence: [],
  };
}

const customers = (lines: ClassifiedLine[], facts: Facts = emptyFacts()) =>
  distinctCustomers(lines, facts, params);

describe("distinctCustomers", () => {
  it("counts 27 payments from one payer as 1 customer with 27 payments", () => {
    const lines = Array.from({ length: 27 }, () => paid(A));
    expect(customers(lines)).toEqual([{ id: A, payers: [A], payments: 27 }]);
  });

  it("counts two payers created by the same non-hub account as 1 customer", () => {
    const f = { ...emptyFacts(), creators: { [A]: X, [B]: X } };
    expect(customers([paid(B), paid(A)], f)).toEqual([{ id: A, payers: [A, B], payments: 2 }]);
  });

  it("keeps two payers who share only a hub creator apart", () => {
    const f = { ...emptyFacts(), creators: { [A]: HUB, [B]: HUB }, hubs: { [HUB]: true } };
    expect(customers([paid(A), paid(B)], f).map((c) => c.id)).toEqual([A, B]);
  });

  it("joins payers with the same key, and chains joins transitively", () => {
    const f: Facts = {
      ...emptyFacts(),
      keys: { [A]: "k1", [B]: "k1" },
      creators: { [C]: B },
    };
    expect(customers([paid(C), paid(A), paid(B)], f)).toEqual([
      { id: A, payers: [A, B, C], payments: 3 },
    ]);
  });

  it("joins a payer funded by another payer within the window before paying", () => {
    const f: Facts = {
      ...emptyFacts(),
      fundingInto: { [B]: [{ from: A, ts: ts(T0 + 8 * DAY) }] },
    };
    expect(customers([paid(A), paid(B, T0 + 10 * DAY)], f)).toHaveLength(1);
    expect(customers([paid(A), paid(B, T0 + 20 * DAY)], f)).toHaveLength(2);
  });

  it("counts only external sales", () => {
    expect(customers([paid(A, T0, "related"), paid(B, T0, "other")])).toEqual([]);
  });
});

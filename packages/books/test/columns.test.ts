import { describe, expect, it } from "vitest";
import { classifyLines, fundingSources, type Perimeter } from "../src/columns.ts";
import type { Facts } from "../src/input.ts";
import type { RawLine } from "../src/lines.ts";
import { DAY, SUBJECT, T0, TREASURY, USDC, emptyFacts, ts } from "./build.ts";

const OWNER = "0.0.5900";
const PAYER = "0.0.6001";
const SUPPLIER = "0.0.6500";
const HUB = "0.0.6900";

const solo: Perimeter = { subject: SUBJECT, accounts: [SUBJECT] };
const params = { hops: 3, fundingWindowDays: 7 };

function line(over: Partial<RawLine>): RawLine {
  return {
    tx: `${PAYER}-${T0}-000000000`,
    ts: ts(T0 + 10 * DAY),
    dir: "in",
    account: SUBJECT,
    counterparty: PAYER,
    asset: USDC,
    amount: 10_000n,
    kind: "sale",
    ...over,
  };
}

const columnOf = (l: RawLine, facts: Facts = emptyFacts(), p: Perimeter = solo) =>
  classifyLines([l], p, facts, params)[0];

describe("classifyLines", () => {
  it("puts an unlinked sale in external (revenue)", () => {
    expect(columnOf(line({}))).toMatchObject({ column: "external", evidence: [] });
  });

  it("puts an unlinked plain transfer in other, never revenue (ADR-020)", () => {
    const dust = line({ kind: "transfer", asset: "HBAR", amount: 1n });
    expect(columnOf(dust)?.column).toBe("other");
  });

  it("puts a sale from a buyer created by the subject in related, with lineage evidence", () => {
    const out = columnOf(line({}), { ...emptyFacts(), creators: { [PAYER]: SUBJECT } });
    expect(out?.column).toBe("related");
    expect(out?.evidence.map((e) => e.signal)).toEqual(["lineage"]);
  });

  it("puts a sale from a sibling account in related", () => {
    const f = { ...emptyFacts(), creators: { [PAYER]: OWNER, [SUBJECT]: OWNER } };
    expect(columnOf(line({}), f)?.column).toBe("related");
  });

  it("keeps a sale external when buyer and seller meet only at a hub", () => {
    const f = {
      ...emptyFacts(),
      creators: { [PAYER]: HUB, [SUBJECT]: HUB },
      hubs: { [HUB]: true },
    };
    expect(columnOf(line({}), f)?.column).toBe("external");
  });

  it("lists every signal that applies", () => {
    const f: Facts = {
      ...emptyFacts(),
      creators: { [PAYER]: SUBJECT },
      keys: { [PAYER]: "k1", [SUBJECT]: "k1" },
      fundingInto: { [PAYER]: [{ from: SUBJECT, ts: ts(T0 + 9 * DAY) }] },
    };
    expect(columnOf(line({}), f)?.evidence.map((e) => e.signal)).toEqual([
      "lineage",
      "sharedKey",
      "funding",
    ]);
  });

  it("puts a transfer in from the subject's creator in owner (capital), not revenue", () => {
    const f = { ...emptyFacts(), creators: { [SUBJECT]: OWNER } };
    const capital = line({ counterparty: OWNER, kind: "transfer", asset: "HBAR" });
    expect(columnOf(capital, f)?.column).toBe("owner");
  });

  it("puts a sale paid by the subject's creator in related (a sale is not capital)", () => {
    const f = { ...emptyFacts(), creators: { [SUBJECT]: OWNER } };
    expect(columnOf(line({ counterparty: OWNER }), f)?.column).toBe("related");
  });

  it("puts a transfer out to the subject's creator in owner (drawings)", () => {
    const f = { ...emptyFacts(), creators: { [SUBJECT]: OWNER } };
    const drawing = line({ dir: "out", counterparty: OWNER, kind: "transfer", asset: "HBAR" });
    expect(columnOf(drawing, f)?.column).toBe("owner");
  });

  it("puts other money out and every fee in cost", () => {
    expect(columnOf(line({ dir: "out", counterparty: SUPPLIER }))?.column).toBe("cost");
    const fee = line({ dir: "out", counterparty: null, kind: "fee", asset: "HBAR" });
    expect(columnOf(fee)).toMatchObject({ column: "cost", evidence: [] });
  });

  it("eliminates lines between declared accounts as internal", () => {
    const entity: Perimeter = { subject: SUBJECT, accounts: [SUBJECT, TREASURY] };
    const move = line({ counterparty: TREASURY, kind: "transfer" });
    expect(columnOf(move, emptyFacts(), entity)).toMatchObject({
      column: "internal",
      evidence: [],
    });
  });

  it("links funding from a declared account's creator", () => {
    const entity: Perimeter = { subject: SUBJECT, accounts: [SUBJECT, TREASURY] };
    const f: Facts = {
      ...emptyFacts(),
      creators: { [TREASURY]: OWNER },
      fundingInto: { [PAYER]: [{ from: OWNER, ts: ts(T0 + 9 * DAY) }] },
    };
    expect(fundingSources(entity, f, 3).get(OWNER)).toBe("a creator of a declared account");
    expect(columnOf(line({}), f, entity)?.column).toBe("related");
  });
});

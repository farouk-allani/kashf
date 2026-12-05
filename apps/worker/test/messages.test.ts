import { describe, expect, it } from "vitest";
import { Daily, Entry, encodeMessage, type Statement } from "@kashf/core";
import { sampleStatement } from "../../../packages/core/test/sample.ts";
import { dailyFor, entryFor, keyOfLine, lineKey } from "../src/messages.ts";

const USDC = "0.0.8001";
const HASH = "b".repeat(64);

/** The sample statement, narrowed to one UTC day (2026-12-03). */
function oneDay(): Statement {
  const s = sampleStatement();
  return {
    ...s,
    period: { from: "1796256000.000000000", to: "1796342399.999999999" },
    asOf: "1796342399.999999999",
  };
}

describe("entryFor", () => {
  it("copies a line into a valid ENTRY", () => {
    const s = sampleStatement();
    const fee = s.lines[2];
    if (!fee) throw new Error("sample has no fee line");
    const e = entryFor(fee);
    expect(Entry.parse(e)).toEqual({
      v: 1,
      t: "ENTRY",
      tx: fee.tx,
      ts: fee.ts,
      dir: "out",
      cp: null,
      asset: "HBAR",
      amount: "8000",
      kind: "fee",
      column: "cost",
    });
    expect(() => encodeMessage(e)).not.toThrow();
  });

  it("gives a line and its ENTRY the same key, unique per line", () => {
    const s = sampleStatement();
    const keys = s.lines.map(keyOfLine);
    expect(new Set(keys).size).toBe(s.lines.length);
    s.lines.forEach((l) => expect(lineKey(entryFor(l))).toBe(keyOfLine(l)));
  });

  it("keeps a fee line and a transfer line of one transaction apart", () => {
    const base = { tx: "0.0.5001-1796330000-000000001", asset: "HBAR" };
    expect(lineKey({ ...base, kind: "fee", cp: null, dir: "out" })).not.toBe(
      lineKey({ ...base, kind: "transfer", cp: "0.0.6001", dir: "out" }),
    );
  });
});

describe("dailyFor", () => {
  it("copies the day's totals, customers and hash", () => {
    const d = dailyFor(oneDay(), HASH, USDC);
    expect(Daily.parse(d)).toEqual({
      v: 1,
      t: "DAILY",
      day: "2026-12-03",
      totals: {
        HBAR: { ext: "0", rel: "50000000", own: "0", oth: "1", cost: "8000", net: "-8000" },
        [USDC]: { ext: "100000", rel: "0", own: "0", oth: "0", cost: "0", net: "100000" },
      },
      customers: 1,
      hash: HASH,
      method: oneDay().method,
    });
    expect(() => encodeMessage(d)).not.toThrow();
  });

  it("books owner capital in minus drawings out as `own`, which may be negative", () => {
    const s = oneDay();
    s.totals.HBAR = {
      ...(s.totals.HBAR as Statement["totals"][string]),
      ownerIn: "5",
      ownerOut: "7",
    };
    expect(dailyFor(s, HASH, USDC).totals.HBAR?.own).toBe("-2");
  });

  it("leaves out all-zero assets and keeps HBAR, USDC and one more at most", () => {
    const s = oneDay();
    const zero = { ...(s.totals[USDC] as Statement["totals"][string]) };
    for (const k of Object.keys(zero)) zero[k as keyof typeof zero] = "0";
    const some = { ...zero, other: "3" };
    s.totals["0.0.9003"] = some;
    s.totals["0.0.9002"] = some;
    s.totals["0.0.9001"] = zero;
    const d = dailyFor(s, HASH, USDC);
    expect(Object.keys(d.totals)).toEqual(["HBAR", USDC, "0.0.9002"]);
    expect(() => encodeMessage(d)).not.toThrow();
  });

  it("writes an empty day as empty totals", () => {
    const s = { ...oneDay(), lines: [], customers: [], totals: {} };
    expect(dailyFor(s, HASH, USDC)).toMatchObject({ totals: {}, customers: 0 });
  });

  it("refuses a statement that runs past one UTC day", () => {
    expect(() => dailyFor(sampleStatement(), HASH, USDC)).toThrow(/one UTC day/);
  });
});

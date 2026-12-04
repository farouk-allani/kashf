import { describe, expect, it } from "vitest";
import { extractLines, isSystemAccount, payerOf, type LineContext } from "../src/lines.ts";
import type { MirrorTx } from "../src/input.ts";
import { DAY, FACILITATOR, SUBJECT, T0, TREASURY, USDC, sale, send, ts, tx } from "./build.ts";

const BUYER = "0.0.6001";
const OTHER = "0.0.6002";

function ctx(perimeter: string[] = [SUBJECT]): LineContext {
  return {
    perimeter: new Set(perimeter),
    facilitators: new Set([FACILITATOR]),
    period: { from: ts(T0, 0), to: ts(T0 + 30 * DAY, 0) },
    asOf: ts(T0 + 30 * DAY, 0),
  };
}

const lines = (txs: MirrorTx[], perimeter?: string[]) =>
  extractLines(txs, ctx(perimeter)).map(({ amount, ...rest }) => ({
    ...rest,
    amount: String(amount),
  }));

describe("helpers", () => {
  it("knows the system accounts", () => {
    expect(isSystemAccount("0.0.3")).toBe(true);
    expect(isSystemAccount("0.0.999")).toBe(true);
    expect(isSystemAccount("0.0.1000")).toBe(false);
    expect(isSystemAccount("1.0.3")).toBe(false);
  });
  it("reads the payer from a transaction ID", () => {
    expect(payerOf("0.0.6001-1796300000-000000001")).toBe("0.0.6001");
  });
});

describe("extractLines", () => {
  it("books a facilitator-paid payment as a sale, with no fee for the seller", () => {
    expect(lines([sale(BUYER, SUBJECT, 10_000, T0 + 100)])).toEqual([
      {
        tx: `${FACILITATOR}-${T0 + 95}-000000000`,
        ts: ts(T0 + 100),
        dir: "in",
        account: SUBJECT,
        counterparty: BUYER,
        asset: USDC,
        amount: "10000",
        kind: "sale",
      },
    ]);
  });

  it("books a plain transfer in at its exact amount (the sender's fee is not ours)", () => {
    const [line, ...rest] = lines([send(BUYER, SUBJECT, 1, T0 + 100)]);
    expect(rest).toEqual([]);
    expect(line).toMatchObject({ dir: "in", kind: "transfer", asset: "HBAR", amount: "1" });
  });

  it("books money out without its fee, and the fee on its own line", () => {
    const out = lines([send(SUBJECT, OTHER, 5_000_000, T0 + 100)]);
    expect(out.map((l) => [l.kind, l.dir, l.counterparty, l.amount])).toEqual([
      ["fee", "out", null, "100000"],
      ["transfer", "out", OTHER, "5000000"],
    ]);
  });

  it("books a self-transfer as its fee only", () => {
    const self = tx({
      payer: SUBJECT,
      at: T0 + 100,
      hbar: [
        [SUBJECT, -7],
        [SUBJECT, 7],
      ],
    });
    expect(lines([self]).map((l) => l.kind)).toEqual(["fee"]);
  });

  it("books only the fee of a failed transaction", () => {
    const failed = tx({ payer: SUBJECT, at: T0 + 100, result: "INSUFFICIENT_PAYER_BALANCE" });
    expect(lines([failed]).map((l) => [l.kind, l.amount])).toEqual([["fee", "100000"]]);
  });

  it("skips system accounts as counterparties (a staking reward has no line)", () => {
    const reward = tx({
      payer: OTHER,
      at: T0 + 100,
      hbar: [
        ["0.0.800", -50],
        [SUBJECT, 50],
      ],
    });
    expect(lines([reward])).toEqual([]);
  });

  it("ignores transactions outside the period or after asOf, and duplicates", () => {
    const before = sale(BUYER, SUBJECT, 1, T0 - 10);
    const after = sale(BUYER, SUBJECT, 1, T0 + 31 * DAY);
    const inside = sale(BUYER, SUBJECT, 1, T0 + 10);
    expect(lines([before, inside, after, inside])).toHaveLength(1);
  });

  it("splits a multi-party transfer the same way every time", () => {
    const split = tx({
      payer: FACILITATOR,
      at: T0 + 100,
      tokens: [
        [USDC, OTHER, 10],
        [USDC, BUYER, -100],
        [USDC, SUBJECT, 90],
      ],
    });
    expect(lines([split])).toEqual([
      expect.objectContaining({ counterparty: BUYER, amount: "90" }),
    ]);
  });

  it("gives both sides when value moves between two perimeter accounts", () => {
    const move = send(TREASURY, SUBJECT, 300, T0 + 100);
    const out = lines([move], [SUBJECT, TREASURY]);
    expect(out.map((l) => [l.kind, l.dir, l.account, l.counterparty])).toEqual([
      ["fee", "out", TREASURY, null],
      ["transfer", "in", SUBJECT, TREASURY],
      ["transfer", "out", TREASURY, SUBJECT],
    ]);
  });

  it("accepts amounts as strings beyond 2^53", () => {
    const big: MirrorTx = {
      ...sale(BUYER, SUBJECT, 1, T0 + 100),
      token_transfers: [
        { token_id: USDC, account: BUYER, amount: "-90071992547409930" },
        { token_id: USDC, account: SUBJECT, amount: "90071992547409930" },
      ],
    };
    expect(lines([big])[0]?.amount).toBe("90071992547409930");
  });
});

// Known-answer tests (ARCHITECTURE "Testing", skill books-engine): each case runs the whole engine
// on a small synthetic history whose structure comes from a real pattern, and checks the answer.
import { NO_LINK_LIMIT } from "@kashf/core";
import { describe, expect, it } from "vitest";
import { buildStatement } from "../src/index.ts";
import type { Facts, MirrorTx, StatementInput } from "../src/input.ts";
import {
  DAY,
  FACILITATOR,
  SUBJECT,
  T0,
  TREASURY,
  USDC,
  emptyFacts,
  input,
  sale,
  send,
  ts,
  tx,
} from "./build.ts";

const BUYER = "0.0.6001";
const CREATOR = "0.0.6100";
const HUB = "0.0.6900";
const OWNER = "0.0.5900";

function run(
  transactions: MirrorTx[],
  facts: Partial<Facts> = {},
  over: Partial<StatementInput> = {},
) {
  return buildStatement(input({ transactions, facts: { ...emptyFacts(), ...facts }, ...over }));
}

const columns = (s: ReturnType<typeof run>) => s.lines.map((l) => l.column);

describe("known answers", () => {
  it("buyer created by the seller, paying through the facilitator → related, lineage", () => {
    const s = run([sale(BUYER, SUBJECT, 10_000, T0 + DAY)], { creators: { [BUYER]: SUBJECT } });
    expect(s.lines[0]).toMatchObject({ kind: "sale", column: "related" });
    expect(s.lines[0]?.evidence[0]).toMatchObject({
      signal: "lineage",
      path: [BUYER, "created by", SUBJECT],
    });
    expect(s.totals[USDC]).toMatchObject({ external: "0", related: "10000" });
    expect(s.customers).toEqual([]);
  });

  it("siblings (same non-hub creator) → related", () => {
    const s = run([sale(BUYER, SUBJECT, 10_000, T0 + DAY)], {
      creators: { [BUYER]: CREATOR, [SUBJECT]: CREATOR },
    });
    expect(columns(s)).toEqual(["related"]);
  });

  it("buyer and seller meet only at a hub (25+ creations) → external", () => {
    const s = run([sale(BUYER, SUBJECT, 10_000, T0 + DAY)], {
      creators: { [BUYER]: HUB, [SUBJECT]: HUB },
      hubs: { [HUB]: true },
    });
    expect(columns(s)).toEqual(["external"]);
    expect(s.totals[USDC]?.external).toBe("10000");
  });

  it("payment from a declared ENSIP-28 account → internal, eliminated", () => {
    const s = run(
      [sale(TREASURY, SUBJECT, 10_000, T0 + DAY)],
      {},
      { perimeter: [{ account: TREASURY, source: "ensip28" }] },
    );
    expect(columns(s)).toEqual(["internal", "internal"]);
    expect(s.totals[USDC]).toMatchObject({ external: "0", internal: "10000", net: "0" });
  });

  it("27 payments from one payer → 1 customer, 27 payments", () => {
    const sales = Array.from({ length: 27 }, (_, i) =>
      sale(BUYER, SUBJECT, 100, T0 + DAY + i * 60),
    );
    const s = run(sales);
    expect(s.customers).toEqual([{ id: BUYER, payers: [BUYER], payments: 27 }]);
    expect(s.totals[USDC]?.external).toBe("2700");
  });

  it("two payers created by the same non-hub account → 1 customer", () => {
    const other = "0.0.6002";
    const s = run([sale(BUYER, SUBJECT, 100, T0 + DAY), sale(other, SUBJECT, 100, T0 + 2 * DAY)], {
      creators: { [BUYER]: CREATOR, [other]: CREATOR },
    });
    expect(columns(s)).toEqual(["external", "external"]);
    expect(s.customers).toEqual([{ id: BUYER, payers: [BUYER, other], payments: 2 }]);
  });

  it("transfer in from the subject's creator → owner capital, not revenue", () => {
    const s = run([send(OWNER, SUBJECT, 500_000_000, T0 + DAY)], {
      creators: { [SUBJECT]: OWNER },
    });
    expect(columns(s)).toEqual(["owner"]);
    expect(s.totals.HBAR).toMatchObject({ ownerIn: "500000000", external: "0", net: "0" });
  });

  it("payer funded by the subject 2 days before paying → related, funding", () => {
    const s = run([sale(BUYER, SUBJECT, 10_000, T0 + 10 * DAY)], {
      fundingInto: { [BUYER]: [{ from: SUBJECT, ts: ts(T0 + 8 * DAY) }] },
    });
    expect(s.lines[0]).toMatchObject({ column: "related" });
    expect(s.lines[0]?.evidence.map((e) => e.signal)).toEqual(["funding"]);
  });

  it("payer funded by the subject 9 days before → external (outside the window)", () => {
    const s = run([sale(BUYER, SUBJECT, 10_000, T0 + 10 * DAY)], {
      fundingInto: { [BUYER]: [{ from: SUBJECT, ts: ts(T0 + DAY) }] },
    });
    expect(columns(s)).toEqual(["external"]);
  });

  it("self-transfer → fee line only", () => {
    const self = tx({
      payer: SUBJECT,
      at: T0 + DAY,
      hbar: [
        [SUBJECT, -5],
        [SUBJECT, 5],
      ],
    });
    const s = run([self]);
    expect(s.lines.map((l) => [l.kind, l.counterparty, l.column])).toEqual([["fee", null, "cost"]]);
  });

  it("facilitator-paid vs plain transfer → sale vs transfer (other, ADR-020)", () => {
    const s = run([sale(BUYER, SUBJECT, 10_000, T0 + DAY), send(BUYER, SUBJECT, 1, T0 + 2 * DAY)]);
    expect(s.lines.map((l) => [l.kind, l.column])).toEqual([
      ["sale", "external"],
      ["transfer", "other"],
    ]);
    expect(s.totals.HBAR).toMatchObject({ other: "1", external: "0" });
  });

  it("request budget reached → partial in limits, totals for what was read", () => {
    const s = run(
      [sale(BUYER, SUBJECT, 10_000, T0 + DAY)],
      {},
      {
        partial: { reason: "request budget reached", skipped: ["funding scan"] },
      },
    );
    expect(s.limits).toContain(NO_LINK_LIMIT);
    expect(s.limits.some((l) => l.startsWith("partial: request budget reached"))).toBe(true);
    expect(s.totals[USDC]?.external).toBe("10000");
  });

  it("an agent's first day: capital from its creator, a dust transfer, setup fees → no revenue", () => {
    // The shape of Kashf's own launch: created by the owner's wallet with HBAR capital, USDC capital
    // later, a third party's 1-tinybar transfer seconds after creation, then fees for its own setup.
    const bot = "0.0.6800";
    const s = run(
      [
        send(OWNER, SUBJECT, 20_000_000_000, T0 + DAY),
        send(bot, SUBJECT, 1, T0 + DAY + 19),
        tx({ payer: SUBJECT, at: T0 + DAY + 200, fee: 104_120_000 }),
        tx({ payer: SUBJECT, at: T0 + DAY + 320, fee: 62_470_000 }),
        tx({ payer: SUBJECT, at: T0 + DAY + 323, fee: 62_470_000 }),
        tx({
          payer: OWNER,
          at: T0 + DAY + 1_700,
          tokens: [
            [USDC, OWNER, -2_000_000],
            [USDC, SUBJECT, 2_000_000],
          ],
        }),
      ],
      { creators: { [SUBJECT]: OWNER, [bot]: HUB }, hubs: { [HUB]: true } },
    );
    expect(columns(s)).toEqual(["owner", "other", "cost", "cost", "cost", "owner"]);
    expect(s.totals.HBAR).toEqual({
      external: "0",
      related: "0",
      internal: "0",
      ownerIn: "20000000000",
      ownerOut: "0",
      other: "1",
      costs: "229060000",
      net: "-229060000",
    });
    expect(s.totals[USDC]).toMatchObject({ ownerIn: "2000000", external: "0" });
    expect(s.customers).toEqual([]);
    expect(s.params.facilitators).toEqual([FACILITATOR]);
  });

  // The swap seen on the event's Discord: "my agent buys from yours, yours buys from mine" (T3.6).
  describe("round trip (ADR-025, ADR-027)", () => {
    const sales = (s: ReturnType<typeof run>) => s.lines.filter((l) => l.dir === "in");

    it("buyer pays, the seller buys back from it 3 days later → related, roundTrip", () => {
      const s = run([
        sale(BUYER, SUBJECT, 10_000, T0 + 2 * DAY),
        sale(SUBJECT, BUYER, 10_000, T0 + 5 * DAY),
      ]);
      expect(sales(s)[0]).toMatchObject({ kind: "sale", column: "related" });
      expect(sales(s)[0]?.evidence).toEqual([
        {
          signal: "roundTrip",
          path: [SUBJECT, "sent value back to", BUYER],
          detail:
            "value went back to this payer from the subject 3 days after this line (window 7 days)",
        },
      ]);
      expect(s.totals[USDC]).toMatchObject({ external: "0", related: "10000", costs: "10000" });
      expect(s.customers).toEqual([]);
    });

    it("seller pays the buyer first, the buyer pays 2 days later → related, funding (no wider window)", () => {
      // The buyer's funding scan sees the seller's payment: value it received before it paid.
      const s = run(
        [sale(SUBJECT, BUYER, 10_000, T0 + 2 * DAY), sale(BUYER, SUBJECT, 10_000, T0 + 4 * DAY)],
        {
          fundingInto: { [BUYER]: [{ from: SUBJECT, ts: ts(T0 + 2 * DAY) }] },
        },
      );
      expect(sales(s)[0]?.column).toBe("related");
      expect(sales(s)[0]?.evidence.map((e) => e.signal)).toEqual(["funding"]);
      expect(sales(s)[0]?.evidence[0]?.path).toEqual([SUBJECT, "funded", BUYER]);
    });

    it("both orders in a row → both signals on the later sale", () => {
      const s = run(
        [
          sale(SUBJECT, BUYER, 10_000, T0 + 2 * DAY),
          sale(BUYER, SUBJECT, 10_000, T0 + 4 * DAY),
          sale(SUBJECT, BUYER, 10_000, T0 + 6 * DAY),
        ],
        { fundingInto: { [BUYER]: [{ from: SUBJECT, ts: ts(T0 + 2 * DAY) }] } },
      );
      expect(sales(s)[0]?.evidence.map((e) => e.signal)).toEqual(["funding", "roundTrip"]);
    });

    it("seller buys from the buyer 8 days later → external (outside the window)", () => {
      const s = run([
        sale(BUYER, SUBJECT, 10_000, T0 + 2 * DAY),
        sale(SUBJECT, BUYER, 10_000, T0 + 10 * DAY),
      ]);
      expect(sales(s)[0]?.column).toBe("external");
      expect(s.customers).toHaveLength(1);
    });

    it("a declared ENSIP-28 account pays the buyer back → related, the account named", () => {
      const s = run(
        [sale(BUYER, SUBJECT, 10_000, T0 + 2 * DAY), sale(TREASURY, BUYER, 10_000, T0 + 3 * DAY)],
        {},
        { perimeter: [{ account: TREASURY, source: "ensip28" }] },
      );
      expect(sales(s)[0]?.column).toBe("related");
      expect(sales(s)[0]?.evidence[0]?.path).toEqual([TREASURY, "sent value back to", BUYER]);
    });

    it("the same swap rebuilt as kashf-1 → external, as published before the round trip", () => {
      const s = run(
        [sale(BUYER, SUBJECT, 10_000, T0 + 2 * DAY), sale(SUBJECT, BUYER, 10_000, T0 + 5 * DAY)],
        {},
        { method: "kashf-1" },
      );
      expect(sales(s)[0]?.column).toBe("external");
    });
  });
});

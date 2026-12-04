import { describe, expect, it } from "vitest";
import { Budget, BudgetExhausted, MirrorClient } from "../src/client.ts";
import { fundingInto, fundingWindows } from "../src/funding.ts";
import { BASE, FakeMirror } from "./fake.ts";

const PAYER = "0.0.6001";
const FUNDER = "0.0.5002";
const STRANGER = "0.0.6002";
const FACILITATOR = "0.0.7001";
const USDC = "0.0.8001";
const DAY = 86_400;
const T = 1_796_300_000;
const ts = (s: number) => `${s}.000000005`;
const client = (m: FakeMirror) =>
  new MirrorClient({ baseUrl: BASE, maxRps: 20, fetch: m.fetch, sleep: m.sleep, now: m.now });
const scan = (from: string, to: string) =>
  `/api/v1/transactions?account.id=${PAYER}&timestamp=gte:${from}&timestamp=lt:${to}&order=asc&limit=100`;

describe("fundingWindows", () => {
  it("opens [t − days, t) before each payment and merges overlapping windows", () => {
    expect(fundingWindows([ts(T + 2 * DAY), ts(T), ts(T + 20 * DAY), ts(T)], 7)).toEqual([
      { from: ts(T - 7 * DAY), to: ts(T + 2 * DAY) },
      { from: ts(T + 13 * DAY), to: ts(T + 20 * DAY) },
    ]);
  });

  it("never goes below zero", () => {
    expect(fundingWindows(["100.000000000"], 7)).toEqual([
      { from: "0.000000000", to: "100.000000000" },
    ]);
  });
});

describe("fundingInto", () => {
  const tx = (
    secs: number,
    legs: [string, number][],
    tokens: [string, string, number][] = [],
    result = "SUCCESS",
  ) => ({
    transaction_id: `${legs[0]?.[0] ?? PAYER}-${secs - 3}-000000000`,
    consensus_timestamp: ts(secs),
    result,
    charged_tx_fee: 1,
    transfers: legs.map(([account, amount]) => ({ account, amount })),
    token_transfers: tokens.map(([token_id, account, amount]) => ({ token_id, account, amount })),
  });

  it("returns who sent the payer value in the window, per asset, never fee accounts or facilitators", async () => {
    const m = new FakeMirror().ok(scan(ts(T - 7 * DAY), ts(T)), {
      transactions: [
        tx(T - 3 * DAY, [
          [FUNDER, -500],
          [PAYER, 499],
          ["0.0.3", 1],
        ]),
        tx(
          T - 2 * DAY,
          [
            [FACILITATOR, -1],
            ["0.0.3", 1],
          ],
          [
            [USDC, STRANGER, -9],
            [USDC, PAYER, 9],
          ],
        ),
        tx(T - DAY, [
          [PAYER, -100],
          [STRANGER, 99],
          ["0.0.3", 1],
        ]),
        tx(
          T - DAY + 1,
          [
            [FUNDER, -5],
            [PAYER, 5],
          ],
          [],
          "INSUFFICIENT_PAYER_BALANCE",
        ),
      ],
    });
    const r = await fundingInto(client(m), {
      account: PAYER,
      times: [ts(T)],
      windowDays: 7,
      facilitators: [FACILITATOR],
    });
    expect(r).toEqual({
      events: [
        { from: FUNDER, ts: ts(T - 3 * DAY) },
        { from: STRANGER, ts: ts(T - 2 * DAY) },
      ],
      complete: true,
    });
  });

  it("scans each merged window once and says when a window was cut short", async () => {
    const m = new FakeMirror()
      .ok(scan(ts(T - 7 * DAY), ts(T + DAY)), {
        transactions: [
          tx(T - DAY, [
            [FUNDER, -5],
            [PAYER, 5],
          ]),
        ],
        links: { next: "/api/v1/more" },
      })
      .ok(scan(ts(T + 23 * DAY), ts(T + 30 * DAY)), { transactions: [] });
    const r = await fundingInto(client(m), {
      account: PAYER,
      times: [ts(T), ts(T + DAY), ts(T + 30 * DAY)],
      windowDays: 7,
      facilitators: [],
      maxPages: 1,
    });
    expect(m.calls).toHaveLength(2);
    expect(r.complete).toBe(false);
    expect(r.events).toEqual([{ from: FUNDER, ts: ts(T - DAY) }]);
  });

  it("stops on a spent budget", async () => {
    const m = new FakeMirror();
    await expect(
      fundingInto(client(m), {
        account: PAYER,
        times: [ts(T)],
        windowDays: 7,
        facilitators: [],
        budget: new Budget(0),
      }),
    ).rejects.toThrow(BudgetExhausted);
  });
});

import type { MirrorTx } from "@kashf/books";
import { MirrorClient } from "@kashf/mirror";
import { describe, expect, it } from "vitest";
import { BASE, FakeMirror } from "../../mirror/test/fake.ts";
import { paidToSuppliers, SpendReader, utcDayStart } from "../src/spend.ts";

const KASHF = "0.0.5001";
const USDC = "0.0.8001";
const SUPPLIER = "0.0.6200";
const NOW = Date.UTC(2026, 11, 5, 21, 0, 0);
const DAY = utcDayStart(NOW);

function tx(ts: string, legs: [string, number][], token = USDC, result = "SUCCESS"): MirrorTx {
  return {
    transaction_id: `${KASHF}-${ts.replace(".", "-")}`,
    consensus_timestamp: ts,
    result,
    charged_tx_fee: 0,
    transfers: [],
    token_transfers: legs.map(([account, amount]) => ({ token_id: token, account, amount })),
  };
}
const buy = (ts: string, amount = 3000) =>
  tx(ts, [
    [KASHF, -amount],
    [SUPPLIER, amount],
  ]);

describe("paidToSuppliers", () => {
  const o = { kashf: KASHF, usdcTokenId: USDC, suppliers: [SUPPLIER] };
  it("counts USDC Kashf sent to an allowlisted supplier", () => {
    expect(paidToSuppliers(buy("1796500000.000000000"), o)).toBe(3000n);
  });
  it("ignores sales to Kashf, other accounts, other tokens and failed transactions", () => {
    expect(
      paidToSuppliers(
        tx("1", [
          [SUPPLIER, -3000],
          [KASHF, 3000],
        ]),
        o,
      ),
    ).toBe(0n);
    expect(
      paidToSuppliers(
        tx("1", [
          [KASHF, -3000],
          ["0.0.6300", 3000],
        ]),
        o,
      ),
    ).toBe(0n);
    expect(
      paidToSuppliers(
        tx(
          "1",
          [
            [KASHF, -3000],
            [SUPPLIER, 3000],
          ],
          "0.0.8002",
        ),
        o,
      ),
    ).toBe(0n);
    expect(
      paidToSuppliers(
        tx(
          "1",
          [
            [KASHF, -3000],
            [SUPPLIER, 3000],
          ],
          USDC,
          "FAIL",
        ),
        o,
      ),
    ).toBe(0n);
  });
});

describe("SpendReader", () => {
  it("reads balances and today's supplier spend, plus purchases the mirror does not show yet", async () => {
    let now = NOW;
    const m = new FakeMirror()
      .ok(`/api/v1/accounts/${KASHF}?transactions=false`, {
        balance: { balance: 19764430000, tokens: [{ token_id: USDC, balance: 2100000 }] },
      })
      .ok(`/api/v1/transactions?account.id=${KASHF}&timestamp=gte:${DAY}&order=asc&limit=100`, {
        transactions: [buy("1796504000.000000000"), buy("1796505000.000000000", 4000)],
        links: { next: null },
      });
    const r = new SpendReader({
      client: new MirrorClient({ baseUrl: BASE, maxRps: 1000, fetch: m.fetch, sleep: m.sleep }),
      kashf: KASHF,
      usdcTokenId: USDC,
      suppliers: [SUPPLIER],
      now: () => now,
    });
    expect(await r.facts()).toEqual({
      spentToday: "7000",
      hbarTinybar: "19764430000",
      usdc: "2100000",
    });
    r.reserve("3000");
    expect((await r.facts()).spentToday).toBe("10000");
    now += 121_000;
    expect((await r.facts()).spentToday).toBe("7000");
  });

  it("starts the day at 00:00 UTC", () => {
    expect(utcDayStart(NOW)).toBe(`${Date.UTC(2026, 11, 5) / 1000}.000000000`);
  });
});

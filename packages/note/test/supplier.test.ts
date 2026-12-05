import type { MirrorTx } from "@kashf/books";
import { MirrorClient } from "@kashf/mirror";
import { describe, expect, it } from "vitest";
import { BASE, FakeMirror } from "../../mirror/test/fake.ts";
import { CustomerLedger, payersIn, supplierRefusal } from "../src/supplier.ts";

// Synthetic IDs: Kashf 0.0.5001, a customer 0.0.6100, the supplier 0.0.6200, a fee payer 0.0.7001.
const KASHF = "0.0.5001";
const USDC = "0.0.8001";
const CREATED = "1796300000.000000000";

function sale(ts: string, buyer: string, result = "SUCCESS"): MirrorTx {
  return {
    transaction_id: `${buyer}-${ts.replace(".", "-")}`,
    consensus_timestamp: ts,
    result,
    charged_tx_fee: 1000,
    transfers: [
      { account: "0.0.7001", amount: -1000 },
      { account: "0.0.3", amount: 1000 },
    ],
    token_transfers: [
      { token_id: USDC, account: buyer, amount: -100000 },
      { token_id: USDC, account: KASHF, amount: 100000 },
    ],
  };
}

function purchase(ts: string, supplier: string): MirrorTx {
  return {
    ...sale(ts, KASHF),
    token_transfers: [
      { token_id: USDC, account: KASHF, amount: -3000 },
      { token_id: USDC, account: supplier, amount: 3000 },
    ],
  };
}

const first = `/api/v1/transactions?account.id=${KASHF}&timestamp=gte:${CREATED}&order=asc&limit=100`;
const after = (ts: string) =>
  `/api/v1/transactions?account.id=${KASHF}&timestamp=gt:${ts}&order=asc&limit=100`;

function ledger(m: FakeMirror) {
  const client = new MirrorClient({ baseUrl: BASE, maxRps: 1000, fetch: m.fetch, sleep: m.sleep });
  return new CustomerLedger({
    client,
    kashfAccount: KASHF,
    createdTimestamp: () => Promise.resolve(CREATED),
  });
}

describe("payersIn", () => {
  it("names the account debited in the asset Kashf was credited in, not the fee payer", () => {
    expect(payersIn(sale("1796300001.000000000", "0.0.6100"), KASHF)).toEqual(["0.0.6100"]);
  });
  it("ignores failed transactions and Kashf's own payments out", () => {
    expect(payersIn(sale("1796300001.000000000", "0.0.6100", "INSUFFICIENT"), KASHF)).toEqual([]);
    expect(payersIn(purchase("1796300002.000000000", "0.0.6200"), KASHF)).toEqual([]);
  });
});

describe("ADR-003: Kashf never buys from a customer", () => {
  const allowlist = ["0.0.6200", "0.0.6100"];

  it("refuses an account that is not on the allowlist without reading the mirror", async () => {
    const m = new FakeMirror();
    expect(await supplierRefusal("0.0.6300", { allowlist, customers: ledger(m) })).toBe(
      "not on the supplier allowlist",
    );
    expect(m.calls).toEqual([]);
  });

  it("refuses an allowlisted supplier that has paid Kashf, and pays one that never has", async () => {
    const m = new FakeMirror().ok(first, {
      transactions: [
        sale("1796300001.000000000", "0.0.6100"),
        purchase("1796300002.000000000", "0.0.6200"),
      ],
      links: { next: null },
    });
    const customers = ledger(m);
    expect(await supplierRefusal("0.0.6100", { allowlist, customers })).toBe(
      "has paid Kashf (ADR-003: Kashf never buys from a customer)",
    );
    m.ok(after("1796300002.000000000"), { transactions: [], links: { next: null } });
    expect(await supplierRefusal("0.0.6200", { allowlist, customers })).toBeUndefined();
  });

  it("refuses a supplier from the moment it pays Kashf, reading only the new history", async () => {
    const m = new FakeMirror().ok(first, {
      transactions: [purchase("1796300002.000000000", "0.0.6200")],
      links: { next: null },
    });
    const customers = ledger(m);
    expect(await supplierRefusal("0.0.6200", { allowlist, customers })).toBeUndefined();
    m.ok(after("1796300002.000000000"), {
      transactions: [sale("1796300009.000000000", "0.0.6200")],
      links: { next: null },
    });
    expect(await supplierRefusal("0.0.6200", { allowlist, customers })).toMatch(/has paid Kashf/);
    expect(m.calls).toEqual([first, after("1796300002.000000000")]);
  });

  it("follows every page, and an unreadable history refuses (throws) instead of paying", async () => {
    const page2 = `${after("1796300001.000000000")}&p=2`;
    const m = new FakeMirror()
      .ok(first, {
        transactions: [purchase("1796300001.000000000", "0.0.6200")],
        links: { next: page2 },
      })
      .ok(page2, {
        transactions: [sale("1796300003.000000000", "0.0.6200")],
        links: { next: null },
      });
    expect(await ledger(m).hasPaidKashf("0.0.6200")).toBe(true);

    const broken = new FakeMirror().on(first, { status: 500 });
    const client = new MirrorClient({
      baseUrl: BASE,
      maxRps: 1000,
      fetch: broken.fetch,
      sleep: broken.sleep,
      backoffMs: [],
    });
    const l = new CustomerLedger({
      client,
      kashfAccount: KASHF,
      createdTimestamp: () => Promise.resolve(CREATED),
    });
    await expect(supplierRefusal("0.0.6200", { allowlist, customers: l })).rejects.toThrow();
  });
});

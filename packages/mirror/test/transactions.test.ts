import { describe, expect, it } from "vitest";
import { MirrorClient } from "../src/client.ts";
import { counterpartiesOf, mergeTransactions, periodTransactions } from "../src/transactions.ts";
import { BASE, FakeMirror } from "./fake.ts";

const SUBJECT = "0.0.5001";
const TREASURY = "0.0.5002";
const BUYER = "0.0.6001";
const OTHER = "0.0.6002";
const FACILITATOR = "0.0.7001";
const USDC = "0.0.8001";
const client = (m: FakeMirror) =>
  new MirrorClient({ baseUrl: BASE, maxRps: 20, fetch: m.fetch, sleep: m.sleep, now: m.now });
const row = (secs: number, payer: string, extra: Record<string, unknown> = {}) => ({
  transaction_id: `${payer}-${secs - 3}-000000000`,
  consensus_timestamp: `${secs}.000000001`,
  result: "SUCCESS",
  charged_tx_fee: 100000,
  transfers: [],
  token_transfers: [],
  ...extra,
});

describe("periodTransactions", () => {
  const list = (from: string, to: string) =>
    `/api/v1/transactions?account.id=${SUBJECT}&timestamp=gte:${from}&timestamp=lte:${to}&order=asc&limit=100`;

  it("pages the period oldest first and keeps only the fields the engine reads", async () => {
    const m = new FakeMirror()
      .ok(list("1796300000.000000000", "1796400000.000000000"), {
        transactions: [
          { ...row(1796300100, BUYER), memo_base64: "", node: "0.0.3", name: "CRYPTOTRANSFER" },
        ],
        links: { next: "/api/v1/next" },
      })
      .ok("/api/v1/next", { transactions: [row(1796300200, SUBJECT)], links: { next: null } });
    const r = await periodTransactions(client(m), {
      account: SUBJECT,
      createdTimestamp: "1700000000.000000000",
      from: "1796300000.000000000",
      to: "1796400000.000000000",
    });
    expect(r.complete).toBe(true);
    expect(r.items).toHaveLength(2);
    expect(Object.keys(r.items[0] ?? {}).sort()).toEqual([
      "charged_tx_fee",
      "consensus_timestamp",
      "name",
      "result",
      "token_transfers",
      "transaction_id",
      "transfers",
    ]);
  });

  it("starts at the account's creation when the period begins earlier", async () => {
    const m = new FakeMirror().ok(list("1796350000.000000000", "1796400000.000000000"), {
      transactions: [],
    });
    await periodTransactions(client(m), {
      account: SUBJECT,
      createdTimestamp: "1796350000.000000000",
      from: "1700000000.000000000",
      to: "1796400000.000000000",
    });
    expect(m.calls).toHaveLength(1);
  });

  it("asks nothing for a period that ends before the account existed, and refuses bad bounds", async () => {
    const m = new FakeMirror();
    const r = await periodTransactions(client(m), {
      account: SUBJECT,
      createdTimestamp: "1796500000.000000000",
      from: "1796300000.000000000",
      to: "1796400000.000000000",
    });
    expect(r).toEqual({ items: [], complete: true, next: null });
    await expect(
      periodTransactions(client(m), {
        account: SUBJECT,
        createdTimestamp: null,
        from: "x",
        to: "1796400000.000000000",
      }),
    ).rejects.toThrow("timestamps");
    expect(m.calls).toHaveLength(0);
  });

  it("reports where the page cap stopped it", async () => {
    const m = new FakeMirror().ok(list("1796300000.000000000", "1796400000.000000000"), {
      transactions: [row(1796300100, BUYER)],
      links: { next: "/api/v1/more" },
    });
    const r = await periodTransactions(client(m), {
      account: SUBJECT,
      createdTimestamp: null,
      from: "1796300000.000000000",
      to: "1796400000.000000000",
      maxPages: 1,
    });
    expect(r.complete).toBe(false);
    expect(r.next).toBe("/api/v1/more");
  });
});

describe("mergeTransactions", () => {
  it("keeps a transaction seen from two perimeter accounts once, oldest first", () => {
    const a = row(1796300200, SUBJECT);
    const b = row(1796300100, TREASURY);
    expect(mergeTransactions([[a, b], [a]]).map((t) => t.consensus_timestamp)).toEqual([
      "1796300100.000000001",
      "1796300200.000000001",
    ]);
  });
});

describe("counterpartiesOf", () => {
  const perimeter = [SUBJECT, TREASURY];

  it("finds a sale's payer as incoming, never the facilitator or system accounts", () => {
    const sale = row(1796300100, FACILITATOR, {
      transfers: [
        { account: FACILITATOR, amount: -100000 },
        { account: "0.0.3", amount: 100000 },
      ],
      token_transfers: [
        { token_id: USDC, account: BUYER, amount: -10000 },
        { token_id: USDC, account: SUBJECT, amount: 10000 },
      ],
    });
    const c = counterpartiesOf([sale], perimeter, [FACILITATOR]);
    expect(c.all).toEqual([BUYER]);
    expect([...c.incoming]).toEqual([[BUYER, ["1796300100.000000001"]]]);
  });

  it("lists a payee as a counterparty but not as incoming, and skips internal moves", () => {
    const pay = row(1796300200, SUBJECT, {
      transfers: [
        { account: SUBJECT, amount: -500100000 },
        { account: OTHER, amount: 500000000 },
        { account: "0.0.4", amount: 100000 },
      ],
    });
    const internal = row(1796300300, TREASURY, {
      transfers: [
        { account: TREASURY, amount: -100100000 },
        { account: SUBJECT, amount: 100000000 },
        { account: "0.0.4", amount: 100000 },
      ],
    });
    const c = counterpartiesOf([pay, internal], perimeter, []);
    expect(c.all).toEqual([OTHER]);
    expect(c.incoming.size).toBe(0);
  });

  it("does not make an HBAR fee payer incoming when only a token reached the perimeter", () => {
    const tx = row(1796300400, OTHER, {
      transfers: [
        { account: OTHER, amount: -100000 },
        { account: "0.0.4", amount: 100000 },
      ],
      token_transfers: [
        { token_id: USDC, account: BUYER, amount: -5 },
        { token_id: USDC, account: SUBJECT, amount: 5 },
      ],
    });
    const c = counterpartiesOf([tx], perimeter, []);
    expect(c.all).toEqual([BUYER, OTHER]);
    expect([...c.incoming.keys()]).toEqual([BUYER]);
  });

  it("ignores failed transactions and gathers every time a sender paid in", () => {
    const failed = {
      ...row(1796300500, BUYER, {
        transfers: [
          { account: BUYER, amount: -1 },
          { account: SUBJECT, amount: 1 },
        ],
      }),
      result: "INSUFFICIENT_PAYER_BALANCE",
    };
    const t1 = row(1796300600, BUYER, {
      transfers: [
        { account: BUYER, amount: "-7" },
        { account: SUBJECT, amount: "7" },
      ],
    });
    const t2 = row(1796300700, BUYER, {
      transfers: [
        { account: BUYER, amount: -7 },
        { account: TREASURY, amount: 7 },
      ],
    });
    const c = counterpartiesOf([t2, failed, t1], perimeter, []);
    expect(c.incoming.get(BUYER)).toEqual(["1796300600.000000001", "1796300700.000000001"]);
  });
});

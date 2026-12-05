import { afterEach, describe, expect, it } from "vitest";
import { ErrorBody, QuoteResponse, type Network } from "@kashf/core";
import { createApp } from "../src/app.ts";
import { Quoter, coveredEnd, type Policy } from "../src/quote.ts";
import { serve } from "./serve.ts";
import { Mirror, NOW_MS, PRICE, T0, USDC } from "./stubs.ts";

const SUBJECT = "0.0.5001";
const OTHER = "0.0.6001";

function world(): Mirror {
  const m = new Mirror();
  m.world.account(OTHER, { creator: null, at: T0 - 50_000 });
  m.world.account(SUBJECT, { creator: OTHER, at: T0 - 40_000 });
  for (let i = 0; i < 3; i++) {
    m.world.tx({
      payer: OTHER,
      at: T0 + 100 + i,
      hbar: [
        [OTHER, -5],
        [SUBJECT, 5],
      ],
    });
  }
  return m;
}

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function api(
  m: Mirror,
  o: { network?: Network; acceptHbar?: boolean; policy?: Policy; now?: () => number } = {},
) {
  const quoter = new Quoter({
    client: m.client(),
    network: o.network ?? "testnet",
    usdcTokenId: USDC,
    price: PRICE,
    acceptHbar: o.acceptHbar ?? true,
    policy: () => o.policy ?? { state: "Healthy", priceFactor: 1 },
    now: o.now ?? (() => NOW_MS),
  });
  const s = await serve(createApp({ trustProxy: 0, rateLimitPerHour: 1000, quoter }));
  close = s.close;
  return (query: Record<string, string>) =>
    fetch(`${s.url}/v1/quote?${new URLSearchParams(query).toString()}`);
}

const ASK = {
  account: SUBJECT,
  from: "2026-12-04T00:00:00Z",
  to: "2026-12-04T12:00:00Z",
  network: "testnet",
};

describe("GET /v1/quote", () => {
  it("counts the period's transactions and prices them in testnet USDC only", async () => {
    const r = await (await api(world()))(ASK);
    expect(r.status).toBe(200);
    const q = QuoteResponse.parse(await r.json());
    expect(q).toEqual({
      account: SUBJECT,
      network: "testnet",
      period: { from: `${T0}.000000000`, to: `${T0 + 43_200}.000000000` },
      transactions: 3,
      usd: "0.10",
      pay: [{ asset: USDC, amount: "100000" }],
      policy: "Healthy",
    });
  });

  it("adds HBAR at the network rate on mainnet when HBAR is accepted", async () => {
    const r = await (await api(world(), { network: "mainnet" }))({ ...ASK, network: "mainnet" });
    const q = QuoteResponse.parse(await r.json());
    expect(q.pay).toEqual([
      { asset: USDC, amount: "100000" },
      { asset: "HBAR", amount: "83333334" },
    ]);
  });

  it("offers USDC only on mainnet when HBAR is turned off", async () => {
    const ask = await api(world(), { network: "mainnet", acceptHbar: false });
    const q = QuoteResponse.parse(await (await ask({ ...ASK, network: "mainnet" })).json());
    expect(q.pay.map((p) => p.asset)).toEqual([USDC]);
  });

  it("applies the policy's price factor (Lean)", async () => {
    const ask = await api(world(), { policy: { state: "Lean", priceFactor: 1.5 } });
    const q = QuoteResponse.parse(await (await ask(ASK)).json());
    expect([q.usd, q.policy]).toEqual(["0.15", "Lean"]);
  });

  it("pulls a period end in the future back to now − 30 s", async () => {
    const q = QuoteResponse.parse(
      await (await (await api(world()))({ ...ASK, to: "2027-01-01T00:00:00Z" })).json(),
    );
    expect(q.period.to).toBe(`${T0 + 86_400 - 30}.000000000`);
    expect(coveredEnd(`${T0}.000000000`, NOW_MS)).toBe(`${T0}.000000000`);
  });

  it("keeps the same quote for the same request (the paid retry sees the 402's price)", async () => {
    const m = world();
    const ask = await api(m);
    const first = await (await ask(ASK)).json();
    for (let i = 0; i < 150; i++) {
      m.world.tx({
        payer: OTHER,
        at: T0 + 200 + i,
        hbar: [
          [OTHER, -1],
          [SUBJECT, 1],
        ],
      });
    }
    expect(await (await ask(ASK)).json()).toEqual(first);
  });

  it.each([
    ["a missing account", { ...ASK, account: "" }, 400, "bad_request"],
    ["from after to", { ...ASK, from: ASK.to, to: ASK.from }, 400, "bad_request"],
    ["the other network", { ...ASK, network: "mainnet" }, 400, "wrong_network"],
    ["an unknown account", { ...ASK, account: "0.0.5999" }, 404, "not_found"],
    [
      "a period that starts now",
      { ...ASK, from: "2026-12-05T00:00:00Z", to: "2026-12-06T00:00:00Z" },
      400,
      "bad_request",
    ],
  ])("refuses %s", async (_label, query, status, code) => {
    const r = await (await api(world()))(query);
    expect(r.status).toBe(status);
    expect(ErrorBody.parse(await r.json()).error).toBe(code);
  });

  it("answers 503 in WindDown", async () => {
    const r = await (await api(world(), { policy: { state: "WindDown", priceFactor: 1 } }))(ASK);
    expect(r.status).toBe(503);
    expect(ErrorBody.parse(await r.json()).error).toBe("wind_down");
  });
});

describe("Quoter: an entity's perimeter (T3.1)", () => {
  const TREASURY = "0.0.5002";
  const quoter = (m: Mirror) =>
    new Quoter({
      client: m.client(),
      network: "testnet",
      usdcTokenId: USDC,
      price: PRICE,
      acceptHbar: true,
      policy: () => ({ state: "Healthy", priceFactor: 1 }),
      now: () => NOW_MS,
    });
  const period = { from: "1796342400.000000000", to: "1796385600.000000000" };

  it("counts every declared account's transactions, a shared one once", async () => {
    const m = world();
    m.world.account(TREASURY, { creator: OTHER, at: T0 - 30_000 });
    // One transfer between the two declared accounts, and one of the treasury's own.
    m.world.tx({
      payer: TREASURY,
      at: T0 + 300,
      hbar: [
        [TREASURY, -2],
        [SUBJECT, 2],
      ],
    });
    m.world.tx({
      payer: OTHER,
      at: T0 + 400,
      hbar: [
        [OTHER, -1],
        [TREASURY, 1],
      ],
    });
    const alone = await quoter(m).quote({ account: SUBJECT, ...period });
    const entity = await quoter(m).quote({ account: SUBJECT, ...period, accounts: [TREASURY] });
    expect("transactions" in alone && alone.transactions).toBe(4);
    expect("transactions" in entity && entity.transactions).toBe(5);
  });

  it("refuses a perimeter with an account the mirror node does not know", async () => {
    const q = await quoter(world()).quote({ account: SUBJECT, ...period, accounts: ["0.0.5999"] });
    expect(q).toEqual({
      refused: "unknown_account",
      message: "Account 0.0.5999 was not found on Hedera testnet.",
    });
  });
});

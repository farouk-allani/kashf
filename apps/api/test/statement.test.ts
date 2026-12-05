import { afterEach, describe, expect, it } from "vitest";
import { buildStatement, statementHash } from "@kashf/books";
import type { Attest } from "@kashf/core";
import { ErrorBody, StatementResponse, encodeMessage } from "@kashf/core";
import { HubCache, gatherStatementInput } from "@kashf/mirror";
import { decodePaymentRequiredHeader } from "@x402/core/http";
import { inspectHederaTransaction } from "@x402/hedera";
import { createApp } from "../src/app.ts";
import { Quoter } from "../src/quote.ts";
import type { AttestPublisher } from "../src/routes/statement.ts";
import { StandInFacilitator, payingFetch, resourceServer } from "./facilitator.ts";
import { FEE_PAYER } from "./hedera-tx.ts";
import { serve } from "./serve.ts";
import { Mirror, NOW_MS, PRICE, T0, USDC } from "./stubs.ts";

const KASHF = "0.0.5100";
const SUBJECT = "0.0.5001";
const CREATOR = "0.0.6001"; // created the subject
const CUSTOMER = "0.0.6100"; // no link to the subject
const CUSTOMER_CREATOR = "0.0.6200";
const CHILD = "0.0.5002"; // created by the subject: related
const STRANGER = "0.0.6300";
const PARAMS = { hops: 3, hubMin: 25, fundingWindowDays: 7, facilitatorFeePayers: [FEE_PAYER] };

function world(): Mirror {
  const m = new Mirror();
  const w = m.world;
  w.account(CREATOR, { creator: null, at: T0 - 90_000 });
  w.account(CUSTOMER_CREATOR, { creator: null, at: T0 - 90_000 });
  w.account(SUBJECT, { creator: CREATOR, at: T0 - 80_000 });
  w.account(CUSTOMER, { creator: CUSTOMER_CREATOR, at: T0 - 70_000 });
  w.account(CHILD, { creator: SUBJECT, at: T0 - 60_000 });
  w.account(STRANGER, { creator: CUSTOMER_CREATOR, at: T0 - 50_000 });
  w.account(FEE_PAYER, { creator: null, at: T0 - 95_000 });
  // An external sale and a related sale, both settled by the facilitator.
  w.tx({
    payer: FEE_PAYER,
    at: T0 + 100,
    tokens: [
      [USDC, CUSTOMER, -250000],
      [USDC, SUBJECT, 250000],
    ],
  });
  w.tx({
    payer: FEE_PAYER,
    at: T0 + 200,
    tokens: [
      [USDC, CHILD, -100000],
      [USDC, SUBJECT, 100000],
    ],
  });
  return m;
}

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function setup(o: { publish?: AttestPublisher } = {}) {
  const m = world();
  const client = m.client();
  const f = new StandInFacilitator();
  const published: Attest[] = [];
  const logs: string[] = [];
  const quoter = new Quoter({
    client,
    network: "testnet",
    usdcTokenId: USDC,
    price: PRICE,
    acceptHbar: true,
    policy: () => ({ state: "Healthy", priceFactor: 1 }),
    now: () => NOW_MS,
  });
  const app = createApp({
    trustProxy: 0,
    rateLimitPerHour: 1000,
    quoter,
    log: (l) => logs.push(l),
    statement: {
      quoter,
      resourceServer: resourceServer(f),
      client,
      hubCache: new HubCache(),
      network: "testnet",
      payTo: KASHF,
      usdcTokenId: USDC,
      acceptHbar: true,
      params: PARAMS,
      requestBudget: 400,
      webUrl: "https://kashf.test",
      log: (l) => logs.push(l),
      publish:
        o.publish ??
        ((a) => {
          encodeMessage(a); // the real publisher refuses anything over 1000 bytes
          published.push(a);
          return Promise.resolve({ txId: `${KASHF}@${T0 + 90_000}.000000001` });
        }),
    },
  });
  const s = await serve(app);
  close = s.close;
  const post = (pay: typeof fetch, body: Record<string, unknown> = {}) =>
    pay(`${s.url}/v1/statement`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        account: SUBJECT,
        from: "2026-12-04T00:00:00Z",
        to: "2026-12-04T12:00:00Z",
        network: "testnet",
        ...body,
      }),
    });
  return { m, client, f, published, logs, post };
}

describe("POST /v1/statement", () => {
  it("asks for payment with the metered price, in testnet USDC only", async () => {
    const { post } = await setup();
    const r = await post(fetch);
    expect(r.status).toBe(402);
    const req = decodePaymentRequiredHeader(r.headers.get("payment-required") ?? "");
    expect(req.accepts.map((a) => [a.asset, a.amount, a.payTo])).toEqual([[USDC, "100000", KASHF]]);
  });

  it("books the paying account, publishes one ATTEST and links it", async () => {
    const { client, f, published, post } = await setup();
    const r = await post(payingFetch(SUBJECT));
    expect(r.status).toBe(200);
    const body = StatementResponse.parse(await r.json());
    const s = body.statement;
    expect(s.subject).toBe(SUBJECT);
    expect(body.hash).toBe(statementHash(s));
    expect(s.totals[USDC]).toMatchObject({ external: "250000", related: "100000" });
    expect(s.customers).toEqual([{ id: CUSTOMER, payers: [CUSTOMER], payments: 1 }]);

    expect(f.settled).toHaveLength(1);
    const settledTx = inspectHederaTransaction(
      String(f.settled[0]?.payload.payload["transaction"]),
    ).transactionId;
    expect(published).toHaveLength(1);
    const a = published[0] as Attest;
    expect(body.attest).toEqual(a);
    expect(a).toMatchObject({
      subject: SUBJECT,
      net: "testnet",
      ext: { [USDC]: "250000" },
      rel: { [USDC]: "100000" },
      customers: 1,
      payers: 1,
      hash: body.hash,
      from: s.period.from,
      to: s.period.to,
    });
    expect(a.payTx).toBe(settledTx);
    expect(a.payTx.startsWith(`${FEE_PAYER}@`)).toBe(true);
    expect(body.links).toEqual({
      settlement: `https://hashscan.io/testnet/transaction/${a.payTx}`,
      attest: `https://hashscan.io/testnet/transaction/${KASHF}@${T0 + 90_000}.000000001`,
      page: `https://kashf.test/?net=testnet&account=${SUBJECT}`,
    });
    expect(body.note).toContain("External revenue: 0.25 USDC from 1 distinct customer.");
    expect(body.note).toContain("No link found within 3 hops is not proof of independence.");

    // Anyone can rebuild it from the same public facts: same hash.
    const { input } = await gatherStatementInput({
      client,
      hubCache: new HubCache(),
      subject: SUBJECT,
      network: "testnet",
      period: s.period,
      asOf: s.asOf,
      params: PARAMS,
      requestBudget: 400,
    });
    expect(statementHash(buildStatement(input))).toBe(body.hash);
  });

  it("refuses a payment from another account with 403, before anything is settled", async () => {
    const { f, published, post } = await setup();
    const r = await post(payingFetch(STRANGER));
    expect(r.status).toBe(403);
    const e = ErrorBody.parse(await r.json());
    expect(e.error).toBe("payer_not_subject");
    expect(e.message).toContain(`comes from ${STRANGER}`);
    expect(e.message).toContain("Nothing was charged.");
    expect(f.verified).toHaveLength(1);
    expect(f.settled).toHaveLength(0);
    expect(published).toHaveLength(0);
  });

  it("still delivers the paid statement when ATTEST fails, and says so", async () => {
    const { logs, post } = await setup({ publish: () => Promise.reject(new Error("HCS down")) });
    const r = await post(payingFetch(SUBJECT));
    expect(r.status).toBe(200);
    const body = StatementResponse.parse(await r.json());
    expect(body.attest).toBeNull();
    expect(body.links.attest).toBeNull();
    expect(logs.some((l) => l.includes("HCS down"))).toBe(true);
  });

  it.each([
    ["an ENS entity (not yet supported)", { ens: "demo-entity.eth" }, 501, "not_supported"],
    ["the other network", { network: "mainnet" }, 400, "wrong_network"],
    ["an unknown account", { account: "0.0.5999" }, 404, "not_found"],
    ["a body without an account", { account: undefined }, 400, "bad_request"],
    ["an unknown field", { subject: SUBJECT }, 400, "bad_request"],
  ])("refuses %s before asking for payment", async (_label, body, status, code) => {
    const { f, post } = await setup();
    const r = await post(payingFetch(SUBJECT), body);
    expect(r.status).toBe(status);
    expect(ErrorBody.parse(await r.json()).error).toBe(code);
    expect(f.verified).toHaveLength(0);
  });
});

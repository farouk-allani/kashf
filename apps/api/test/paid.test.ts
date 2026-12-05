import { afterEach, describe, expect, it } from "vitest";
import { ErrorBody } from "@kashf/core";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from "@x402/core/http";
import { x402HTTPResourceServer } from "@x402/core/server";
import express from "express";
import { paidRoute, type Answer, type Refusal } from "../src/paid.ts";
import { paymentFacts } from "../src/payment.ts";
import { NET, StandInFacilitator, payingFetch, resourceServer } from "./facilitator.ts";
import { serve } from "./serve.ts";

const KASHF = "0.0.5100";
const BUYER = "0.0.6001";
const USDC = "0.0.8001";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function setup(o: { refuse?: Refusal; answer?: Answer; throws?: boolean } = {}) {
  const f = new StandInFacilitator();
  const http = new x402HTTPResourceServer(resourceServer(f), {
    "POST /paid": {
      accepts: [
        {
          scheme: "exact",
          network: NET,
          payTo: KASHF,
          price: (ctx) => ({
            asset: USDC,
            amount: String(100000 + Number((ctx.adapter.getBody?.() as { n?: number }).n ?? 0)),
          }),
        },
      ],
      description: "test route",
      mimeType: "application/json",
    },
  });
  const delivered: unknown[] = [];
  const app = express();
  app.use(express.json());
  app.post(
    "/paid",
    paidRoute(http, {
      prepare: (_req, payment) => {
        if (o.throws) throw new Error("boom");
        if (o.refuse) return Promise.resolve({ refuse: o.refuse });
        if (o.answer) return Promise.resolve({ answer: o.answer });
        return Promise.resolve({ ready: paymentFacts(payment) });
      },
      deliver: (ready, settlement) => {
        delivered.push({ ready, settlement: settlement.transaction });
        return Promise.resolve({ ok: true, ready });
      },
    }),
  );
  app.use(((err, _req, res, _next) => {
    res.status(500).json({ error: (err as Error).message });
  }) as express.ErrorRequestHandler);
  const s = await serve(app);
  close = s.close;
  const post = (f2: typeof fetch, body: unknown = { n: 5 }) =>
    f2(`${s.url}/paid`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { f, delivered, post };
}

describe("paidRoute", () => {
  it("answers an unpaid call with 402 and a price read from the body", async () => {
    const { post } = await setup();
    const r = await post(fetch);
    expect(r.status).toBe(402);
    const req = decodePaymentRequiredHeader(r.headers.get("payment-required") ?? "");
    expect(req.accepts[0]).toMatchObject({ asset: USDC, amount: "100005", payTo: KASHF });
    expect(typeof req.accepts[0]?.extra["feePayer"]).toBe("string");
  });

  it("verifies, prepares, settles once, then delivers with PAYMENT-RESPONSE", async () => {
    const { f, delivered, post } = await setup();
    const r = await post(payingFetch(BUYER));
    expect(r.status).toBe(200);
    const body = (await r.json()) as { ready: { payer: string; payTx: string } };
    expect(body.ready.payer).toBe(BUYER);
    expect(f.settled).toHaveLength(1);
    const settle = decodePaymentResponseHeader(r.headers.get("payment-response") ?? "");
    expect(settle.transaction).toBe(body.ready.payTx);
    expect(delivered).toEqual([{ ready: body.ready, settlement: body.ready.payTx }]);
  });

  it("never settles a refused payment", async () => {
    const { f, delivered, post } = await setup({
      refuse: { status: 403, code: "payer_not_subject", message: "not yours" },
    });
    const r = await post(payingFetch(BUYER));
    expect(r.status).toBe(403);
    expect(ErrorBody.parse(await r.json()).error).toBe("payer_not_subject");
    expect(f.verified).toHaveLength(1);
    expect(f.settled).toHaveLength(0);
    expect(delivered).toHaveLength(0);
  });

  it("answers without settling when the work is already paid for", async () => {
    const { f, delivered, post } = await setup({
      answer: { status: 200, headers: { "Kashf-Already-Paid": "0.0.1@1.2" }, body: { same: 1 } },
    });
    const r = await post(payingFetch(BUYER));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ same: 1 });
    expect(r.headers.get("kashf-already-paid")).toBe("0.0.1@1.2");
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(r.headers.get("payment-response")).toBeNull();
    expect(f.verified).toHaveLength(1);
    expect(f.settled).toHaveLength(0);
    expect(delivered).toHaveLength(0);
  });

  it("never settles when the work throws", async () => {
    const { f, post } = await setup({ throws: true });
    const r = await post(payingFetch(BUYER));
    expect(r.status).toBe(500);
    expect(f.settled).toHaveLength(0);
  });

  it("does not prepare when verification fails", async () => {
    const { f, delivered, post } = await setup();
    f.verifyAnswer = { isValid: false, invalidReason: "insufficient_funds" };
    const r = await post(payingFetch(BUYER));
    expect(r.status).toBe(402);
    expect(f.settled).toHaveLength(0);
    expect(delivered).toHaveLength(0);
  });

  it("does not deliver when settlement fails", async () => {
    const { f, delivered, post } = await setup();
    f.settleAnswer = { success: false, errorReason: "transaction_failed" };
    const r = await post(payingFetch(BUYER));
    expect(r.status).toBe(402);
    expect(f.settled).toHaveLength(1);
    expect(delivered).toHaveLength(0);
  });
});

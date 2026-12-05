// One paid route over x402 (ADR-001), with the order Kashf needs: verify the payment, do the work,
// then either refuse (nothing is settled, so nothing is charged) or settle, then publish, then
// reply. @x402/express's middleware buffers a reply before settling, so it could not carry the
// ATTEST link; this helper drives the same x402HTTPResourceServer steps itself.
import type { ErrorCode } from "@kashf/core";
import { FacilitatorResponseError, type x402HTTPResourceServer } from "@x402/core/server";
import type { HTTPRequestContext, HTTPResponseInstructions } from "@x402/core/server";
import type { PaymentPayload, SettleResponse } from "@x402/core/types";
import { ExpressAdapter } from "@x402/express";
import type { Request, RequestHandler, Response } from "express";
import { sendError } from "./http.ts";

export type Refusal = { status: number; code: ErrorCode; message: string };

/** A reply sent instead of the paid work: the verified payment is cancelled, never settled. */
export type Answer = { status: number; headers: Record<string, string>; body: unknown };

export type PaidRoute<P> = {
  /**
   * After verify, before settle. A refusal or an answer (e.g. a paid retry whose work was already
   * paid for, ADR-028) cancels the payment: it is never settled.
   */
  prepare: (
    req: Request,
    payment: PaymentPayload,
  ) => Promise<{ refuse: Refusal } | { answer: Answer } | { ready: P }>;
  /** After a successful settlement: publish and build the reply body. */
  deliver: (ready: P, settlement: SettleResponse) => Promise<unknown>;
};

function sendInstructions(res: Response, r: HTTPResponseInstructions): void {
  res.status(r.status);
  for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
  const type = (r.headers["Content-Type"] ?? r.headers["content-type"] ?? "").toLowerCase();
  if (r.isHtml || (type.startsWith("text/plain") && typeof r.body === "string")) {
    res.send(r.body ?? "");
  } else {
    res.json(r.body ?? {});
  }
}

export function paidRoute<P>(server: x402HTTPResourceServer, route: PaidRoute<P>): RequestHandler {
  let init: Promise<void> | undefined;
  return (req, res, next) => {
    const run = async () => {
      // Learns the facilitator's fee payer once; a failure is retried on the next request.
      init ??= server.initialize().catch((err: unknown) => {
        init = undefined;
        throw err;
      });
      await init;
      const adapter = new ExpressAdapter(req);
      const context: HTTPRequestContext = {
        adapter,
        path: req.path,
        method: req.method,
        ...(adapter.getHeader("payment-signature")
          ? { paymentHeader: adapter.getHeader("payment-signature") }
          : {}),
      };
      const result = await server.processHTTPRequest(context);
      if (result.type === "no-payment-required") {
        throw new Error(`${req.method} ${req.path} is not configured as a paid route`);
      }
      if (result.type === "payment-error") return sendInstructions(res, result.response);

      const { paymentPayload, paymentRequirements, cancellationDispatcher } = result;
      let work: Awaited<ReturnType<PaidRoute<P>["prepare"]>>;
      try {
        work = await route.prepare(req, paymentPayload);
      } catch (error) {
        await cancellationDispatcher.cancel({ reason: "handler_threw", error });
        throw error;
      }
      if ("refuse" in work) {
        await cancellationDispatcher.cancel({
          reason: "handler_failed",
          responseStatus: work.refuse.status,
        });
        return sendError(res, work.refuse.status, work.refuse.code, work.refuse.message);
      }
      if ("answer" in work) {
        await cancellationDispatcher.cancel({
          reason: "handler_failed",
          responseStatus: work.answer.status,
        });
        for (const [k, v] of Object.entries(work.answer.headers)) res.setHeader(k, v);
        res.setHeader("Cache-Control", "private, no-store");
        return void res.status(work.answer.status).json(work.answer.body);
      }

      const settled = await server.processSettlement(
        paymentPayload,
        paymentRequirements,
        result.declaredExtensions,
        { request: context },
        undefined,
        result.beforeHandlerSettlement,
      );
      if (!settled.success) return sendInstructions(res, settled.response);
      for (const [k, v] of Object.entries(settled.headers)) res.setHeader(k, v);
      res.setHeader("Cache-Control", "private, no-store");
      res.json(await route.deliver(work.ready, settled));
    };
    run().catch((err: unknown) => {
      if (err instanceof FacilitatorResponseError && !res.headersSent) {
        return sendError(
          res,
          502,
          "upstream_unavailable",
          "The payment facilitator did not answer. Try again in a minute.",
        );
      }
      next(err);
    });
  };
}

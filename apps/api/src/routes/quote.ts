// GET /v1/quote?account&from&to&network (free): the transaction count and the price.
import { QuoteQuery, QuoteResponse } from "@kashf/core";
import type { Router } from "express";
import { firstIssue, route, sendError } from "../http.ts";
import type { Quoter } from "../quote.ts";

export function quoteRoutes(router: Router, quoter: Quoter): void {
  router.get(
    "/v1/quote",
    route(async (req, res) => {
      const q = QuoteQuery.safeParse(req.query);
      if (!q.success) return sendError(res, 400, "bad_request", firstIssue(q.error.issues));
      if (q.data.network !== quoter.network) {
        return sendError(
          res,
          400,
          "wrong_network",
          `This Kashf serves Hedera ${quoter.network}. Ask with network=${quoter.network}.`,
        );
      }
      if (quoter.policy().state === "WindDown") {
        return sendError(
          res,
          503,
          "wind_down",
          "Kashf is winding down and takes no new paid work.",
        );
      }
      const quote = await quoter.quote(q.data);
      if ("refused" in quote) {
        return quote.refused === "unknown_account"
          ? sendError(res, 404, "not_found", quote.message)
          : sendError(res, 400, "bad_request", quote.message);
      }
      const body: QuoteResponse = QuoteResponse.parse({
        account: quote.account,
        network: quote.network,
        period: quote.period,
        transactions: quote.transactions,
        usd: quote.usd,
        pay: quote.pay,
        policy: quote.policy,
      });
      res.json(body);
    }),
  );
}

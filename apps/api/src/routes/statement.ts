// POST /v1/statement (x402): the paid statement of account (ARCHITECTURE "A paid statement").
// Before any payment: the request is checked and priced. After verify, before settle: the payer must
// be the account to be booked (ADR-005), else 403 and nothing is charged; then the facts are gathered
// and the statement built. After settle: ATTEST on kashf-attestations, then the reply with its links.
import { buildStatement, statementHash } from "@kashf/books";
import {
  SdkTxId,
  attestFor,
  StatementRequest,
  StatementResponse,
  hashscanTx,
  type Attest,
  type Network,
  type Statement,
} from "@kashf/core";
import { gatherStatementInput, type HubCache, type MirrorClient } from "@kashf/mirror";
import { mirrorTimer } from "../timing.ts";
import { x402HTTPResourceServer, type x402ResourceServer } from "@x402/core/server";
import type { HTTPRequestContext } from "@x402/core/server";
import { HBAR_ASSET_ID } from "@x402/hedera";
import type { RequestHandler, Router } from "express";
import { firstIssue, sendError } from "../http.ts";
import { templateNote } from "../note.ts";
import { paidRoute, type Refusal } from "../paid.ts";
import { paymentFacts } from "../payment.ts";
import type { Quote, Quoter } from "../quote.ts";

/** Publishes one ATTEST; resolves with the HCS submit transaction's ID (SDK form). */
export type AttestPublisher = (attest: Attest) => Promise<{ txId: string }>;

export type StatementRouteOptions = {
  quoter: Quoter;
  resourceServer: x402ResourceServer;
  client: MirrorClient;
  hubCache: HubCache;
  network: Network;
  /** KASHF: the account statements are paid to. */
  payTo: string;
  usdcTokenId: string;
  /** ADR-016: HBAR is offered on mainnet when ACCEPT_HBAR_MAINNET. */
  acceptHbar: boolean;
  params: {
    hops: number;
    hubMin: number;
    fundingWindowDays: number;
    facilitatorFeePayers: string[];
  };
  requestBudget: number;
  publish: AttestPublisher;
  /** The public page (WEB_PUBLIC_URL). */
  webUrl: string;
  log: (line: string) => void;
};

type Ready = { statement: Statement; hash: string; payTx: string };

const ROUTE = "POST /v1/statement";
const NETWORK = { mainnet: "hedera:mainnet", testnet: "hedera:testnet" } as const;

function refusal(status: number, code: Refusal["code"], message: string): { refuse: Refusal } {
  return { refuse: { status, code, message } };
}

export function statementRoutes(router: Router, o: StatementRouteOptions): void {
  const quoteOf = async (body: unknown): Promise<Quote> => {
    const q = await o.quoter.quote(StatementRequest.parse(body));
    if ("refused" in q) throw new Error(q.message);
    return q;
  };
  const amountOf = (q: Quote, asset: string) => {
    const option = q.pay.find((p) => p.asset === asset);
    if (!option) throw new Error(`no ${asset} price in the quote`);
    return option.amount;
  };
  const accepts = [
    {
      scheme: "exact",
      network: NETWORK[o.network],
      payTo: o.payTo,
      price: async (ctx: HTTPRequestContext) => ({
        asset: o.usdcTokenId,
        amount: amountOf(await quoteOf(ctx.adapter.getBody?.()), o.usdcTokenId),
      }),
    },
  ];
  if (o.acceptHbar && o.network === "mainnet") {
    accepts.push({
      scheme: "exact",
      network: NETWORK[o.network],
      payTo: o.payTo,
      price: async (ctx: HTTPRequestContext) => ({
        asset: HBAR_ASSET_ID,
        amount: amountOf(await quoteOf(ctx.adapter.getBody?.()), "HBAR"),
      }),
    });
  }
  const server = new x402HTTPResourceServer(o.resourceServer, {
    [ROUTE]: {
      accepts,
      description: "Kashf statement of account for the paying account",
      mimeType: "application/json",
    },
  });

  /** Everything that can be refused for free is refused here, before a 402 is ever issued. */
  const gate: RequestHandler = (req, res, next) => {
    const run = async () => {
      const r = StatementRequest.safeParse(req.body);
      if (!r.success) return sendError(res, 400, "bad_request", firstIssue(r.error.issues));
      if (r.data.ens !== undefined) {
        return sendError(
          res,
          501,
          "not_supported",
          "Statements for an ENS entity are not available yet. Ask for your own account without `ens`: " +
            "the payment must come from that account.",
        );
      }
      if (r.data.network !== o.network) {
        return sendError(
          res,
          400,
          "wrong_network",
          `This Kashf serves Hedera ${o.network}. Ask with network=${o.network}.`,
        );
      }
      if (o.quoter.policy().state === "WindDown") {
        return sendError(
          res,
          503,
          "wind_down",
          "Kashf is winding down and takes no new paid work.",
        );
      }
      const q = await o.quoter.quote(r.data);
      if ("refused" in q) {
        return q.refused === "unknown_account"
          ? sendError(res, 404, "not_found", q.message)
          : sendError(res, 400, "bad_request", q.message);
      }
      next();
    };
    run().catch(next);
  };

  const paid = paidRoute<Ready>(server, {
    prepare: async (req, payment) => {
      const facts = paymentFacts(payment);
      if ("error" in facts) return refusal(400, "bad_request", facts.error);
      const ask = StatementRequest.parse(req.body);
      if (facts.payer !== ask.account) {
        return refusal(
          403,
          "payer_not_subject",
          `The payment comes from ${facts.payer}, but the statement asked for is about ${ask.account}. ` +
            `Kashf books only the account that pays for its own statement: pay from ${ask.account}. ` +
            "Nothing was charged.",
        );
      }
      const q = await quoteOf(req.body);
      const took = mirrorTimer(o.client);
      const { input } = await gatherStatementInput({
        client: o.client,
        hubCache: o.hubCache,
        subject: ask.account,
        network: o.network,
        period: q.period,
        asOf: q.period.to,
        params: o.params,
        requestBudget: o.requestBudget,
      });
      o.log(`statement facts gathered: ${took()}`);
      const statement = buildStatement(input);
      return { ready: { statement, hash: statementHash(statement), payTx: facts.payTx } };
    },
    deliver: async (ready, settlement) => {
      // The settled transaction is the one the buyer signed; prefer the facilitator's own word.
      const payTx = SdkTxId.safeParse(settlement.transaction).success
        ? settlement.transaction
        : ready.payTx;
      const attest = attestFor(ready.statement, {
        hash: ready.hash,
        payTx,
        usdcTokenId: o.usdcTokenId,
      });
      let attestLink: string | null = null;
      try {
        const { txId } = await o.publish(attest);
        attestLink = hashscanTx(o.network, txId);
      } catch (err) {
        // The customer has paid: the statement is still delivered, and the miss is logged.
        o.log(`ATTEST not published for ${payTx}: ${(err as Error).message}`);
      }
      const body: StatementResponse = {
        statement: ready.statement,
        hash: ready.hash,
        note: templateNote(ready.statement, o.usdcTokenId),
        attest: attestLink ? attest : null,
        links: {
          settlement: hashscanTx(o.network, payTx),
          attest: attestLink,
          // The page opens on its default network: name ours, so a testnet statement shows there.
          page: `${o.webUrl}/?net=${o.network}&account=${encodeURIComponent(ready.statement.subject)}`,
        },
      };
      return StatementResponse.parse(body);
    },
  });

  router.post("/v1/statement", gate, paid);
}

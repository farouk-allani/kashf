// POST /v1/statement (x402): the paid statement of account (ARCHITECTURE "A paid statement").
// Before any payment: the request is checked and priced. After verify, before settle: the payer must
// be the account to be booked (ADR-005), else 403 and nothing is charged; then the facts are gathered
// and the statement built. After settle: ATTEST on kashf-attestations, then the reply with its links.
// A paid retry (ADR-028): if the payer's ATTEST for the same request is under 10 minutes old, the
// statement it attests is rebuilt and returned, and the new payment is never settled.
// An empty `{}` body is how a marketplace asks for the price (h402, T2.15): when an example input is
// set, `{}` is quoted as that input, so the price its test buyer signs is the price of the test buy.
// With `ens` (T3.1, ADR-009): the payer must be an account the name lists under ENSIP-28 with valid
// consent, checked before the 402 and again before settle; the statement consolidates every such
// account (transfers between them are internal), and its ATTEST names the entity.
import { buildStatement, statementHash } from "@kashf/books";
import {
  SdkTxId,
  attestFor,
  StatementRequest,
  StatementResponse,
  hashscanAtTimestamp,
  hashscanTx,
  consensusToIso,
  type Attest,
  type Network,
  type Statement,
} from "@kashf/core";
import {
  consentFor,
  encodeKashfRecord,
  ensName,
  kashfRecordFor,
  perimeterOf,
  type Entity,
} from "@kashf/ens";
import { gatherStatementInput, type HubCache, type MirrorClient } from "@kashf/mirror";
import { mirrorTimer } from "../timing.ts";
import { x402HTTPResourceServer, type x402ResourceServer } from "@x402/core/server";
import type { HTTPRequestContext } from "@x402/core/server";
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { HBAR_ASSET_ID } from "@x402/hedera";
// A sample reply for the discovery metadata: made-up accounts (the fixture's test checks them),
// built by the real engine.
import outputExample from "../../fixtures/discovery-output.json" with { type: "json" };
import { z } from "zod";
import type { RequestHandler, Router } from "express";
import type { AttestationIndex, StoredAttest } from "../attestations.ts";
import { firstIssue, sendError } from "../http.ts";
import type { NoteResult } from "@kashf/note";
import { amountsInWords, templateNote } from "../note.ts";
import { paidRoute, type Answer, type Refusal } from "../paid.ts";
import { paymentFacts } from "../payment.ts";
import type { Quote, Quoter } from "../quote.ts";
import { findPaidRetry } from "../retry.ts";

/** Publishes one ATTEST; resolves with the HCS submit transaction's ID (SDK form). */
export type AttestPublisher = (attest: Attest) => Promise<{ txId: string }>;

/** ENS entity statements (T3.1); absent, `ens` is refused with 501. */
export type EntityRouteOptions = {
  /** The entity a name declares on this network's Hedera chain (cached by the caller). */
  resolve: (name: string) => Promise<Entity>;
  /**
   * Sends the `kashf` text record on the entity's name through its one-key grant and resolves with
   * the transaction's explorer link once broadcast. Absent: records are not written.
   */
  writeRecord?: (entity: Entity, value: string) => Promise<string>;
  /** How long a reply may wait for the record to be sent (default 8 s); then it goes without. */
  writeTimeoutMs?: number;
};

const WRITE_TIMEOUT_MS = 8000;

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
  /** The Bazaar example input (H402_TEST_BUYER and its period, T2.15): `{}` is quoted as it. */
  example?: { account: string; from: string; to: string; network: Network };
  publish: AttestPublisher;
  /** Kashf's ATTESTs on kashf-attestations: a paid retry is answered from them (ADR-028). */
  attestations: AttestationIndex;
  /** The public page (WEB_PUBLIC_URL). */
  webUrl: string;
  entities?: EntityRouteOptions;
  /**
   * The examiner's note for a paid statement (T2.9, ADR-014): one inference bought from the ADR-008
   * supplier, guarded, or `template`. Absent: the template. Never changes the statement or its hash.
   */
  writeNote?: (statement: Statement, template: string) => Promise<NoteResult>;
  log: (line: string) => void;
  now?: () => number;
};

type Ready = { statement: Statement; hash: string; payTx: string; entity?: Entity };

const ROUTE = "POST /v1/statement";
const NETWORK = { mainnet: "hedera:mainnet", testnet: "hedera:testnet" } as const;

function refusal(status: number, code: Refusal["code"], message: string): { refuse: Refusal } {
  return { refuse: { status, code, message } };
}

/** Why the account cannot pay for the entity's statement, or undefined when it can (ADR-005). */
function consentRefusal(entity: Entity, account: string): string | undefined {
  const c = consentFor(entity, account);
  if (c.ok) return undefined;
  const why = c.reason === "not listed" ? "it is not listed there" : `its consent: ${c.reason}`;
  return (
    `${account} is not an account ${entity.name} lists with valid consent under ENSIP-28 (${why}). ` +
    `An entity's statement is paid for by one of its own declared accounts. Nothing was charged.`
  );
}

/** `{}`: a JSON object with no field at all. */
function isEmptyObject(body: unknown): boolean {
  return (
    typeof body === "object" && body !== null && !Array.isArray(body) && !Object.keys(body).length
  );
}

export function statementRoutes(router: Router, o: StatementRouteOptions): void {
  const now = o.now ?? (() => Date.now());
  /** The request a body stands for: `{}` is the example input, when one is set. */
  const requestOf = (body: unknown): unknown =>
    o.example && isEmptyObject(body) ? o.example : body;
  const pageLink = (subject: string) =>
    // The page opens on its default network: name ours, so a testnet statement shows there.
    `${o.webUrl}/?net=${o.network}&account=${encodeURIComponent(subject)}`;

  /**
   * The statement a prior ATTEST attests, rebuilt from the same public facts with its own method;
   * undefined when the hash differs (then the new payment buys a new statement).
   */
  const replay = async (prior: StoredAttest): Promise<Answer | undefined> => {
    const a = prior.message;
    const { input } = await gatherStatementInput({
      client: o.client,
      hubCache: o.hubCache,
      subject: a.subject,
      network: o.network,
      period: { from: a.from, to: a.to },
      asOf: a.asOf,
      params: o.params,
      requestBudget: o.requestBudget,
    });
    const statement = buildStatement({ ...input, method: a.method });
    const hash = statementHash(statement);
    if (hash !== a.hash) {
      o.log(`paid retry: ATTEST #${prior.sequence} rebuilds to another hash; a new statement`);
      return undefined;
    }
    const body: StatementResponse = {
      statement,
      hash,
      note: templateNote(statement, o.usdcTokenId),
      noteSource: "template",
      attest: a,
      links: {
        settlement: hashscanTx(o.network, a.payTx),
        attest: hashscanAtTimestamp(o.network, prior.consensusTimestamp),
        page: pageLink(statement.subject),
      },
    };
    return {
      status: 200,
      headers: { "Kashf-Already-Paid": a.payTx },
      body: StatementResponse.parse(body),
    };
  };

  /** The entity's declared accounts for an `ens` request; undefined for an account alone. */
  const perimeterFor = async (ask: StatementRequest): Promise<string[] | undefined> =>
    ask.ens !== undefined && o.entities
      ? perimeterOf(await o.entities.resolve(ask.ens))
      : undefined;
  const quoteFor = async (ask: StatementRequest) => {
    const accounts = await perimeterFor(ask);
    return o.quoter.quote({ ...ask, ...(accounts ? { accounts } : {}) });
  };
  const quoteOf = async (body: unknown): Promise<Quote> => {
    const q = await quoteFor(StatementRequest.parse(requestOf(body)));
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
  // Bazaar discovery (T2.15): a marketplace lists the route with the example input and test-buys it.
  // Declared only with an example: its account is the marketplace's test buyer, who pays for its own
  // statement (ADR-005). The resource server's bazaar extension adds the method (POST).
  const discovery = o.example
    ? declareDiscoveryExtension({
        bodyType: "json",
        input: o.example,
        inputSchema: z.toJSONSchema(StatementRequest, { io: "input" }),
        output: { example: outputExample },
      })
    : undefined;
  const server = new x402HTTPResourceServer(o.resourceServer, {
    [ROUTE]: {
      accepts,
      description: "Kashf statement of account for the paying account",
      mimeType: "application/json",
      serviceName: "Kashf",
      ...(discovery ? { extensions: discovery } : {}),
    },
  });

  /** Everything that can be refused for free is refused here, before a 402 is ever issued. */
  const gate: RequestHandler = (req, res, next) => {
    const run = async () => {
      const r = StatementRequest.safeParse(requestOf(req.body));
      if (!r.success) return sendError(res, 400, "bad_request", firstIssue(r.error.issues));
      if (r.data.ens !== undefined && !o.entities) {
        return sendError(
          res,
          501,
          "not_supported",
          "This Kashf does not take ENS entity statements. Ask for your own account without `ens`: " +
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
      if (r.data.ens !== undefined && o.entities) {
        try {
          ensName(r.data.ens);
        } catch {
          return sendError(res, 400, "bad_request", `"${r.data.ens}" is not a valid ENS name.`);
        }
        let entity: Entity;
        try {
          entity = await o.entities.resolve(r.data.ens);
        } catch (err) {
          o.log(`ENS read failed for ${r.data.ens}: ${(err as Error).message}`);
          return sendError(
            res,
            503,
            "upstream_unavailable",
            "The ENS name could not be read just now. Try again in a minute; nothing was charged.",
          );
        }
        const refused = consentRefusal(entity, r.data.account);
        if (refused) return sendError(res, 403, "consent_missing", refused);
      }
      if (o.quoter.policy().state === "WindDown") {
        return sendError(
          res,
          503,
          "wind_down",
          "Kashf is winding down and takes no new paid work.",
        );
      }
      const q = await quoteFor(r.data);
      if ("refused" in q) {
        return q.refused === "unknown_account"
          ? sendError(res, 404, "not_found", q.message)
          : sendError(res, 400, "bad_request", q.message);
      }
      next();
    };
    run().catch(next);
  };

  /**
   * After a paid entity statement and its ATTEST: the `kashf` record on the name, when the name
   * granted Kashf the key. Never fails the reply: a refusal, an error or a slow chain is logged and
   * the link is null.
   */
  const writeRecord = async (ready: Ready, attestLink: string | null): Promise<string | null> => {
    const entity = ready.entity;
    const write = o.entities?.writeRecord;
    if (!entity || !write) return null;
    if (!entity.kashfGrant) {
      o.log(`kashf record not written: ${entity.name} has not granted Kashf the key`);
      return null;
    }
    if (!attestLink) {
      o.log(`kashf record not written for ${entity.name}: no ATTEST to point to`);
      return null;
    }
    const s = ready.statement;
    const value = encodeKashfRecord(
      kashfRecordFor({
        from: consensusToIso(s.period.from),
        to: consensusToIso(s.period.to),
        ext: amountsInWords(s, "external", o.usdcTokenId),
        customers: s.customers.length,
        rel: amountsInWords(s, "related", o.usdcTokenId),
        attest: attestLink,
      }),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("timed out")),
        o.entities?.writeTimeoutMs ?? WRITE_TIMEOUT_MS,
      );
    });
    try {
      return await Promise.race([write(entity, value), timeout]);
    } catch (err) {
      o.log(`kashf record not written for ${entity.name}: ${(err as Error).message}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const paid = paidRoute<Ready>(server, {
    prepare: async (req, payment) => {
      if (isEmptyObject(req.body)) {
        return refusal(
          400,
          "bad_request",
          "An empty body only asks for the price of the example. Pay with the request itself " +
            "(account, from, to, network). Nothing was charged.",
        );
      }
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
      // The entity is read again: a consent withdrawn since the 402 is refused before settle.
      const entity =
        ask.ens !== undefined && o.entities ? await o.entities.resolve(ask.ens) : undefined;
      if (entity) {
        const refused = consentRefusal(entity, ask.account);
        if (refused) return refusal(403, "consent_missing", refused);
      } else {
        // ADR-028 covers an account's own statements only: an entity request is always a new one.
        await o.attestations.refresh({ force: true });
        const prior = findPaidRetry(o.attestations.forAccount(ask.account), {
          ask,
          payer: facts.payer,
          nowMs: now(),
        });
        const answer = prior && (await replay(prior));
        if (answer) {
          o.log(`paid retry: answered with ATTEST #${prior.sequence}; ${facts.payTx} not settled`);
          return { answer };
        }
      }
      const q = await quoteOf(req.body);
      const took = mirrorTimer(o.client);
      const declared = entity ? perimeterOf(entity).filter((a) => a !== ask.account) : [];
      const { input } = await gatherStatementInput({
        client: o.client,
        hubCache: o.hubCache,
        subject: ask.account,
        network: o.network,
        period: q.period,
        asOf: q.period.to,
        params: o.params,
        requestBudget: o.requestBudget,
        ...(entity
          ? {
              entity: entity.name,
              perimeter: [
                { account: ask.account, source: "subject" as const },
                ...declared.map((account) => ({ account, source: "ensip28" as const })),
              ],
            }
          : {}),
      });
      o.log(`statement facts gathered: ${took()}`);
      const statement = buildStatement(input);
      return {
        ready: {
          statement,
          hash: statementHash(statement),
          payTx: facts.payTx,
          ...(entity ? { entity } : {}),
        },
      };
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
      // The note is bought while the ATTEST is published: it never delays or changes either.
      const template = templateNote(ready.statement, o.usdcTokenId);
      const notePromise: Promise<NoteResult> = o.writeNote
        ? o.writeNote(ready.statement, template).catch((err: unknown) => ({
            note: template,
            source: "template" as const,
            reason: (err as Error).message,
          }))
        : Promise.resolve({ note: template, source: "template" as const });
      let attestLink: string | null = null;
      try {
        const { txId } = await o.publish(attest);
        attestLink = hashscanTx(o.network, txId);
      } catch (err) {
        // The customer has paid: the statement is still delivered, and the miss is logged.
        o.log(`ATTEST not published for ${payTx}: ${(err as Error).message}`);
      }
      const ensRecord = ready.entity ? await writeRecord(ready, attestLink) : undefined;
      const note = await notePromise;
      const bought = note.purchase?.tx;
      const noteLink =
        bought && SdkTxId.safeParse(bought).success ? hashscanTx(o.network, bought) : undefined;
      if (note.purchase) {
        o.log(
          `note inference bought: ${note.purchase.amount} to ${note.purchase.payTo} (${bought ?? "no settlement id"})`,
        );
      }
      if (note.reason) o.log(`note: template (${note.reason})`);
      const body: StatementResponse = {
        statement: ready.statement,
        hash: ready.hash,
        note: note.note,
        noteSource: note.source,
        attest: attestLink ? attest : null,
        links: {
          settlement: hashscanTx(o.network, payTx),
          attest: attestLink,
          page: pageLink(ready.statement.subject),
          ...(ensRecord === undefined ? {} : { ensRecord }),
          ...(noteLink ? { note: noteLink } : {}),
        },
      };
      return StatementResponse.parse(body);
    },
  });

  router.post("/v1/statement", gate, paid);
}

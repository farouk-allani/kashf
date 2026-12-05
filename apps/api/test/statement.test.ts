import { afterEach, describe, expect, it } from "vitest";
import { buildStatement, statementHash } from "@kashf/books";
import type { Attest } from "@kashf/core";
import { ErrorBody, StatementResponse, canonicalJSON, encodeMessage } from "@kashf/core";
import { HubCache, gatherStatementInput } from "@kashf/mirror";
import { decodePaymentRequiredHeader } from "@x402/core/http";
import { inspectHederaTransaction } from "@x402/hedera";
import outputExample from "../fixtures/discovery-output.json" with { type: "json" };
import { createApp } from "../src/app.ts";
import { AttestationIndex } from "../src/attestations.ts";
import { Quoter } from "../src/quote.ts";
import { parseKashfRecord, type Entity } from "@kashf/ens";
import type {
  AttestPublisher,
  EntityRouteOptions,
  StatementRouteOptions,
} from "../src/routes/statement.ts";
import { StandInFacilitator, payingFetch, resourceServer } from "./facilitator.ts";
import { FEE_PAYER } from "./hedera-tx.ts";
import { serve } from "./serve.ts";
import { Mirror, NOW_MS, PRICE, T0, USDC } from "./stubs.ts";

const KASHF = "0.0.5100";
const ATTEST_TOPIC = "0.0.5200";
const SUBJECT = "0.0.5001";
const CREATOR = "0.0.6001"; // created the subject
const CUSTOMER = "0.0.6100"; // no link to the subject
const CUSTOMER_CREATOR = "0.0.6200";
const CHILD = "0.0.5002"; // created by the subject: related
const STRANGER = "0.0.6300";
const TREASURY = "0.0.5003"; // declared on the entity's ENS name, created by the subject's creator
const ENTITY = "demo-entity.example.eth";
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

/** The Bazaar example input (T2.15): the period of the default request. */
const EXAMPLE = {
  account: SUBJECT,
  from: "2026-12-04T00:00:00Z",
  to: "2026-12-04T12:00:00Z",
  network: "testnet",
} as const;

async function setup(
  o: {
    publish?: AttestPublisher;
    example?: typeof EXAMPLE;
    busy?: boolean;
    entities?: EntityRouteOptions;
    writeNote?: StatementRouteOptions["writeNote"];
  } = {},
) {
  const m = world();
  if (o.entities) {
    // The entity's treasury moves HBAR to the subject: one entity, so the line is internal.
    m.world.account(TREASURY, { creator: CREATOR, at: T0 - 75_000 });
    m.world.tx({
      payer: TREASURY,
      at: T0 + 300,
      hbar: [
        [TREASURY, -500],
        [SUBJECT, 500],
      ],
    });
  }
  // 120 more transactions in the period: the price goes past the base (0.10 + 1 × 0.02).
  for (let i = 0; o.busy && i < 120; i++) {
    m.world.tx({
      payer: SUBJECT,
      at: T0 + 1000 + i,
      hbar: [
        [SUBJECT, -1],
        [CHILD, 1],
      ],
    });
  }
  const client = m.client();
  const f = new StandInFacilitator();
  const published: Attest[] = [];
  const logs: string[] = [];
  /** When the stand-in publisher's ATTEST reaches the topic (seconds); null: it does not. */
  const onTopic: { at: number | null } = { at: NOW_MS / 1000 - 5 };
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
      ...(o.example ? { example: o.example } : {}),
      ...(o.entities ? { entities: o.entities } : {}),
      ...(o.writeNote ? { writeNote: o.writeNote } : {}),
      webUrl: "https://kashf.test",
      log: (l) => logs.push(l),
      now: () => NOW_MS,
      attestations: new AttestationIndex({
        client,
        topicId: ATTEST_TOPIC,
        network: "testnet",
        kashfAccount: KASHF,
      }),
      publish:
        o.publish ??
        ((a) => {
          encodeMessage(a); // the real publisher refuses anything over 1000 bytes
          published.push(a);
          if (onTopic.at !== null) m.post(ATTEST_TOPIC, KASHF, canonicalJSON(a), onTopic.at);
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
  const postRaw = (pay: typeof fetch, body: unknown) =>
    pay(`${s.url}/v1/statement`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { m, client, f, published, logs, onTopic, post, postRaw };
}

const amountOf = (r: Response) =>
  decodePaymentRequiredHeader(r.headers.get("payment-required") ?? "").accepts.map((a) => a.amount);

describe("POST /v1/statement", () => {
  it("asks for payment with the metered price, in testnet USDC only", async () => {
    const { post } = await setup();
    const r = await post(fetch);
    expect(r.status).toBe(402);
    const req = decodePaymentRequiredHeader(r.headers.get("payment-required") ?? "");
    expect(req.accepts.map((a) => [a.asset, a.amount, a.payTo])).toEqual([[USDC, "100000", KASHF]]);
  });

  describe("Bazaar discovery metadata (T2.15, h402)", () => {
    type Bazaar = {
      info: { input: { type: string; method: string; bodyType: string; body: unknown } };
      schema: { properties: { input: { properties: { body: unknown } } } };
    };
    const bazaarOf = (r: Response) => {
      const req = decodePaymentRequiredHeader(r.headers.get("payment-required") ?? "");
      return { resource: req.resource, bazaar: req.extensions?.["bazaar"] as Bazaar | undefined };
    };

    it("declares the example input, its schema and the method, named Kashf", async () => {
      const { postRaw } = await setup({ example: EXAMPLE });
      const { resource, bazaar } = bazaarOf(await postRaw(fetch, {}));
      expect(resource.serviceName).toBe("Kashf");
      expect(bazaar?.info.input).toMatchObject({
        type: "http",
        method: "POST",
        bodyType: "json",
        body: EXAMPLE,
      });
      expect(bazaar?.schema.properties.input.properties.body).toMatchObject({
        type: "object",
        required: ["account", "from", "to", "network"],
      });
      // Agents build the call from the schema: it says whose account and which date format.
      const props = (
        bazaar?.schema.properties.input.properties.body as {
          properties: Record<string, { description?: string }>;
        }
      ).properties;
      expect(props["account"]?.description).toMatch(/payer's own account/);
      expect(props["from"]?.description).toMatch(/time zone/);
      expect(props["to"]?.description).toMatch(/time zone/);
    });

    it("shows a sample reply as the output example: the anonymized fixture", async () => {
      const { postRaw } = await setup({ example: EXAMPLE });
      const { bazaar } = bazaarOf(await postRaw(fetch, {}));
      const output = (bazaar?.info as { output?: { type?: string; example?: unknown } }).output;
      expect(output?.example).toEqual(outputExample);
    });

    it("declares nothing when no example input is set", async () => {
      const { post } = await setup();
      expect(bazaarOf(await post(fetch)).bazaar).toBeUndefined();
    });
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

  describe("a paid retry (ADR-028)", () => {
    it("answers with the statement already paid for and never settles the second payment", async () => {
      const { f, published, logs, post } = await setup();
      const first = StatementResponse.parse(await (await post(payingFetch(SUBJECT))).json());
      const r = await post(payingFetch(SUBJECT));
      expect(r.status).toBe(200);
      const again = StatementResponse.parse(await r.json());
      expect(again.hash).toBe(first.hash);
      expect(again.statement).toEqual(first.statement);
      expect(again.attest).toEqual(first.attest);
      expect(again.links.settlement).toBe(first.links.settlement);
      expect(again.links.attest).toBe(
        `https://hashscan.io/testnet/transaction/${NOW_MS / 1000 - 5}.000000002`,
      );
      expect(r.headers.get("kashf-already-paid")).toBe(first.attest?.payTx);
      expect(r.headers.get("payment-response")).toBeNull();
      expect(f.verified).toHaveLength(2);
      expect(f.settled).toHaveLength(1);
      expect(published).toHaveLength(1);
      expect(logs.some((l) => l.startsWith("paid retry: answered with ATTEST #1;"))).toBe(true);
    });

    it("matches an agent that sends `to = now` each time to the period Kashf covered", async () => {
      const { f, post } = await setup();
      const nowIso = (ms: number) => new Date(ms).toISOString();
      const first = StatementResponse.parse(
        await (await post(payingFetch(SUBJECT), { to: nowIso(NOW_MS) })).json(),
      );
      const r = await post(payingFetch(SUBJECT), { to: nowIso(NOW_MS + 1000) });
      expect(StatementResponse.parse(await r.json()).hash).toBe(first.hash);
      expect(f.settled).toHaveLength(1);
    });

    it("settles a new payment when the ATTEST is older than 10 minutes", async () => {
      const { f, published, onTopic, post } = await setup();
      onTopic.at = NOW_MS / 1000 - 601;
      await post(payingFetch(SUBJECT));
      const r = await post(payingFetch(SUBJECT));
      expect(r.status).toBe(200);
      expect(r.headers.get("kashf-already-paid")).toBeNull();
      expect(f.settled).toHaveLength(2);
      expect(published).toHaveLength(2);
    });

    it("settles a new payment for another period", async () => {
      const { f, post } = await setup();
      await post(payingFetch(SUBJECT));
      await post(payingFetch(SUBJECT), { from: "2026-12-04T00:00:01Z" });
      expect(f.settled).toHaveLength(2);
    });

    it("settles a new payment when the ATTEST does not rebuild to its hash", async () => {
      const { m, f, logs, onTopic, post } = await setup();
      onTopic.at = null;
      const first = StatementResponse.parse(await (await post(payingFetch(SUBJECT))).json());
      const wrong = { ...(first.attest as Attest), hash: "f".repeat(64) };
      m.post(ATTEST_TOPIC, KASHF, canonicalJSON(wrong), NOW_MS / 1000 - 5);
      const r = await post(payingFetch(SUBJECT));
      expect(r.status).toBe(200);
      expect(f.settled).toHaveLength(2);
      expect(logs.some((l) => l.includes("rebuilds to another hash"))).toBe(true);
    });
  });

  describe("an empty {} body (T2.15: a marketplace asks for the price with {})", () => {
    it("is quoted as the example input, so the price signed is the price of the test buy", async () => {
      const { postRaw } = await setup({ example: EXAMPLE, busy: true });
      const empty = await postRaw(fetch, {});
      expect(empty.status).toBe(402);
      const example = await postRaw(fetch, EXAMPLE);
      expect(amountOf(empty)).toEqual(["120000"]);
      expect(amountOf(empty)).toEqual(amountOf(example));
    });

    it("is a 400 when no example input is set", async () => {
      const { postRaw } = await setup();
      const r = await postRaw(fetch, {});
      expect(r.status).toBe(400);
      expect(ErrorBody.parse(await r.json()).error).toBe("bad_request");
    });

    it("is refused with 400 when paid, before anything is settled: the paid call names its account", async () => {
      const { f, published, postRaw } = await setup({ example: EXAMPLE });
      const r = await postRaw(payingFetch(SUBJECT), {});
      expect(r.status).toBe(400);
      expect(ErrorBody.parse(await r.json()).message).toContain("Nothing was charged.");
      expect(f.settled).toHaveLength(0);
      expect(published).toHaveLength(0);
    });

    it("is not the example when it has any field: a partial body is checked as usual", async () => {
      const { postRaw } = await setup({ example: EXAMPLE });
      const r = await postRaw(fetch, { account: SUBJECT });
      expect(r.status).toBe(400);
    });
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

  it("returns the bought note and links its purchase, with the statement and hash unchanged (T2.9)", async () => {
    const seen: string[] = [];
    const { post } = await setup({
      writeNote: (statement, template) => {
        seen.push(template);
        return Promise.resolve({
          note: "External revenue was 0.25 USDC from 1 customer.",
          source: "inference",
          purchase: {
            tx: `${FEE_PAYER}@${T0 + 90_001}.000000002`,
            amount: "3000",
            payTo: STRANGER,
            model: "maker/model-1",
          },
        });
      },
    });
    const body = StatementResponse.parse(await (await post(payingFetch(SUBJECT))).json());
    expect(body.note).toBe("External revenue was 0.25 USDC from 1 customer.");
    expect(body.noteSource).toBe("inference");
    expect(body.links.note).toBe(
      `https://hashscan.io/testnet/transaction/${FEE_PAYER}@${T0 + 90_001}.000000002`,
    );
    expect(body.hash).toBe(statementHash(body.statement));
    expect(seen[0]).toContain("External revenue");
  });

  it("falls back to the template note when the note writer fails", async () => {
    const plain = await setup();
    const reference = StatementResponse.parse(
      await (await plain.post(payingFetch(SUBJECT))).json(),
    );
    await close?.();
    const { post, logs } = await setup({
      writeNote: () => Promise.reject(new Error("supplier down")),
    });
    const body = StatementResponse.parse(await (await post(payingFetch(SUBJECT))).json());
    expect(body.noteSource).toBe("template");
    expect(body.note).toBe(reference.note);
    expect(body.hash).toBe(reference.hash);
    expect(body.links.note).toBeUndefined();
    expect(logs.some((l) => l.includes("note: template (supplier down)"))).toBe(true);
  });

  it.each([
    ["an ENS entity where entities are off", { ens: ENTITY }, 501, "not_supported"],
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

describe("POST /v1/statement with `ens` (T3.1, ENSIP-28)", () => {
  type Consent = { verified: boolean; reason: Entity["accounts"][number]["reason"] };
  const OK: Consent = { verified: true, reason: "verified" };
  const entity = (treasury: Consent = OK): Entity => ({
    name: ENTITY,
    resolver: `0x${"aa".repeat(20)}`,
    accounts: [
      { chainId: 296, evm: `0x${"01".repeat(20)}`, hederaId: SUBJECT, ...OK },
      { chainId: 296, evm: `0x${"02".repeat(20)}`, hederaId: TREASURY, ...treasury },
    ],
    kashfGrant: true,
    kashfRecord: null,
  });
  const resolving = (...answers: Entity[]) => {
    let i = 0;
    return {
      resolve: () => Promise.resolve(answers[Math.min(i++, answers.length - 1)] as Entity),
    };
  };

  it("consolidates the declared accounts: their transfer is internal, the ATTEST names the entity", async () => {
    const { client, f, published, post } = await setup({ entities: resolving(entity()) });
    const r = await post(payingFetch(SUBJECT), { ens: ENTITY });
    expect(r.status).toBe(200);
    const body = StatementResponse.parse(await r.json());
    const s = body.statement;
    expect(s.subject).toBe(SUBJECT);
    expect(s.entity).toBe(ENTITY);
    expect(s.perimeter).toEqual([
      { account: SUBJECT, source: "subject" },
      { account: TREASURY, source: "ensip28" },
    ]);
    const column = (cp: string) => s.lines.find((l) => l.counterparty === cp)?.column;
    expect(column(TREASURY)).toBe("internal");
    expect(column(CHILD)).toBe("related");
    expect(column(CUSTOMER)).toBe("external");
    expect(s.totals[USDC]).toMatchObject({ external: "250000", related: "100000" });
    expect(f.settled).toHaveLength(1);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ subject: SUBJECT, entity: ENTITY, hash: body.hash });
    expect(body.note).toContain(
      `Statement for the entity ${ENTITY} on Hedera testnet, 2026-12-04T00:00:00.000000000Z to`,
    );
    expect(body.note).toContain(
      `paid for by ${SUBJECT}: 2 accounts it declares under ENSIP-28 with valid consent ` +
        `(${SUBJECT}, ${TREASURY}). Transfers between them are internal and left out of the totals.`,
    );
    expect(body.note).toContain(
      `Related-party receipts: 0.1 USDC, from 1 account linked to the entity but not declared on ${ENTITY}.`,
    );
    expect(body.note).toContain("External revenue: 0.25 USDC from 1 distinct customer.");

    // Rebuilt from the same public facts and the same perimeter: same hash.
    const { input } = await gatherStatementInput({
      client,
      hubCache: new HubCache(),
      subject: SUBJECT,
      network: "testnet",
      period: s.period,
      asOf: s.asOf,
      params: PARAMS,
      requestBudget: 400,
      entity: ENTITY,
      perimeter: s.perimeter,
    });
    expect(statementHash(buildStatement(input))).toBe(body.hash);
  });

  it("refuses a payer whose consent is forged, before any payment is asked for", async () => {
    const forged = entity({ verified: false, reason: "signature mismatch" });
    const { f, published, post } = await setup({ entities: resolving(forged) });
    const r = await post(payingFetch(TREASURY), { account: TREASURY, ens: ENTITY });
    expect(r.status).toBe(403);
    const e = ErrorBody.parse(await r.json());
    expect(e.error).toBe("consent_missing");
    expect(e.message).toContain("signature mismatch");
    expect(e.message).toContain("Nothing was charged.");
    expect(f.verified).toHaveLength(0);
    expect(published).toHaveLength(0);
  });

  it("leaves an account with a forged consent out of the perimeter", async () => {
    const forged = entity({ verified: false, reason: "signature mismatch" });
    const { post } = await setup({ entities: resolving(forged) });
    const body = StatementResponse.parse(
      await (await post(payingFetch(SUBJECT), { ens: ENTITY })).json(),
    );
    expect(body.statement.perimeter).toEqual([{ account: SUBJECT, source: "subject" }]);
    expect(body.statement.lines.find((l) => l.counterparty === TREASURY)?.column).not.toBe(
      "internal",
    );
  });

  it("refuses an account the name does not list", async () => {
    const { f, post } = await setup({ entities: resolving(entity()) });
    const r = await post(payingFetch(STRANGER), { account: STRANGER, ens: ENTITY });
    expect(r.status).toBe(403);
    expect(ErrorBody.parse(await r.json()).message).toContain("it is not listed there");
    expect(f.verified).toHaveLength(0);
  });

  it("refuses before settle when the consent is gone by the time the payment is verified", async () => {
    const seen: { verified: unknown[] } = { verified: [] };
    const withdrawn = entity({ verified: false, reason: "expired" });
    const { f, published, post } = await setup({
      entities: {
        resolve: () => Promise.resolve(seen.verified.length ? withdrawn : entity()),
      },
    });
    seen.verified = f.verified;
    const r = await post(payingFetch(TREASURY), { account: TREASURY, ens: ENTITY });
    expect(r.status).toBe(403);
    expect(ErrorBody.parse(await r.json()).message).toContain("expired");
    expect(f.verified).toHaveLength(1);
    expect(f.settled).toHaveLength(0);
    expect(published).toHaveLength(0);
  });

  it("is a new statement even right after the account's own paid statement (no paid retry)", async () => {
    const { f, published, post } = await setup({ entities: resolving(entity()) });
    await post(payingFetch(SUBJECT));
    const r = await post(payingFetch(SUBJECT), { ens: ENTITY });
    expect(r.headers.get("kashf-already-paid")).toBeNull();
    expect(StatementResponse.parse(await r.json()).statement.entity).toBe(ENTITY);
    expect(f.settled).toHaveLength(2);
    expect(published.map((a) => a.entity)).toEqual([undefined, ENTITY]);
  });

  describe("the kashf record (one-key grant)", () => {
    const writer = (send: (value: string) => Promise<string>) => {
      const written: { name: string; value: string }[] = [];
      return {
        written,
        writeRecord: (e: Entity, value: string) => {
          written.push({ name: e.name, value });
          return send(value);
        },
      };
    };
    const ETHERSCAN = "https://sepolia.etherscan.example/tx/0xabc";

    it("is written after the ATTEST, summarizing it, and linked in the reply", async () => {
      const w = writer(() => Promise.resolve(ETHERSCAN));
      const { post } = await setup({ entities: { ...resolving(entity()), ...w } });
      const body = StatementResponse.parse(
        await (await post(payingFetch(SUBJECT), { ens: ENTITY })).json(),
      );
      expect(body.links.ensRecord).toBe(ETHERSCAN);
      expect(w.written).toHaveLength(1);
      expect(w.written[0]?.name).toBe(ENTITY);
      const record = parseKashfRecord(w.written[0]?.value);
      expect(record).toMatchObject({
        v: 1,
        ext: "0.25 USDC",
        rel: "0.1 USDC",
        customers: 1,
        attest: body.links.attest,
        from: "2026-12-04T00:00:00.000000000Z",
      });
      expect(record?.until).toBe(
        new Date(Date.parse(record?.to ?? "") + 30 * 86_400_000).toISOString(),
      );
    });

    it("is not written when the name has not granted Kashf the key", async () => {
      const w = writer(() => Promise.resolve(ETHERSCAN));
      const { logs, post } = await setup({
        entities: { ...resolving({ ...entity(), kashfGrant: false }), ...w },
      });
      const body = StatementResponse.parse(
        await (await post(payingFetch(SUBJECT), { ens: ENTITY })).json(),
      );
      expect(body.links.ensRecord).toBeNull();
      expect(w.written).toHaveLength(0);
      expect(logs.some((l) => l.includes("has not granted Kashf the key"))).toBe(true);
    });

    it("never holds the statement back: a failed or slow write leaves the link null", async () => {
      for (const send of [
        () => Promise.reject(new Error("nonce too low")),
        () => new Promise<string>(() => undefined),
      ]) {
        const w = writer(send);
        const { f, logs, post } = await setup({
          entities: { ...resolving(entity()), ...w, writeTimeoutMs: 50 },
        });
        const r = await post(payingFetch(SUBJECT), { ens: ENTITY });
        expect(r.status).toBe(200);
        const body = StatementResponse.parse(await r.json());
        expect(body.links.ensRecord).toBeNull();
        expect(body.attest).not.toBeNull();
        expect(f.settled).toHaveLength(1);
        expect(logs.some((l) => l.startsWith(`kashf record not written for ${ENTITY}`))).toBe(true);
        await close?.();
        close = undefined;
      }
    });

    it("is not written without an ATTEST to point to", async () => {
      const w = writer(() => Promise.resolve(ETHERSCAN));
      const { post } = await setup({
        entities: { ...resolving(entity()), ...w },
        publish: () => Promise.reject(new Error("HCS down")),
      });
      const body = StatementResponse.parse(
        await (await post(payingFetch(SUBJECT), { ens: ENTITY })).json(),
      );
      expect(body.links.ensRecord).toBeNull();
      expect(w.written).toHaveLength(0);
    });

    it("leaves an account's own statement without the field", async () => {
      const w = writer(() => Promise.resolve(ETHERSCAN));
      const { post } = await setup({ entities: { ...resolving(entity()), ...w } });
      const body = StatementResponse.parse(await (await post(payingFetch(SUBJECT))).json());
      expect(body.links.ensRecord).toBeUndefined();
      expect(w.written).toHaveLength(0);
    });
  });

  it("answers 503 when the name cannot be read, and 400 for a name that is not one", async () => {
    const down = { resolve: () => Promise.reject(new Error("rpc down")) };
    const { f, logs, post } = await setup({ entities: down });
    const r = await post(payingFetch(SUBJECT), { ens: ENTITY });
    expect(r.status).toBe(503);
    expect(ErrorBody.parse(await r.json()).error).toBe("upstream_unavailable");
    expect(logs.some((l) => l.includes("rpc down"))).toBe(true);
    const bad = await post(payingFetch(SUBJECT), { ens: "not a name!" });
    expect(bad.status).toBe(400);
    expect(f.verified).toHaveLength(0);
  });
});

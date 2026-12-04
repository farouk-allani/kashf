import { describe, expect, it } from "vitest";
import {
  AttestationsResponse,
  ErrorBody,
  QuoteQuery,
  QuoteResponse,
  StatementRequest,
  StatementResponse,
} from "../src/api.ts";
import { statementHash } from "../src/statement.ts";
import { sampleStatement } from "./sample.ts";

describe("StatementRequest", () => {
  it("parses ISO bounds into consensus timestamps", () => {
    const r = StatementRequest.parse({
      account: "0.0.5001",
      from: "2026-12-04T00:00:00Z",
      to: "2026-12-05T00:00:00Z",
      network: "mainnet",
    });
    expect(r).toEqual({
      account: "0.0.5001",
      from: "1796342400.000000000",
      to: "1796428800.000000000",
      network: "mainnet",
    });
  });

  it("accepts consensus timestamps as they are", () => {
    const r = StatementRequest.parse({
      account: "0.0.5001",
      from: "1796342400.000000000",
      to: "1796428800.000000001",
      network: "testnet",
      ens: "demo-entity-x.eth",
    });
    expect(r.to).toBe("1796428800.000000001");
    expect(r.ens).toBe("demo-entity-x.eth");
  });

  it.each([
    [
      "from after to",
      {
        account: "0.0.5001",
        from: "2026-12-05T00:00:00Z",
        to: "2026-12-04T00:00:00Z",
        network: "mainnet",
      },
    ],
    [
      "an empty period",
      {
        account: "0.0.5001",
        from: "2026-12-04T00:00:00Z",
        to: "2026-12-04T00:00:00Z",
        network: "mainnet",
      },
    ],
    [
      "a bad date",
      { account: "0.0.5001", from: "yesterday", to: "2026-12-04T00:00:00Z", network: "mainnet" },
    ],
    [
      "an unknown network",
      {
        account: "0.0.5001",
        from: "2026-12-03T00:00:00Z",
        to: "2026-12-04T00:00:00Z",
        network: "previewnet",
      },
    ],
    [
      "an ENS name over 128 characters",
      {
        account: "0.0.5001",
        from: "2026-12-03T00:00:00Z",
        to: "2026-12-04T00:00:00Z",
        network: "mainnet",
        ens: `${"a".repeat(125)}.eth`,
      },
    ],
    [
      "no account",
      { from: "2026-12-03T00:00:00Z", to: "2026-12-04T00:00:00Z", network: "mainnet" },
    ],
    [
      "an account that is not an entity ID",
      {
        account: "my-agent",
        from: "2026-12-03T00:00:00Z",
        to: "2026-12-04T00:00:00Z",
        network: "mainnet",
      },
    ],
    [
      "an unknown field",
      {
        account: "0.0.5001",
        from: "2026-12-03T00:00:00Z",
        to: "2026-12-04T00:00:00Z",
        network: "mainnet",
        subject: "0.0.5001",
      },
    ],
  ])("refuses %s", (_label, body) => {
    expect(StatementRequest.safeParse(body).success).toBe(false);
  });
});

describe("QuoteQuery and QuoteResponse", () => {
  it("parse a quote round trip", () => {
    const q = QuoteQuery.parse({
      account: "0.0.5001",
      from: "2026-12-01T00:00:00Z",
      to: "2026-12-04T00:00:00Z",
      network: "mainnet",
    });
    const response = {
      account: q.account,
      network: q.network,
      period: { from: q.from, to: q.to },
      transactions: 250,
      usd: "0.16",
      pay: [
        { asset: "0.0.8001", amount: "160000" },
        { asset: "HBAR", amount: "120000000" },
      ],
      policy: "Healthy",
    };
    expect(QuoteResponse.parse(JSON.parse(JSON.stringify(response)))).toEqual(response);
  });
});

describe("StatementResponse and AttestationsResponse", () => {
  const s = sampleStatement();
  const hash = statementHash(s);
  const attest = {
    v: 1 as const,
    t: "ATTEST" as const,
    subject: s.subject,
    net: s.network,
    from: s.period.from,
    to: s.period.to,
    asOf: s.asOf,
    method: "kashf-1" as const,
    ext: { "0.0.8001": "100000" },
    rel: { HBAR: "50000000" },
    cost: { HBAR: "8000" },
    customers: 1,
    payers: 1,
    hash,
    payTx: "0.0.7001@1796384171.754043167",
  };

  it("round-trip a statement response and keep the hash", () => {
    const body = {
      statement: s,
      hash,
      note: "One sale from an account with no link found within 3 hops.",
      attest,
      links: {
        settlement: "https://hashscan.io/testnet/transaction/0.0.7001@1796384171.754043167",
        attest: "https://hashscan.io/testnet/topic/0.0.9001/message/1",
        page: "https://kashf.example/check/0.0.5001",
      },
    };
    const back = StatementResponse.parse(JSON.parse(JSON.stringify(body)));
    expect(back).toEqual(body);
    expect(statementHash(back.statement)).toBe(back.hash);
  });

  it("round-trip an attestations list", () => {
    const body = {
      account: s.subject,
      network: s.network,
      attestations: [
        {
          sequence: 1,
          consensusTimestamp: "1796384180.000000001",
          link: "https://hashscan.io/testnet/topic/0.0.9001/message/1",
          message: attest,
        },
      ],
    };
    expect(AttestationsResponse.parse(JSON.parse(JSON.stringify(body)))).toEqual(body);
  });
});

describe("ErrorBody", () => {
  it("has a stable code and a sentence", () => {
    const e = { error: "payer_not_subject", message: "The payer is not the account being booked." };
    expect(ErrorBody.parse(e)).toEqual(e);
    expect(ErrorBody.safeParse({ error: "teapot", message: "x" }).success).toBe(false);
  });
});

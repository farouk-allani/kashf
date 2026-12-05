import { describe, expect, it } from "vitest";
import type { Statement } from "@kashf/core";
import {
  DEMO_MEMO,
  columnsView,
  findFlow,
  hashscanTxId,
  missingColumns,
  type MirrorTransfer,
} from "../src/demo.ts";

// Anonymized test accounts.
const SELLER = "0.0.9001";
const TREASURY = "0.0.9002";
const FACILITATOR = "0.0.9100";
const BUYER = "0.0.9200";
const memo = `${DEMO_MEMO}: internal transfer`;

const tx = (o: Partial<MirrorTransfer> & { transaction_id: string }): MirrorTransfer => ({
  consensus_timestamp: "1796400000.000000001",
  result: "SUCCESS",
  ...o,
});

const internal = tx({
  transaction_id: `${TREASURY}-1796400000-000000001`,
  memo_base64: btoa(memo),
  transfers: [
    { account: TREASURY, amount: -100_100_000 },
    { account: SELLER, amount: 100_000_000 },
    { account: "0.0.3", amount: 100_000 },
  ],
});
const sale = tx({
  transaction_id: `${FACILITATOR}-1796400100-000000002`,
  transfers: [
    { account: BUYER, amount: -50_000_000 },
    { account: SELLER, amount: 50_000_000 },
    { account: FACILITATOR, amount: -90_000 },
  ],
});

describe("findFlow", () => {
  it("finds a labelled plain transfer", () => {
    const f = { feePayer: TREASURY, from: TREASURY, to: SELLER, memo };
    expect(findFlow([sale, internal], f)).toBe(internal);
  });

  it("finds an x402 settlement by the facilitator's fee payer", () => {
    expect(findFlow([internal, sale], { feePayer: FACILITATOR, from: BUYER, to: SELLER })).toBe(
      sale,
    );
  });

  it.each([
    ["another memo", { feePayer: TREASURY, from: TREASURY, to: SELLER, memo: "x" }],
    ["another fee payer", { feePayer: BUYER, from: BUYER, to: SELLER }],
    ["the other direction", { feePayer: FACILITATOR, from: SELLER, to: BUYER }],
  ])("misses %s", (_label, f) => {
    expect(findFlow([internal, sale], f)).toBeUndefined();
  });

  it("ignores a failed transaction", () => {
    const failed = { ...sale, result: "INSUFFICIENT_PAYER_BALANCE" };
    expect(findFlow([failed], { feePayer: FACILITATOR, from: BUYER, to: SELLER })).toBeUndefined();
  });
});

describe("hashscanTxId", () => {
  it("turns a mirror ID into HashScan's form", () => {
    expect(hashscanTxId(`${TREASURY}-1796400000-000000001`)).toBe(
      `${TREASURY}@1796400000.000000001`,
    );
    expect(() => hashscanTxId("nope")).toThrow();
  });
});

describe("columnsView", () => {
  const line = (o: Partial<Statement["lines"][number]>) => ({
    tx: `${FACILITATOR}-1796400100-000000002`,
    ts: "1796400100.000000002",
    dir: "in",
    counterparty: BUYER,
    asset: "HBAR",
    amount: "50000000",
    kind: "sale",
    column: "external",
    evidence: [],
    ...o,
  });
  const statement = {
    lines: [
      line({}),
      line({
        counterparty: TREASURY,
        kind: "transfer",
        column: "internal",
        evidence: [],
      }),
      line({
        counterparty: "0.0.9300",
        column: "related",
        evidence: [
          { signal: "lineage", path: [TREASURY, "created", "0.0.9300"], detail: "created" },
        ],
      }),
      line({ counterparty: null, dir: "out", kind: "fee", column: "cost", amount: "90000" }),
    ],
  } as unknown as Statement;
  const names = new Map([
    [SELLER, "DEMO_SELLER"],
    [TREASURY, "DEMO_TREASURY"],
    [BUYER, "DEMO_EXTERNAL"],
    ["0.0.9300", "DEMO_RELATED"],
  ]);

  it("names accounts by role and gives each line its reason", () => {
    const view = columnsView(statement, names);
    expect(view.find((v) => v.column === "external")?.lines).toEqual([
      { text: "from DEMO_EXTERNAL: sale 50000000 HBAR", why: "no link found within 3 hops" },
    ]);
    expect(view.find((v) => v.column === "related")?.lines[0]?.why).toBe(
      "lineage: DEMO_TREASURY created DEMO_RELATED",
    );
    expect(view.find((v) => v.column === "cost")?.lines[0]?.text).toBe(
      "to network fee: fee 90000 HBAR",
    );
  });

  it("lists the demo columns still empty", () => {
    expect(missingColumns(columnsView(statement, names))).toEqual(["owner"]);
  });
});

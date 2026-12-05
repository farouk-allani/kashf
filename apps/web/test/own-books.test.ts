import { readFileSync } from "node:fs";
import { encodeMessage, type HcsMessage } from "@kashf/core";
import { HubCache, MirrorClient, replayFetch } from "@kashf/mirror";
import { describe, expect, it } from "vitest";
import type { NetworkConfig } from "../src/config.ts";
import { periodEnd, readOwnBooks } from "../src/data/own-books.ts";

type Recording = { subject: string; asOf: string; responses: Record<string, unknown> };
const rec = JSON.parse(
  readFileSync(
    new URL("../../../packages/mirror/fixtures/kashf-mainnet-launch.anon.json", import.meta.url),
    "utf8",
  ),
) as Recording;

// Placeholder IDs (the fixture's anonymized range); not real accounts.
const LEDGER = "0.0.9000101";
const net: NetworkConfig = {
  network: "mainnet",
  mirrorUrl: "https://mirror.test",
  usdcTokenId: "0.0.9000300",
  facilitatorFeePayers: ["0.0.7001"],
  kashfAccount: rec.subject,
  attestTopic: "0.0.9000100",
  ledgerTopic: LEDGER,
  apiUrl: null,
  evmChainId: null,
  rpcUrl: null,
};

const entry: HcsMessage = {
  v: 1,
  t: "ENTRY",
  tx: "0.0.9000001-1829981111-697933442",
  ts: "1829981111.697933442",
  dir: "in",
  cp: "0.0.9000002",
  asset: "HBAR",
  amount: "20000000000",
  kind: "transfer",
  column: "owner",
};
const daily: HcsMessage = {
  v: 1,
  t: "DAILY",
  day: "2027-12-28",
  totals: { HBAR: { ext: "0", rel: "0", own: "20000000000", oth: "1", cost: "5", net: "-5" } },
  customers: 0,
  hash: "a".repeat(64),
};

function ledgerPage(messages: { m: HcsMessage | string; payer: string }[]) {
  return {
    [`/api/v1/topics/${LEDGER}/messages?limit=100&order=asc`]: {
      messages: messages.map((x, i) => ({
        consensus_timestamp: `183000200${i}.000000000`,
        sequence_number: i + 1,
        payer_account_id: x.payer,
        message: Buffer.from(typeof x.m === "string" ? x.m : encodeMessage(x.m)).toString("base64"),
      })),
      links: { next: null },
    },
  };
}

describe("periodEnd", () => {
  it("is 30 seconds behind the clock", () => {
    expect(periodEnd(Date.UTC(2026, 11, 4, 12, 0, 30))).toBe("1796385600.000000000");
  });
});

describe("readOwnBooks", () => {
  it("rebuilds Kashf's statement from creation and summarises the ledger topic", async () => {
    const [secs = "0", frac = "0"] = rec.asOf.split(".");
    const nowMs = (Number(secs) + 30) * 1000 + Number(frac.slice(0, 3));
    expect(periodEnd(nowMs)).toBe(rec.asOf);
    const client = new MirrorClient({
      baseUrl: net.mirrorUrl,
      maxRps: 1000,
      fetch: replayFetch({
        ...rec.responses,
        ...ledgerPage([
          { m: entry, payer: rec.subject },
          { m: daily, payer: rec.subject },
          { m: entry, payer: "0.0.9000999" },
          { m: "garbage", payer: rec.subject },
        ]),
      }),
    });
    const books = await readOwnBooks({
      client,
      hubCache: new HubCache(),
      net,
      params: { hops: 3, hubMin: 25, fundingWindowDays: 7, facilitatorFeePayers: ["0.0.7001"] },
      requestBudget: 400,
      nowMs,
    });
    expect(books.statement.subject).toBe(rec.subject);
    expect(books.statement.totals["HBAR"]).toMatchObject({ ownerIn: "20000000000", external: "0" });
    expect(books.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(books.ledger.entries).toBe(1);
    expect(books.ledger.dailies.map((d) => d.daily.day)).toEqual(["2027-12-28"]);
    expect(books.ledger.invalid).toBe(2);
    expect(books.ledger.policy).toBeNull();
  });
});

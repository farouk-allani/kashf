// The page's check, replayed on the recorded (anonymized) fixture of Kashf's mainnet launch: an
// ATTEST built from that statement is read from a fake topic, the statement is rebuilt from the same
// mirror answers, and the hash matches; a tampered ATTEST lists what drifted.
import { readFileSync } from "node:fs";
import { buildStatement, statementHash } from "@kashf/books";
import { METHOD, attestFor, encodeMessage, type Attest, type Method } from "@kashf/core";
import { HubCache, MirrorClient, gatherStatementInput, replayFetch } from "@kashf/mirror";
import { describe, expect, it } from "vitest";
import type { NetworkConfig } from "../src/config.ts";
import {
  EntityNotSupported,
  latestFor,
  readAttestations,
  verifyAttestation,
  type StoredAttest,
} from "../src/data/rebuild.ts";

type Recording = { subject: string; asOf: string; responses: Record<string, unknown> };
const rec = JSON.parse(
  readFileSync(
    new URL("../../../packages/mirror/fixtures/kashf-mainnet-launch.anon.json", import.meta.url),
    "utf8",
  ),
) as Recording;
const info = rec.responses[`/api/v1/accounts/${rec.subject}?transactions=false`] as {
  created_timestamp: string;
};

// Placeholder IDs (the fixture's own anonymized range); not real accounts.
const TOPIC = "0.0.9000100";
const OTHER = "0.0.9000200";
const net: NetworkConfig = {
  network: "mainnet",
  mirrorUrl: "https://mirror.test",
  usdcTokenId: "0.0.9000300",
  facilitatorFeePayers: ["0.0.7001"],
  kashfAccount: rec.subject,
  attestTopic: TOPIC,
  ledgerTopic: "0.0.9000101",
  apiUrl: null,
  evmChainId: null,
  rpcUrl: null,
};
const params = { hops: 3, hubMin: 25, fundingWindowDays: 7, facilitatorFeePayers: ["0.0.7001"] };
const period = { from: info.created_timestamp, to: rec.asOf };

function client(responses: Record<string, unknown>) {
  return new MirrorClient({ baseUrl: net.mirrorUrl, maxRps: 1000, fetch: replayFetch(responses) });
}

async function publishedAttest(method?: Method, entity?: string): Promise<Attest> {
  const { input } = await gatherStatementInput({
    client: client(rec.responses),
    hubCache: new HubCache(),
    subject: rec.subject,
    network: "mainnet",
    period,
    asOf: rec.asOf,
    params,
    requestBudget: 400,
    ...(entity
      ? { entity, perimeter: [{ account: rec.subject, source: "subject" as const }] }
      : {}),
  });
  const s = buildStatement({ ...input, ...(method ? { method } : {}) });
  return attestFor(s, {
    hash: statementHash(s),
    payTx: "0.0.7001@1830000900.000000001",
    usdcTokenId: net.usdcTokenId,
  });
}

function topicPage(messages: { attest: unknown; payer: string }[]) {
  return {
    [`/api/v1/topics/${TOPIC}/messages?limit=100&order=asc`]: {
      messages: messages.map((m, i) => ({
        consensus_timestamp: `183000100${i}.000000000`,
        sequence_number: i + 1,
        payer_account_id: m.payer,
        message: Buffer.from(
          typeof m.attest === "string" ? m.attest : encodeMessage(m.attest as Attest),
        ).toString("base64"),
      })),
      links: { next: null },
    },
  };
}

async function check(attest: StoredAttest, declared?: string[]) {
  return verifyAttestation({
    client: client(rec.responses),
    hubCache: new HubCache(),
    net,
    params,
    requestBudget: 400,
    attest,
    ...(declared ? { declared } : {}),
  });
}

describe("readAttestations", () => {
  it("keeps Kashf's own ATTESTs on this network, newest first, and counts the rest", async () => {
    const a = await publishedAttest();
    const list = await readAttestations(
      client(
        topicPage([
          { attest: a, payer: rec.subject },
          { attest: a, payer: OTHER },
          { attest: "not json", payer: rec.subject },
          { attest: { ...a, net: "testnet" }, payer: rec.subject },
          { attest: { ...a, asOf: a.from }, payer: rec.subject },
        ]),
      ),
      net,
    );
    expect(list.all.map((x) => x.sequence)).toEqual([5, 1]);
    expect(list.invalid).toBe(3);
    expect(latestFor(list, rec.subject)?.sequence).toBe(5);
    expect(latestFor(list, OTHER)).toBeUndefined();
  });
});

describe("verifyAttestation", () => {
  it("rebuilds the published statement to the same hash", async () => {
    const a = await publishedAttest();
    const steps: string[] = [];
    const v = await verifyAttestation({
      client: client(rec.responses),
      hubCache: new HubCache(),
      net,
      params,
      requestBudget: 400,
      attest: { sequence: 1, consensusTimestamp: "1830001000.000000000", message: a },
      onStep: (s) => steps.push(s),
    });
    expect(v.equal).toBe(true);
    expect(v.hash).toBe(a.hash);
    expect(v.drift).toEqual([]);
    expect(v.statement.lines.length).toBeGreaterThan(0);
    expect(steps).toEqual(["facts", "rebuild", "hash"]);
  });

  it("rebuilds a kashf-1 ATTEST with kashf-1, published before the round trip (ADR-027)", async () => {
    const old = await publishedAttest("kashf-1");
    expect(old.method).toBe("kashf-1");
    expect(old.hash).not.toBe((await publishedAttest()).hash);
    const v = await check({
      sequence: 1,
      consensusTimestamp: "1830001000.000000000",
      message: old,
    });
    expect(v.equal).toBe(true);
    expect(v.statement.method).toBe("kashf-1");
    expect((await publishedAttest()).method).toBe(METHOD);
  });

  it("names what drifted when the published numbers differ", async () => {
    const a = await publishedAttest();
    const v = await check({
      sequence: 1,
      consensusTimestamp: "1830001000.000000000",
      message: { ...a, hash: "0".repeat(64), cost: { HBAR: "1" }, customers: 4 },
    });
    expect(v.equal).toBe(false);
    expect(v.drift).toEqual(["hash", "cost", "customers"]);
  });

  it("does not check an entity statement it cannot rebuild yet", async () => {
    const a = await publishedAttest();
    await expect(
      check({
        sequence: 1,
        consensusTimestamp: "1830001000.000000000",
        message: { ...a, entity: "example-entity.eth" },
      }),
    ).rejects.toBeInstanceOf(EntityNotSupported);
  });

  it("rebuilds an entity ATTEST with the perimeter its name declares now (ADR-030)", async () => {
    const a = await publishedAttest(undefined, "example-entity.eth");
    expect(a.entity).toBe("example-entity.eth");
    expect(a.hash).not.toBe((await publishedAttest()).hash);
    const v = await check({ sequence: 2, consensusTimestamp: "1830001000.000000000", message: a }, [
      rec.subject,
    ]);
    expect(v.equal).toBe(true);
    expect(v.statement.entity).toBe("example-entity.eth");
    expect(v.statement.perimeter).toEqual([{ account: rec.subject, source: "subject" }]);
  });
});

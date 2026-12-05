import { afterEach, describe, expect, it } from "vitest";
import { AttestationsResponse, ErrorBody, canonicalJSON } from "@kashf/core";
import { createApp } from "../src/app.ts";
import { AttestationIndex } from "../src/attestations.ts";
import { serve } from "./serve.ts";
import { sampleAttest } from "./samples.ts";
import { Mirror, T0 } from "./stubs.ts";

const TOPIC = "0.0.5200";
const KASHF = "0.0.5100";
const A = "0.0.5001";
const B = "0.0.5002";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

function topic(): Mirror {
  const m = new Mirror();
  m.post(TOPIC, KASHF, canonicalJSON(sampleAttest({ subject: A })), T0 + 1);
  m.post(
    TOPIC,
    "0.0.6666",
    canonicalJSON(sampleAttest({ subject: A, hash: "b".repeat(64) })),
    T0 + 2,
  );
  m.post(TOPIC, KASHF, "{not json", T0 + 3);
  m.post(TOPIC, KASHF, canonicalJSON(sampleAttest({ subject: B })), T0 + 4);
  m.post(TOPIC, KASHF, canonicalJSON(sampleAttest({ subject: A, net: "mainnet" })), T0 + 5);
  m.post(TOPIC, KASHF, canonicalJSON(sampleAttest({ subject: A, hash: "c".repeat(64) })), T0 + 6);
  return m;
}

describe("AttestationIndex", () => {
  it("keeps Kashf's valid ATTESTs, counts the rest, and reads only new messages after", async () => {
    const m = topic();
    let now = 0;
    const index = new AttestationIndex({
      client: m.client(),
      topicId: TOPIC,
      network: "testnet",
      kashfAccount: KASHF,
      now: () => now,
    });
    await index.refresh();
    expect(index.forAccount(A).map((a) => a.message.hash)).toEqual([
      "c".repeat(64),
      "a".repeat(64),
    ]);
    expect(index.forAccount(B)).toHaveLength(1);
    expect(index.invalid).toBe(2); // another payer, and not JSON
    expect(m.calls[0]).toBe(`/api/v1/topics/${TOPIC}/messages?limit=100&order=asc`);

    m.post(TOPIC, KASHF, canonicalJSON(sampleAttest({ subject: A, hash: "d".repeat(64) })), T0 + 7);
    await index.refresh(); // within minRefreshMs: no read
    expect(index.forAccount(A)).toHaveLength(2);
    now += 10_000;
    await index.refresh();
    expect(index.forAccount(A)[0]?.message.hash).toBe("d".repeat(64));
    expect(m.calls.at(-1)).toBe(
      `/api/v1/topics/${TOPIC}/messages?sequencenumber=gt:6&limit=100&order=asc`,
    );
  });

  it("reads at once when forced, even within minRefreshMs", async () => {
    const m = topic();
    const index = new AttestationIndex({
      client: m.client(),
      topicId: TOPIC,
      network: "testnet",
      kashfAccount: KASHF,
      now: () => 0,
    });
    await index.refresh();
    m.post(TOPIC, KASHF, canonicalJSON(sampleAttest({ subject: A, hash: "d".repeat(64) })), T0 + 7);
    await index.refresh();
    expect(index.forAccount(A)).toHaveLength(2);
    await Promise.all([index.refresh({ force: true }), index.refresh({ force: true })]);
    expect(index.forAccount(A)[0]?.message.hash).toBe("d".repeat(64));
    expect(index.forAccount(A)).toHaveLength(3);
  });

  it("follows links.next across pages", async () => {
    const m = new Mirror();
    for (let i = 0; i < 205; i++) {
      m.post(TOPIC, KASHF, canonicalJSON(sampleAttest({ subject: A })), T0 + i);
    }
    const index = new AttestationIndex({
      client: m.client(),
      topicId: TOPIC,
      network: "testnet",
      kashfAccount: KASHF,
    });
    await index.refresh();
    expect(index.forAccount(A, 1000)).toHaveLength(205);
    expect(m.calls).toHaveLength(3);
  });
});

describe("GET /v1/attestations/:account", () => {
  async function api() {
    const index = new AttestationIndex({
      client: topic().client(),
      topicId: TOPIC,
      network: "testnet",
      kashfAccount: KASHF,
    });
    const s = await serve(
      createApp({
        trustProxy: 0,
        rateLimitPerHour: 100,
        attestations: { index, network: "testnet", usdcTokenId: "0.0.8001" },
      }),
    );
    close = s.close;
    return s.url;
  }

  it("lists an account's attestations, newest first, with HashScan links", async () => {
    const url = await api();
    const r = await fetch(`${url}/v1/attestations/${A}`);
    expect(r.status).toBe(200);
    const body = AttestationsResponse.parse(await r.json());
    expect(body.attestations.map((a) => [a.sequence, a.link])).toEqual([
      [6, `https://hashscan.io/testnet/transaction/${T0 + 6}.000000002`],
      [1, `https://hashscan.io/testnet/transaction/${T0 + 1}.000000002`],
    ]);
  });

  it("answers an empty list for an account with none, and 400 for a bad ID", async () => {
    const url = await api();
    const none = AttestationsResponse.parse(
      await (await fetch(`${url}/v1/attestations/0.0.5999`)).json(),
    );
    expect(none.attestations).toEqual([]);
    const bad = await fetch(`${url}/v1/attestations/alice`);
    expect(bad.status).toBe(400);
    expect(ErrorBody.parse(await bad.json()).error).toBe("bad_request");
  });
});

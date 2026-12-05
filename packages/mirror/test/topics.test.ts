import { describe, expect, it } from "vitest";
import { canonicalJSON } from "@kashf/core";
import { MirrorClient } from "../src/client.ts";
import { readTopicMessages } from "../src/topics.ts";
import { BASE, FakeMirror } from "./fake.ts";

const TOPIC = "0.0.7700";
const KASHF = "0.0.7100";
const daily = {
  v: 1,
  t: "DAILY",
  day: "2026-12-03",
  totals: {},
  customers: 0,
  hash: "a".repeat(64),
};
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const msg = (seq: number, text: string, payer = KASHF) => ({
  consensus_timestamp: `${1796400000 + seq}.000000001`,
  sequence_number: seq,
  payer_account_id: payer,
  message: b64(text),
});
const client = (m: FakeMirror) =>
  new MirrorClient({ baseUrl: BASE, maxRps: 1000, fetch: m.fetch, sleep: m.sleep, now: m.now });

describe("readTopicMessages", () => {
  it("reads from the start without a sequence filter and follows links.next", async () => {
    const page2 = `/api/v1/topics/${TOPIC}/messages?sequencenumber=gt:1&limit=100&order=asc`;
    const m = new FakeMirror()
      .ok(`/api/v1/topics/${TOPIC}/messages?limit=100&order=asc`, {
        messages: [msg(1, canonicalJSON(daily))],
        links: { next: page2 },
      })
      .ok(page2, { messages: [msg(2, "not json", "0.0.7999")], links: { next: null } });
    const read = await readTopicMessages(client(m), TOPIC);
    expect(read.lastSequence).toBe(2);
    expect(read.messages.map((x) => [x.sequence, x.payer, x.decoded.ok])).toEqual([
      [1, KASHF, true],
      [2, "0.0.7999", false],
    ]);
    expect(read.messages[0]?.decoded).toEqual({ ok: true, message: daily });
    expect(read.messages[0]?.consensusTimestamp).toBe("1796400001.000000001");
  });

  it("asks only for messages after the given sequence number", async () => {
    const m = new FakeMirror().ok(
      `/api/v1/topics/${TOPIC}/messages?sequencenumber=gt:5&limit=100&order=asc`,
      { messages: [], links: { next: null } },
    );
    expect(await readTopicMessages(client(m), TOPIC, 5)).toEqual({ messages: [], lastSequence: 5 });
  });

  it("starts at a consensus timestamp when asked, and keeps the mirror's next link", async () => {
    const first = `/api/v1/topics/${TOPIC}/messages?timestamp=gte:1796400002.000000000&limit=100&order=asc`;
    const page2 = `/api/v1/topics/${TOPIC}/messages?timestamp=gte:1796400002.000000000&sequencenumber=gt:2&limit=100&order=asc`;
    const m = new FakeMirror()
      .ok(first, { messages: [msg(2, "b")], links: { next: page2 } })
      .ok(page2, { messages: [msg(3, "c")], links: { next: null } });
    const read = await readTopicMessages(client(m), TOPIC, 0, { since: "1796400002.000000000" });
    expect(read.messages.map((x) => x.sequence)).toEqual([2, 3]);
    expect(read.lastSequence).toBe(3);
  });

  it("treats a topic the mirror does not know as empty", async () => {
    const m = new FakeMirror().on(`/api/v1/topics/${TOPIC}/messages?limit=100&order=asc`, {
      status: 404,
    });
    expect(await readTopicMessages(client(m), TOPIC)).toEqual({ messages: [], lastSequence: 0 });
  });

  it("never returns a message twice when pages overlap", async () => {
    const page2 = `/api/v1/topics/${TOPIC}/messages?sequencenumber=gt:1&limit=100&order=asc`;
    const m = new FakeMirror()
      .ok(`/api/v1/topics/${TOPIC}/messages?limit=100&order=asc`, {
        messages: [msg(1, "a"), msg(2, "b")],
        links: { next: page2 },
      })
      .ok(page2, { messages: [msg(2, "b"), msg(3, "c")] });
    const read = await readTopicMessages(client(m), TOPIC);
    expect(read.messages.map((x) => x.sequence)).toEqual([1, 2, 3]);
  });
});

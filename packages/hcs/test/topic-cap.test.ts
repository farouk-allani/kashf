import { describe, expect, it } from "vitest";
import { MirrorClient } from "@kashf/mirror";
import { BASE, FakeMirror } from "../../mirror/test/fake.ts";
import { TopicCap, kashfMessagesOn } from "../src/topic-cap.ts";

// Made-up IDs: KASHF, its two topics, someone else.
const KASHF = "0.0.7100";
const ATTEST = "0.0.7701";
const LEDGER = "0.0.7702";
const OTHER = "0.0.7999";
const DEC4 = 1796342400; // 2026-12-04T00:00:00Z

describe("TopicCap", () => {
  it("reads today's count back before the first slot, so a restart does not reset the cap", async () => {
    const now = (DEC4 + 3_600) * 1000;
    const days: string[] = [];
    const cap = new TopicCap({
      max: 500,
      now: () => now,
      count: (day) => {
        days.push(day);
        return Promise.resolve(499);
      },
    });
    await cap.take();
    expect(days).toEqual(["2026-12-04"]);
    expect(cap.remaining()).toBe(0);
    await expect(cap.take()).rejects.toThrow("daily HCS cap of 500");
  });

  it("re-reads when its count is stale, so another writer's messages count too", async () => {
    let now = (DEC4 + 3_600) * 1000;
    let onTopics = 0;
    let reads = 0;
    const cap = new TopicCap({
      max: 10,
      now: () => now,
      maxAgeMs: 10_000,
      count: () => {
        reads++;
        return Promise.resolve(onTopics);
      },
    });
    await cap.take(); // read 1: 0 on the topics, 1 taken here
    onTopics = 1; // ours, now visible
    await cap.take(); // fresh: no read
    expect(reads).toBe(1);
    expect(cap.remaining()).toBe(8);
    onTopics = 2 + 5; // ours, plus 5 from the other writer
    now += 10_000;
    await cap.take(); // stale: read 2 sees 7, then takes one
    expect(reads).toBe(2);
    expect(cap.remaining()).toBe(2);
  });

  it("re-reads on a new UTC day and starts from that day's count", async () => {
    let now = (DEC4 + 86_399) * 1000;
    const days: string[] = [];
    const cap = new TopicCap({
      max: 3,
      now: () => now,
      maxAgeMs: 3_600_000,
      count: (day) => {
        days.push(day);
        return Promise.resolve(day === "2026-12-04" ? 3 : 1);
      },
    });
    await expect(cap.take()).rejects.toThrow("daily HCS cap of 3");
    now += 2_000;
    await cap.take();
    expect(days).toEqual(["2026-12-04", "2026-12-05"]);
    expect(cap.remaining()).toBe(1);
  });

  it("gives no slot while the count cannot be read back", async () => {
    let fail = true;
    const cap = new TopicCap({
      max: 5,
      now: () => DEC4 * 1000,
      count: () => (fail ? Promise.reject(new Error("mirror down")) : Promise.resolve(0)),
    });
    await expect(cap.take()).rejects.toThrow("mirror down");
    fail = false;
    await cap.take();
    expect(cap.remaining()).toBe(4);
  });

  it("shares one read between concurrent takes", async () => {
    let reads = 0;
    const cap = new TopicCap({
      max: 5,
      now: () => DEC4 * 1000,
      count: () => {
        reads++;
        return Promise.resolve(1);
      },
    });
    await Promise.all([cap.take(), cap.take(), cap.take()]);
    expect(reads).toBe(1);
    expect(cap.remaining()).toBe(1);
  });
});

describe("kashfMessagesOn", () => {
  const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
  const msg = (seq: number, at: number, payer = KASHF) => ({
    consensus_timestamp: `${at}.000000001`,
    sequence_number: seq,
    payer_account_id: payer,
    message: b64("{}"),
  });
  const since = `/messages?timestamp=gte:${DEC4}.000000000&limit=100&order=asc`;

  it("counts KASHF's messages of that UTC day on both topics, from the day's start only", async () => {
    const m = new FakeMirror()
      .ok(`/api/v1/topics/${ATTEST}${since}`, {
        messages: [msg(7, DEC4 + 10), msg(8, DEC4 + 20, OTHER)],
        links: { next: null },
      })
      .ok(`/api/v1/topics/${LEDGER}${since}`, {
        messages: [msg(30, DEC4 + 5), msg(31, DEC4 + 6), msg(32, DEC4 + 86_400)],
        links: { next: null },
      });
    const client = new MirrorClient({
      baseUrl: BASE,
      maxRps: 1000,
      fetch: m.fetch,
      sleep: m.sleep,
      now: m.now,
    });
    const count = kashfMessagesOn(client, { topics: [ATTEST, LEDGER], kashfAccount: KASHF });
    // Someone else's message and the next day's message do not count.
    expect(await count("2026-12-04")).toBe(3);
  });
});

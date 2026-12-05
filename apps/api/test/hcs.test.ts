import { describe, expect, it } from "vitest";
import { canonicalJSON, type Attest } from "@kashf/core";
import { TopicCap } from "@kashf/hcs";
import { attestPublisher } from "../src/hcs.ts";
import { sampleAttest } from "./samples.ts";

const NOW = Date.UTC(2026, 11, 4, 12);
/** A cap whose read-back finds `onTopics` of Kashf's messages already posted today. */
const capOf = (max: number, onTopics = 0) =>
  new TopicCap({ max, now: () => NOW, count: () => Promise.resolve(onTopics) });

describe("attestPublisher", () => {
  it("submits the canonical ATTEST to the topic and returns the transaction ID", async () => {
    const sent: [string, string][] = [];
    const publish = attestPublisher({
      topicId: "0.0.5200",
      cap: capOf(10),
      submit: (topic, text) => {
        sent.push([topic, text]);
        return Promise.resolve("0.0.5100@1796400000.000000001");
      },
    });
    const a = sampleAttest();
    expect(await publish(a)).toEqual({ txId: "0.0.5100@1796400000.000000001" });
    expect(sent).toEqual([["0.0.5200", canonicalJSON(a)]]);
  });

  it("refuses an invalid ATTEST before submitting or using the cap", async () => {
    let submits = 0;
    const cap = capOf(1);
    const publish = attestPublisher({
      topicId: "0.0.5200",
      cap,
      submit: () => {
        submits++;
        return Promise.resolve("x");
      },
    });
    const bad = { ...sampleAttest(), hash: "not a hash" } as Attest;
    await expect(publish(bad)).rejects.toThrow();
    expect(submits).toBe(0);
    await publish(sampleAttest());
    await expect(publish(sampleAttest())).rejects.toThrow("daily HCS cap");
    expect(submits).toBe(1);
  });

  it("counts what today's topics already hold, so a restart does not reset the cap", async () => {
    let submits = 0;
    const days: string[] = [];
    const publish = attestPublisher({
      topicId: "0.0.5200",
      cap: new TopicCap({
        max: 3,
        now: () => NOW,
        count: (day) => {
          days.push(day);
          return Promise.resolve(3); // ATTESTs and the worker's ENTRY/DAILY posted before the restart
        },
      }),
      submit: () => {
        submits++;
        return Promise.resolve("x");
      },
    });
    await expect(publish(sampleAttest())).rejects.toThrow("daily HCS cap of 3");
    expect(days).toEqual(["2026-12-04"]);
    expect(submits).toBe(0);
  });
});

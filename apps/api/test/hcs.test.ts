import { describe, expect, it } from "vitest";
import { canonicalJSON, type Attest } from "@kashf/core";
import { DailyCap, attestPublisher } from "../src/hcs.ts";
import { sampleAttest } from "./samples.ts";

describe("DailyCap", () => {
  it("allows the cap per UTC day, then refuses until the next day", () => {
    let now = Date.UTC(2026, 11, 4, 23, 0, 0);
    const cap = new DailyCap(2, () => now);
    cap.take();
    cap.take();
    expect(() => cap.take()).toThrow("daily HCS cap of 2");
    now = Date.UTC(2026, 11, 5, 0, 0, 1);
    expect(() => cap.take()).not.toThrow();
  });
});

describe("attestPublisher", () => {
  it("submits the canonical ATTEST to the topic and returns the transaction ID", async () => {
    const sent: [string, string][] = [];
    const publish = attestPublisher({
      topicId: "0.0.5200",
      cap: new DailyCap(10),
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
    const cap = new DailyCap(1);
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
});

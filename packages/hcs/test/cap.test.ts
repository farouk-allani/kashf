import { describe, expect, it } from "vitest";
import { DailyCap } from "../src/cap.ts";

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

  it("starts today's count from a seed read back from a topic", () => {
    const now = Date.UTC(2026, 11, 4, 12, 0, 0);
    const cap = new DailyCap(5, () => now);
    cap.seed("2026-12-04", 4);
    expect(cap.remaining()).toBe(1);
    cap.take();
    expect(() => cap.take()).toThrow("daily HCS cap of 5");
  });

  it("ignores a seed for another day and never lowers the count", () => {
    const now = Date.UTC(2026, 11, 4, 12, 0, 0);
    const cap = new DailyCap(5, () => now);
    cap.seed("2026-12-03", 5);
    expect(cap.remaining()).toBe(5);
    cap.take();
    cap.take();
    cap.seed("2026-12-04", 1);
    expect(cap.remaining()).toBe(3);
  });

  it("forgets a seed when the day changes", () => {
    let now = Date.UTC(2026, 11, 4, 23, 59, 0);
    const cap = new DailyCap(3, () => now);
    cap.seed("2026-12-04", 3);
    expect(cap.remaining()).toBe(0);
    now = Date.UTC(2026, 11, 5, 0, 0, 1);
    expect(cap.remaining()).toBe(3);
  });
});

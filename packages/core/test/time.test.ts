import { describe, expect, it } from "vitest";
import { consensusToIso, isoToConsensus, nextUtcDay, utcDay, utcDayBounds } from "../src/time.ts";

describe("isoToConsensus", () => {
  it("agrees with Date for many instants across years, months and leap days", () => {
    const starts = [0, 951782400000, 1709164800000, 1796364000000, 4102444800000];
    for (const start of starts) {
      for (let i = 0; i < 400; i++) {
        const ms = start + i * 86_399_123;
        const iso = new Date(ms).toISOString();
        const expected = `${Math.floor(ms / 1000)}.${String((ms % 1000) * 1e6).padStart(9, "0")}`;
        expect(isoToConsensus(iso)).toBe(expected);
      }
    }
  });

  it("keeps nanoseconds and applies offsets", () => {
    expect(isoToConsensus("2026-12-04T05:00:00.123456789Z")).toBe("1796360400.123456789");
    expect(isoToConsensus("2026-12-04T00:00:00-05:00")).toBe("1796360400.000000000");
    expect(isoToConsensus("2026-12-04T06:30:00+01:30")).toBe("1796360400.000000000");
  });

  it.each([
    ["a date without a time", "2026-12-04"],
    ["no time zone", "2026-12-04T05:00:00"],
    ["Feb 30", "2026-02-30T00:00:00Z"],
    ["Feb 29 in a common year", "2026-02-29T00:00:00Z"],
    ["a leap second", "2026-12-31T23:59:60Z"],
    ["hour 24", "2026-12-04T24:00:00Z"],
    ["before 1970", "1969-12-31T23:59:59Z"],
    ["more than 9 fraction digits", "2026-12-04T05:00:00.1234567890Z"],
  ])("refuses %s", (_label, iso) => {
    expect(() => isoToConsensus(iso)).toThrow();
  });

  it("accepts Feb 29 in a leap year", () => {
    expect(isoToConsensus("2028-02-29T00:00:00Z")).toBe(
      `${Date.UTC(2028, 1, 29) / 1000}.000000000`,
    );
  });
});

describe("consensusToIso and utcDay", () => {
  it("round-trips with isoToConsensus", () => {
    for (const ts of ["0.000000000", "1796384177.189869104", "4102444799.999999999"]) {
      expect(isoToConsensus(consensusToIso(ts))).toBe(ts);
    }
  });

  it("writes UTC with nanoseconds", () => {
    expect(consensusToIso("1796384177.189869104")).toBe("2026-12-04T11:36:17.189869104Z");
    expect(utcDay("1796384177.189869104")).toBe("2026-12-04");
  });
});

describe("UTC day helpers", () => {
  it("bound a UTC day from its first to its last nanosecond", () => {
    expect(utcDayBounds("2026-12-04")).toEqual({
      from: "1796342400.000000000",
      to: "1796428799.999999999",
    });
    expect(utcDay(utcDayBounds("2026-12-04").to)).toBe("2026-12-04");
  });

  it("step to the next day across months and years", () => {
    expect(nextUtcDay("2026-12-04")).toBe("2026-12-05");
    expect(nextUtcDay("2026-11-30")).toBe("2026-12-01");
    expect(nextUtcDay("2026-12-31")).toBe("2027-01-01");
    expect(nextUtcDay("2028-02-28")).toBe("2028-02-29");
  });
});

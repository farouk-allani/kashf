import { describe, expect, it } from "vitest";
import { displayDecimal, shortHash, showAmount, showDateTime } from "../src/lib/format.ts";

const USDC = "0.0.5"; // placeholder token ID

describe("format", () => {
  it.each([
    ["200", "200"],
    ["2.29517807", "2.2951"],
    ["1234567.5", "1,234,567.5"],
    ["0.00000001", "0.00000001"],
    ["-2.29517807", "−2.2951"],
    ["0", "0"],
  ])("shows %s as %s", (input, out) => expect(displayDecimal(input)).toBe(out));

  it("shows HBAR, USDC and unknown tokens with their unit and the exact value", () => {
    expect(showAmount("20000000000", "HBAR", USDC)).toMatchObject({ value: "200", unit: "HBAR" });
    expect(showAmount("100000", USDC, USDC)).toMatchObject({
      value: "0.1",
      unit: "USDC",
      exact: "0.1 USDC",
    });
    expect(showAmount("42", "0.0.9", USDC)).toMatchObject({ value: "42", exact: "42 units" });
  });

  it("shows UTC times and short hashes", () => {
    expect(showDateTime("1796385600.000000000")).toBe("04 Dec, 12:00 UTC");
    expect(shortHash("a".repeat(64))).toBe(`${"a".repeat(10)}…${"a".repeat(6)}`);
  });
});

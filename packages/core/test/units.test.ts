import { describe, expect, it } from "vitest";
import {
  Amount,
  addAmounts,
  compareAmounts,
  fromSmallest,
  HBAR_DECIMALS,
  negateAmount,
  PositiveAmount,
  subAmounts,
  sumAmounts,
  toSmallest,
  USDC_DECIMALS,
} from "../src/units.ts";

describe("Amount schema", () => {
  it.each(["0", "1", "-1", "99999999999999999999", "-123456789012345678901234"])(
    "accepts %s",
    (v) => {
      expect(Amount.safeParse(v).success).toBe(true);
    },
  );

  it.each(["", "-0", "01", "+1", "1.0", "1e6", " 1", "abc"])("refuses %j", (v) => {
    expect(Amount.safeParse(v).success).toBe(false);
  });

  it("PositiveAmount refuses negatives", () => {
    expect(PositiveAmount.safeParse("-5").success).toBe(false);
    expect(PositiveAmount.safeParse("5").success).toBe(true);
  });
});

describe("arithmetic", () => {
  it("adds and subtracts beyond 2^53 without losing a unit", () => {
    expect(addAmounts("9007199254740993", "1")).toBe("9007199254740994");
    expect(subAmounts("100", "250")).toBe("-150");
    expect(sumAmounts(["1", "2", "-3", "10"])).toBe("10");
    expect(sumAmounts([])).toBe("0");
    expect(negateAmount("0")).toBe("0");
    expect(negateAmount("-7")).toBe("7");
  });

  it("compares", () => {
    expect(compareAmounts("2", "10")).toBe(-1);
    expect(compareAmounts("10", "10")).toBe(0);
    expect(compareAmounts("-1", "-2")).toBe(1);
  });

  it("refuses a malformed operand instead of guessing", () => {
    expect(() => addAmounts("1.5", "1")).toThrow(/not an amount/);
  });
});

describe("decimal conversion", () => {
  it.each([
    ["0.10", USDC_DECIMALS, "100000"],
    ["1.00", USDC_DECIMALS, "1000000"],
    ["2", USDC_DECIMALS, "2000000"],
    ["200", HBAR_DECIMALS, "20000000000"],
    ["0.00000001", HBAR_DECIMALS, "1"],
    ["-1.5", HBAR_DECIMALS, "-150000000"],
  ])("toSmallest(%s, %i) = %s", (decimal, decimals, units) => {
    expect(toSmallest(decimal, decimals)).toBe(units);
  });

  it("refuses more decimals than the asset has (no silent rounding)", () => {
    expect(() => toSmallest("0.0000001", USDC_DECIMALS)).toThrow(/more than 6 decimal places/);
    expect(() => toSmallest("1,5", USDC_DECIMALS)).toThrow(/not a decimal/);
  });

  it.each([
    ["100000", USDC_DECIMALS, "0.1"],
    ["2000000", USDC_DECIMALS, "2"],
    ["1", HBAR_DECIMALS, "0.00000001"],
    ["0", HBAR_DECIMALS, "0"],
    ["-150000000", HBAR_DECIMALS, "-1.5"],
  ])("fromSmallest(%s, %i) = %s", (units, decimals, decimal) => {
    expect(fromSmallest(units, decimals)).toBe(decimal);
  });

  it("round-trips", () => {
    for (const d of ["0.000001", "12.5", "999999.999999", "-3.25"]) {
      expect(fromSmallest(toSmallest(d, USDC_DECIMALS), USDC_DECIMALS)).toBe(d);
    }
  });
});

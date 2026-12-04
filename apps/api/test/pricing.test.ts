import { describe, expect, it } from "vitest";
import { formatUsd, tinybarsFor, usdcPrice } from "../src/pricing.ts";
import { PRICE } from "./stubs.ts";

describe("usdcPrice", () => {
  it.each([
    [0, 1, 100_000n],
    [99, 1, 100_000n],
    [100, 1, 120_000n],
    [250, 1, 140_000n],
    [4_499, 1, 980_000n],
    [10_000, 1, 1_000_000n],
    [0, 1.5, 150_000n],
    [4_000, 1.5, 1_000_000n],
  ])("%i transactions × %d → %d micro-USDC", (tx, factor, want) => {
    expect(usdcPrice(tx, PRICE, factor)).toBe(want);
  });

  it("refuses a negative count or a factor under 1", () => {
    expect(() => usdcPrice(-1, PRICE)).toThrow();
    expect(() => usdcPrice(1.5, PRICE)).toThrow();
    expect(() => usdcPrice(1, PRICE, 0.5)).toThrow();
  });
});

describe("tinybarsFor", () => {
  it("converts at the network rate and rounds up", () => {
    // $0.12 per HBAR: $0.10 = 0.8333… HBAR
    expect(tinybarsFor(100_000n, { cent_equivalent: 12, hbar_equivalent: 1 })).toBe(83_333_334n);
    // 30000 HBAR for 360000 cents is also $0.12
    expect(tinybarsFor(100_000n, { cent_equivalent: 360_000, hbar_equivalent: 30_000 })).toBe(
      83_333_334n,
    );
    expect(tinybarsFor(120_000n, { cent_equivalent: 12, hbar_equivalent: 1 })).toBe(100_000_000n);
  });

  it("refuses a zero rate", () => {
    expect(() => tinybarsFor(1n, { cent_equivalent: 0, hbar_equivalent: 1 })).toThrow();
  });
});

describe("formatUsd", () => {
  it("writes dollars with at least two decimals", () => {
    expect(formatUsd(100_000n)).toBe("0.10");
    expect(formatUsd(1_000_000n)).toBe("1.00");
    expect(formatUsd(125_000n)).toBe("0.125");
  });
});

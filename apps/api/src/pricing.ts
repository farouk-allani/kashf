// Metered price (ADR-012, ADR-016): base + per 100 transactions in the period, times the policy's
// price factor, capped. Computed in USDC micro-units (integers), never with float money. HBAR is
// the same USD amount at the mirror node's network exchange rate, rounded up to a whole tinybar.
import { USDC_DECIMALS, fromSmallest } from "@kashf/core";

export type PriceConfig = { base: string; per100Tx: string; cap: string };

/** USD price in USDC micro-units for `txCount` transactions (every full 100 adds `per100Tx`). */
export function usdcPrice(txCount: number, p: PriceConfig, factor = 1): bigint {
  if (!Number.isInteger(txCount) || txCount < 0) throw new Error("txCount must be a whole number");
  if (!(factor >= 1)) throw new Error("the price factor is at least 1");
  const raw = BigInt(p.base) + BigInt(Math.floor(txCount / 100)) * BigInt(p.per100Tx);
  const scaled = factor === 1 ? raw : BigInt(Math.ceil(Number(raw) * factor));
  const cap = BigInt(p.cap);
  return scaled > cap ? cap : scaled;
}

/** The mirror node's `/api/v1/network/exchangerate` → `current_rate`: cents per `hbar_equivalent`. */
export type ExchangeRate = { cent_equivalent: number; hbar_equivalent: number };

/** USDC micro-units → tinybars at the network rate, rounded up (never under the USD price). */
export function tinybarsFor(usdcMicro: bigint, rate: ExchangeRate): bigint {
  const cents = BigInt(rate.cent_equivalent);
  const hbars = BigInt(rate.hbar_equivalent);
  if (cents <= 0n || hbars <= 0n) throw new Error("the exchange rate must be positive");
  // usd = micro / 1e6; usdPerHbar = cents / hbars / 100; tinybars = usd / usdPerHbar * 1e8
  const numerator = usdcMicro * hbars * 10_000n;
  return (numerator + cents - 1n) / cents;
}

/** Micro-units → "0.10", "1.00", "0.125": at least two decimals, as people write dollars. */
export function formatUsd(usdcMicro: bigint): string {
  const s = fromSmallest(usdcMicro.toString(), USDC_DECIMALS);
  const [whole = "0", fraction = ""] = s.split(".");
  return `${whole}.${fraction.padEnd(2, "0")}`;
}

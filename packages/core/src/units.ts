// Amounts are integer strings in an asset's smallest unit (tinybars for HBAR, 10^-6 for USDC).
// Strings, not numbers: a 20-digit amount does not fit in a double, and the statement hash must not
// depend on float formatting. Arithmetic goes through BigInt and back.
import { z } from "zod";

export const HBAR_DECIMALS = 8;
export const USDC_DECIMALS = 6;

/** The asset key for HBAR; every other asset is keyed by its token ID. */
export const HBAR = "HBAR";

/** A signed integer string with no leading zeros, no plus sign and no "-0". */
const AMOUNT_RE = /^(0|-?[1-9][0-9]*)$/;

export const Amount = z
  .string()
  .regex(AMOUNT_RE, "amount must be an integer string in smallest units");
export type Amount = z.infer<typeof Amount>;

/** A non-negative amount: a single line moves value one way, so its amount is never negative. */
export const PositiveAmount = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/, "amount must be a non-negative integer string in smallest units");

export function isAmount(value: string): boolean {
  return AMOUNT_RE.test(value);
}

function big(amount: string): bigint {
  if (!AMOUNT_RE.test(amount)) throw new Error(`not an amount in smallest units: "${amount}"`);
  return BigInt(amount);
}

export function addAmounts(a: string, b: string): string {
  return (big(a) + big(b)).toString();
}

export function subAmounts(a: string, b: string): string {
  return (big(a) - big(b)).toString();
}

export function sumAmounts(amounts: readonly string[]): string {
  return amounts.reduce((total, a) => total + big(a), 0n).toString();
}

export function negateAmount(a: string): string {
  return (-big(a)).toString();
}

/** -1, 0 or 1, for sorting. */
export function compareAmounts(a: string, b: string): -1 | 0 | 1 {
  const x = big(a);
  const y = big(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * A decimal string ("0.10", "2", "-1.5") → smallest units ("100000" for 6 decimals). Refuses more
 * fraction digits than the asset has, so a price can never be rounded silently.
 */
export function toSmallest(decimal: string, decimals: number): string {
  const m = /^(-?)([0-9]+)(?:\.([0-9]+))?$/.exec(decimal.trim());
  if (!m) throw new Error(`not a decimal amount: "${decimal}"`);
  const [, sign = "", whole = "0", fraction = ""] = m;
  if (fraction.length > decimals) {
    throw new Error(`"${decimal}" has more than ${decimals} decimal places`);
  }
  const units = BigInt(whole + fraction.padEnd(decimals, "0"));
  return (sign === "-" ? -units : units).toString();
}

/** Smallest units → a decimal string with trailing zeros removed ("100000", 6 → "0.1"). */
export function fromSmallest(amount: string, decimals: number): string {
  const value = big(amount);
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

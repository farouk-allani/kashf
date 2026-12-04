// How amounts, times and hashes read on the page. Amounts stay exact strings until here; the page
// rounds for display only and keeps the exact value in the title.
import { HBAR, HBAR_DECIMALS, USDC_DECIMALS, consensusToIso, fromSmallest } from "@kashf/core";

export type ShownAmount = { value: string; unit: string; exact: string; negative: boolean };

const DISPLAY_DECIMALS = 4;

function group(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** A decimal string rounded down to `places` for display; exact when rounding would show zero. */
export function displayDecimal(decimal: string, places = DISPLAY_DECIMALS): string {
  const negative = decimal.startsWith("-");
  const abs = negative ? decimal.slice(1) : decimal;
  const [int = "0", frac = ""] = abs.split(".");
  let shown = frac.slice(0, places).replace(/0+$/, "");
  if (/^0*$/.test(int) && shown === "" && /[1-9]/.test(frac)) shown = frac.replace(/0+$/, "");
  const body = shown ? `${group(int)}.${shown}` : group(int);
  return negative && body !== "0" ? `−${body}` : body;
}

/** An amount in smallest units, with its asset's unit. Unknown tokens stay in raw units. */
export function showAmount(amount: string, asset: string, usdcTokenId: string): ShownAmount {
  const negative = amount.startsWith("-");
  if (asset === HBAR || asset === usdcTokenId) {
    const decimals = asset === HBAR ? HBAR_DECIMALS : USDC_DECIMALS;
    const exact = fromSmallest(amount, decimals);
    return {
      value: displayDecimal(exact),
      unit: asset === HBAR ? "HBAR" : "USDC",
      exact: `${exact} ${asset === HBAR ? "HBAR" : "USDC"}`,
      negative,
    };
  }
  return {
    value: displayDecimal(amount, 0),
    unit: `units of token ${asset}`,
    exact: `${amount} units`,
    negative,
  };
}

const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const DATE_TIME = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

export function showDate(ts: string): string {
  return DATE.format(new Date(consensusToIso(ts)));
}

/** "04 Dec, 17:21 UTC" */
export function showDateTime(ts: string): string {
  return `${DATE_TIME.format(new Date(consensusToIso(ts)))} UTC`;
}

/** First and last characters of a hash, for a label; the full hash goes in the title or a copy. */
export function shortHash(hash: string, head = 10, tail = 6): string {
  return hash.length <= head + tail + 1 ? hash : `${hash.slice(0, head)}…${hash.slice(-tail)}`;
}

// The plain-words note returned with a statement. Until packages/note (T2.9) buys inference, it is
// this template: every number in it is read from the statement's totals, never computed anew.
import {
  HBAR,
  HBAR_DECIMALS,
  NO_LINK_LIMIT,
  USDC_DECIMALS,
  consensusToIso,
  fromSmallest,
  type Statement,
} from "@kashf/core";

export function formatAmount(asset: string, amount: string, usdcTokenId: string): string {
  if (asset === HBAR) return `${fromSmallest(amount, HBAR_DECIMALS)} HBAR`;
  if (asset === usdcTokenId) return `${fromSmallest(amount, USDC_DECIMALS)} USDC`;
  return `${amount} units of token ${asset}`;
}

/** A total in words across assets, e.g. "0.1 USDC + 2 HBAR"; "none" when it is zero. */
export function amountsInWords(
  s: Statement,
  field: "external" | "related" | "costs",
  usdc: string,
): string {
  const parts = Object.entries(s.totals)
    .filter(([, t]) => t[field] !== "0")
    .map(([asset, t]) => formatAmount(asset, t[field], usdc));
  return parts.length ? parts.join(" + ") : "none";
}

export function templateNote(s: Statement, usdcTokenId: string): string {
  const customers = s.customers.length;
  return [
    `Statement for ${s.subject} on Hedera ${s.network}, ${consensusToIso(s.period.from)} to ${consensusToIso(s.period.to)}.`,
    `External revenue: ${amountsInWords(s, "external", usdcTokenId)} from ${customers} distinct customer${customers === 1 ? "" : "s"}.`,
    `Related-party receipts: ${amountsInWords(s, "related", usdcTokenId)}. Costs: ${amountsInWords(s, "costs", usdcTokenId)}.`,
    s.partial ? `This statement is partial: ${s.partial.reason}.` : "",
    NO_LINK_LIMIT,
  ]
    .filter(Boolean)
    .join(" ");
}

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

/** Accounts that paid in to the related column: linked, and not among the declared accounts. */
function undeclaredPayers(s: Statement): number {
  const ids = s.lines
    .filter((l) => l.column === "related" && l.dir === "in" && l.counterparty)
    .map((l) => l.counterparty);
  return new Set(ids).size;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function templateNote(s: Statement, usdcTokenId: string): string {
  const customers = s.customers.length;
  const period = `${consensusToIso(s.period.from)} to ${consensusToIso(s.period.to)}`;
  const related = amountsInWords(s, "related", usdcTokenId);
  const undeclared = undeclaredPayers(s);
  const entity = s.entity
    ? [
        `Statement for the entity ${s.entity} on Hedera ${s.network}, ${period}, paid for by ${s.subject}: ` +
          `${plural(s.perimeter.length, "account")} it declares under ENSIP-28 with valid consent ` +
          `(${s.perimeter.map((p) => p.account).join(", ")}). Transfers between them are internal ` +
          "and left out of the totals.",
        `Related-party receipts: ${related}` +
          (undeclared
            ? `, from ${plural(undeclared, "account")} linked to the entity but not declared on ${s.entity}.`
            : "."),
      ]
    : [
        `Statement for ${s.subject} on Hedera ${s.network}, ${period}.`,
        `Related-party receipts: ${related}.`,
      ];
  return [
    entity[0],
    `External revenue: ${amountsInWords(s, "external", usdcTokenId)} from ${customers} distinct customer${customers === 1 ? "" : "s"}.`,
    `${entity[1]} Costs: ${amountsInWords(s, "costs", usdcTokenId)}.`,
    s.partial ? `This statement is partial: ${s.partial.reason}.` : "",
    NO_LINK_LIMIT,
  ]
    .filter(Boolean)
    .join(" ");
}

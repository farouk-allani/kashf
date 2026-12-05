// What the supplier is told: the statement's totals and counts in words, never an account ID, a
// transaction or an entity name (nothing about a third party leaves Kashf). The note guard checks
// the reply against these same facts. Pure.
import {
  HBAR,
  HBAR_DECIMALS,
  NO_LINK_LIMIT,
  USDC_DECIMALS,
  consensusToIso,
  fromSmallest,
  type Signal,
  type Statement,
} from "@kashf/core";

type Field = "external" | "related" | "ownerIn" | "other" | "costs" | "net";

function amount(asset: string, value: string, usdc: string): string {
  if (asset === HBAR) return `${fromSmallest(value, HBAR_DECIMALS)} HBAR`;
  if (asset === usdc) return `${fromSmallest(value, USDC_DECIMALS)} USDC`;
  return `${value} units of another token`;
}

function total(s: Statement, field: Field, usdc: string): string {
  const parts = Object.entries(s.totals)
    .filter(([, t]) => t[field] !== "0")
    .map(([asset, t]) => amount(asset, t[field], usdc));
  return parts.length ? parts.join(" + ") : "none";
}

const day = (ts: string) =>
  consensusToIso(ts)
    .replace("T", " ")
    .replace(/:\d\d(\.\d+)?Z$/, " UTC");

const SIGNAL_WORDS: Record<Signal, string> = {
  lineage: "same creator",
  sharedKey: "shared key",
  funding: "funded by the seller's side",
  roundTrip: "round trip",
};

/** The statement in plain facts, one per line: the only thing the supplier sees. */
export function statementFacts(s: Statement, usdcTokenId: string): string {
  const relatedIn = s.lines.filter((l) => l.column === "related" && l.dir === "in");
  const payers = new Set(relatedIn.map((l) => l.counterparty)).size;
  const bySignal = new Map<Signal, number>();
  for (const l of relatedIn) {
    for (const sig of new Set(l.evidence.map((e) => e.signal))) {
      bySignal.set(sig, (bySignal.get(sig) ?? 0) + 1);
    }
  }
  const signals = [...bySignal]
    .map(([sig, n]) => `${SIGNAL_WORDS[sig]} on ${n} payment${n === 1 ? "" : "s"}`)
    .join(", ");
  const sales = s.lines.filter((l) => l.kind === "sale" && l.dir === "in").length;
  return [
    `Statement of account on Hedera ${s.network}, ${day(s.period.from)} to ${day(s.period.to)}.`,
    s.entity ? `It covers ${s.perimeter.length} accounts the entity declares as its own.` : "",
    `External revenue (sales from accounts with no link found): ${total(s, "external", usdcTokenId)}.`,
    `Distinct customers: ${s.customers.length}. Sales received: ${sales}.`,
    `Related-party receipts (from linked accounts, not revenue): ${total(s, "related", usdcTokenId)}` +
      (payers ? `, from ${payers} payer${payers === 1 ? "" : "s"}; links: ${signals}.` : "."),
    `Owner capital in: ${total(s, "ownerIn", usdcTokenId)}.`,
    `Other transfers in (not sales, not revenue): ${total(s, "other", usdcTokenId)}.`,
    `Costs: ${total(s, "costs", usdcTokenId)}.`,
    `Net (external revenue minus costs): ${total(s, "net", usdcTokenId)}.`,
    s.partial ? "The statement is partial: some facts could not be read in time." : "",
    NO_LINK_LIMIT,
  ]
    .filter(Boolean)
    .join("\n");
}

export const SYSTEM_PROMPT = [
  "You are the examiner of Kashf, an accounting service for AI agents on Hedera.",
  "Write one plain-English note, at most 60 words, for the owner of the account the statement is about.",
  "In two or three full sentences, say what the statement shows about where the money came from, and the one thing a reader should look at first.",
  "Use only numbers that appear in the facts, written exactly as they appear there, each amount with its unit (USDC or HBAR). Do not compute new numbers, sums, percentages or ratios.",
  "When a column is none, say so in words.",
  "Do not name or guess any account, person or company.",
  "Use accounting words: revenue, customers, related-party receipts, owner capital, costs.",
  "Describe; do not judge or accuse anyone. A link is a fact about accounts, not about intent.",
  "No markdown, no lists, no greeting. Reply with the note only.",
].join(" ");

export type ChatMessage = { role: "system" | "user"; content: string };

export function noteMessages(facts: string): ChatMessage[] {
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: `Facts:\n${facts}` },
  ];
}

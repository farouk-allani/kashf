// ATTEST for a paid statement (ARCHITECTURE "HCS messages"): the subject, the period, external
// revenue, related receipts and costs per asset, customer and payer counts, the statement's hash and
// the settlement that paid for it. Numbers and a hash only: never a judgement (ADR-004).
import {
  HBAR,
  MAX_ATTEST_ASSETS,
  compareStrings,
  type Attest,
  type AssetTotals,
  type Statement,
} from "@kashf/core";

type Field = "external" | "related" | "costs";

/**
 * Assets for an ATTEST amount map: HBAR first, then USDC, then the rest by ID; zero amounts left
 * out; at most MAX_ATTEST_ASSETS (the rest stays in the hashed statement, ADR-020).
 */
function amounts(s: Statement, field: Field, usdcTokenId: string): Record<string, string> {
  const rank = (a: string) => (a === HBAR ? 0 : a === usdcTokenId ? 1 : 2);
  const assets = Object.keys(s.totals)
    .filter((a) => (s.totals[a] as AssetTotals)[field] !== "0")
    .sort((a, b) => rank(a) - rank(b) || compareStrings(a, b))
    .slice(0, MAX_ATTEST_ASSETS);
  return Object.fromEntries(assets.map((a) => [a, (s.totals[a] as AssetTotals)[field]]));
}

export function attestFor(
  s: Statement,
  o: { hash: string; payTx: string; usdcTokenId: string },
): Attest {
  const payers = new Set(s.customers.flatMap((c) => c.payers));
  return {
    v: 1,
    t: "ATTEST",
    subject: s.subject,
    net: s.network,
    ...(s.entity ? { entity: s.entity } : {}),
    from: s.period.from,
    to: s.period.to,
    asOf: s.asOf,
    method: s.method,
    ext: amounts(s, "external", o.usdcTokenId),
    rel: amounts(s, "related", o.usdcTokenId),
    cost: amounts(s, "costs", o.usdcTokenId),
    customers: s.customers.length,
    payers: payers.size,
    hash: o.hash,
    payTx: o.payTx,
  };
}

// Step 6 of the engine: totals per asset, in smallest units, and the statement's limits.
// No currency conversion here: a page may show a USD estimate, labelled as one.
import { METHOD, NO_LINK_LIMIT, compareStrings, type AssetTotals, type Method } from "@kashf/core";
import type { ClassifiedLine } from "./columns.ts";

type Sums = Record<Exclude<keyof AssetTotals, "net">, bigint>;

const zero = (): Sums => ({
  external: 0n,
  related: 0n,
  internal: 0n,
  ownerIn: 0n,
  ownerOut: 0n,
  other: 0n,
  costs: 0n,
});

/** Which total a line adds to. Internal lines count once (the incoming side); null: none. */
function bucket(l: ClassifiedLine): keyof Sums | null {
  if (l.dir === "in") {
    if (l.column === "owner") return "ownerIn";
    if (l.column === "cost") return null;
    return l.column;
  }
  if (l.column === "owner") return "ownerOut";
  if (l.column === "cost") return "costs";
  return null;
}

/** external revenue, related receipts, internal (eliminated), owner capital and drawings, other
 * receipts, costs, and net = external − costs, for every asset that appears on a line. */
export function totalsByAsset(lines: readonly ClassifiedLine[]): Record<string, AssetTotals> {
  const sums = new Map<string, Sums>();
  for (const l of lines) {
    const s = sums.get(l.asset) ?? zero();
    sums.set(l.asset, s);
    const b = bucket(l);
    if (b) s[b] += l.amount;
  }
  const totals: Record<string, AssetTotals> = {};
  for (const asset of [...sums.keys()].sort(compareStrings)) {
    const s = sums.get(asset) ?? zero();
    totals[asset] = {
      external: s.external.toString(),
      related: s.related.toString(),
      internal: s.internal.toString(),
      ownerIn: s.ownerIn.toString(),
      ownerOut: s.ownerOut.toString(),
      other: s.other.toString(),
      costs: s.costs.toString(),
      net: (s.external - s.costs).toString(),
    };
  }
  return totals;
}

export const SYSTEM_LIMIT =
  "Value moved only with network system accounts (such as staking rewards) is not booked.";

export const ROUND_TRIP_LIMIT =
  "A round trip is seen only up to asOf: value sent back later shows in a later statement.";

/** What a reader must know before trusting the numbers. Always the no-link limit first. */
export function statementLimits(partial?: { reason: string }, method: Method = METHOD): string[] {
  const limits = [NO_LINK_LIMIT, SYSTEM_LIMIT];
  if (method !== "kashf-1") limits.push(ROUND_TRIP_LIMIT);
  if (partial) limits.push(`partial: ${partial.reason}; totals cover only what was read.`);
  return limits;
}

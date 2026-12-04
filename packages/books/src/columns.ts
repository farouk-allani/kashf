// Step 4 of the engine: put each line in a column (ARCHITECTURE "The books engine", ADR-020).
// Incoming: capital from a creator → owner; linked → related; unlinked sale → external (revenue);
// unlinked plain transfer → other (not a sale, so not revenue). Outgoing: drawings to a creator →
// owner; anything else → cost. Between perimeter accounts → internal. Fees → cost.
import { compareStrings, type Column, type Evidence } from "@kashf/core";
import type { Facts } from "./input.ts";
import { ancestors, fundingLink, lineageLink, sharedKeyLink } from "./links.ts";
import type { RawLine } from "./lines.ts";

export type ClassifiedLine = RawLine & { column: Column; evidence: Evidence[] };

export type Perimeter = {
  subject: string;
  /** Sorted, the subject included. */
  accounts: readonly string[];
};

/** Who may fund or capitalise the entity: its accounts and their creators, with a plain label. */
export function fundingSources(p: Perimeter, facts: Facts, hops: number): Map<string, string> {
  const sources = new Map<string, string>();
  const label = (account: string) => (account === p.subject ? "the subject" : "a declared account");
  for (const account of p.accounts) sources.set(account, label(account));
  for (const account of p.accounts) {
    for (const creator of ancestors(account, facts, hops)) {
      if (!sources.has(creator)) sources.set(creator, `a creator of ${label(account)}`);
    }
  }
  return sources;
}

/** Creators of perimeter accounts that are not perimeter accounts themselves: the owners. */
function ownerSet(p: Perimeter, facts: Facts, hops: number): Set<string> {
  const inPerimeter = new Set(p.accounts);
  return new Set(
    p.accounts.flatMap((a) => ancestors(a, facts, hops)).filter((c) => !inPerimeter.has(c)),
  );
}

/** The first perimeter account (in sorted order) that a signal links the counterparty to. */
function firstLink(
  counterparty: string,
  p: Perimeter,
  link: (a: string, b: string) => Evidence | null,
): Evidence | null {
  for (const account of p.accounts) {
    const e = link(counterparty, account);
    if (e) return e;
  }
  return null;
}

export function classifyLines(
  lines: readonly RawLine[],
  p: Perimeter,
  facts: Facts,
  params: { hops: number; fundingWindowDays: number },
): ClassifiedLine[] {
  const inPerimeter = new Set(p.accounts);
  const owners = ownerSet(p, facts, params.hops);
  const sources = fundingSources(p, facts, params.hops);
  const sorted = [...p.accounts].sort(compareStrings);
  const perimeter = { ...p, accounts: sorted };

  return lines.map((line): ClassifiedLine => {
    const cp = line.counterparty;
    if (line.kind === "fee" || cp === null) return { ...line, column: "cost", evidence: [] };
    if (inPerimeter.has(cp)) return { ...line, column: "internal", evidence: [] };

    const evidence = [
      firstLink(cp, perimeter, (a, b) => lineageLink(a, b, facts, params.hops)),
      firstLink(cp, perimeter, (a, b) => sharedKeyLink(a, b, facts)),
      line.dir === "in" ? fundingLink(cp, sources, line.ts, facts, params.fundingWindowDays) : null,
    ].filter((e): e is Evidence => e !== null);

    const fromOwner = owners.has(cp) && line.kind === "transfer";
    let column: Column;
    if (line.dir === "in") {
      if (fromOwner) column = "owner";
      else if (evidence.length > 0) column = "related";
      else column = line.kind === "sale" ? "external" : "other";
    } else {
      column = fromOwner ? "owner" : "cost";
    }
    return { ...line, column, evidence };
  });
}

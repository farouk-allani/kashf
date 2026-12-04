// Step 5 of the engine: distinct customers. Payers of external sales are grouped when they are
// linked to each other by the same signals (lineage with the hub stop, shared key, funding), so 27
// payments from one payer, or from two accounts with the same creator, count as one customer.
import { compareStrings, type Customer } from "@kashf/core";
import type { ClassifiedLine } from "./columns.ts";
import type { Facts } from "./input.ts";
import { ancestors, fundingLink, lineageLink, sharedKeyLink } from "./links.ts";

class UnionFind {
  private readonly parent = new Map<string, string>();
  find(x: string): string {
    let root = x;
    while ((this.parent.get(root) ?? root) !== root) root = this.parent.get(root) ?? root;
    this.parent.set(x, root);
    return root;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    // The smaller ID is the root, so the grouping never depends on input order.
    if (compareStrings(ra, rb) < 0) this.parent.set(rb, ra);
    else this.parent.set(ra, rb);
  }
}

/** Did `a` receive value from `b` (or b's creators) in the window before one of a's payments? */
function fundedBy(
  a: string,
  b: string,
  paidAt: readonly string[],
  facts: Facts,
  params: { hops: number; fundingWindowDays: number },
): boolean {
  const sources = new Map(
    [b, ...ancestors(b, facts, params.hops)].map((x) => [x, "another payer"]),
  );
  return paidAt.some((t) => fundingLink(a, sources, t, facts, params.fundingWindowDays) !== null);
}

export function distinctCustomers(
  lines: readonly ClassifiedLine[],
  facts: Facts,
  params: { hops: number; fundingWindowDays: number },
): Customer[] {
  const payments = new Map<string, Set<string>>();
  const paidAt = new Map<string, string[]>();
  for (const l of lines) {
    if (l.column !== "external" || l.dir !== "in" || l.counterparty === null) continue;
    const txs = payments.get(l.counterparty) ?? new Set<string>();
    txs.add(l.tx);
    payments.set(l.counterparty, txs);
    paidAt.set(l.counterparty, [...(paidAt.get(l.counterparty) ?? []), l.ts]);
  }
  const payers = [...payments.keys()].sort(compareStrings);
  const groups = new UnionFind();
  for (const [i, a] of payers.entries()) {
    for (const b of payers.slice(i + 1)) {
      const linked =
        lineageLink(a, b, facts, params.hops) !== null ||
        sharedKeyLink(a, b, facts) !== null ||
        fundedBy(a, b, paidAt.get(a) ?? [], facts, params) ||
        fundedBy(b, a, paidAt.get(b) ?? [], facts, params);
      if (linked) groups.union(a, b);
    }
  }
  const clusters = new Map<string, string[]>();
  for (const p of payers) {
    const root = groups.find(p);
    clusters.set(root, [...(clusters.get(root) ?? []), p]);
  }
  return [...clusters.entries()]
    .map(([id, members]) => ({
      id,
      payers: members,
      payments: members.reduce((n, m) => n + (payments.get(m)?.size ?? 0), 0),
    }))
    .sort((x, y) => compareStrings(x.id, y.id));
}

// Step 3 of the engine: why two accounts are linked. Each signal returns evidence that reads as a
// sentence, or null. Evidence is shown on the statement; it never accuses anyone (ADR-004).
import type { Evidence } from "@kashf/core";
import type { Facts } from "./input.ts";
import { isSystemAccount } from "./lines.ts";

/**
 * The creators of an account, nearest first, up to `hops`. The walk stops before a hub (an account
 * that created `hubMin` or more accounts, such as a wallet provider), before a system account and
 * on a loop, so two strangers who opened accounts with the same wallet are never linked by it.
 */
export function ancestors(account: string, facts: Facts, hops: number): string[] {
  const line: string[] = [];
  let current = account;
  for (let i = 0; i < hops; i++) {
    const creator = facts.creators[current];
    if (!creator || facts.hubs[creator] === true || isSystemAccount(creator)) break;
    if (creator === account || line.includes(creator)) break;
    line.push(creator);
    current = creator;
  }
  return line;
}

const up = (from: string, chain: readonly string[]) => [
  from,
  ...chain.flatMap((c) => ["created by", c]),
];
const down = (chain: readonly string[], to: string) => [
  ...chain.flatMap((c) => [c, "created"]),
  to,
];

/**
 * Related by creation: one account is in the other's line of creators, or both lines share a
 * non-hub account. The shortest connection wins (ties: nearest to `a`).
 */
export function lineageLink(a: string, b: string, facts: Facts, hops: number): Evidence | null {
  if (a === b) return null;
  const la = ancestors(a, facts, hops);
  const lb = ancestors(b, facts, hops);

  const bInA = la.indexOf(b);
  if (bInA >= 0) {
    return {
      signal: "lineage",
      path: up(a, la.slice(0, bInA + 1)),
      detail:
        bInA === 0
          ? "created by the other account"
          : `created by the other account's line, ${bInA + 1} hops`,
    };
  }
  const aInB = lb.indexOf(a);
  if (aInB >= 0) {
    return {
      signal: "lineage",
      path: down([a, ...lb.slice(0, aInB).reverse()], b),
      detail:
        aInB === 0
          ? "created the other account"
          : `created the other account's line, ${aInB + 1} hops`,
    };
  }

  let best: { i: number; j: number } | null = null;
  la.forEach((c, i) => {
    const j = lb.indexOf(c);
    if (j < 0) return;
    if (!best || i + j < best.i + best.j) best = { i, j };
  });
  if (!best) return null;
  const { i, j } = best as { i: number; j: number };
  return {
    signal: "lineage",
    path: [
      ...up(a, la.slice(0, i + 1)),
      ...[...lb.slice(0, j).reverse(), b].flatMap((x) => ["created", x]),
    ],
    detail:
      i === 0 && j === 0 ? "same creator" : `common creator within ${Math.max(i, j) + 1} hops`,
  };
}

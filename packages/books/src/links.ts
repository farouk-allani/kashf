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

/** Same public key: one holder controls both accounts. Hollow accounts (no key) never match. */
export function sharedKeyLink(a: string, b: string, facts: Facts): Evidence | null {
  if (a === b) return null;
  const ka = facts.keys[a] ?? null;
  const kb = facts.keys[b] ?? null;
  const holders = (key: string | null) => (key === null ? [] : (facts.keyHolders[key] ?? []));
  const same = (ka !== null && ka === kb) || holders(ka).includes(b) || holders(kb).includes(a);
  return same
    ? { signal: "sharedKey", path: [a, "same public key as", b], detail: "same public key" }
    : null;
}

const NANOS = 1_000_000_000n;
const DAY_NANOS = 86_400n * NANOS;

function toNanos(ts: string): bigint {
  const [secs = "0", nanos = "0"] = ts.split(".");
  return BigInt(secs) * NANOS + BigInt(nanos);
}

/**
 * Funded before paying: `account` received value from one of `sources` (the perimeter and its
 * creators) in the `windowDays` before `at`. The latest such event is the evidence.
 */
export function fundingLink(
  account: string,
  sources: ReadonlyMap<string, string>,
  at: string,
  facts: Facts,
  windowDays: number,
): Evidence | null {
  const end = toNanos(at);
  const start = end - BigInt(windowDays) * DAY_NANOS;
  let best: { from: string; ts: bigint } | null = null;
  for (const e of facts.fundingInto[account] ?? []) {
    if (e.from === account || !sources.has(e.from)) continue;
    const t = toNanos(e.ts);
    if (t < start || t >= end) continue;
    if (!best || t > best.ts || (t === best.ts && e.from < best.from))
      best = { from: e.from, ts: t };
  }
  if (!best) return null;
  const days = (end - best.ts) / DAY_NANOS;
  const when = days === 0n ? "less than a day" : days === 1n ? "1 day" : `${days} days`;
  return {
    signal: "funding",
    path: [best.from, "funded", account],
    detail: `received value from ${sources.get(best.from) ?? "the perimeter"} ${when} before this line (window ${windowDays} days)`,
  };
}

/** Value a perimeter account sent out: `account` paid `to` at `ts` (a sale or a transfer). */
export type Outflow = { account: string; to: string; ts: string };

/**
 * Round trip: value went back from the perimeter to `payer` within `windowDays` after it paid at
 * `at` ("my agent buys from yours, yours buys from mine"). The same transaction never counts: an
 * exchange of two assets in one transaction is a trade. The earliest flow back is the evidence.
 */
export function roundTripLink(
  payer: string,
  at: string,
  outflows: readonly Outflow[],
  labels: ReadonlyMap<string, string>,
  windowDays: number,
): Evidence | null {
  const start = toNanos(at);
  const end = start + BigInt(windowDays) * DAY_NANOS;
  let best: { account: string; ts: bigint } | null = null;
  for (const o of outflows) {
    if (o.to !== payer || o.account === payer) continue;
    const t = toNanos(o.ts);
    if (t <= start || t > end) continue;
    if (!best || t < best.ts || (t === best.ts && o.account < best.account))
      best = { account: o.account, ts: t };
  }
  if (!best) return null;
  const days = (best.ts - start) / DAY_NANOS;
  const when = days === 0n ? "less than a day" : days === 1n ? "1 day" : `${days} days`;
  return {
    signal: "roundTrip",
    path: [best.account, "sent value back to", payer],
    detail: `value went back to this payer from ${labels.get(best.account) ?? "the perimeter"} ${when} after this line (window ${windowDays} days)`,
  };
}

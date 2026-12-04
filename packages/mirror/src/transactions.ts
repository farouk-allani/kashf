// The statement's transactions: every perimeter account's transactions in the period, merged, and
// the counterparties the engine will ask about (who needs a lineage walk, who needs a funding scan).
import type { MirrorTx } from "@kashf/books";
import { compareTimestamps } from "@kashf/core";
import { checkAccount, compareIds, isSystemAccount } from "./accounts.ts";
import type { Budget, MirrorClient } from "./client.ts";

const TS = /^\d+\.\d{9}$/;

/** Keeps the fields the engine reads (packages/books/src/input.ts), so the input stays small. */
function slim(row: MirrorTx): MirrorTx {
  const out: MirrorTx = {
    transaction_id: row.transaction_id,
    consensus_timestamp: row.consensus_timestamp,
    result: row.result,
    charged_tx_fee: row.charged_tx_fee,
    transfers: (row.transfers ?? []).map((t) => ({ account: t.account, amount: t.amount })),
    token_transfers: (row.token_transfers ?? []).map((t) => ({
      token_id: t.token_id,
      account: t.account,
      amount: t.amount,
    })),
  };
  if (row.name !== undefined) out.name = row.name;
  if (row.nonce !== undefined) out.nonce = row.nonce;
  return out;
}

/**
 * An account's transactions with `from ≤ ts ≤ to`, oldest first. The scan starts no earlier than
 * the account's creation (empty 60-day pages before it would cost a request each, T1.3). `complete`
 * false means the page cap stopped it at `next`.
 */
export async function periodTransactions(
  c: MirrorClient,
  o: {
    account: string;
    createdTimestamp: string | null;
    from: string;
    to: string;
    budget?: Budget;
    maxPages?: number;
  },
): Promise<{ items: MirrorTx[]; complete: boolean; next: string | null }> {
  if (!TS.test(o.from) || !TS.test(o.to)) throw new Error("period bounds must be timestamps");
  const created = o.createdTimestamp && TS.test(o.createdTimestamp) ? o.createdTimestamp : null;
  const from = created && compareTimestamps(created, o.from) > 0 ? created : o.from;
  if (compareTimestamps(from, o.to) > 0) return { items: [], complete: true, next: null };
  const r = await c.pages<"transactions", MirrorTx>(
    `/api/v1/transactions?account.id=${checkAccount(o.account)}&timestamp=gte:${from}` +
      `&timestamp=lte:${o.to}&order=asc&limit=100`,
    "transactions",
    o.maxPages ?? 100,
    o.budget,
  );
  return { items: r.items.map(slim), complete: r.complete, next: r.next };
}

/** One list from several accounts' lists: a transaction seen twice is kept once, oldest first. */
export function mergeTransactions(lists: readonly (readonly MirrorTx[])[]): MirrorTx[] {
  const byTs = new Map<string, MirrorTx>();
  for (const list of lists) for (const tx of list) byTs.set(tx.consensus_timestamp, tx);
  return [...byTs.values()].sort((a, b) =>
    compareTimestamps(a.consensus_timestamp, b.consensus_timestamp),
  );
}

export type Counterparties = {
  /** Every account the perimeter exchanged value with: each gets a lineage walk and its key. */
  all: string[];
  /** Accounts that sent value to the perimeter → when: each gets a funding scan before those times. */
  incoming: Map<string, string[]>;
};

/**
 * Who the perimeter dealt with, from successful transactions only (a failed one books its fee and
 * nothing else). System accounts and facilitator fee payers are never counterparties. A sender is
 * "incoming" when a perimeter account was credited in the same asset in the same transaction: a
 * superset of the engine's incoming lines, so every fact it may need is there.
 */
export function counterpartiesOf(
  txs: readonly MirrorTx[],
  perimeter: readonly string[],
  facilitators: readonly string[],
): Counterparties {
  const inPerimeter = new Set(perimeter);
  const skip = (a: string) => inPerimeter.has(a) || isSystemAccount(a) || facilitators.includes(a);
  const all = new Set<string>();
  const incoming = new Map<string, Set<string>>();
  for (const tx of txs) {
    if (tx.result !== "SUCCESS") continue;
    const byAsset = new Map<string, { account: string; amount: number }[]>();
    const add = (asset: string, account: string, amount: number | string) => {
      const legs = byAsset.get(asset) ?? [];
      legs.push({ account, amount: Number(amount) });
      byAsset.set(asset, legs);
    };
    for (const t of tx.transfers ?? []) add("HBAR", t.account, t.amount);
    for (const t of tx.token_transfers ?? []) add(t.token_id, t.account, t.amount);
    for (const legs of byAsset.values()) {
      const credited = legs.some((l) => inPerimeter.has(l.account) && l.amount > 0);
      for (const l of legs) {
        if (skip(l.account)) continue;
        all.add(l.account);
        if (credited && l.amount < 0) {
          const times = incoming.get(l.account) ?? new Set<string>();
          times.add(tx.consensus_timestamp);
          incoming.set(l.account, times);
        }
      }
    }
  }
  return {
    all: [...all].sort(compareIds),
    incoming: new Map(
      [...incoming.entries()]
        .sort(([a], [b]) => compareIds(a, b))
        .map(([a, times]) => [a, [...times].sort(compareTimestamps)]),
    ),
  };
}

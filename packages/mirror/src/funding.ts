// Funding into a payer: who sent it value in the days before it paid the perimeter. The engine
// keeps the events whose sender is the perimeter or its creators (packages/books, fundingLink).
import type { FundingEvent, MirrorTx } from "@kashf/books";
import { compareTimestamps } from "@kashf/core";
import { checkAccount, compareIds, isSystemAccount } from "./accounts.ts";
import type { Budget, MirrorClient } from "./client.ts";

export type Window = { from: string; to: string };

const TS = /^(\d+)\.(\d{9})$/;

function minusDays(ts: string, days: number): string {
  const m = TS.exec(ts);
  if (!m) throw new Error(`not a timestamp: ${ts}`);
  const secs = BigInt(m[1] ?? "0") - BigInt(days) * 86_400n;
  return `${secs < 0n ? 0n : secs}.${m[2] ?? "000000000"}`;
}

/**
 * The `[t − days, t)` window before each payment, merged where they overlap, so a payer that paid
 * 27 times in a week costs one scan, not 27. `to` is exclusive: the payment itself is not funding.
 */
export function fundingWindows(times: readonly string[], days: number): Window[] {
  const sorted = [...new Set(times)].sort(compareTimestamps);
  const out: Window[] = [];
  for (const t of sorted) {
    const w = { from: minusDays(t, days), to: t };
    const last = out.at(-1);
    if (last && compareTimestamps(w.from, last.to) <= 0) last.to = w.to;
    else out.push(w);
  }
  return out;
}

/**
 * Value that reached `account` inside the windows: one event per (sender, transaction). A sender
 * is an account debited in the same asset the account was credited in; system accounts (fees),
 * facilitator fee payers (they only pay the network fee) and the account itself are not senders.
 * `complete` false: a window hit the page cap, so some events may be missing.
 */
export async function fundingInto(
  c: MirrorClient,
  o: {
    account: string;
    times: readonly string[];
    windowDays: number;
    facilitators: readonly string[];
    budget?: Budget;
    maxPages?: number;
  },
): Promise<{ events: FundingEvent[]; complete: boolean }> {
  const account = checkAccount(o.account);
  const notSender = (a: string) =>
    a === account || isSystemAccount(a) || o.facilitators.includes(a);
  const seen = new Set<string>();
  const events: FundingEvent[] = [];
  let complete = true;
  for (const w of fundingWindows(o.times, o.windowDays)) {
    const r = await c.pages<"transactions", MirrorTx>(
      `/api/v1/transactions?account.id=${account}&timestamp=gte:${w.from}` +
        `&timestamp=lt:${w.to}&order=asc&limit=100`,
      "transactions",
      o.maxPages ?? 10,
      o.budget,
    );
    if (!r.complete) complete = false;
    for (const tx of r.items) {
      if (tx.result !== "SUCCESS") continue;
      const legs = [
        ...(tx.transfers ?? []).map((t) => ({
          asset: "HBAR",
          account: t.account,
          amount: Number(t.amount),
        })),
        ...(tx.token_transfers ?? []).map((t) => ({
          asset: t.token_id,
          account: t.account,
          amount: Number(t.amount),
        })),
      ];
      const creditedIn = new Set(
        legs.filter((l) => l.account === account && l.amount > 0).map((l) => l.asset),
      );
      for (const l of legs) {
        if (!creditedIn.has(l.asset) || l.amount >= 0 || notSender(l.account)) continue;
        const k = `${l.account}|${tx.consensus_timestamp}`;
        if (seen.has(k)) continue;
        seen.add(k);
        events.push({ from: l.account, ts: tx.consensus_timestamp });
      }
    }
  }
  events.sort((a, b) => compareTimestamps(a.ts, b.ts) || compareIds(a.from, b.from));
  return { events, complete };
}

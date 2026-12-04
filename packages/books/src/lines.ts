// Step 1 of the engine: turn mirror transactions into lines. A line is one movement of one asset
// between a perimeter account and one counterparty, or a network fee paid by a perimeter account.
import {
  HBAR,
  compareStrings,
  compareTimestamps,
  type AssetKey,
  type Direction,
} from "@kashf/core";
import type { MirrorAmount, MirrorTx } from "./input.ts";

/** A line before its column is decided. `account` is the perimeter account it belongs to. */
export type RawLine = {
  tx: string;
  ts: string;
  dir: Direction;
  account: string;
  counterparty: string | null;
  asset: AssetKey;
  amount: bigint;
  kind: "sale" | "transfer" | "fee";
};

export type LineContext = {
  perimeter: ReadonlySet<string>;
  facilitators: ReadonlySet<string>;
  period: { from: string; to: string };
  asOf: string;
};

/** Shard 0, realm 0, numbers 1 to 999: node, fee and staking accounts. Never a counterparty. */
export function isSystemAccount(account: string): boolean {
  const m = /^0\.0\.([0-9]+)$/.exec(account);
  return m !== null && Number(m[1]) <= 999;
}

/** The payer of a transaction is the account before the first dash of its transaction ID. */
export function payerOf(transactionId: string): string {
  return transactionId.split("-")[0] ?? "";
}

function toBig(amount: MirrorAmount): bigint {
  return typeof amount === "number" ? BigInt(amount) : BigInt(amount);
}

type Flow = { from: string; to: string; amount: bigint };

/**
 * Pairs senders with receivers of one asset in one transaction. Both sides are ordered by size, then
 * by account, and matched greedily, so a multi-party transfer always splits the same way.
 */
function pairFlows(net: Map<string, bigint>): Flow[] {
  const bySize = (a: [string, bigint], b: [string, bigint]) => {
    const x = a[1] < 0n ? -a[1] : a[1];
    const y = b[1] < 0n ? -b[1] : b[1];
    return x === y ? compareStrings(a[0], b[0]) : x > y ? -1 : 1;
  };
  const receivers = [...net].filter(([, v]) => v > 0n).sort(bySize);
  const senders = [...net].filter(([, v]) => v < 0n).map(([a, v]): [string, bigint] => [a, -v]);
  senders.sort(bySize);
  const flows: Flow[] = [];
  let i = 0;
  let j = 0;
  while (i < receivers.length && j < senders.length) {
    const r = receivers[i] as [string, bigint];
    const s = senders[j] as [string, bigint];
    const amount = r[1] < s[1] ? r[1] : s[1];
    flows.push({ from: s[0], to: r[0], amount });
    r[1] -= amount;
    s[1] -= amount;
    if (r[1] === 0n) i++;
    if (s[1] === 0n) j++;
  }
  return flows;
}

/** Net change per account, leaving out system accounts and facilitator fee payers. */
function netByAccount(
  entries: readonly { account: string; amount: MirrorAmount }[],
  ctx: LineContext,
  adjust?: { account: string; amount: bigint },
): Map<string, bigint> {
  const net = new Map<string, bigint>();
  for (const e of entries) {
    if (isSystemAccount(e.account) || ctx.facilitators.has(e.account)) continue;
    net.set(e.account, (net.get(e.account) ?? 0n) + toBig(e.amount));
  }
  if (adjust && net.has(adjust.account)) {
    net.set(adjust.account, (net.get(adjust.account) ?? 0n) + adjust.amount);
  }
  return net;
}

function inPeriod(ts: string, ctx: LineContext): boolean {
  return (
    compareTimestamps(ts, ctx.period.from) >= 0 &&
    compareTimestamps(ts, ctx.period.to) <= 0 &&
    compareTimestamps(ts, ctx.asOf) <= 0
  );
}

/**
 * Every line touching the perimeter. A transaction listed twice (mirror pages overlap) counts once.
 * A failed transaction still charged its fee, so it gives a fee line and nothing else.
 */
export function extractLines(transactions: readonly MirrorTx[], ctx: LineContext): RawLine[] {
  const seen = new Set<string>();
  const lines: RawLine[] = [];
  for (const t of transactions) {
    const ts = t.consensus_timestamp;
    if (seen.has(ts) || !inPeriod(ts, ctx)) continue;
    seen.add(ts);
    const tx = t.transaction_id;
    const payer = payerOf(tx);
    const fee = toBig(t.charged_tx_fee);
    if (ctx.perimeter.has(payer) && fee > 0n) {
      lines.push({
        tx,
        ts,
        dir: "out",
        account: payer,
        counterparty: null,
        asset: HBAR,
        amount: fee,
        kind: "fee",
      });
    }
    if (t.result !== "SUCCESS") continue;
    const kind = ctx.facilitators.has(payer) ? "sale" : "transfer";

    const groups = new Map<AssetKey, { account: string; amount: MirrorAmount }[]>();
    groups.set(HBAR, t.transfers ?? []);
    for (const tt of t.token_transfers ?? []) {
      const list = groups.get(tt.token_id) ?? [];
      list.push(tt);
      groups.set(tt.token_id, list);
    }
    for (const [asset, entries] of groups) {
      // The payer's HBAR entry includes the fee it paid; the fee has its own line.
      const adjust = asset === HBAR ? { account: payer, amount: fee } : undefined;
      for (const flow of pairFlows(netByAccount(entries, ctx, adjust))) {
        const base = { tx, ts, asset, amount: flow.amount, kind } as const;
        if (ctx.perimeter.has(flow.to)) {
          lines.push({ ...base, dir: "in", account: flow.to, counterparty: flow.from });
        }
        if (ctx.perimeter.has(flow.from)) {
          lines.push({ ...base, dir: "out", account: flow.from, counterparty: flow.to });
        }
      }
    }
  }
  return lines;
}

// What the worker writes to kashf-ledger (ARCHITECTURE "HCS messages"): an ENTRY per line of Kashf's
// own statement and a DAILY per closed UTC day. Both are copied from the statement, never computed
// apart from it, so a DAILY always equals the statement its hash names.
import {
  messageAssets,
  subAmounts,
  utcDay,
  type AssetTotals,
  type Daily,
  type DailyTotals,
  type Entry,
  type Line,
  type Statement,
} from "@kashf/core";

/** One line, as an ENTRY. */
export function entryFor(line: Line): Entry {
  return {
    v: 1,
    t: "ENTRY",
    tx: line.tx,
    ts: line.ts,
    dir: line.dir,
    cp: line.counterparty,
    asset: line.asset,
    amount: line.amount,
    kind: line.kind,
    column: line.column,
  };
}

type LineIdentity = {
  tx: string;
  kind: string;
  asset: string;
  dir: string;
  cp: string | null;
};

/**
 * What makes a line unique in a statement: its transaction, kind, asset, counterparty and direction
 * (the canonical line order is strict on these). ENTRYs are idempotent by this key: one transaction
 * can carry a fee line and a transfer line, and each is posted once.
 */
export function lineKey(l: LineIdentity): string {
  return [l.tx, l.kind, l.asset, l.cp ?? "-", l.dir].join("|");
}

export const keyOfLine = (line: Line): string => lineKey({ ...line, cp: line.counterparty });

function dailyTotals(t: AssetTotals): DailyTotals {
  return {
    ext: t.external,
    rel: t.related,
    own: subAmounts(t.ownerIn, t.ownerOut),
    oth: t.other,
    cost: t.costs,
    net: t.net,
  };
}

const isZero = (d: DailyTotals) => Object.values(d).every((v) => v === "0");

/**
 * The DAILY for a one-day statement of Kashf's own account: its UTC day, its totals per asset
 * (assets with any non-zero amount; HBAR, USDC, then the rest, at most three), its customer count,
 * its hash and the method that hash was built with (ADR-027).
 */
export function dailyFor(statement: Statement, hash: string, usdcTokenId: string): Daily {
  const day = utcDay(statement.period.from);
  if (utcDay(statement.period.to) !== day) {
    throw new Error(`a DAILY covers one UTC day; this statement runs past ${day}`);
  }
  const all = Object.fromEntries(
    Object.entries(statement.totals).map(([asset, t]) => [asset, dailyTotals(t)]),
  );
  const shown = messageAssets(
    Object.keys(all).filter((a) => !isZero(all[a] as DailyTotals)),
    usdcTokenId,
  );
  return {
    v: 1,
    t: "DAILY",
    day,
    totals: Object.fromEntries(shown.map((a) => [a, all[a] as DailyTotals])),
    customers: statement.customers.length,
    hash,
    method: statement.method,
  };
}

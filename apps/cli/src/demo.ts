// T1.7: the labelled demo entity on Hedera testnet. Pure helpers for `setup:demo`:
// - which flow is already on the ledger (so a rerun sends nothing), read from mirror transactions;
// - the statement's lines per column, with role names in place of account IDs.
// Every account ID comes from .env; nothing here knows one.
import type { Column, Statement } from "@kashf/core";

export const DEMO_MEMO = "Kashf demo entity";

export type MirrorTransfer = {
  transaction_id: string;
  consensus_timestamp: string;
  result: string;
  memo_base64?: string;
  transfers?: { account: string; amount: number }[];
};

export type Flow = {
  /** The account that pays the transaction fee: the sender, or the x402 facilitator's fee payer. */
  feePayer: string;
  from: string;
  to: string;
  /** Plain transfers carry a labelled memo; x402 settlements carry none. */
  memo?: string;
};

const memoOf = (t: MirrorTransfer) => (t.memo_base64 ? atob(t.memo_base64) : "");

/**
 * The first successful HBAR transfer that matches the flow (fee payer, sender debited beyond any
 * fee, receiver credited, memo if any), or undefined: then the flow still has to be sent.
 */
export function findFlow(txs: readonly MirrorTransfer[], f: Flow): MirrorTransfer | undefined {
  return txs.find((t) => {
    if (t.result !== "SUCCESS") return false;
    if (!t.transaction_id.startsWith(`${f.feePayer}-`)) return false;
    if (f.memo !== undefined && memoOf(t) !== f.memo) return false;
    const credited = (t.transfers ?? []).some((x) => x.account === f.to && x.amount > 0);
    const debited = (t.transfers ?? []).some((x) => x.account === f.from && x.amount < 0);
    return credited && debited;
  });
}

/** Mirror `0.0.x-seconds-nanos` → HashScan's `0.0.x@seconds.nanos`. */
export function hashscanTxId(mirrorId: string): string {
  const m = /^(\d+\.\d+\.\d+)-(\d+)-(\d+)$/.exec(mirrorId);
  if (!m) throw new Error(`not a mirror transaction ID: ${mirrorId}`);
  return `${m[1]}@${m[2]}.${m[3]}`;
}

export const DEMO_COLUMNS: readonly Column[] = ["external", "related", "internal", "owner", "cost"];

export type ColumnView = {
  column: Column;
  lines: { text: string; why: string }[];
};

/** The statement by column, accounts named by role (`names`), unknown ones as "an outside account". */
export function columnsView(s: Statement, names: ReadonlyMap<string, string>): ColumnView[] {
  const name = (id: string | null) =>
    id === null ? "network fee" : (names.get(id) ?? "an outside account");
  const columns: Column[] = ["external", "related", "internal", "owner", "other", "cost"];
  return columns.map((column) => ({
    column,
    lines: s.lines
      .filter((l) => l.column === column)
      .map((l) => ({
        text: `${l.dir === "in" ? "from" : "to"} ${name(l.counterparty)}: ${l.kind} ${l.amount} ${l.asset}`,
        why:
          l.evidence
            .map((e) => `${e.signal}: ${e.path.map((p) => names.get(p) ?? p).join(" ")}`)
            .join("; ") || (column === "external" ? "no link found within 3 hops" : ""),
      })),
  }));
}

/** Columns the demo must show that have no line yet. */
export function missingColumns(view: readonly ColumnView[]): Column[] {
  return DEMO_COLUMNS.filter((c) => !view.find((v) => v.column === c)?.lines.length);
}

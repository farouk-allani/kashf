// One statement, the way an accountant would set it out: every column with its total per asset, net
// under a double rule, then each line with its column, its HashScan link and, for a linked payment,
// the evidence path. Shared by Kashf's own books and "Check an agent".
import {
  HBAR,
  compareStrings,
  hashscanTx,
  type AssetTotals,
  type Column,
  type Line,
  type Statement,
} from "@kashf/core";
import { useMemo, useState } from "react";
import { showAmount, showDateTime } from "../lib/format.ts";
import { partiesOf, scrubText, type Parties } from "../lib/parties.ts";
import { Amount, DoubleRule, ExtLink } from "./ui.tsx";

export const COLUMN_LABEL: Record<Column, string> = {
  external: "External revenue",
  related: "Related-party receipts",
  internal: "Internal (eliminated)",
  owner: "Owner capital / drawings",
  other: "Other receipts (not a sale)",
  cost: "Costs",
};

const COLUMN_NOTE: Record<Column, string> = {
  external: "Sales from accounts with no link found within 3 hops",
  related: "From accounts linked by creation, shared key or funding: not revenue",
  internal: "Between accounts the entity declared: eliminated from totals",
  owner: "Plain transfers with the account's creators: disclosed, not revenue",
  other: "Plain transfers in from unlinked accounts: not a sale, so not revenue",
  cost: "x402 purchases, other payments out, network fees",
};

export const COLUMN_DOT: Record<Column, string> = {
  external: "bg-col-external",
  related: "bg-col-related",
  internal: "bg-col-internal",
  owner: "bg-col-owner",
  other: "bg-col-other",
  cost: "bg-col-cost",
};

const ORDER: Column[] = ["external", "related", "internal", "owner", "other", "cost"];

export function orderedAssets(totals: Record<string, AssetTotals>, usdcTokenId: string): string[] {
  const rank = (a: string) => (a === HBAR ? 0 : a === usdcTokenId ? 1 : 2);
  return Object.keys(totals).sort((a, b) => rank(a) - rank(b) || compareStrings(a, b));
}

function columnAmount(t: AssetTotals, c: Column): string {
  switch (c) {
    case "external":
      return t.external;
    case "related":
      return t.related;
    case "internal":
      return t.internal;
    case "owner":
      return t.ownerIn;
    case "other":
      return t.other;
    case "cost":
      return t.costs;
  }
}

export function StatementView({
  statement,
  usdcTokenId,
  kashfAccount,
  facilitators,
}: {
  statement: Statement;
  usdcTokenId: string;
  kashfAccount: string;
  facilitators: readonly string[];
}) {
  const parties = useMemo(
    () => partiesOf(statement, { kashfAccount, facilitators }),
    [statement, kashfAccount, facilitators],
  );
  const assets = orderedAssets(statement.totals, usdcTokenId);
  return (
    <div className="space-y-14">
      <ColumnTable statement={statement} assets={assets} usdcTokenId={usdcTokenId} />
      <LinesTable statement={statement} parties={parties} usdcTokenId={usdcTokenId} />
    </div>
  );
}

function ColumnTable({
  statement,
  assets,
  usdcTokenId,
}: {
  statement: Statement;
  assets: string[];
  usdcTokenId: string;
}) {
  const counts = new Map<Column, number>();
  for (const l of statement.lines) counts.set(l.column, (counts.get(l.column) ?? 0) + 1);
  const columns = ORDER.filter(
    (c) =>
      c === "external" ||
      c === "related" ||
      c === "cost" ||
      (counts.get(c) ?? 0) > 0 ||
      assets.some((a) => columnAmount(statement.totals[a] as AssetTotals, c) !== "0"),
  );
  if (assets.length === 0) {
    return (
      <p className="text-muted">
        No receipts, payments or fees in this period: every column is zero.
      </p>
    );
  }
  return (
    <>
      <ul className="md:hidden">
        {columns.map((c) => (
          <li key={c} className="border-b border-rule/70 py-4">
            <div className="flex items-baseline justify-between gap-3">
              <p
                className={`flex items-baseline gap-2.5 text-[1rem] ${c === "external" ? "font-semibold" : "text-paper/90"} ${c === "internal" ? "line-through decoration-faint" : ""}`}
              >
                <span className={`inline-block size-2.5 shrink-0 rounded-full ${COLUMN_DOT[c]}`} />
                {COLUMN_LABEL[c]}
              </p>
              <span className="font-mono text-[0.75rem] text-faint">
                {counts.get(c) ?? 0} lines
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-6 pl-5">
              {assets.map((a) => {
                const v = columnAmount(statement.totals[a] as AssetTotals, c);
                return (
                  <Amount
                    key={a}
                    amount={v}
                    asset={a}
                    usdcTokenId={usdcTokenId}
                    className={`type-figure text-[2rem] leading-none ${v === "0" ? "text-faint" : c === "external" ? "text-col-external" : ""}`}
                  />
                );
              })}
            </div>
          </li>
        ))}
        <li className="pt-5">
          <p className="font-semibold">
            Net{" "}
            <span className="font-normal text-faint text-[0.8rem]">external revenue − costs</span>
          </p>
          <div className="mt-2 flex flex-wrap gap-x-6">
            {assets.map((a) => (
              <div key={a}>
                <Amount
                  amount={(statement.totals[a] as AssetTotals).net}
                  asset={a}
                  usdcTokenId={usdcTokenId}
                  className="type-figure text-[2.4rem] leading-none"
                />
                <DoubleRule className="mt-2" />
              </div>
            ))}
          </div>
        </li>
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[640px] border-collapse">
          <thead>
            <tr className="border-b border-rule text-left font-mono text-[0.7rem] uppercase tracking-[0.14em] text-faint">
              <th className="py-3 font-medium">Column</th>
              <th className="w-16 py-3 text-right font-medium">Lines</th>
              {assets.map((a) => (
                <th key={a} className="py-3 pl-8 text-right font-medium">
                  {showAmount("0", a, usdcTokenId).unit}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {columns.map((c) => (
              <tr key={c} className="group border-b border-rule/70 align-baseline">
                <td className="py-4 pr-6">
                  <div className="flex items-baseline gap-3">
                    <span
                      className={`inline-block size-2.5 shrink-0 rounded-full ${COLUMN_DOT[c]}`}
                    />
                    <div>
                      <p
                        className={`text-[1.05rem] ${c === "external" ? "font-semibold text-paper" : "text-paper/90"} ${c === "internal" ? "line-through decoration-faint" : ""}`}
                      >
                        {COLUMN_LABEL[c]}
                      </p>
                      <p className="mt-0.5 text-[0.8rem] text-faint">{COLUMN_NOTE[c]}</p>
                    </div>
                  </div>
                </td>
                <td className="py-4 text-right font-mono text-[0.85rem] text-muted">
                  {counts.get(c) ?? 0}
                </td>
                {assets.map((a) => {
                  const t = statement.totals[a] as AssetTotals;
                  const v = columnAmount(t, c);
                  return (
                    <td key={a} className="py-4 pl-8 text-right">
                      <Amount
                        amount={v}
                        asset={a}
                        usdcTokenId={usdcTokenId}
                        unitClassName="hidden"
                        className={`type-figure text-[2rem] leading-none ${
                          v === "0" ? "text-faint" : c === "external" ? "text-col-external" : ""
                        } ${c === "internal" ? "line-through decoration-faint decoration-1" : ""}`}
                      />
                      {c === "owner" && t.ownerOut !== "0" && (
                        <p className="mt-1 font-mono text-[0.75rem] text-muted">
                          drawings {showAmount(t.ownerOut, a, usdcTokenId).value}
                        </p>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="align-baseline">
              <td className="pt-5 pr-6">
                <p className="text-[1.05rem] font-semibold">Net</p>
                <p className="mt-0.5 text-[0.8rem] text-faint">External revenue − costs</p>
              </td>
              <td />
              {assets.map((a) => (
                <td key={a} className="pt-5 pl-8 text-right">
                  <Amount
                    amount={(statement.totals[a] as AssetTotals).net}
                    asset={a}
                    usdcTokenId={usdcTokenId}
                    unitClassName="hidden"
                    className="type-figure text-[2.4rem] leading-none"
                  />
                  <DoubleRule className="mt-2 ml-auto w-full max-w-[12rem]" />
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

const PAGE = 12;

function LinesTable({
  statement,
  parties,
  usdcTokenId,
}: {
  statement: Statement;
  parties: Parties;
  usdcTokenId: string;
}) {
  const [all, setAll] = useState(false);
  const lines = [...statement.lines].reverse();
  const shown = all ? lines : lines.slice(0, PAGE);
  return (
    <div>
      <div className="flex items-baseline justify-between border-b border-rule pb-3">
        <p className="font-mono text-[0.72rem] uppercase tracking-[0.16em] text-muted">
          Every line · newest first · {statement.lines.length} in the period
        </p>
        <p className="hidden font-mono text-[0.72rem] text-faint sm:block">
          Counterparties named by role (no third-party IDs)
        </p>
      </div>
      {lines.length === 0 ? (
        <p className="py-6 text-muted">No lines in this period.</p>
      ) : (
        <ol>
          {shown.map((l) => (
            <LineRow
              key={`${l.tx}|${l.kind}|${l.asset}|${l.counterparty ?? ""}|${l.dir}`}
              line={l}
              parties={parties}
              network={statement.network}
              usdcTokenId={usdcTokenId}
            />
          ))}
        </ol>
      )}
      {lines.length > PAGE && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="mt-4 rounded-full border border-copper-dim px-4 py-1.5 font-mono text-[0.78rem] text-copper transition-colors hover:border-copper hover:bg-copper hover:text-ink"
        >
          {all ? "Show the latest 12" : `Show all ${lines.length} lines`}
        </button>
      )}
    </div>
  );
}

const KIND_LABEL = { sale: "x402 sale", transfer: "transfer", fee: "network fee" } as const;

function LineRow({
  line,
  parties,
  network,
  usdcTokenId,
}: {
  line: Line;
  parties: Parties;
  network: Statement["network"];
  usdcTokenId: string;
}) {
  const [open, setOpen] = useState(false);
  const a = showAmount(line.amount, line.asset, usdcTokenId);
  const hasEvidence = line.evidence.length > 0;
  const who = line.counterparty ? parties.label(line.counterparty) : "Hedera network";
  return (
    <li className="border-b border-rule/60">
      <div className="grid grid-cols-[1fr_auto] items-baseline gap-x-6 gap-y-1 py-3.5 md:grid-cols-[9.5rem_1fr_16rem_10rem_3rem]">
        <span className="font-mono text-[0.78rem] text-muted">{showDateTime(line.ts)}</span>
        <span className="order-3 col-span-2 flex items-baseline gap-2 text-[0.95rem] md:order-none md:col-span-1">
          <span className="text-faint">{line.dir === "in" ? "from" : "to"}</span>
          <span className={line.column === "internal" ? "line-through decoration-faint" : ""}>
            {who}
          </span>
          <span className="font-mono text-[0.7rem] text-faint">{KIND_LABEL[line.kind]}</span>
        </span>
        <span className="order-4 flex items-center gap-2 text-[0.85rem] text-muted md:order-none">
          <span className={`size-2 rounded-full ${COLUMN_DOT[line.column]}`} />
          {COLUMN_LABEL[line.column]}
          {hasEvidence && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              className="ml-1 rounded-full border border-copper-dim px-2.5 py-0.5 font-mono text-[0.68rem] text-copper hover:bg-copper hover:text-ink"
            >
              {open ? "hide" : "why"}
            </button>
          )}
        </span>
        <span
          className={`text-right type-figure text-[1.45rem] leading-none ${line.dir === "in" ? "" : "text-muted"}`}
          title={a.exact}
        >
          {line.dir === "in" ? "+" : "−"}
          {a.value}
          <span className="ml-1 font-sans text-[0.6rem] tracking-[0.06em] text-faint">
            {a.unit}
          </span>
        </span>
        <span className="hidden text-right font-mono text-[0.75rem] md:block">
          <ExtLink href={hashscanTx(network, line.tx)}>tx</ExtLink>
        </span>
      </div>
      {open && (
        <div className="mb-4 ml-0 space-y-3 border-l border-copper-dim pl-5 md:ml-[9.5rem]">
          {line.evidence.map((e, i) => (
            <div key={i}>
              <p className="font-mono text-[0.7rem] uppercase tracking-[0.14em] text-copper">
                {e.signal === "sharedKey"
                  ? "shared key"
                  : e.signal === "roundTrip"
                    ? "round trip"
                    : e.signal}
              </p>
              <p className="mt-1 text-[0.95rem]">
                {parties.path(e.path).map((w, j) => (
                  <span key={j} className={j % 2 === 0 ? "text-paper" : "text-muted"}>
                    {j > 0 ? " " : ""}
                    {w}
                  </span>
                ))}
              </p>
              {e.detail && (
                <p className="mt-0.5 text-[0.82rem] text-faint">{scrubText(e.detail, parties)}</p>
              )}
            </div>
          ))}
          <p className="pb-1 font-mono text-[0.72rem]">
            <ExtLink href={hashscanTx(network, line.tx)}>the transaction on HashScan</ExtLink>
          </p>
        </div>
      )}
    </li>
  );
}

// The engine end to end: facts in, statement out. The API, the CLI and the browser all call this,
// so a rebuilt statement hashes the same as the published one.
import {
  METHOD,
  STATEMENT_VERSION,
  Statement,
  compareLines,
  compareStrings,
  type Line,
} from "@kashf/core";
import { classifyLines, outflowsOf, type ClassifiedLine } from "./columns.ts";
import { distinctCustomers } from "./customers.ts";
import type { PerimeterInput, StatementInput } from "./input.ts";
import { extractLines } from "./lines.ts";
import { statementLimits, totalsByAsset } from "./totals.ts";

/** Sorted by account, one entry per account; the subject is always in, as "subject". */
function normalizePerimeter(input: StatementInput): PerimeterInput[] {
  const byAccount = new Map<string, PerimeterInput>();
  for (const p of input.perimeter) {
    if (p.account !== input.subject && !byAccount.has(p.account)) byAccount.set(p.account, p);
  }
  byAccount.set(input.subject, { account: input.subject, source: "subject" });
  return [...byAccount.values()]
    .map((p) => ({ account: p.account, source: p.source }))
    .sort((a, b) => compareStrings(a.account, b.account));
}

/**
 * Public lines. When one counterparty paid two declared accounts in the same transaction, the two
 * lines are the same line for the entity, so they are merged and their amounts added.
 */
function publicLines(classified: readonly ClassifiedLine[]): Line[] {
  const merged = new Map<string, Line>();
  for (const c of classified) {
    const key = [c.tx, c.ts, c.kind, c.asset, c.counterparty ?? "", c.dir].join("|");
    const prev = merged.get(key);
    if (prev) {
      prev.amount = (BigInt(prev.amount) + c.amount).toString();
      continue;
    }
    merged.set(key, {
      tx: c.tx,
      ts: c.ts,
      dir: c.dir,
      counterparty: c.counterparty,
      asset: c.asset,
      amount: c.amount.toString(),
      kind: c.kind,
      column: c.column,
      evidence: c.evidence,
    });
  }
  return [...merged.values()].sort(compareLines);
}

/** Builds the statement and checks it against the schema; invalid input throws, never half-builds. */
export function buildStatement(input: StatementInput): Statement {
  const perimeter = normalizePerimeter(input);
  const accounts = perimeter.map((p) => p.account);
  const facilitators = [...new Set(input.params.facilitatorFeePayers)].sort(compareStrings);
  const { hops, hubMin, fundingWindowDays } = input.params;

  const ctx = {
    perimeter: new Set(accounts),
    facilitators: new Set(facilitators),
    period: input.period,
    asOf: input.asOf,
  };
  const raw = extractLines(input.transactions, ctx);
  // A round trip may end after the period: payments out up to asOf count (never past it).
  const untilAsOf = extractLines(input.transactions, {
    ...ctx,
    period: { from: input.period.from, to: input.asOf },
  });
  const classified = classifyLines(
    raw,
    { subject: input.subject, accounts },
    input.facts,
    { hops, fundingWindowDays },
    outflowsOf(untilAsOf),
  );

  return Statement.parse({
    v: STATEMENT_VERSION,
    method: METHOD,
    subject: input.subject,
    network: input.network,
    ...(input.entity === undefined ? {} : { entity: input.entity }),
    perimeter,
    period: { from: input.period.from, to: input.period.to },
    asOf: input.asOf,
    params: { hops, hubMin, fundingWindowDays, facilitators },
    lines: publicLines(classified),
    customers: distinctCustomers(classified, input.facts, { hops, fundingWindowDays }),
    totals: totalsByAsset(classified),
    ...(input.partial === undefined
      ? {}
      : { partial: { reason: input.partial.reason, skipped: [...input.partial.skipped] } }),
    limits: statementLimits(input.partial),
  });
}

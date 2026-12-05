// The statement: what `buildStatement` returns and what a statement hash is computed over.
// Objects are strict: an unknown field would change the hash without changing the meaning, so it is
// refused. Arrays come in the canonical order below, so the same facts always give the same bytes.
import { z } from "zod";
import { canonicalHash } from "./canonical.ts";
import {
  AccountId,
  AssetKey,
  ConsensusTimestamp,
  MirrorTxId,
  Network,
  compareStrings,
  compareTimestamps,
} from "./ids.ts";
import { Amount, PositiveAmount } from "./units.ts";

export const STATEMENT_VERSION = 1;
/**
 * The rules a statement was built with. kashf-1: lineage, shared key, funding. kashf-2: kashf-1 and
 * the round trip (ADR-027). New statements use METHOD; a published one is rebuilt with its own.
 */
export const METHODS = ["kashf-1", "kashf-2"] as const;
export const Method = z.enum(METHODS);
export type Method = z.infer<typeof Method>;
export const METHOD: Method = "kashf-2";

/** The limit every statement carries (SPEC honesty rules). */
export const NO_LINK_LIMIT = "No link found within 3 hops is not proof of independence.";

/** ENS names are capped so an ATTEST always fits in one HCS message (ADR-019). */
export const MAX_ENTITY_CHARS = 128;

export const EntityName = z
  .string()
  .min(1)
  .max(MAX_ENTITY_CHARS, `entity names are capped at ${MAX_ENTITY_CHARS} characters (ADR-019)`);

export const Direction = z.enum(["in", "out"]);
export type Direction = z.infer<typeof Direction>;

/** `sale`: paid through a known x402 facilitator. `transfer`: anything else. `fee`: network fee. */
export const LineKind = z.enum(["sale", "transfer", "fee"]);
export type LineKind = z.infer<typeof LineKind>;

/**
 * external: a sale from an account with no link found (revenue).
 * related: from a linked account (not revenue).
 * internal: between accounts the entity declared (eliminated from totals).
 * owner: capital in from, or drawings out to, the subject's creators.
 * other: a plain transfer in from an unlinked account; not a sale, so not revenue (ADR-020).
 * cost: payments out and network fees.
 */
export const Column = z.enum(["external", "related", "internal", "owner", "other", "cost"]);
export type Column = z.infer<typeof Column>;

export const Signal = z.enum(["lineage", "sharedKey", "funding", "roundTrip"]);
export type Signal = z.infer<typeof Signal>;

/** Why a line is linked. `path` reads as a sentence: ["buyer", "created by", "X", "created", "seller"]. */
export const Evidence = z.strictObject({
  signal: Signal,
  path: z.array(z.string().min(1)).min(1),
  detail: z.string(),
});
export type Evidence = z.infer<typeof Evidence>;

export const Line = z
  .strictObject({
    tx: MirrorTxId,
    ts: ConsensusTimestamp,
    dir: Direction,
    /** null on a fee line: the fee goes to the network, not to a counterparty. */
    counterparty: AccountId.nullable(),
    asset: AssetKey,
    amount: PositiveAmount,
    kind: LineKind,
    column: Column,
    evidence: z.array(Evidence),
  })
  .refine((l) => (l.kind === "fee") === (l.counterparty === null), {
    message: "a fee line has no counterparty, and every other line has one",
  })
  .refine((l) => l.kind !== "fee" || (l.dir === "out" && l.column === "cost"), {
    message: "a fee line is money out, in the cost column",
  });
export type Line = z.infer<typeof Line>;

/** The canonical line order: consensus time, then transaction, kind, asset, counterparty, direction. */
export function compareLines(a: Line, b: Line): number {
  return (
    compareTimestamps(a.ts, b.ts) ||
    compareStrings(a.tx, b.tx) ||
    compareStrings(a.kind, b.kind) ||
    compareStrings(a.asset, b.asset) ||
    compareStrings(a.counterparty ?? "", b.counterparty ?? "") ||
    compareStrings(a.dir, b.dir)
  );
}

export const PerimeterEntry = z.strictObject({
  account: AccountId,
  /** subject: the paying account itself. ensip28: declared on the entity's ENS name with consent. */
  source: z.enum(["subject", "ensip28"]),
});

export const Customer = z.strictObject({
  id: z.string().min(1),
  payers: z.array(AccountId).min(1),
  payments: z.number().int().positive(),
});
export type Customer = z.infer<typeof Customer>;

export const AssetTotals = z.strictObject({
  external: PositiveAmount,
  related: PositiveAmount,
  internal: PositiveAmount,
  ownerIn: PositiveAmount,
  ownerOut: PositiveAmount,
  other: PositiveAmount,
  costs: PositiveAmount,
  /** external − costs: may be negative. */
  net: Amount,
});
export type AssetTotals = z.infer<typeof AssetTotals>;

export const StatementParams = z.strictObject({
  hops: z.number().int().positive(),
  hubMin: z.number().int().positive(),
  fundingWindowDays: z.number().int().positive(),
  /** Fee payers whose transactions count as x402 sales; part of the method, so part of the hash. */
  facilitators: z.array(AccountId),
});
export type StatementParams = z.infer<typeof StatementParams>;

export const Partial = z.strictObject({
  reason: z.string().min(1),
  skipped: z.array(z.string()),
});

function isSorted<T>(items: readonly T[], compare: (a: T, b: T) => number, strict = true): boolean {
  return items.every((item, i) => {
    if (i === 0) return true;
    const order = compare(items[i - 1] as T, item);
    return strict ? order < 0 : order <= 0;
  });
}

export const Statement = z
  .strictObject({
    v: z.literal(STATEMENT_VERSION),
    method: Method,
    subject: AccountId,
    network: Network,
    entity: EntityName.optional(),
    perimeter: z.array(PerimeterEntry).min(1),
    period: z.strictObject({ from: ConsensusTimestamp, to: ConsensusTimestamp }),
    asOf: ConsensusTimestamp,
    params: StatementParams,
    lines: z.array(Line),
    customers: z.array(Customer),
    totals: z.record(AssetKey, AssetTotals),
    partial: Partial.optional(),
    limits: z.array(z.string().min(1)).min(1),
  })
  .superRefine((s, ctx) => {
    const issue = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: "custom", message, path });
    if (compareTimestamps(s.period.from, s.period.to) > 0) {
      issue("period.from is after period.to", ["period"]);
    }
    if (compareTimestamps(s.asOf, s.period.to) > 0) {
      issue("asOf is after the end of the period", ["asOf"]);
    }
    if (!s.perimeter.some((p) => p.account === s.subject && p.source === "subject")) {
      issue("the subject must be in its own perimeter", ["perimeter"]);
    }
    if (!isSorted(s.perimeter, (a, b) => compareStrings(a.account, b.account))) {
      issue("perimeter must be sorted by account, without duplicates", ["perimeter"]);
    }
    if (!isSorted(s.lines, compareLines)) {
      issue("lines must be in canonical order, without duplicates", ["lines"]);
    }
    if (!isSorted(s.customers, (a, b) => compareStrings(a.id, b.id))) {
      issue("customers must be sorted by id, without duplicates", ["customers"]);
    }
    s.customers.forEach((c, i) => {
      if (!isSorted(c.payers, compareStrings)) {
        issue("payers must be sorted, without duplicates", ["customers", i, "payers"]);
      }
    });
    if (!isSorted(s.params.facilitators, compareStrings)) {
      issue("facilitators must be sorted, without duplicates", ["params", "facilitators"]);
    }
    if (!s.limits.includes(NO_LINK_LIMIT)) {
      issue("limits must include the no-link limit", ["limits"]);
    }
  });
export type Statement = z.infer<typeof Statement>;

/** sha256 of the canonical JSON of a statement. The note is not part of a statement. */
export function statementHash(statement: Statement): string {
  return canonicalHash(statement);
}

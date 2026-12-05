// The `kashf` text record Kashf writes on an entity's name after a paid statement, through the
// one-key grant (ADR-009): the period, external revenue, related receipts, distinct customers, the
// ATTEST it summarizes and the date after which a reader should ask for a newer one. Numbers and a
// link only, never a judgement (ADR-004). Absent means no statement yet.

/** How long a record speaks for the entity after its period ends. */
export const KASHF_RECORD_DAYS = 30;

export type KashfRecord = {
  v: 1;
  /** ISO 8601, UTC. */
  from: string;
  to: string;
  /** External revenue in words, e.g. "0.1 USDC"; "none" when there is none. */
  ext: string;
  customers: number;
  /** Related-party receipts in words; "none" when there are none. */
  rel: string;
  /** HashScan link to the ATTEST message the record summarizes. */
  attest: string;
  /** ISO 8601, UTC: `to` + 30 days. */
  until: string;
};

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;

/** The record for a statement: `until` is its period end plus 30 days. */
export function kashfRecordFor(r: Omit<KashfRecord, "v" | "until">): KashfRecord {
  const end = Date.parse(r.to);
  if (!ISO.test(r.from) || !ISO.test(r.to) || Number.isNaN(end)) {
    throw new Error("the record's period must be two ISO 8601 UTC date-times");
  }
  const until = new Date(end + KASHF_RECORD_DAYS * 24 * 3600 * 1000).toISOString();
  return { v: 1, ...r, until };
}

/** JSON with the fields in one order, so the same statement writes the same text. */
export function encodeKashfRecord(r: KashfRecord): string {
  return JSON.stringify({
    v: r.v,
    from: r.from,
    to: r.to,
    ext: r.ext,
    customers: r.customers,
    rel: r.rel,
    attest: r.attest,
    until: r.until,
  });
}

/** The record, or null when the text is absent or is not a record of this version. */
export function parseKashfRecord(text: string | null | undefined): KashfRecord | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const str = (k: string) => typeof r[k] === "string" && r[k].length > 0;
  const keys = ["v", "from", "to", "ext", "customers", "rel", "attest", "until"];
  if (Object.keys(r).some((k) => !keys.includes(k))) return null;
  if (r["v"] !== 1 || !["from", "to", "ext", "rel", "attest", "until"].every(str)) return null;
  if (!Number.isInteger(r["customers"]) || (r["customers"] as number) < 0) return null;
  if (![r["from"], r["to"], r["until"]].every((t) => ISO.test(t as string))) return null;
  if (!/^https:\/\//.test(r["attest"] as string)) return null;
  return r as unknown as KashfRecord;
}

/** Whether a reader at `nowMs` should still take the record as current. */
export function kashfRecordCurrent(r: KashfRecord, nowMs: number): boolean {
  return nowMs < Date.parse(r.until);
}

// Is a creator a hub (a wallet provider or exchange that opened accounts for many strangers)? A hub
// stops the lineage walk, so two customers of the same wallet are never linked by it (ADR-006).
// "Hub at asOf" = it had created at least hubMin accounts by asOf: bounded by asOf so a statement
// rebuilds the same while the creator keeps creating.
import { compareTimestamps } from "@kashf/core";
import { checkAccount, payerOf } from "./accounts.ts";
import type { Budget, MirrorClient, Page } from "./client.ts";

type CreateRow = { transaction_id: string; consensus_timestamp: string; result: string };

/** Rows per page asked for; a shorter page means the window behind it was sparse. */
const PAGE_ROWS = 100;
/** The mirror pages `account.id` queries in 60-day windows: (Y, Y + 60 days] after `gt:Y`. */
const WINDOW_NS = 60n * 86_400n * 1_000_000_000n;
/** How many predicted windows to read ahead of the scan. */
const AHEAD = 24;
const toNs = (ts: string): bigint => {
  const [s = "0", n = "0"] = ts.split(".");
  return BigInt(s) * 1_000_000_000n + BigInt(n.padEnd(9, "0").slice(0, 9));
};
const fromNs = (ns: bigint): string =>
  `${ns / 1_000_000_000n}.${(ns % 1_000_000_000n).toString().padStart(9, "0")}`;

/**
 * The links the mirror will send after `link` if the windows behind it are sparse: the same query
 * with `gt:` moved 60 days at a time, up to `asOf`. Only when `link` is the mirror's own form.
 */
export function predictedLinks(link: string, asOf: string, ahead = AHEAD): string[] {
  const m = /^(.*&timestamp=gt:)(\d+\.\d{9})(&.*)?$/.exec(link);
  if (!m?.[1] || !m[2]) return [];
  const end = toNs(asOf);
  const out: string[] = [];
  for (let y = toNs(m[2]) + WINDOW_NS; y < end && out.length < ahead; y += WINDOW_NS) {
    out.push(`${m[1]}${fromNs(y)}${m[3] ?? ""}`);
  }
  return out;
}

/** What is known of one creator: creations counted up to `scannedTo`, and when it became a hub. */
type HubState = { count: number; scannedTo: string | null; hubAt: string | null };

/**
 * Creation counts only grow and past records never change, so what one statement learns serves
 * every later one: once the hubMin-th creation is found, the answer is known for any asOf; before
 * that, a later asOf scans only the records after the last scan. One per process (and per page).
 */
export class HubCache {
  private readonly states = new Map<string, HubState>();

  get(id: string, hubMin: number): HubState {
    const k = `${id}|${hubMin}`;
    let s = this.states.get(k);
    if (!s) {
      s = { count: 0, scannedTo: null, hubAt: null };
      this.states.set(k, s);
    }
    return s;
  }
}

/**
 * True if `id` had created ≥ hubMin accounts by `asOf`; null if that is unknown (no creation time,
 * or the scan hit its page cap). Scans the creator's CRYPTOCREATEACCOUNT records oldest first,
 * bounded below by its own creation, because the mirror pages `account.id` queries in 60-day
 * windows and an unbounded scan would stop early (T1.3). Lazy creations are counted too.
 */
export async function isHubAt(
  c: MirrorClient,
  o: {
    id: string;
    createdTimestamp: string | null;
    asOf: string;
    hubMin: number;
    cache: HubCache;
    budget?: Budget;
    maxPages?: number;
  },
): Promise<boolean | null> {
  const s = o.cache.get(checkAccount(o.id), o.hubMin);
  if (s.hubAt !== null) return compareTimestamps(o.asOf, s.hubAt) >= 0;
  if (s.scannedTo !== null && compareTimestamps(o.asOf, s.scannedTo) <= 0) return false;
  const lower = s.scannedTo
    ? `gt:${s.scannedTo}`
    : o.createdTimestamp && `gte:${o.createdTimestamp}`;
  if (!lower || !/^\d+\.\d{9}$/.test(o.asOf)) return null;

  let next: string | null =
    `/api/v1/transactions?account.id=${o.id}&transactiontype=CRYPTOCREATEACCOUNT` +
    `&timestamp=${lower}&timestamp=lte:${o.asOf}&limit=100&order=asc`;
  let count = s.count;
  // Read-ahead: after a sparse page the next links are known (`predictedLinks`), so they are read
  // together while the scan walks them one by one, as before: an old creator's 30 cold pages took
  // 70 s in a row on mainnet (Dec 5). The scan, its pages and its answer are unchanged; a page it
  // reaches was read ahead (free: already in flight or cached) or is read now. Charged to the
  // budget like any read; a failed read-ahead is ignored, and the scan reads that page itself.
  const ahead = new Set<string>();
  const readAhead = (links: string[]) => {
    for (const link of links) {
      if (ahead.has(link) || o.budget?.exhausted) continue;
      ahead.add(link);
      c.get<Page<"transactions", CreateRow>>(link, o.budget).catch(() => undefined);
    }
  };
  for (let pages = 0; next !== null; pages++) {
    if (pages >= (o.maxPages ?? 60)) return null;
    const page: Page<"transactions", CreateRow> | null = await c.get<
      Page<"transactions", CreateRow>
    >(next, o.budget);
    const link: string | null = page?.links?.next ?? null;
    if (link && (page?.transactions?.length ?? 0) < PAGE_ROWS) {
      readAhead(predictedLinks(link, o.asOf).slice(0, Math.max(0, (o.maxPages ?? 60) - pages - 2)));
    }
    for (const tx of page?.transactions ?? []) {
      if (tx.result !== "SUCCESS" || payerOf(tx.transaction_id) !== o.id) continue;
      count++;
      if (count >= o.hubMin) {
        s.count = count;
        s.hubAt = tx.consensus_timestamp;
        return true;
      }
    }
    next = link;
  }
  s.count = count;
  s.scannedTo = o.asOf;
  return false;
}

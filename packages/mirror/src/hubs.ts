// Is a creator a hub (a wallet provider or exchange that opened accounts for many strangers)? A hub
// stops the lineage walk, so two customers of the same wallet are never linked by it (ADR-006).
// "Hub at asOf" = it had created at least hubMin accounts by asOf: bounded by asOf so a statement
// rebuilds the same while the creator keeps creating.
import { compareTimestamps } from "@kashf/core";
import { checkAccount, payerOf } from "./accounts.ts";
import type { Budget, MirrorClient, Page } from "./client.ts";

type CreateRow = { transaction_id: string; consensus_timestamp: string; result: string };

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
  for (let pages = 0; next !== null; pages++) {
    if (pages >= (o.maxPages ?? 60)) return null;
    const page: Page<"transactions", CreateRow> | null = await c.get<
      Page<"transactions", CreateRow>
    >(next, o.budget);
    for (const tx of page?.transactions ?? []) {
      if (tx.result !== "SUCCESS" || payerOf(tx.transaction_id) !== o.id) continue;
      count++;
      if (count >= o.hubMin) {
        s.count = count;
        s.hubAt = tx.consensus_timestamp;
        return true;
      }
    }
    next = page?.links?.next ?? null;
  }
  s.count = count;
  s.scannedTo = o.asOf;
  return false;
}

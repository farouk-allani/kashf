// Which x402 facilitators a statement treats as facilitators (ADR-029). Their fee payers are hashed
// into every statement (`params.facilitators`), so adding one to the list would change the hash of
// every statement already published, and none would rebuild. An entry is therefore either `0.0.x`
// (every statement) or `0.0.x@<since>` (statements whose asOf is at or after `since`): a statement
// is rebuilt with the facilitators in force at its own asOf, today's list or tomorrow's.
import { z } from "zod";
import { AccountId, ConsensusTimestamp, compareStrings, compareTimestamps } from "./ids.ts";
import { isoToConsensus } from "./time.ts";

/** `0.0.x` or `0.0.x@<since>`; `since` is ISO 8601 with a zone or a consensus timestamp, kept as
 *  a consensus timestamp. */
export const FacilitatorEntry = z.string().transform((value, ctx) => {
  const [account = "", since, extra] = value.trim().split("@");
  const fail = (message: string) => {
    ctx.addIssue({ code: "custom", message });
    return z.NEVER;
  };
  if (extra !== undefined) return fail(`"${value}" has more than one @`);
  if (!AccountId.safeParse(account).success) return fail(`"${account}" is not shard.realm.num`);
  if (since === undefined) return account;
  if (ConsensusTimestamp.safeParse(since).success) return `${account}@${since}`;
  try {
    return `${account}@${isoToConsensus(since)}`;
  } catch {
    return fail(`"${since}" is not a date-time with a zone or a consensus timestamp`);
  }
});

/** Throws on an entry that is not `0.0.x` or `0.0.x@<since>`. */
function split(entry: string): { account: string; since: string | undefined } {
  const [account = "", since] = FacilitatorEntry.parse(entry).split("@");
  return { account, since };
}

const unique = (ids: Iterable<string>) => [...new Set(ids)].sort(compareStrings);

/** The facilitator fee payers in force at `asOf`: each account once, sorted. */
export function facilitatorsAt(entries: readonly string[], asOf: string): string[] {
  return unique(
    entries
      .map(split)
      .filter((e) => e.since === undefined || compareTimestamps(e.since, asOf) <= 0)
      .map((e) => e.account),
  );
}

/** Every facilitator account in the list, whatever its date (to name parties on the page). */
export function facilitatorAccounts(entries: readonly string[]): string[] {
  return unique(entries.map((e) => split(e).account));
}

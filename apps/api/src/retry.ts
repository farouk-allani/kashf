// A paid retry (ADR-028): an agent that lost Kashf's answer, or timed out waiting, asks again and
// signs a second payment. If Kashf already published an ATTEST for the same payer, account, period
// and network in the last 10 minutes, the earlier statement is the answer and the new payment is
// never settled. Pure: the caller reads the topic and passes the clock.
import { PERIOD_END_MARGIN_SECONDS, compareTimestamps, type Network } from "@kashf/core";
import type { StoredAttest } from "./attestations.ts";
import { consensusNow } from "./quote.ts";

export const RETRY_WINDOW_MS = 10 * 60_000;

/** Milliseconds since the epoch of a `seconds.nanos` consensus timestamp. */
function consensusMs(ts: string): number {
  const [s = "0", n = "0"] = ts.split(".");
  return Number(s) * 1000 + Math.floor(Number(n.padEnd(9, "0")) / 1e6);
}

/**
 * The ATTEST a paid request repeats, if any: newest first. `ask.from` and `ask.to` are consensus
 * timestamps. The ATTEST holds the period Kashf covered, and Kashf pulls a `to` later than now − 30 s
 * back to that point (coveredEnd), so an agent that sends `to = now` never repeats an end exactly.
 * Such an open-ended request matches an ATTEST that ends before its `to`; any other needs the same end.
 */
export function findPaidRetry(
  attests: readonly StoredAttest[],
  o: {
    ask: { account: string; from: string; to: string; network: Network };
    payer: string;
    nowMs: number;
  },
): StoredAttest | undefined {
  // ADR-005: the payer is the account booked, so its ATTEST's subject is the payer.
  if (o.payer !== o.ask.account) return undefined;
  const open =
    compareTimestamps(o.ask.to, consensusNow(o.nowMs - PERIOD_END_MARGIN_SECONDS * 1000)) > 0;
  const matches = attests.filter((s) => {
    const a = s.message;
    if (a.subject !== o.payer || a.net !== o.ask.network || a.entity !== undefined) return false;
    if (a.from !== o.ask.from) return false;
    if (o.nowMs - consensusMs(s.consensusTimestamp) > RETRY_WINDOW_MS) return false;
    return a.to === o.ask.to || (open && compareTimestamps(a.to, o.ask.to) < 0);
  });
  return matches.sort((a, b) => b.sequence - a.sequence)[0];
}

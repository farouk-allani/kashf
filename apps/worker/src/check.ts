// Checks kashf-ledger against the mirror node, the way anyone can: every DAILY Kashf posted is
// rebuilt from scratch (its UTC day's statement of KASHF's account) and must carry the same hash and
// the same totals; every ENTRY must name a distinct line. Also sums the DAILYs and compares them
// with one statement over all those days.
import { buildStatement, statementHash, type StatementInputParams } from "@kashf/books";
import {
  addAmounts,
  canonicalJSON,
  subAmounts,
  utcDayBounds,
  type Daily,
  type DailyTotals,
  type Method,
  type Network,
} from "@kashf/core";
import {
  gatherStatementInput,
  readTopicMessages,
  type HubCache,
  type MirrorClient,
} from "@kashf/mirror";
import { LedgerState } from "./ledger.ts";
import { dailyFor } from "./messages.ts";

export type DayCheck = { day: string; hashEqual: boolean; totalsEqual: boolean; daily: Daily };

export type LedgerCheck = {
  days: DayCheck[];
  entries: number;
  distinctEntries: number;
  invalid: number;
  /** null when there is no DAILY; else whether the summed DAILYs equal one statement over the days. */
  sumEqual: boolean | null;
  summed: Record<string, DailyTotals>;
  whole: Record<string, DailyTotals>;
};

/** Adds DAILY totals per asset. */
export function sumDailies(dailies: readonly Daily[]): Record<string, DailyTotals> {
  const out: Record<string, DailyTotals> = {};
  for (const d of dailies) {
    for (const [asset, t] of Object.entries(d.totals)) {
      const acc = out[asset];
      out[asset] = acc
        ? {
            ext: addAmounts(acc.ext, t.ext),
            rel: addAmounts(acc.rel, t.rel),
            own: addAmounts(acc.own, t.own),
            oth: addAmounts(acc.oth, t.oth),
            cost: addAmounts(acc.cost, t.cost),
            net: addAmounts(acc.net, t.net),
          }
        : { ...t };
    }
  }
  return out;
}

export async function checkLedger(o: {
  client: MirrorClient;
  hubCache: HubCache;
  network: Network;
  kashfAccount: string;
  ledgerTopic: string;
  usdcTokenId: string;
  params: StatementInputParams;
  requestBudget: number;
}): Promise<LedgerCheck> {
  const read = await readTopicMessages(o.client, o.ledgerTopic);
  const ledger = new LedgerState(o.kashfAccount);
  ledger.apply(read);
  const mine = read.messages.filter((m) => m.payer === o.kashfAccount && m.decoded.ok);
  const messages = mine.flatMap((m) => (m.decoded.ok ? [m.decoded.message] : []));
  const dailies = messages.filter((m): m is Daily => m.t === "DAILY");

  const statementOf = async (period: { from: string; to: string }, method?: Method) => {
    const { input } = await gatherStatementInput({
      client: o.client,
      hubCache: o.hubCache,
      subject: o.kashfAccount,
      network: o.network,
      period,
      asOf: period.to,
      params: o.params,
      requestBudget: o.requestBudget,
    });
    return buildStatement(method ? { ...input, method } : input);
  };

  const days: DayCheck[] = [];
  for (const daily of dailies) {
    // A DAILY with no method was posted before kashf-2 (ADR-027): rebuild it with kashf-1.
    const s = await statementOf(utcDayBounds(daily.day), daily.method ?? "kashf-1");
    const hash = statementHash(s);
    const rebuilt = dailyFor(s, hash, o.usdcTokenId);
    days.push({
      day: daily.day,
      hashEqual: hash === daily.hash,
      totalsEqual:
        canonicalJSON(rebuilt.totals) === canonicalJSON(daily.totals) &&
        rebuilt.customers === daily.customers,
      daily,
    });
  }

  const summed = sumDailies(dailies);
  let whole: Record<string, DailyTotals> = {};
  let sumEqual: boolean | null = null;
  const sorted = dailies.map((d) => d.day).sort();
  const first = sorted[0];
  const last = sorted.at(-1);
  if (first && last) {
    const s = await statementOf({ from: utcDayBounds(first).from, to: utcDayBounds(last).to });
    whole = Object.fromEntries(
      Object.entries(s.totals).map(([a, t]) => [
        a,
        {
          ext: t.external,
          rel: t.related,
          own: subAmounts(t.ownerIn, t.ownerOut),
          oth: t.other,
          cost: t.costs,
          net: t.net,
        },
      ]),
    );
    // Assets with nothing in any field are left out of a DAILY, so leave them out here too.
    whole = Object.fromEntries(
      Object.entries(whole).filter(([, t]) => Object.values(t).some((v) => v !== "0")),
    );
    sumEqual = canonicalJSON(summed) === canonicalJSON(whole);
  }

  const entries = messages.filter((m) => m.t === "ENTRY").length;
  return {
    days,
    entries,
    distinctEntries: ledger.entries.size,
    invalid: ledger.invalid,
    sumEqual,
    summed,
    whole,
  };
}

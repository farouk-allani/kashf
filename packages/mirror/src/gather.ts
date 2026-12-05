// One statement's facts, gathered from the mirror node into the engine's input (StatementInput).
// Order of work follows what matters most when the request budget is short: the transactions, then
// the perimeter's own lineage, the counterparties' lineage and keys, key holders, and funding last.
// Whatever is not checked is listed: the statement says `partial`, it never stays silent.
import type {
  Facts,
  FundingEvent,
  PerimeterInput,
  StatementInput,
  StatementInputParams,
} from "@kashf/books";
import { facilitatorsAt, type Network } from "@kashf/core";
import {
  accountInfo,
  checkAccount,
  compareIds,
  creatorOf,
  isSystemAccount,
  keyHolders,
  publicKeyOf,
} from "./accounts.ts";
import { Budget, BudgetExhausted, type MirrorClient } from "./client.ts";
import { fundingInto } from "./funding.ts";
import { type HubCache, isHubAt } from "./hubs.ts";
import { counterpartiesOf, mergeTransactions, periodTransactions } from "./transactions.ts";

export type GatherOptions = {
  client: MirrorClient;
  /** Shared across statements (one per process or page): hub answers only ever grow. */
  hubCache: HubCache;
  subject: string;
  network: Network;
  entity?: string;
  /** Default: the subject alone. ENSIP-28 accounts are added by packages/ens. */
  perimeter?: PerimeterInput[];
  period: { from: string; to: string };
  asOf: string;
  /** `facilitatorFeePayers` may hold dated entries (ADR-029): resolved here at `asOf`. */
  params: StatementInputParams;
  /** Requests this statement may send (MIRROR_REQUEST_BUDGET); cache hits are free. */
  requestBudget: number;
  /** Fact lookups in flight at once; the client still paces requests to maxRps. */
  concurrency?: number;
};

export type GatherResult = { input: StatementInput; requests: number };

export class UnknownAccount extends Error {
  readonly account: string;

  constructor(account: string) {
    super(`account ${account} not found on the mirror node`);
    this.name = "UnknownAccount";
    this.account = account;
  }
}

/** Runs `fn` over `items` with at most `limit` in flight. */
async function eachLimit<T>(items: readonly T[], limit: number, fn: (x: T) => Promise<void>) {
  const queue = [...items];
  const worker = async () => {
    for (let x = queue.shift(); x !== undefined; x = queue.shift()) await fn(x);
  };
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker));
}

export async function gatherStatementInput(o: GatherOptions): Promise<GatherResult> {
  const c = o.client;
  const budget = new Budget(o.requestBudget);
  const { hops, hubMin, fundingWindowDays } = o.params;
  const facilitatorFeePayers = facilitatorsAt(o.params.facilitatorFeePayers, o.asOf);
  const concurrency = o.concurrency ?? 8;
  const subject = checkAccount(o.subject);
  const perimeter: PerimeterInput[] = o.perimeter ?? [{ account: subject, source: "subject" }];
  const accounts = [...new Set([subject, ...perimeter.map((p) => checkAccount(p.account))])].sort(
    compareIds,
  );

  const skipped: string[] = [];
  let budgetHit = false;
  let capHit = false;
  /** Runs one check; a spent budget turns it into a "skipped" entry instead of a failure. */
  const attempt = async <T>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof BudgetExhausted)) throw err;
      budgetHit = true;
      skipped.push(label);
      return undefined;
    }
  };
  const info = (id: string) => accountInfo(c, id, budget);

  // 1. The perimeter's accounts and their transactions in the period.
  const lists = [];
  for (const account of accounts) {
    const i = await info(account);
    if (!i) throw new UnknownAccount(account);
    const r = await attempt(`transactions of ${account}`, () =>
      periodTransactions(c, {
        account,
        createdTimestamp: i.created_timestamp,
        from: o.period.from,
        to: o.period.to,
        budget,
      }),
    );
    if (!r) continue;
    if (!r.complete) {
      capHit = true;
      skipped.push(`transactions of ${account} past the page cap`);
    }
    lists.push(r.items);
  }
  const transactions = mergeTransactions(lists);
  const cps = counterpartiesOf(transactions, accounts, facilitatorFeePayers);

  // 2. Lineage (creators, hub stop) and keys: the perimeter first, then every counterparty.
  const facts: Facts = { creators: {}, hubs: {}, keys: {}, keyHolders: {}, fundingInto: {} };
  const walk = async (start: string) => {
    const startInfo = await attempt(`account info of ${start}`, () => info(start));
    if (startInfo === undefined) return;
    facts.keys[start] = publicKeyOf(startInfo);
    let current = start;
    let currentInfo = startInfo;
    for (let i = 0; i < hops && currentInfo; i++) {
      const at = current;
      const atInfo = currentInfo;
      const creator = await attempt(`creator of ${at}`, () => creatorOf(c, atInfo, budget));
      if (creator === undefined) return;
      facts.creators[at] = creator;
      if (creator === null || isSystemAccount(creator)) return;
      const creatorInfo = await attempt(`account info of ${creator}`, () => info(creator));
      if (creatorInfo === undefined) {
        delete facts.creators[at];
        return;
      }
      const hub = await attempt(`hub check of ${creator}`, () =>
        isHubAt(c, {
          id: creator,
          createdTimestamp: creatorInfo?.created_timestamp ?? null,
          asOf: o.asOf,
          hubMin,
          cache: o.hubCache,
          budget,
        }),
      );
      // Unknown hub status: leave the creator out, so the walk never links through a hub.
      if (hub === undefined || hub === null) {
        if (hub === null) {
          capHit = true;
          skipped.push(`hub check of ${creator} past the page cap`);
        }
        delete facts.creators[at];
        return;
      }
      facts.hubs[creator] = hub;
      if (hub) return;
      current = creator;
      currentInfo = creatorInfo;
    }
  };
  await eachLimit(accounts, concurrency, walk);
  await eachLimit(cps.all, concurrency, walk);

  // 3. Every account that holds a perimeter account's key.
  const perimeterKeys = [
    ...new Set(accounts.map((a) => facts.keys[a]).filter((k): k is string => !!k)),
  ];
  await eachLimit(perimeterKeys, concurrency, async (key) => {
    const owner = accounts.find((a) => facts.keys[a] === key) ?? subject;
    const r = await attempt(`key holders of ${owner}'s key`, () => keyHolders(c, key, budget));
    if (!r) return;
    if (!r.complete) {
      capHit = true;
      skipped.push(`key holders of ${owner}'s key past the page cap`);
    }
    facts.keyHolders[key] = r.accounts;
  });

  // 4. Funding into every payer of a sale, in the window before each of its payments.
  await eachLimit([...cps.salePayers], concurrency, async ([account, times]) => {
    const r = await attempt(`funding into ${account}`, () =>
      fundingInto(c, {
        account,
        times,
        windowDays: fundingWindowDays,
        facilitators: facilitatorFeePayers,
        budget,
      }),
    );
    if (!r) return;
    if (!r.complete) {
      capHit = true;
      skipped.push(`funding into ${account} past the page cap`);
    }
    const events: FundingEvent[] = r.events;
    facts.fundingInto[account] = events;
  });

  const input: StatementInput = {
    subject,
    network: o.network,
    ...(o.entity === undefined ? {} : { entity: o.entity }),
    period: o.period,
    asOf: o.asOf,
    perimeter,
    transactions,
    facts,
    params: { ...o.params, facilitatorFeePayers },
  };
  if (skipped.length > 0) {
    const reasons = [
      ...(budgetHit ? [`request budget of ${o.requestBudget} reached`] : []),
      ...(capHit ? ["a mirror scan reached its page cap"] : []),
    ];
    input.partial = { reason: reasons.join("; "), skipped: [...new Set(skipped)].sort() };
  }
  return { input, requests: budget.used };
}

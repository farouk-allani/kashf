// The quote behind GET /v1/quote and the 402 of POST /v1/statement: how many transactions the
// account has in the period (the work, ADR-012), the price and the ways to pay. A quote is kept for
// 10 minutes per request, so the unpaid call and the paid retry of one x402 exchange see the same
// price even if a transaction lands in between.
import {
  HBAR,
  PERIOD_END_MARGIN_SECONDS,
  compareTimestamps,
  isoToConsensus,
  type Network,
  type PolicyState,
} from "@kashf/core";
import { accountInfo, periodTransactions, type MirrorClient } from "@kashf/mirror";
import {
  formatUsd,
  tinybarsFor,
  usdcPrice,
  type ExchangeRate,
  type PriceConfig,
} from "./pricing.ts";

export { PERIOD_END_MARGIN_SECONDS };

const QUOTE_TTL_MS = 10 * 60_000;

export type Policy = { state: PolicyState; priceFactor: number };

export type Quote = {
  account: string;
  network: Network;
  /** The period actually covered: `to` is pulled back to now − margin when it is later. */
  period: { from: string; to: string };
  transactions: number;
  usdcMicro: bigint;
  usd: string;
  /** "HBAR" or a token ID → amount in smallest units. */
  pay: { asset: string; amount: string }[];
  policy: PolicyState;
};

export type QuoteRefusal =
  { refused: "unknown_account"; message: string } | { refused: "not_started"; message: string };

export type QuoterOptions = {
  client: MirrorClient;
  network: Network;
  usdcTokenId: string;
  price: PriceConfig;
  /** ADR-016: HBAR on mainnet when ACCEPT_HBAR_MAINNET; testnet is paid in testnet USDC only. */
  acceptHbar: boolean;
  policy: () => Policy;
  now?: () => number;
};

export function consensusNow(ms: number): string {
  return isoToConsensus(new Date(ms).toISOString());
}

/** The end of the period a statement can cover now: min(to, now − margin). */
export function coveredEnd(to: string, nowMs: number): string {
  const limit = consensusNow(nowMs - PERIOD_END_MARGIN_SECONDS * 1000);
  return compareTimestamps(to, limit) > 0 ? limit : to;
}

export class Quoter {
  readonly #o: QuoterOptions;
  readonly #now: () => number;
  readonly #cache = new Map<string, { quote: Quote; expires: number }>();

  constructor(o: QuoterOptions) {
    this.#o = o;
    this.#now = o.now ?? (() => Date.now());
  }

  get network(): Network {
    return this.#o.network;
  }

  policy(): Policy {
    return this.#o.policy();
  }

  /**
   * `accounts`: an entity's perimeter (T3.1). The work is every transaction of every account in it,
   * each counted once; absent, the account alone.
   */
  async quote(q: {
    account: string;
    from: string;
    to: string;
    accounts?: readonly string[];
  }): Promise<Quote | QuoteRefusal> {
    const accounts = [...new Set([q.account, ...(q.accounts ?? [])])].sort();
    const key = `${accounts.join(",")}|${q.from}|${q.to}`;
    const now = this.#now();
    const hit = this.#cache.get(key);
    if (hit && hit.expires > now) return hit.quote;

    const to = coveredEnd(q.to, now);
    if (compareTimestamps(q.from, to) >= 0) {
      return {
        refused: "not_started",
        message: `The period must start at least ${PERIOD_END_MARGIN_SECONDS} seconds ago.`,
      };
    }
    const txIds = new Set<string>();
    for (const account of accounts) {
      const info = await accountInfo(this.#o.client, account);
      if (!info) {
        return {
          refused: "unknown_account",
          message: `Account ${account} was not found on Hedera ${this.#o.network}.`,
        };
      }
      const txs = await periodTransactions(this.#o.client, {
        account,
        createdTimestamp: info.created_timestamp,
        from: q.from,
        to,
      });
      for (const t of txs.items) txIds.add(`${t.transaction_id}|${t.consensus_timestamp}`);
    }
    const transactions = txIds.size;
    const policy = this.#o.policy();
    const usdcMicro = usdcPrice(transactions, this.#o.price, policy.priceFactor);
    const pay = [{ asset: this.#o.usdcTokenId, amount: usdcMicro.toString() }];
    if (this.#o.acceptHbar && this.#o.network === "mainnet") {
      pay.push({ asset: HBAR, amount: (await this.#tinybars(usdcMicro)).toString() });
    }
    const quote: Quote = {
      account: q.account,
      network: this.#o.network,
      period: { from: q.from, to },
      transactions,
      usdcMicro,
      usd: formatUsd(usdcMicro),
      pay,
      policy: policy.state,
    };
    if (this.#cache.size > 5000) this.#cache.clear();
    this.#cache.set(key, { quote, expires: now + QUOTE_TTL_MS });
    return quote;
  }

  async #tinybars(usdcMicro: bigint): Promise<bigint> {
    const r = await this.#o.client.get<{ current_rate: ExchangeRate }>(
      "/api/v1/network/exchangerate",
    );
    if (!r) throw new Error("the mirror node gave no exchange rate");
    return tinybarsFor(usdcMicro, r.current_rate);
  }
}

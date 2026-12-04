// Builders for synthetic mirror transactions and facts. Account IDs are made up (0.0.5xxx perimeter,
// 0.0.6xxx counterparties, 0.0.7xxx facilitators, 0.0.8xxx tokens) and only keep the structure.
import type { Facts, MirrorTx, StatementInput } from "../src/input.ts";

export const SUBJECT = "0.0.5001";
export const TREASURY = "0.0.5002";
export const FACILITATOR = "0.0.7001";
export const USDC = "0.0.8001";
export const NODE = "0.0.3";
export const DAY = 86_400;
/** Seconds of the first day of the test period. */
export const T0 = 1_796_300_000;

export const ts = (secs: number, nanos = 1) => `${secs}.${String(nanos).padStart(9, "0")}`;

type Leg = [account: string, amount: number];
type TokenLeg = [token: string, account: string, amount: number];

/**
 * A mirror row. `hbar` legs are the value moved; the payer's fee is added to its HBAR entry and
 * credited to a node account, as the mirror writes it.
 */
export function tx(o: {
  payer: string;
  at: number;
  fee?: number;
  result?: string;
  hbar?: Leg[];
  tokens?: TokenLeg[];
}): MirrorTx {
  const fee = o.fee ?? 100_000;
  const legs = new Map<string, number>();
  for (const [a, v] of o.hbar ?? []) legs.set(a, (legs.get(a) ?? 0) + v);
  if (fee > 0) {
    legs.set(o.payer, (legs.get(o.payer) ?? 0) - fee);
    legs.set(NODE, (legs.get(NODE) ?? 0) + fee);
  }
  return {
    transaction_id: `${o.payer}-${o.at - 5}-000000000`,
    consensus_timestamp: ts(o.at),
    result: o.result ?? "SUCCESS",
    charged_tx_fee: fee,
    transfers: [...legs].map(([account, amount]) => ({ account, amount })),
    token_transfers: (o.tokens ?? []).map(([token_id, account, amount]) => ({
      token_id,
      account,
      amount,
    })),
  };
}

/** An x402 sale: the facilitator pays the fee, the buyer's USDC goes to the seller. */
export function sale(buyer: string, seller: string, amount: number, at: number): MirrorTx {
  return tx({
    payer: FACILITATOR,
    at,
    tokens: [
      [USDC, buyer, -amount],
      [USDC, seller, amount],
    ],
  });
}

/** A plain HBAR transfer paid by the sender. */
export function send(from: string, to: string, amount: number, at: number): MirrorTx {
  return tx({
    payer: from,
    at,
    hbar: [
      [from, -amount],
      [to, amount],
    ],
  });
}

export function emptyFacts(): Facts {
  return { creators: {}, hubs: {}, keys: {}, keyHolders: {}, fundingInto: {} };
}

export function input(over: Partial<StatementInput> = {}): StatementInput {
  return {
    subject: SUBJECT,
    network: "testnet",
    period: { from: ts(T0, 0), to: ts(T0 + 30 * DAY, 0) },
    asOf: ts(T0 + 30 * DAY, 0),
    perimeter: [{ account: SUBJECT, source: "subject" }],
    transactions: [],
    facts: emptyFacts(),
    params: { hops: 3, hubMin: 25, fundingWindowDays: 7, facilitatorFeePayers: [FACILITATOR] },
    ...over,
  };
}

// What buildStatement reads. Every fact is gathered beforehand (packages/mirror) and passed in, so
// the engine never fetches, reads a clock or draws a random number: the same input gives the same
// statement, and the same hash, in the API, the CLI and the browser.
import type { AccountId, ConsensusTimestamp, Method, Network } from "@kashf/core";

/** An amount as the mirror node writes it: a JSON number, or a string if a caller kept precision. */
export type MirrorAmount = number | string;

export type MirrorTransfer = {
  account: AccountId;
  amount: MirrorAmount;
  is_approval?: boolean;
};

export type MirrorTokenTransfer = {
  token_id: AccountId;
  account: AccountId;
  amount: MirrorAmount;
  is_approval?: boolean;
};

/** The fields of a mirror `/api/v1/transactions` row the engine uses; other fields are ignored. */
export type MirrorTx = {
  transaction_id: string;
  consensus_timestamp: ConsensusTimestamp;
  result: string;
  charged_tx_fee: MirrorAmount;
  transfers?: MirrorTransfer[];
  token_transfers?: MirrorTokenTransfer[];
  name?: string;
  nonce?: number;
};

/** Value that reached an account: used for the funding signal. */
export type FundingEvent = {
  from: AccountId;
  ts: ConsensusTimestamp;
};

export type Facts = {
  /** account → the payer of the transaction that created it (null: unknown or genesis). */
  creators: Record<AccountId, AccountId | null>;
  /** account → true if it created at least `hubMin` accounts before `asOf` (a wallet or exchange). */
  hubs: Record<AccountId, boolean>;
  /** account → its public key (null: hollow account or key list). */
  keys: Record<AccountId, string | null>;
  /** public key → every account that uses it. */
  keyHolders: Record<string, AccountId[]>;
  /** account → value it received in the funding window before its payments. */
  fundingInto: Record<AccountId, FundingEvent[]>;
};

export type StatementInputParams = {
  hops: number;
  hubMin: number;
  fundingWindowDays: number;
  /** Fee payers of known x402 facilitators: a transaction they paid is a sale. */
  facilitatorFeePayers: AccountId[];
};

export type PerimeterInput = { account: AccountId; source: "subject" | "ensip28" };

export type StatementInput = {
  subject: AccountId;
  network: Network;
  entity?: string;
  period: { from: ConsensusTimestamp; to: ConsensusTimestamp };
  asOf: ConsensusTimestamp;
  perimeter: PerimeterInput[];
  transactions: MirrorTx[];
  facts: Facts;
  params: StatementInputParams;
  /**
   * The rules to build with; default: the current method. A verifier passes the method a published
   * statement names, so it rebuilds with the rules it was made with (ADR-027).
   */
  method?: Method;
  /** Set by the fact gatherer when it stopped early (request budget); the statement says so. */
  partial?: { reason: string; skipped: string[] };
};

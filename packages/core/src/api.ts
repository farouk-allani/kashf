// Request and response bodies of Kashf's HTTP API (apps/api), shared with the CLI, the web page and
// the Agent Kit plugin so every client parses the same shapes.
import { z } from "zod";
import { Attest, PolicyState } from "./hcs.ts";
import { AccountId, ConsensusTimestamp, Network, Sha256Hex, compareTimestamps } from "./ids.ts";
import { EntityName, Statement } from "./statement.ts";
import { isoToConsensus } from "./time.ts";
import { PositiveAmount } from "./units.ts";

/**
 * A period bound as a customer writes it: an ISO 8601 date-time with a time zone, or a consensus
 * timestamp. Parsed into a consensus timestamp.
 */
export const PeriodBound = z.string().transform((value, ctx) => {
  if (ConsensusTimestamp.safeParse(value).success) return value;
  try {
    return isoToConsensus(value);
  } catch (err) {
    ctx.addIssue({ code: "custom", message: (err as Error).message });
    return z.NEVER;
  }
});

const periodOrder = <T extends { from: string; to: string }>(p: T) =>
  compareTimestamps(p.from, p.to) < 0;
const PERIOD_MESSAGE = { message: "from must be before to", path: ["to"] };

/** GET /v1/quote?account&from&to&network */
export const QuoteQuery = z
  .strictObject({ account: AccountId, from: PeriodBound, to: PeriodBound, network: Network })
  .refine(periodOrder, PERIOD_MESSAGE);
export type QuoteQuery = z.infer<typeof QuoteQuery>;

/** One way to pay: an asset ("HBAR" or a token ID) and the amount in smallest units. */
export const PriceOption = z.strictObject({ asset: z.string().min(1), amount: PositiveAmount });

export const QuoteResponse = z.strictObject({
  account: AccountId,
  network: Network,
  period: z.strictObject({ from: ConsensusTimestamp, to: ConsensusTimestamp }),
  /** Transactions in the period: the work the price is metered on (ADR-012). */
  transactions: z.number().int().nonnegative(),
  /** The price in USD as a decimal string, after the policy's price factor and the cap. */
  usd: z.string().regex(/^[0-9]+(\.[0-9]+)?$/),
  pay: z.array(PriceOption).min(1),
  policy: PolicyState,
});
export type QuoteResponse = z.infer<typeof QuoteResponse>;

/**
 * POST /v1/statement (x402). `account` is the account to be booked: the price is metered on its
 * transactions before payment, and the payment must come from it, or from an ENSIP-28 account of
 * `ens` (ADR-005). A payment from any other account is refused before settlement, so it costs
 * nothing.
 */
export const StatementRequest = z
  .strictObject({
    // The descriptions reach agents through the route's discovery schema (T2.15): say it plainly.
    account: AccountId.describe(
      "The Hedera account to be booked (shard.realm.num). It must be the payer's own account: " +
        "the payment must come from this account, or the call is refused before anything is charged.",
    ),
    from: PeriodBound.describe(
      "Start of the period: an ISO 8601 date-time with a time zone (e.g. 2026-12-01T00:00:00Z).",
    ),
    to: PeriodBound.describe(
      "End of the period: an ISO 8601 date-time with a time zone, after `from`; " +
        "an end later than now is covered up to now.",
    ),
    network: Network.describe("The Hedera network of the account: mainnet or testnet."),
    ens: EntityName.optional().describe(
      "Optional: an ENS name that lists `account` under ENSIP-28 with its signed consent. The " +
        "statement then covers every account the name lists with valid consent, as one entity; " +
        "the payment must still come from `account`. Leave it out for the account alone.",
    ),
  })
  .refine(periodOrder, PERIOD_MESSAGE);
export type StatementRequest = z.infer<typeof StatementRequest>;

export const StatementLinks = z.strictObject({
  settlement: z.url(),
  attest: z.url().nullable(),
  page: z.url(),
  /**
   * An entity statement only: the transaction that writes the `kashf` record on the ENS name
   * (null when the name gave no grant or the write could not be sent; it never delays the reply).
   */
  ensRecord: z.url().nullable().optional(),
  /** The x402 purchase of the note's inference from Kashf's supplier (ADR-008), when one was paid. */
  note: z.url().optional(),
});

export const StatementResponse = z.strictObject({
  statement: Statement,
  hash: Sha256Hex,
  /** Plain-words note; not part of the hash. */
  note: z.string(),
  /** Where the note came from (ADR-014): bought from the supplier and guarded, or the template. */
  noteSource: z.enum(["inference", "template"]).optional(),
  attest: Attest.nullable(),
  links: StatementLinks,
});
export type StatementResponse = z.infer<typeof StatementResponse>;

/** GET /v1/attestations/:account */
export const AttestationsResponse = z.strictObject({
  account: AccountId,
  network: Network,
  attestations: z.array(
    z.strictObject({
      sequence: z.number().int().positive(),
      consensusTimestamp: ConsensusTimestamp,
      link: z.url(),
      message: Attest,
    }),
  ),
});
export type AttestationsResponse = z.infer<typeof AttestationsResponse>;

export const ErrorCode = z.enum([
  "bad_request",
  "not_found",
  "wrong_network",
  "not_supported",
  "payer_not_subject",
  "entity_too_long",
  "consent_missing",
  "rate_limited",
  "wind_down",
  "upstream_unavailable",
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

/** Every non-2xx JSON reply: a stable code for programs, a sentence for people. */
export const ErrorBody = z.strictObject({ error: ErrorCode, message: z.string().min(1) });
export type ErrorBody = z.infer<typeof ErrorBody>;

// Messages Kashf writes to HCS: ATTEST on kashf-attestations; ENTRY, DAILY and POLICY on
// kashf-ledger. Each one fits in a single chunk: encodeMessage refuses anything over 1000 bytes
// (the HCS chunk limit is 1024), and publishers submit with setMaxChunks(1) (ADR-019).
// Messages carry numbers, IDs and a hash; never a judgement about anyone (ADR-004).
import { z } from "zod";
import { canonicalJSON, utf8Bytes } from "./canonical.ts";
import { base64ToBytes, bytesToUtf8Strict } from "./codec.ts";
import {
  AccountId,
  AssetKey,
  ConsensusTimestamp,
  MirrorTxId,
  Network,
  Sha256Hex,
  compareStrings,
} from "./ids.ts";
import { Column, Direction, EntityName, LineKind, Method } from "./statement.ts";
import { Amount, HBAR, PositiveAmount } from "./units.ts";

export const MAX_MESSAGE_BYTES = 1000;

/** ATTEST amount maps hold at most this many assets; the rest is in the hashed statement (ADR-020). */
export const MAX_ATTEST_ASSETS = 3;

/**
 * The assets an ATTEST or DAILY amount map shows: HBAR first, then USDC, then the rest by ID; at
 * most MAX_ATTEST_ASSETS (the rest stays in the hashed statement, ADR-020).
 */
export function messageAssets(assets: readonly string[], usdcTokenId: string): string[] {
  const rank = (a: string) => (a === HBAR ? 0 : a === usdcTokenId ? 1 : 2);
  return [...new Set(assets)]
    .sort((a, b) => rank(a) - rank(b) || compareStrings(a, b))
    .slice(0, MAX_ATTEST_ASSETS);
}

/** A transaction ID in the SDK and HashScan form: `shard.realm.num@seconds.nanos`. */
export const SdkTxId = z
  .string()
  .regex(
    /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)@[0-9]+\.[0-9]{1,9}$/,
    "expected a transaction ID (shard.realm.num@seconds.nanos)",
  );

const AssetAmounts = z
  .record(AssetKey, PositiveAmount)
  .refine((m) => Object.keys(m).length <= MAX_ATTEST_ASSETS, {
    message: `at most ${MAX_ATTEST_ASSETS} assets per amount map`,
  });

export const Attest = z.strictObject({
  v: z.literal(1),
  t: z.literal("ATTEST"),
  subject: AccountId,
  net: Network,
  entity: EntityName.optional(),
  from: ConsensusTimestamp,
  to: ConsensusTimestamp,
  asOf: ConsensusTimestamp,
  method: Method,
  /** External revenue, related receipts and costs per asset. */
  ext: AssetAmounts,
  rel: AssetAmounts,
  cost: AssetAmounts,
  customers: z.number().int().nonnegative(),
  payers: z.number().int().nonnegative(),
  /** statementHash of the statement this attests. */
  hash: Sha256Hex,
  /** The x402 settlement that paid for it; one ATTEST per settlement. */
  payTx: SdkTxId,
});
export type Attest = z.infer<typeof Attest>;

export const Entry = z.strictObject({
  v: z.literal(1),
  t: z.literal("ENTRY"),
  tx: MirrorTxId,
  ts: ConsensusTimestamp,
  dir: Direction,
  /** null on a fee line. */
  cp: AccountId.nullable(),
  asset: AssetKey,
  amount: PositiveAmount,
  kind: LineKind,
  column: Column,
});
export type Entry = z.infer<typeof Entry>;

/** One asset's day on Kashf's own books. `own` = owner capital in − drawings out (signed). */
export const DailyTotals = z.strictObject({
  ext: PositiveAmount,
  rel: PositiveAmount,
  own: Amount,
  oth: PositiveAmount,
  cost: PositiveAmount,
  net: Amount,
});
export type DailyTotals = z.infer<typeof DailyTotals>;

export const Daily = z.strictObject({
  v: z.literal(1),
  t: z.literal("DAILY"),
  /** UTC day, YYYY-MM-DD. */
  day: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/, "expected YYYY-MM-DD"),
  totals: z
    .record(AssetKey, DailyTotals)
    .refine((m) => Object.keys(m).length <= MAX_ATTEST_ASSETS, {
      message: `at most ${MAX_ATTEST_ASSETS} assets`,
    }),
  customers: z.number().int().nonnegative(),
  /** statementHash of Kashf's own statement for that day. */
  hash: Sha256Hex,
  /** The rules that statement was built with; absent on DAILYs posted before kashf-2 (ADR-027). */
  method: Method.optional(),
});
export type Daily = z.infer<typeof Daily>;

export const PolicyState = z.enum(["Healthy", "Lean", "WindDown"]);
export type PolicyState = z.infer<typeof PolicyState>;

/** A non-negative decimal written as a string, so no float formatting reaches HCS. */
const Decimal = z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/, "expected a decimal string");

export const Policy = z.strictObject({
  v: z.literal(1),
  t: z.literal("POLICY"),
  state: PolicyState,
  prev: PolicyState.nullable(),
  /** Smallest units: tinybars and USDC micro-units. */
  balances: z.strictObject({ hbar: PositiveAmount, usdc: PositiveAmount }),
  /** USD per day over the policy's cost window. */
  avgDailyCost: Decimal,
  /** null when there is no cost yet (runway unbounded). */
  runwayDays: Decimal.nullable(),
  priceFactor: Decimal,
  noteMode: z.enum(["inference", "template", "none"]),
  reason: z.string().min(1).max(200),
  /** On WindDown: the hash of the FINAL statement of Kashf's own books. */
  final: Sha256Hex.optional(),
});
export type Policy = z.infer<typeof Policy>;

export const HcsMessage = z.discriminatedUnion("t", [Attest, Entry, Daily, Policy]);
export type HcsMessage = z.infer<typeof HcsMessage>;

/**
 * Validates a message and returns the exact text to submit (canonical JSON). Throws when it is
 * invalid or over MAX_MESSAGE_BYTES, so a Kashf message is never split into chunks.
 */
export function encodeMessage(message: HcsMessage): string {
  const valid = HcsMessage.parse(message);
  const text = canonicalJSON(valid);
  const bytes = utf8Bytes(text);
  if (bytes > MAX_MESSAGE_BYTES) {
    throw new Error(`HCS message is ${bytes} bytes; the limit is ${MAX_MESSAGE_BYTES}`);
  }
  return text;
}

export type Decoded = { ok: true; message: HcsMessage } | { ok: false; error: string };

/** Parses message text. Readers count invalid messages instead of stopping on them. */
export function decodeMessage(text: string): Decoded {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "not JSON" };
  }
  const result = HcsMessage.safeParse(json);
  return result.success
    ? { ok: true, message: result.data }
    : { ok: false, error: result.error.issues.map((i) => i.message).join("; ") };
}

/** The mirror node returns `message` as base64. No platform globals: works in Node and browsers. */
export function decodeMirrorMessage(base64: string): Decoded {
  let text: string;
  try {
    text = bytesToUtf8Strict(base64ToBytes(base64));
  } catch {
    return { ok: false, error: "not base64 UTF-8" };
  }
  return decodeMessage(text);
}

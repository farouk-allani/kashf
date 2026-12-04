// Identifier formats shared by every schema. Values come from the mirror node or config, never code.
import { z } from "zod";

export const Network = z.enum(["mainnet", "testnet"]);
export type Network = z.infer<typeof Network>;

/** A Hedera entity ID, `shard.realm.num`. */
export const AccountId = z
  .string()
  .regex(/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/, "expected shard.realm.num");
export type AccountId = z.infer<typeof AccountId>;

/** A consensus timestamp as the mirror node writes it: seconds, a dot, exactly 9 digits of nanos. */
export const ConsensusTimestamp = z
  .string()
  .regex(/^(0|[1-9][0-9]*)\.[0-9]{9}$/, "expected a consensus timestamp (seconds.nanoseconds)");
export type ConsensusTimestamp = z.infer<typeof ConsensusTimestamp>;

/** A transaction ID as the mirror node writes it: `shard.realm.num-seconds-nanos`. */
export const MirrorTxId = z
  .string()
  .regex(
    /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)-[0-9]+-[0-9]+$/,
    "expected a mirror transaction ID (shard.realm.num-seconds-nanos)",
  );
export type MirrorTxId = z.infer<typeof MirrorTxId>;

/** An asset key: "HBAR" or an HTS token ID. */
export const AssetKey = z.union([z.literal("HBAR"), AccountId]);
export type AssetKey = z.infer<typeof AssetKey>;

/** sha256 as 64 lowercase hex characters. */
export const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, "expected 64 lowercase hex characters");

function timestampParts(ts: string): [bigint, bigint] {
  const [secs = "", nanos = ""] = ts.split(".");
  return [BigInt(secs), BigInt(nanos)];
}

/** Orders consensus timestamps numerically ("9.000000000" < "10.000000000"). */
export function compareTimestamps(a: string, b: string): -1 | 0 | 1 {
  const [as, an] = timestampParts(a);
  const [bs, bn] = timestampParts(b);
  if (as !== bs) return as < bs ? -1 : 1;
  return an < bn ? -1 : an > bn ? 1 : 0;
}

/** Plain code-unit string order: the same in every JS engine, no locale involved. */
export function compareStrings(a: string, b: string): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0;
}

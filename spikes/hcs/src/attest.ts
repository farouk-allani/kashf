// T1.5: the largest ATTEST Kashf can publish, and the size guard every HCS message goes through.
// Shape from ARCHITECTURE "Schemas" (the zod version arrives in packages/core, T2.1).
// Amounts are strings in smallest units, one key per asset ("HBAR" or a token ID).

export const MAX_MESSAGE_BYTES = 1000; // HCS chunk limit is 1024; keep a margin and never chunk.

/**
 * A 255-character ENS name makes the worst case 1063 bytes, over the limit. Without `entity` it is
 * 796 bytes, so the ATTEST carries entity names of at most 128 characters (936 bytes).
 */
export const MAX_ENTITY_CHARS = 128;

export type Amounts = Record<string, string>;

export type Attest = {
  v: 1;
  t: "ATTEST";
  subject: string;
  net: "mainnet" | "testnet";
  entity?: string;
  from: string;
  to: string;
  asOf: string;
  method: "kashf-1";
  ext: Amounts;
  rel: Amounts;
  cost: Amounts;
  customers: number;
  payers: number;
  hash: string;
  payTx: string;
};

export function messageBytes(message: unknown): number {
  return Buffer.byteLength(JSON.stringify(message), "utf8");
}

/** Serialises a message and refuses anything over the limit (no chunked messages on Kashf topics). */
export function encodeMessage(message: unknown): string {
  const json = JSON.stringify(message);
  const bytes = Buffer.byteLength(json, "utf8");
  if (bytes > MAX_MESSAGE_BYTES) {
    throw new Error(`HCS message is ${bytes} bytes; the limit is ${MAX_MESSAGE_BYTES}`);
  }
  return json;
}

/**
 * Worst case: the longest values each field can take. Entity IDs are the largest Hedera allows
 * (shard.realm.num at the maximum of each), an ENS name of `entityChars` characters, three assets
 * with 20-digit amounts, nanosecond timestamps and a transaction ID with a nonce.
 */
export function worstCaseAttest(
  net: "mainnet" | "testnet",
  entityChars: number = MAX_ENTITY_CHARS,
): Attest {
  const maxId = "32767.65535.274877906943"; // largest shard.realm.num a Hedera entity ID can hold
  const amount = "99999999999999999999"; // 20 digits: more than any supply in smallest units
  const token2 = "32767.65535.274877906942";
  const assets = (): Amounts => ({ HBAR: amount, [maxId]: amount, [token2]: amount });
  return {
    v: 1,
    t: "ATTEST",
    subject: maxId,
    net,
    entity: `${"a".repeat(entityChars - 4)}.eth`,
    from: "2026-12-04T00:00:00.000000000Z",
    to: "2026-12-04T23:59:59.999999999Z",
    asOf: "2026-12-04T23:59:59.999999999Z",
    method: "kashf-1",
    ext: assets(),
    rel: assets(),
    cost: assets(),
    customers: 999999,
    payers: 999999,
    hash: "f".repeat(64), // sha256 hex
    payTx: `${maxId}@9999999999.999999999/65535`,
  };
}

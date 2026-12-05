// ERC-7930 interoperable addresses (v1) and the ENSIP-31 `payment-preference` record built from
// them. Implements draft ENSIP-31. Pure: hex strings in, hex strings out.

export type InteropAddress = {
  /** CAIP-350 namespace (0x0000 = eip155 in the spec's examples). */
  chainType: number;
  /** Lowercase hex, "0x" when the address carries no chain. */
  chainReference: string;
  /** Lowercase hex, "0x" for a chain identifier (the chain's native asset in ENSIP-31). */
  address: string;
};

export const EIP155_CHAIN_TYPE = 0x0000;
const VERSION = 0x0001;

function bytesOf(hex: string): number[] {
  if (!/^0x([0-9a-fA-F]{2})*$/.test(hex)) throw new Error(`not even-length hex: ${hex}`);
  const out: number[] = [];
  for (let i = 2; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

const hexOf = (bytes: number[]): string =>
  `0x${bytes.map((b) => b.toString(16).padStart(2, "0")).join("")}`;

/** Parses one or more concatenated ERC-7930 v1 addresses; throws on any malformed byte. */
export function parseInteropAddresses(hex: string): InteropAddress[] {
  const b = bytesOf(hex);
  if (b.length === 0) throw new Error("empty ERC-7930 value");
  const out: InteropAddress[] = [];
  let i = 0;
  while (i < b.length) {
    if (i + 5 > b.length) throw new Error(`truncated ERC-7930 header at byte ${i}`);
    const version = (b[i]! << 8) | b[i + 1]!;
    if (version !== VERSION) throw new Error(`unsupported ERC-7930 version ${version}`);
    const chainType = (b[i + 2]! << 8) | b[i + 3]!;
    const refLen = b[i + 4]!;
    const refEnd = i + 5 + refLen;
    if (refEnd + 1 > b.length) throw new Error(`truncated chain reference at byte ${i}`);
    const addrLen = b[refEnd]!;
    const end = refEnd + 1 + addrLen;
    if (end > b.length) throw new Error(`truncated address at byte ${i}`);
    if (refLen === 0 && addrLen === 0)
      throw new Error("ERC-7930 entry with no chain and no address");
    out.push({
      chainType,
      chainReference: hexOf(b.slice(i + 5, refEnd)),
      address: hexOf(b.slice(refEnd + 1, end)),
    });
    i = end;
  }
  return out;
}

export function encodeInteropAddress(a: InteropAddress): string {
  const ref = bytesOf(a.chainReference);
  const addr = bytesOf(a.address);
  if (ref.length > 255 || addr.length > 255) throw new Error("ERC-7930 field over 255 bytes");
  if (ref.length === 0 && addr.length === 0) throw new Error("no chain and no address");
  return hexOf([
    VERSION >> 8,
    VERSION & 0xff,
    (a.chainType >> 8) & 0xff,
    a.chainType & 0xff,
    ref.length,
    ...ref,
    addr.length,
    ...addr,
  ]);
}

/** An eip155 address on `chainId` (minimal big-endian chain reference); no address = native asset. */
export function encodeEvmInteropAddress(chainId: number, address?: string): string {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error(`bad chain ID ${chainId}`);
  let ref = chainId.toString(16);
  if (ref.length % 2) ref = `0${ref}`;
  if (address !== undefined && !/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new Error(`not a 20-byte EVM address: ${address}`);
  }
  return encodeInteropAddress({
    chainType: EIP155_CHAIN_TYPE,
    chainReference: `0x${ref}`,
    address: (address ?? "0x").toLowerCase(),
  });
}

/** The EVM chain ID of an eip155 entry that names a chain; undefined otherwise. */
export function evmChainId(a: InteropAddress): number | undefined {
  if (a.chainType !== EIP155_CHAIN_TYPE || a.chainReference === "0x") return undefined;
  return Number.parseInt(a.chainReference.slice(2), 16);
}

/**
 * ENSIP-31: the entries in order, [] for an empty record, or null when any entry is malformed
 * (the spec says the whole record is then ignored).
 */
export function decodePaymentPreference(hex: string): InteropAddress[] | null {
  if (hex === "0x") return [];
  try {
    return parseInteropAddresses(hex);
  } catch {
    return null;
  }
}

export function encodePaymentPreference(entries: InteropAddress[]): string {
  return `0x${entries.map((e) => encodeInteropAddress(e).slice(2)).join("")}`;
}

/** A Hedera entity ID `shard.realm.num` as its long-zero EVM address (4 + 8 + 8 bytes). */
export function hederaLongZeroAddress(entityId: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(entityId);
  if (!m) throw new Error(`not a Hedera entity ID: ${entityId}`);
  const [shard, realm, num] = [m[1], m[2], m[3]].map((v) => BigInt(v!));
  const part = (v: bigint, hexLen: number) => v.toString(16).padStart(hexLen, "0");
  return `0x${part(shard!, 8)}${part(realm!, 16)}${part(num!, 16)}`;
}

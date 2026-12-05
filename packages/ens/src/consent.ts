// ENSIP-28 owned accounts: the listing record, the per-account proof record and the EIP-712
// consent each account signs. Implements draft ENSIP-28. No network: the caller reads the
// records and, for an account with code, passes its ERC-1271 call in.
import {
  type Address,
  type Hex,
  concat,
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  isAddressEqual,
  keccak256,
  namehash,
  recoverTypedDataAddress,
  size,
  slice,
  toHex,
  zeroAddress,
} from "viem";

export const CONSENT_TYPE =
  "Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)";
const DOMAIN_TYPE = "EIP712Domain(string name,string version,uint256 chainId)";
const DOMAIN_NAME = "ENS Name Owned Accounts";
const DOMAIN_VERSION = "1";
export const ERC1271_MAGIC: Hex = "0x1626ba7e";
/** Two years, with room for a leap day: a proof is valid for at most the two years before expiry. */
export const MAX_PROOF_SECONDS = 731 * 24 * 3600;

export const accountsKey = (chainId: number) => `accounts[${chainId}]`;
export const proofKey = (chainId: number, account: string) =>
  `accounts[${chainId}][${account.toLowerCase()}]`;

/** `abi.encode(address, address, …)`: one 32-byte word per account. */
export function encodeAccounts(accounts: string[]): Hex {
  return encodeAbiParameters(
    accounts.map(() => ({ type: "address" })),
    accounts.map((a) => getAddress(a)),
  );
}

/** The listed accounts, lowercase, in record order. */
export function decodeAccounts(value: Hex): string[] {
  const length = size(value);
  if (length % 32 !== 0) throw new Error(`accounts record of ${length} bytes is not whole words`);
  const out: string[] = [];
  for (let i = 0; i < length; i += 32) out.push(slice(value, i + 12, i + 32).toLowerCase());
  return out;
}

export function encodeProof(expiresAt: bigint, signature: Hex): Hex {
  return encodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], [expiresAt, signature]);
}

/** `(expiresAt, signature)`, or null when the record is absent, empty or not that encoding. */
export function decodeProof(value: Hex | undefined): { expiresAt: bigint; signature: Hex } | null {
  if (!value || value === "0x") return null;
  try {
    const [expiresAt, signature] = decodeAbiParameters(
      [{ type: "uint256" }, { type: "bytes" }],
      value,
    );
    return { expiresAt, signature };
  } catch {
    return null;
  }
}

export type ConsentInput = {
  /** The listing ENS name (its namehash is the consent's node). */
  name: string;
  /** The chain the name's records live on (the EIP-712 domain chain). */
  recordsChainId: number;
  /** The chain the listed account is on (e.g. 296 for Hedera testnet). */
  accountChainId: number;
  account: string;
  expiresAt: bigint;
};

export function consentTypedData(c: ConsentInput) {
  return {
    domain: { name: DOMAIN_NAME, version: DOMAIN_VERSION, chainId: c.recordsChainId },
    types: {
      Consent: [
        { name: "node", type: "bytes32" },
        { name: "accountChainId", type: "uint256" },
        { name: "account", type: "address" },
        { name: "expiresAt", type: "uint256" },
      ],
    },
    primaryType: "Consent",
    message: {
      node: namehash(c.name),
      accountChainId: BigInt(c.accountChainId),
      account: getAddress(c.account),
      expiresAt: c.expiresAt,
    },
  } as const;
}

export function consentDomainSeparator(chainId: number): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }],
      [
        keccak256(toHex(DOMAIN_TYPE)),
        keccak256(toHex(DOMAIN_NAME)),
        keccak256(toHex(DOMAIN_VERSION)),
        BigInt(chainId),
      ],
    ),
  );
}

/** The EIP-712 digest; checked against the spec's separator by recomputing it by hand. */
export function consentDigest(data: ReturnType<typeof consentTypedData>): Hex {
  const digest = hashTypedData(data);
  const struct = keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
        { type: "uint256" },
      ],
      [
        keccak256(toHex(CONSENT_TYPE)),
        data.message.node,
        data.message.accountChainId,
        data.message.account,
        data.message.expiresAt,
      ],
    ),
  );
  const manual = keccak256(concat(["0x1901", consentDomainSeparator(data.domain.chainId), struct]));
  if (manual !== digest) throw new Error("EIP-712 digest mismatch (library vs ENSIP-28)");
  return digest;
}

export type ConsentReason =
  | "verified"
  | "no proof"
  | "malformed proof"
  | "zero expiry"
  | "expired"
  | "expiry too far"
  | "empty signature"
  | "signature mismatch"
  | "erc1271 rejected";

export type ConsentCheck = {
  name: string;
  recordsChainId: number;
  accountChainId: number;
  account: string;
  /** The raw `accounts[<chain>][<account>]` value, undefined when absent. */
  proof: string | undefined;
  /** Unix seconds (on-chain verifiers use block.timestamp). */
  now: number;
  /** Whether the account has code on its own chain; then ERC-1271 decides. */
  accountHasCode: boolean;
  isValidSignature?: (digest: Hex, signature: Hex) => Promise<Hex>;
};

/** ENSIP-28 verification steps 2–4 for one listed account. */
export async function verifyConsent(
  c: ConsentCheck,
): Promise<{ verified: boolean; reason: ConsentReason }> {
  const fail = (reason: ConsentReason) => ({ verified: false, reason });
  if (!c.proof || c.proof === "0x") return fail("no proof");
  const proof = decodeProof(c.proof as Hex);
  if (!proof) return fail("malformed proof");
  const now = BigInt(c.now);
  if (proof.expiresAt === 0n) return fail("zero expiry");
  if (proof.signature === "0x") return fail("empty signature");
  if (now >= proof.expiresAt) return fail("expired");
  if (proof.expiresAt - now > BigInt(MAX_PROOF_SECONDS)) return fail("expiry too far");

  const data = consentTypedData({ ...c, expiresAt: proof.expiresAt });
  if (c.accountHasCode) {
    if (!c.isValidSignature) return fail("erc1271 rejected");
    try {
      const magic = await c.isValidSignature(consentDigest(data), proof.signature);
      return magic.toLowerCase() === ERC1271_MAGIC
        ? { verified: true, reason: "verified" }
        : fail("erc1271 rejected");
    } catch {
      return fail("erc1271 rejected");
    }
  }
  let recovered: Address;
  try {
    recovered = await recoverTypedDataAddress({ ...data, signature: proof.signature });
  } catch {
    return fail("signature mismatch");
  }
  return !isAddressEqual(recovered, zeroAddress) && isAddressEqual(recovered, c.account as Address)
    ? { verified: true, reason: "verified" }
    : fail("signature mismatch");
}

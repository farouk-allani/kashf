// The network side of resolveEntity and the `kashf` record (viem): reads through ENS's
// UniversalResolver, the one-key grant on a PermissionedResolver, code and ERC-1271 checks on the
// Hedera JSON-RPC relay, and the setText Kashf sends through its grant. Every address and URL comes
// from the caller's config.
import {
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
  decodeFunctionResult,
  encodeFunctionData,
  keccak256,
  namehash,
  toHex,
  zeroAddress,
} from "viem";
import { packetToBytes } from "viem/ens";
import type { AccountChain, EnsReads } from "./entity.ts";

/** PermissionedResolver role for text records (docs.ens.domains/ensv2/permissioned-resolver). */
export const ROLE_SET_TEXT = 1n << 4n;

// JSON ABIs, not `parseAbi`: the human-readable parser would ship in the page's bundle with it.
export const universalResolverAbi = [
  {
    type: "function",
    name: "findResolver",
    stateMutability: "view",
    inputs: [{ name: "name", type: "bytes" }],
    outputs: [{ type: "address" }, { type: "bytes32" }, { type: "uint256" }],
  },
  {
    type: "function",
    name: "resolve",
    stateMutability: "view",
    inputs: [
      { name: "name", type: "bytes" },
      { name: "data", type: "bytes" },
    ],
    outputs: [{ type: "bytes" }, { type: "address" }],
  },
] as const;

export const profileAbi = [
  {
    type: "function",
    name: "text",
    stateMutability: "view",
    inputs: [
      { name: "node", type: "bytes32" },
      { name: "key", type: "string" },
    ],
    outputs: [{ type: "string" }],
  },
  {
    type: "function",
    name: "data",
    stateMutability: "view",
    inputs: [
      { name: "node", type: "bytes32" },
      { name: "key", type: "string" },
    ],
    outputs: [{ type: "bytes" }],
  },
] as const;

export const permissionedResolverAbi = [
  {
    type: "function",
    name: "hasRoles",
    stateMutability: "view",
    inputs: [
      { name: "resource", type: "uint256" },
      { name: "roleBitmap", type: "uint256" },
      { name: "account", type: "address" },
    ],
    outputs: [{ type: "bool" }],
  },
  {
    type: "function",
    name: "setText",
    stateMutability: "nonpayable",
    inputs: [
      { name: "name", type: "bytes" },
      { name: "key", type: "string" },
      { name: "value", type: "string" },
    ],
    outputs: [],
  },
] as const;

export const erc1271Abi = [
  {
    type: "function",
    name: "isValidSignature",
    stateMutability: "view",
    inputs: [
      { name: "hash", type: "bytes32" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [{ type: "bytes4" }],
  },
] as const;

/** A name as ENSv2 setters and the UniversalResolver take it (DNS wire format). */
export const dnsName = (name: string): Hex => toHex(packetToBytes(name));

/** The EAC resource a single text key is granted on: the hash of the key. */
export const textResource = (key: string): bigint => BigInt(keccak256(toHex(key)));

/** ENS reads through the UniversalResolver on the records chain. */
export function ensReads(o: { client: PublicClient; universalResolver: Address }): EnsReads {
  const viaResolver = async (name: string, fn: "text" | "data", key: string) => {
    const call = encodeFunctionData({
      abi: profileAbi,
      functionName: fn,
      args: [namehash(name), key],
    });
    const [raw] = await o.client.readContract({
      address: o.universalResolver,
      abi: universalResolverAbi,
      functionName: "resolve",
      args: [dnsName(name), call],
    });
    return decodeFunctionResult({ abi: profileAbi, functionName: fn, data: raw });
  };
  return {
    resolver: async (name) => {
      const [resolver] = await o.client.readContract({
        address: o.universalResolver,
        abi: universalResolverAbi,
        functionName: "findResolver",
        args: [dnsName(name)],
      });
      return resolver === zeroAddress ? null : resolver;
    },
    data: (name, key) => viaResolver(name, "data", key) as Promise<Hex>,
    text: (name, key) => viaResolver(name, "text", key),
    hasTextGrant: (resolver, key, account) =>
      o.client.readContract({
        address: resolver,
        abi: permissionedResolverAbi,
        functionName: "hasRoles",
        args: [textResource(key), ROLE_SET_TEXT, account],
      }),
  };
}

/**
 * A Hedera network as the accounts' chain: code and ERC-1271 through its JSON-RPC relay, and the
 * Hedera account ID from the caller (the mirror node knows which account has the EVM address).
 */
export function hederaAccounts(o: {
  chainId: number;
  relay: PublicClient;
  hederaId: (evm: string) => Promise<string | null>;
}): AccountChain {
  return {
    chainId: o.chainId,
    hasCode: async (evm) => {
      const code = await o.relay.getCode({ address: evm as Address });
      return code !== undefined && code !== "0x";
    },
    isValidSignature: (evm, digest, signature) =>
      o.relay.readContract({
        address: evm as Address,
        abi: erc1271Abi,
        functionName: "isValidSignature",
        args: [digest, signature],
      }),
    hederaId: o.hederaId,
  };
}

/**
 * Sends `setText(name, key, value)` to the entity's resolver from Kashf's ENS wallet and returns the
 * transaction hash once broadcast, without waiting for it to be mined (a reply never waits on it).
 */
export async function sendKashfRecord(o: {
  wallet: WalletClient;
  resolver: Address;
  name: string;
  key: string;
  value: string;
}): Promise<Hex> {
  if (!o.wallet.account) throw new Error("the ENS wallet client has no account");
  return o.wallet.writeContract({
    account: o.wallet.account,
    chain: o.wallet.chain,
    address: o.resolver,
    abi: permissionedResolverAbi,
    functionName: "setText",
    args: [dnsName(o.name), o.key, o.value],
  });
}

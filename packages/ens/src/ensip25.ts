// ENSIP-25: the `agent-registration[<registry>][<agentId>]` text record that confirms an agent
// registry entry (e.g. ERC-8004) on the ENS name it claims. Implements draft ENSIP-25.
// Pure: strings in, strings out. Verification starts from the registry entry: build the key from
// the entry's registry and agent ID, read it on the claimed name, and any non-empty value passes.
import { encodeEvmInteropAddress, evmChainId, parseInteropAddresses } from "./erc7930.ts";

/** The value the spec recommends; clients accept any non-empty value. */
export const AGENT_REGISTRATION_VALUE = "1";

export type AgentRegistration = {
  /** EIP-155 chain ID of the registry contract. */
  chainId: number;
  /** The registry contract's 20-byte address. */
  registry: string;
  /** The registry's agent ID (an ERC-721 token ID for ERC-8004), as a decimal. */
  agentId: bigint | number | string;
};

/** The registry as the key carries it: an ERC-7930 address with its chain, lowercase hex. */
export function registryInteropAddress(chainId: number, registry: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(registry)) {
    throw new Error(`registry is not a 20-byte EVM address: ${registry}`);
  }
  return encodeEvmInteropAddress(chainId, registry);
}

function agentIdText(agentId: AgentRegistration["agentId"]): string {
  const text = typeof agentId === "string" ? agentId : String(agentId);
  if (!/^(0|[1-9][0-9]*)$/.test(text)) {
    throw new Error(`agent ID must be a non-negative decimal integer, got "${text}"`);
  }
  return text;
}

export function agentRegistrationKey(r: AgentRegistration): string {
  return `agent-registration[${registryInteropAddress(r.chainId, r.registry)}][${agentIdText(r.agentId)}]`;
}

const KEY = /^agent-registration\[(0x[0-9a-f]+)\]\[(0|[1-9][0-9]*)\]$/;

/** The registry entry a key names, or null when the key is not a well-formed EVM ENSIP-25 key. */
export function parseAgentRegistrationKey(
  key: string,
): { chainId: number; registry: string; agentId: bigint } | null {
  const m = KEY.exec(key);
  if (!m?.[1] || !m[2]) return null;
  try {
    const [entry, ...rest] = parseInteropAddresses(m[1]);
    if (!entry || rest.length) return null;
    const chainId = evmChainId(entry);
    if (chainId === undefined || entry.address.length !== 42) return null;
    return { chainId, registry: entry.address, agentId: BigInt(m[2]) };
  } catch {
    return null;
  }
}

/** ENSIP-25: the name is verified for the entry when the record is set to a non-empty string. */
export function isAgentRegistrationVerified(value: string | null | undefined): boolean {
  return typeof value === "string" && value.length > 0;
}

// An ENS name read live in this browser, in the order the ENS brief asks for (ADR-017):
//   find   draft ENSIP-26: who the agent says it is and where it answers (agent-endpoint[...])
//   verify draft ENSIP-28: the Hedera accounts it lists, each with its own signed consent; the
//          `kashf` record Kashf wrote through its one-key grant; then the ATTEST it points to,
//          rebuilt here (rebuild.ts)
//   pay    draft ENSIP-31: the assets the name prefers to be paid in
// Every read goes to Sepolia through the public RPC and the UniversalResolver in config, and to
// the Hedera network's relay and mirror node; nothing comes from Kashf's API. The logic takes its
// reads as arguments, so it is tested without a network.
import { isoToConsensus, type Network } from "@kashf/core";
import {
  decodePaymentPreference,
  ensName,
  evmChainId,
  kashfRecordCurrent,
  parseKashfRecord,
  resolveEntity,
  type AccountChain,
  type EnsReads,
  type Entity,
  type InteropAddress,
  type KashfRecord,
} from "@kashf/ens";
import type { Address } from "viem";
import type { StoredAttest } from "./rebuild.ts";

/** The draft ENSIP-26 endpoint protocols the page looks for, in the order it shows them. */
export const ENDPOINT_PROTOCOLS = ["x402", "mcp", "a2a", "web"] as const;

export type Endpoint = { protocol: (typeof ENDPOINT_PROTOCOLS)[number]; url: string };

/** One ENSIP-31 entry: the chain's native asset (`token: null`) or a token on it. */
export type PaymentOption = {
  chainId: number | null;
  /** The Hedera network with this EVM chain ID, when the page knows it. */
  network: Network | null;
  /** A Hedera token ID (long-zero address), another chain's 0x address, or null for native. */
  token: string | null;
};

export type AgentProfile = {
  name: string;
  /** False when the name has no resolver: it declares nothing. */
  exists: boolean;
  alias: string | null;
  description: string | null;
  endpoints: Endpoint[];
  /** null: no record; "malformed": a malformed entry voids the record (ENSIP-31). */
  payment: PaymentOption[] | null | "malformed";
};

/** The name's ENS side, ready to show, and the Hedera chain its accounts were read on. */
export type EntityLookup = {
  profile: AgentProfile;
  entity: Entity;
  /** The `kashf` record Kashf last wrote on the name, parsed; null when absent or unreadable. */
  record: KashfRecord | null;
  /** The record's raw text when it is present but not a record this page reads. */
  recordUnreadable: boolean;
  /** Whether a reader now should still take the record as current (its `until`). */
  recordCurrent: boolean;
  /** Kashf's own name: where to ask for a newer statement and how to pay for it. */
  kashf: AgentProfile;
  /** The address Kashf's name resolves to: the grant holder (null when it resolves to none). */
  kashfWallet: Address | null;
};

/** What the lookup reads on the networks; built from config in ens-live.ts, replaced by stubs in tests. */
export type EnsDeps = {
  ens: EnsReads;
  /** The address an ENS name resolves to (coin type 60), or null. */
  address: (name: string) => Promise<Address | null>;
  accounts: AccountChain;
  /** The Hedera network with an EVM chain ID, when configured. */
  networkOf: (chainId: number) => Network | null;
  recordsChainId: number;
  recordKey: string;
  /** Unix seconds. */
  now: () => number;
};

/** Whether text typed in the check box is an ENS name rather than an account ID. */
export function looksLikeEnsName(input: string): boolean {
  const v = input.trim();
  if (!/^[^\s.]+(\.[^\s.]+)+$/.test(v) || /^\d+\.\d+\.\d+$/.test(v)) return false;
  try {
    ensName(v);
    return true;
  } catch {
    return false;
  }
}

/** A long-zero EVM address (shard 4 bytes, realm 8, num 8) as `shard.realm.num`, else null. */
export function hederaIdOfLongZero(address: string): string | null {
  const m = /^0x([0-9a-f]{8})([0-9a-f]{16})([0-9a-f]{16})$/i.exec(address);
  if (!m || !/^0{8}0{16}/.test(`${m[1]}${m[2]}`)) return null;
  return `0.0.${BigInt(`0x${m[3]}`).toString()}`;
}

export function paymentOptions(
  entries: InteropAddress[],
  networkOf: (chainId: number) => Network | null,
): PaymentOption[] {
  return entries.map((e) => {
    const chainId = evmChainId(e) ?? null;
    const network = chainId === null ? null : networkOf(chainId);
    const token =
      e.address === "0x"
        ? null
        : network
          ? (hederaIdOfLongZero(e.address) ?? e.address)
          : e.address;
    return { chainId, network, token };
  });
}

const orEmpty = <T>(p: Promise<T>, empty: T) => p.catch(() => empty);

/** The name's agent profile; a name without a resolver declares nothing. */
export async function readProfile(deps: EnsDeps, input: string): Promise<AgentProfile> {
  const name = ensName(input);
  const resolver = await deps.ens.resolver(name);
  if (!resolver) {
    return {
      name,
      exists: false,
      alias: null,
      description: null,
      endpoints: [],
      payment: null,
    };
  }
  const text = (key: string) => orEmpty(deps.ens.text(name, key), "");
  const [alias, description, preference, ...urls] = await Promise.all([
    text("alias"),
    text("description"),
    orEmpty(deps.ens.data(name, "payment-preference"), "0x"),
    ...ENDPOINT_PROTOCOLS.map((p) => text(`agent-endpoint[${p}]`)),
  ]);
  const endpoints = ENDPOINT_PROTOCOLS.flatMap((protocol, i) => {
    const url = urls[i]?.trim();
    return url ? [{ protocol, url }] : [];
  });
  const decoded = preference === "0x" ? null : decodePaymentPreference(preference);
  return {
    name,
    exists: true,
    alias: alias.trim() || null,
    description: description.trim() || null,
    endpoints,
    payment:
      preference === "0x"
        ? null
        : decoded === null
          ? "malformed"
          : paymentOptions(decoded, deps.networkOf),
  };
}

/** Find and verify, for one name and Kashf's own name, in parallel where the reads allow. */
export async function lookupEntity(
  deps: EnsDeps,
  input: string,
  kashfName: string,
): Promise<EntityLookup> {
  const name = ensName(input);
  const [profile, kashf, kashfWallet] = await Promise.all([
    readProfile(deps, name),
    readProfile(deps, kashfName),
    orEmpty(deps.address(kashfName), null),
  ]);
  const entity = await resolveEntity(name, {
    ens: deps.ens,
    recordsChainId: deps.recordsChainId,
    accounts: deps.accounts,
    ...(kashfWallet ? { kashf: { wallet: kashfWallet, recordKey: deps.recordKey } } : {}),
    now: deps.now,
  });
  // Without Kashf's wallet the grant is unknown, but the record can still be read.
  const raw =
    entity.kashfRecord ??
    (entity.resolver && !kashfWallet
      ? (await orEmpty(deps.ens.text(name, deps.recordKey), "")) || null
      : null);
  const record = parseKashfRecord(raw);
  return {
    profile,
    entity: { ...entity, kashfRecord: raw },
    record,
    recordUnreadable: raw !== null && record === null,
    recordCurrent: record ? kashfRecordCurrent(record, deps.now() * 1000) : false,
    kashf,
    kashfWallet,
  };
}

/** Kashf's newest ATTEST for this entity on the network shown (list is newest first). */
export function latestForEntity(all: StoredAttest[], name: string): StoredAttest | undefined {
  return all.find((a) => a.message.entity === name);
}

/** Whether the `kashf` record speaks for this ATTEST: the same period. */
export function recordMatches(record: KashfRecord, attest: StoredAttest): boolean {
  try {
    return (
      isoToConsensus(record.from) === attest.message.from &&
      isoToConsensus(record.to) === attest.message.to
    );
  } catch {
    return false;
  }
}

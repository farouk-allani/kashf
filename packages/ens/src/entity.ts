// The reporting entity an ENS name declares (ADR-009): the accounts it lists under draft ENSIP-28
// for one chain, each checked for its own signed consent, and the perimeter that follows. Reads are
// passed in (the on-chain reader is ./reader.ts), so the logic is tested without a network. A listed
// account that fails a check stays in the result with its reason: a mismatch is shown, never hidden,
// and never consolidated.
import type { Address, Hex } from "viem";
import { normalize } from "viem/ens";
import {
  accountsKey,
  decodeAccounts,
  proofKey,
  verifyConsent,
  type ConsentReason,
} from "./consent.ts";

/** What resolving needs from the ENS chain. `resolver` is null when the name has none. */
export type EnsReads = {
  resolver(name: string): Promise<Address | null>;
  data(name: string, key: string): Promise<Hex>;
  text(name: string, key: string): Promise<string>;
  /** Whether `account` may set the text record `key` on names served by `resolver` (EAC grant). */
  hasTextGrant(resolver: Address, key: string, account: Address): Promise<boolean>;
};

/** What resolving needs from the chain the accounts live on (a Hedera network). */
export type AccountChain = {
  /** EVM chain ID: 295 Hedera mainnet, 296 Hedera testnet. */
  chainId: number;
  hasCode(evm: string): Promise<boolean>;
  /** ERC-1271 for an account with code; absent: such an account is never verified. */
  isValidSignature?: (evm: string, digest: Hex, signature: Hex) => Promise<Hex>;
  /** The Hedera account ID whose EVM address this is; null when there is none. */
  hederaId(evm: string): Promise<string | null>;
};

export type EntityOptions = {
  ens: EnsReads;
  /** The chain the name's records live on (the consent's EIP-712 domain). */
  recordsChainId: number;
  accounts: AccountChain;
  /** Kashf's ENS wallet and the one text key it may write, to report the grant and the record. */
  kashf?: { wallet: Address; recordKey: string };
  /** Unix seconds. */
  now: () => number;
};

export type OwnedAccountReason = ConsentReason | "no Hedera account";

export type OwnedAccount = {
  chainId: number;
  /** Lowercase EVM address, as listed. */
  evm: string;
  /** The Hedera account the address belongs to, when there is one. */
  hederaId: string | null;
  verified: boolean;
  reason: OwnedAccountReason;
};

export type Entity = {
  name: string;
  /** The name's resolver; null when it has none (then nothing is listed). */
  resolver: Address | null;
  accounts: OwnedAccount[];
  /** Whether Kashf may write its record on this name; null when not asked (no `kashf` option). */
  kashfGrant: boolean | null;
  /** The record Kashf last wrote; null when absent or not asked. */
  kashfRecord: string | null;
};

/** The name as ENS hashes it (ENSIP-15); throws for a name that cannot be normalized. */
export function ensName(name: string): string {
  return normalize(name.trim());
}

/** Every account listed under `accounts[<chain>]`, each with its consent checked. */
export async function resolveEntity(input: string, o: EntityOptions): Promise<Entity> {
  const name = ensName(input);
  const resolver = await o.ens.resolver(name);
  if (!resolver) return { name, resolver, accounts: [], kashfGrant: null, kashfRecord: null };
  const chainId = o.accounts.chainId;
  const listing = await o.ens.data(name, accountsKey(chainId));
  // A malformed listing lists nothing: no account can be consolidated from it.
  let listed: string[];
  try {
    listed = listing === "0x" ? [] : [...new Set(decodeAccounts(listing))];
  } catch {
    listed = [];
  }
  const now = o.now();
  const accounts = await Promise.all(
    listed.map(async (evm): Promise<OwnedAccount> => {
      const [proof, hasCode] = await Promise.all([
        o.ens.data(name, proofKey(chainId, evm)),
        o.accounts.hasCode(evm),
      ]);
      const isValid = o.accounts.isValidSignature;
      const consent = await verifyConsent({
        name,
        recordsChainId: o.recordsChainId,
        accountChainId: chainId,
        account: evm,
        proof,
        now,
        accountHasCode: hasCode,
        ...(isValid ? { isValidSignature: (d: Hex, s: Hex) => isValid(evm, d, s) } : {}),
      });
      const hederaId = await o.accounts.hederaId(evm);
      if (consent.verified && !hederaId) {
        return { chainId, evm, hederaId, verified: false, reason: "no Hedera account" };
      }
      return { chainId, evm, hederaId, verified: consent.verified, reason: consent.reason };
    }),
  );
  let kashfGrant: boolean | null = null;
  let kashfRecord: string | null = null;
  if (o.kashf) {
    [kashfGrant, kashfRecord] = await Promise.all([
      o.ens.hasTextGrant(resolver, o.kashf.recordKey, o.kashf.wallet),
      o.ens.text(name, o.kashf.recordKey).then((t) => t || null),
    ]);
  }
  return { name, resolver, accounts, kashfGrant, kashfRecord };
}

/** The Hedera accounts the entity declared with valid consent, sorted, one each. */
export function perimeterOf(entity: Entity): string[] {
  const ids = entity.accounts.filter((a) => a.verified && a.hederaId).map((a) => a.hederaId!);
  return [...new Set(ids)].sort();
}

/**
 * The entity's verified account with this Hedera ID, or why it is not one: the payer of an entity
 * statement must be one of them (ADR-005).
 */
export function consentFor(
  entity: Entity,
  hederaId: string,
): { ok: true } | { ok: false; reason: "not listed" | OwnedAccountReason } {
  const listed = entity.accounts.filter((a) => a.hederaId === hederaId);
  if (listed.some((a) => a.verified)) return { ok: true };
  return { ok: false, reason: listed[0]?.reason ?? "not listed" };
}

/** `resolveEntity` with each name's result kept for `ttlSeconds` (failures are not kept). */
export function cachedEntities(
  o: EntityOptions,
  ttlSeconds: number,
): (name: string) => Promise<Entity> {
  const cache = new Map<string, { at: number; entity: Promise<Entity> }>();
  return (input) => {
    const key = ensName(input);
    const now = o.now();
    const hit = cache.get(key);
    if (hit && now - hit.at < ttlSeconds) return hit.entity;
    if (cache.size > 1000) cache.clear();
    const entity = resolveEntity(key, o);
    cache.set(key, { at: now, entity });
    entity.catch(() => cache.delete(key));
    return entity;
  };
}

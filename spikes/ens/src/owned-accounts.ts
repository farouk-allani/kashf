// ENSIP-28 records for a name: the listing `accounts[<chain>]` and one proof per account, the
// EIP-712 consent signed by that Hedera account's own ECDSA key (read from .env, never printed).
// A proof that still verifies and has more than 30 days left is kept, so a rerun changes nothing.
import {
  accountsKey,
  consentTypedData,
  encodeAccounts,
  encodeProof,
  proofKey,
  verifyConsent,
} from "@kashf/ens";
import type { Address, Hex } from "viem";
import { evmAccount, publicClient } from "./env.ts";
import { type Wanted, readData } from "./records.ts";

const DAY = 24 * 3600;

export async function ownedAccountRecords(opts: {
  name: string;
  resolver: Address;
  accountChainId: number;
  /** .env names of the listed accounts' ECDSA keys, in listing order. */
  keyVars: string[];
}): Promise<Wanted[]> {
  const c = publicClient();
  const recordsChainId = await c.getChainId();
  const now = Math.floor(Date.now() / 1000);
  const signers = opts.keyVars.map((k) => evmAccount(k));
  const wanted: Wanted[] = [
    {
      kind: "data",
      key: accountsKey(opts.accountChainId),
      value: encodeAccounts(signers.map((s) => s.address)),
    },
  ];
  for (const signer of signers) {
    const key = proofKey(opts.accountChainId, signer.address);
    const current = await readData(c, opts.resolver, opts.name, key);
    const check = {
      name: opts.name,
      recordsChainId,
      accountChainId: opts.accountChainId,
      account: signer.address,
      now: now + 30 * DAY,
      accountHasCode: false,
    };
    if ((await verifyConsent({ ...check, proof: current })).verified) {
      wanted.push({ kind: "data", key, value: current });
      continue;
    }
    const expiresAt = BigInt(now + 365 * DAY);
    const signature: Hex = await signer.signTypedData(consentTypedData({ ...check, expiresAt }));
    const proof = encodeProof(expiresAt, signature);
    const fresh = await verifyConsent({ ...check, now, proof });
    if (!fresh.verified) throw new Error(`own consent does not verify: ${fresh.reason}`);
    wanted.push({ kind: "data", key, value: proof });
  }
  return wanted;
}

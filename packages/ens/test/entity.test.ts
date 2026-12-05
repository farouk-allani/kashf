import { type Address, type Hex, keccak256, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import {
  ERC1271_MAGIC,
  accountsKey,
  consentTypedData,
  encodeAccounts,
  encodeProof,
  proofKey,
} from "../src/consent.ts";
import {
  cachedEntities,
  consentFor,
  perimeterOf,
  resolveEntity,
  type EntityOptions,
} from "../src/entity.ts";

const SEPOLIA = 11155111;
const HEDERA_TESTNET = 296;
const NAME = "demo-entity.example.eth";
const NOW = 1_800_000_000;
const RESOLVER = "0x00000000000000000000000000000000000000aa" as Address;
const KASHF_WALLET = "0x00000000000000000000000000000000000000bb" as Address;

// Throwaway signers derived at run time (never real keys).
const signer = (label: string) => privateKeyToAccount(keccak256(toHex(`kashf entity ${label}`)));
const SELLER = signer("seller");
const TREASURY = signer("treasury");
const FORGER = signer("forger");
const evm = (a: { address: Address }) => a.address.toLowerCase();

async function proof(
  by: ReturnType<typeof signer>,
  o: { account?: string; name?: string; expiresAt?: number } = {},
): Promise<Hex> {
  const expiresAt = BigInt(o.expiresAt ?? NOW + 30 * 24 * 3600);
  const signature = await by.signTypedData(
    consentTypedData({
      name: o.name ?? NAME,
      recordsChainId: SEPOLIA,
      accountChainId: HEDERA_TESTNET,
      account: o.account ?? by.address,
      expiresAt,
    }),
  );
  return encodeProof(expiresAt, signature);
}

type World = {
  resolver: Address | null;
  data: Map<string, Hex>;
  text: Map<string, string>;
  grant: boolean;
  code: Set<string>;
  hedera: Map<string, string>;
  calls: number;
};

async function world(): Promise<World> {
  const data = new Map<string, Hex>();
  data.set(accountsKey(HEDERA_TESTNET), encodeAccounts([SELLER.address, TREASURY.address]));
  data.set(proofKey(HEDERA_TESTNET, SELLER.address), await proof(SELLER));
  data.set(proofKey(HEDERA_TESTNET, TREASURY.address), await proof(TREASURY));
  return {
    resolver: RESOLVER,
    data,
    text: new Map(),
    grant: true,
    code: new Set(),
    hedera: new Map([
      [evm(SELLER), "0.0.9001"],
      [evm(TREASURY), "0.0.9002"],
    ]),
    calls: 0,
  };
}

function options(w: World, extra: Partial<EntityOptions> = {}): EntityOptions {
  return {
    ens: {
      resolver: () => {
        w.calls++;
        return Promise.resolve(w.resolver);
      },
      data: (_name, key) => Promise.resolve(w.data.get(key) ?? "0x"),
      text: (_name, key) => Promise.resolve(w.text.get(key) ?? ""),
      hasTextGrant: (resolver, key, account) =>
        Promise.resolve(
          w.grant && resolver === RESOLVER && key === "kashf" && account === KASHF_WALLET,
        ),
    },
    recordsChainId: SEPOLIA,
    accounts: {
      chainId: HEDERA_TESTNET,
      hasCode: (a) => Promise.resolve(w.code.has(a)),
      hederaId: (a) => Promise.resolve(w.hedera.get(a) ?? null),
    },
    kashf: { wallet: KASHF_WALLET, recordKey: "kashf" },
    now: () => NOW,
    ...extra,
  };
}

describe("resolveEntity (draft ENSIP-28)", () => {
  it("lists every declared account with its consent, and the grant", async () => {
    const w = await world();
    w.text.set("kashf", '{"v":1}');
    const e = await resolveEntity(NAME, options(w));
    expect(e.resolver).toBe(RESOLVER);
    expect(e.accounts).toEqual([
      { chainId: 296, evm: evm(SELLER), hederaId: "0.0.9001", verified: true, reason: "verified" },
      {
        chainId: 296,
        evm: evm(TREASURY),
        hederaId: "0.0.9002",
        verified: true,
        reason: "verified",
      },
    ]);
    expect(perimeterOf(e)).toEqual(["0.0.9001", "0.0.9002"]);
    expect(e.kashfGrant).toBe(true);
    expect(e.kashfRecord).toBe('{"v":1}');
  });

  it("refuses a forged consent: signed by another key, the account stays out", async () => {
    const w = await world();
    w.data.set(
      proofKey(HEDERA_TESTNET, TREASURY.address),
      await proof(FORGER, { account: TREASURY.address }),
    );
    const e = await resolveEntity(NAME, options(w));
    expect(e.accounts[1]).toMatchObject({ verified: false, reason: "signature mismatch" });
    expect(perimeterOf(e)).toEqual(["0.0.9001"]);
    expect(consentFor(e, "0.0.9002")).toEqual({ ok: false, reason: "signature mismatch" });
    expect(consentFor(e, "0.0.9001")).toEqual({ ok: true });
  });

  it("refuses a consent given to another name (replayed)", async () => {
    const w = await world();
    w.data.set(
      proofKey(HEDERA_TESTNET, SELLER.address),
      await proof(SELLER, { name: "someone-else.example.eth" }),
    );
    const e = await resolveEntity(NAME, options(w));
    expect(e.accounts[0]).toMatchObject({ verified: false, reason: "signature mismatch" });
  });

  it("shows an expired or missing proof with its reason", async () => {
    const w = await world();
    w.data.set(proofKey(HEDERA_TESTNET, SELLER.address), await proof(SELLER, { expiresAt: NOW }));
    w.data.delete(proofKey(HEDERA_TESTNET, TREASURY.address));
    const e = await resolveEntity(NAME, options(w));
    expect(e.accounts.map((a) => a.reason)).toEqual(["expired", "no proof"]);
    expect(perimeterOf(e)).toEqual([]);
  });

  it("keeps a consented address with no Hedera account out of the perimeter", async () => {
    const w = await world();
    w.hedera.delete(evm(TREASURY));
    const e = await resolveEntity(NAME, options(w));
    expect(e.accounts[1]).toMatchObject({
      hederaId: null,
      verified: false,
      reason: "no Hedera account",
    });
    expect(consentFor(e, "0.0.9002")).toEqual({ ok: false, reason: "not listed" });
  });

  it("asks ERC-1271 for an account with code, and never verifies it without a way to ask", async () => {
    const w = await world();
    w.code.add(evm(SELLER));
    const without = await resolveEntity(NAME, options(w));
    expect(without.accounts[0]).toMatchObject({ verified: false, reason: "erc1271 rejected" });
    const asked: string[] = [];
    const withCall = await resolveEntity(
      NAME,
      options(w, {
        accounts: {
          ...options(w).accounts,
          isValidSignature: (a) => {
            asked.push(a);
            return Promise.resolve(ERC1271_MAGIC);
          },
        },
      }),
    );
    expect(asked).toEqual([evm(SELLER)]);
    expect(withCall.accounts[0]).toMatchObject({ verified: true });
  });

  it("lists nothing for a name with no resolver or a malformed listing", async () => {
    const w = await world();
    w.data.set(accountsKey(HEDERA_TESTNET), "0x1234");
    expect((await resolveEntity(NAME, options(w))).accounts).toEqual([]);
    w.resolver = null;
    expect(await resolveEntity(NAME, options(w))).toEqual({
      name: NAME,
      resolver: null,
      accounts: [],
      kashfGrant: null,
      kashfRecord: null,
    });
  });

  it("reports no grant when the resolver has not granted Kashf the key", async () => {
    const w = await world();
    w.grant = false;
    const e = await resolveEntity(NAME, options(w));
    expect(e.kashfGrant).toBe(false);
    expect(e.kashfRecord).toBeNull();
  });

  it("normalizes the name (ENSIP-15) and refuses one that cannot be", async () => {
    const w = await world();
    const e = await resolveEntity(NAME.toUpperCase(), options(w));
    expect(e.name).toBe(NAME);
    expect(perimeterOf(e)).toHaveLength(2);
    await expect(resolveEntity("bad name!.eth", options(w))).rejects.toThrow();
  });

  it("keeps a name's result for the cache lifetime", async () => {
    const w = await world();
    let now = NOW;
    const get = cachedEntities(options(w, { now: () => now }), 30);
    await get(NAME);
    await get(NAME.toUpperCase());
    expect(w.calls).toBe(1);
    now += 30;
    await get(NAME);
    expect(w.calls).toBe(2);
  });
});

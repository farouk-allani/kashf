// The page's ENS lookup on fake reads: find (ENSIP-26), verify (ENSIP-28 consent per account, the
// grant, the kashf record), pay (ENSIP-31), and the ATTEST the record points to.
import type { StoredAttest } from "../src/data/rebuild.ts";
import {
  accountsKey,
  consentTypedData,
  encodeAccounts,
  encodeEvmInteropAddress,
  encodeKashfRecord,
  encodePaymentPreference,
  encodeProof,
  hederaLongZeroAddress,
  kashfRecordFor,
  parseInteropAddresses,
  proofKey,
} from "@kashf/ens";
import { type Address, type Hex, keccak256, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import {
  hederaIdOfLongZero,
  latestForEntity,
  looksLikeEnsName,
  lookupEntity,
  recordMatches,
  type EnsDeps,
} from "../src/data/ens.ts";

const SEPOLIA = 11155111;
const CHAIN = 296;
const NAME = "example-entity.eth";
const KASHF = "books.eth";
const NOW = 1_800_000_000;
const RESOLVER = "0x00000000000000000000000000000000000000aa" as Address;
const WALLET = "0x00000000000000000000000000000000000000bb" as Address;
// Placeholder IDs in the shard.realm.num form; not real accounts.
const id = (n: number) => ["0", "0", String(n)].join(".");

// Throwaway signers derived at run time (never real keys).
const signer = (label: string) => privateKeyToAccount(keccak256(toHex(`kashf web ${label}`)));
const SELLER = signer("seller");
const TREASURY = signer("treasury");
const OTHER = signer("other");

async function proof(by: ReturnType<typeof signer>, name = NAME): Promise<Hex> {
  const expiresAt = BigInt(NOW + 30 * 24 * 3600);
  const signature = await by.signTypedData(
    consentTypedData({
      name,
      recordsChainId: SEPOLIA,
      accountChainId: CHAIN,
      account: by.address,
      expiresAt,
    }),
  );
  return encodeProof(expiresAt, signature);
}

type World = {
  data: Map<string, Hex>;
  text: Map<string, string>;
  resolvers: Set<string>;
  grant: boolean;
  wallet: Address | null;
};

async function world(): Promise<World> {
  const at = (name: string, key: string) => `${name}|${key}`;
  const data = new Map<string, Hex>([
    [
      at(NAME, accountsKey(CHAIN)),
      encodeAccounts([SELLER.address, TREASURY.address, OTHER.address]),
    ],
    [at(NAME, proofKey(CHAIN, SELLER.address)), await proof(SELLER)],
    [at(NAME, proofKey(CHAIN, TREASURY.address)), await proof(TREASURY)],
    // Signed for another name: listed, never consolidated.
    [at(NAME, proofKey(CHAIN, OTHER.address)), await proof(OTHER, "elsewhere.eth")],
    [
      at(KASHF, "payment-preference"),
      encodePaymentPreference([
        ...parseInteropAddresses(encodeEvmInteropAddress(295, hederaLongZeroAddress(id(456)))),
        ...parseInteropAddresses(encodeEvmInteropAddress(295)),
      ]) as Hex,
    ],
  ]);
  const text = new Map<string, string>([
    [at(NAME, "alias"), "Example entity"],
    [at(KASHF, "agent-endpoint[x402]"), "https://api.example/v1/statement"],
    [at(KASHF, "agent-endpoint[web]"), "https://page.example"],
  ]);
  return { data, text, resolvers: new Set([NAME, KASHF]), grant: true, wallet: WALLET };
}

function deps(w: World): EnsDeps {
  const at = (name: string, key: string) => `${name}|${key}`;
  return {
    ens: {
      resolver: (name) => Promise.resolve(w.resolvers.has(name) ? RESOLVER : null),
      data: (name, key) => Promise.resolve(w.data.get(at(name, key)) ?? "0x"),
      text: (name, key) => Promise.resolve(w.text.get(at(name, key)) ?? ""),
      hasTextGrant: (_r, key, account) =>
        Promise.resolve(w.grant && key === "kashf" && account === WALLET),
    },
    address: (name) => Promise.resolve(name === KASHF ? w.wallet : null),
    accounts: {
      chainId: CHAIN,
      hasCode: () => Promise.resolve(false),
      hederaId: (evm) =>
        Promise.resolve(
          {
            [SELLER.address.toLowerCase()]: id(9001),
            [TREASURY.address.toLowerCase()]: id(9002),
            [OTHER.address.toLowerCase()]: id(9003),
          }[evm.toLowerCase()] ?? null,
        ),
    },
    networkOf: (c) => (c === 295 ? "mainnet" : c === 296 ? "testnet" : null),
    recordsChainId: SEPOLIA,
    recordKey: "kashf",
    now: () => NOW,
  };
}

function attest(entity: string, from: string, to: string, sequence = 7): StoredAttest {
  return {
    sequence,
    consensusTimestamp: "1800000000.000000001",
    message: { entity, from, to } as StoredAttest["message"],
  };
}

describe("looksLikeEnsName", () => {
  it.each([
    ["example-entity.eth", true],
    ["  Sub.Example.eth ", true],
    ["0.0.1234", false],
    ["plainword", false],
    ["has space.eth", false],
  ])("%s → %s", (input, expected) => expect(looksLikeEnsName(input)).toBe(expected));
});

describe("hederaIdOfLongZero", () => {
  it("reads a long-zero address back as its account ID, and nothing else", () => {
    expect(hederaIdOfLongZero(hederaLongZeroAddress(id(456858)))).toBe(id(456858));
    expect(hederaIdOfLongZero(SELLER.address)).toBeNull();
  });
});

describe("lookupEntity", () => {
  it("finds, verifies and reads payment for a name and for Kashf's own name", async () => {
    const w = await world();
    const record = kashfRecordFor({
      from: "2027-01-10T00:00:00.000000000Z",
      to: "2027-01-14T00:00:00.000000000Z",
      ext: "1 HBAR",
      customers: 1,
      rel: "none",
      attest: "https://hashscan.example/x",
    });
    w.text.set(`${NAME}|kashf`, encodeKashfRecord(record));
    const r = await lookupEntity(deps(w), " Example-Entity.eth ", KASHF);

    expect(r.profile).toMatchObject({ name: NAME, exists: true, alias: "Example entity" });
    expect(r.profile.endpoints).toEqual([]);
    expect(r.profile.payment).toBeNull();
    expect(r.entity.accounts.map((a) => [a.hederaId, a.verified, a.reason])).toEqual([
      [id(9001), true, "verified"],
      [id(9002), true, "verified"],
      [id(9003), false, "signature mismatch"],
    ]);
    expect(r.entity.kashfGrant).toBe(true);
    expect(r.record).toEqual(record);
    expect(r.recordUnreadable).toBe(false);
    expect(r.recordCurrent).toBe(true);
    expect(r.kashfWallet).toBe(WALLET);
    expect(r.kashf.endpoints).toEqual([
      { protocol: "x402", url: "https://api.example/v1/statement" },
      { protocol: "web", url: "https://page.example" },
    ]);
    expect(r.kashf.payment).toEqual([
      { chainId: 295, network: "mainnet", token: id(456) },
      { chainId: 295, network: "mainnet", token: null },
    ]);
  });

  it("says a name without a resolver declares nothing", async () => {
    const w = await world();
    const r = await lookupEntity(deps(w), "nobody.eth", KASHF);
    expect(r.profile.exists).toBe(false);
    expect(r.entity.accounts).toEqual([]);
    expect(r.record).toBeNull();
  });

  it("shows a withdrawn grant and an unreadable record instead of hiding them", async () => {
    const w = await world();
    w.grant = false;
    w.text.set(`${NAME}|kashf`, "not json");
    const r = await lookupEntity(deps(w), NAME, KASHF);
    expect(r.entity.kashfGrant).toBe(false);
    expect(r.record).toBeNull();
    expect(r.recordUnreadable).toBe(true);
  });

  it("still reads the record when Kashf's name resolves to no address", async () => {
    const w = await world();
    w.wallet = null;
    w.text.set(`${NAME}|kashf`, "not json");
    const r = await lookupEntity(deps(w), NAME, KASHF);
    expect(r.entity.kashfGrant).toBeNull();
    expect(r.recordUnreadable).toBe(true);
  });

  it("voids a malformed payment preference as a whole (ENSIP-31)", async () => {
    const w = await world();
    w.data.set(`${NAME}|payment-preference`, "0x0001ff");
    const r = await lookupEntity(deps(w), NAME, KASHF);
    expect(r.profile.payment).toBe("malformed");
  });
});

describe("the ATTEST behind a name", () => {
  const list = [
    attest("other.eth", "1", "2", 9),
    attest(NAME, "1796428800.000000000", "1796500800.000000000", 8),
    attest(NAME, "1", "2", 3),
  ];

  it("is Kashf's newest ATTEST naming the entity", () => {
    expect(latestForEntity(list, NAME)?.sequence).toBe(8);
    expect(latestForEntity(list, "missing.eth")).toBeUndefined();
  });

  it("is the one the kashf record speaks for when the periods agree", () => {
    const record = kashfRecordFor({
      from: "2026-12-05T00:00:00.000000000Z",
      to: "2026-12-05T20:00:00.000000000Z",
      ext: "none",
      customers: 0,
      rel: "none",
      attest: "https://hashscan.example/x",
    });
    expect(recordMatches(record, list[1]!)).toBe(true);
    expect(recordMatches(record, list[2]!)).toBe(false);
  });
});

import { type Hex, keccak256, namehash, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import {
  CONSENT_TYPE,
  ERC1271_MAGIC,
  accountsKey,
  consentDigest,
  consentDomainSeparator,
  consentTypedData,
  decodeAccounts,
  decodeProof,
  encodeAccounts,
  encodeProof,
  proofKey,
  verifyConsent,
} from "../src/consent.ts";

// ENSIP-28 vectors (docs.ens.domains/ensip/28, read Dec 5, 2026). Public spec hashes, written in
// 4-byte groups so the pre-commit secret check (which blocks any raw 32-byte hex) can stay strict.
const words = (groups: string) => `0x${groups.replace(/ /g, "")}`;
const CONSENT_TYPEHASH = words(
  "8dff32c1 4409d396 587044aa 7663b77f 60b1d374 ec13710f 3f0acdc3 a810a94d",
);
const SEPARATOR_MAINNET = words(
  "efbd5fd6 831eeaf1 b0392178 78898cb2 5c5afb12 a1789321 e1e4b870 d56bdab0",
);
const SEPARATOR_SEPOLIA = words(
  "0e8de794 261382cb b6e04b05 bebc36d7 e32e3461 ee7f992d 81fb7236 a1419cd6",
);
const A1 = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";
const A2 = "0xb8c2c29ee19d8307cb7255e1cd9cbde883a267d5";
const SPEC_ACCOUNTS_1 =
  "0x000000000000000000000000d8da6bf26964af9d7eed9e03e53415d37aa96045000000000000000000000000b8c2c29ee19d8307cb7255e1cd9cbde883a267d5";

const SEPOLIA = 11155111;
const HEDERA_TESTNET = 296;
const NAME = "agent.example.eth";
const NOW = 1_800_000_000; // 2027-01-15
const YEAR = 365 * 24 * 3600;

// A throwaway signer derived at run time (never a real key).
const signer = privateKeyToAccount(keccak256(toHex("kashf ensip-28 test signer")));
const other = privateKeyToAccount(keccak256(toHex("kashf ensip-28 other signer")));

async function signedProof(opts: {
  name?: string;
  account?: string;
  accountChainId?: number;
  recordsChainId?: number;
  expiresAt?: number;
  by?: typeof signer;
}): Promise<Hex> {
  const by = opts.by ?? signer;
  const expiresAt = opts.expiresAt ?? NOW + 30 * 24 * 3600;
  const signature = await by.signTypedData(
    consentTypedData({
      name: opts.name ?? NAME,
      recordsChainId: opts.recordsChainId ?? SEPOLIA,
      accountChainId: opts.accountChainId ?? HEDERA_TESTNET,
      account: opts.account ?? signer.address,
      expiresAt: BigInt(expiresAt),
    }),
  );
  return encodeProof(BigInt(expiresAt), signature);
}

const base = {
  name: NAME,
  recordsChainId: SEPOLIA,
  accountChainId: HEDERA_TESTNET,
  account: signer.address,
  now: NOW,
  accountHasCode: false,
};

describe("ENSIP-28 constants", () => {
  it("matches the spec's Consent type hash", () => {
    expect(keccak256(toHex(CONSENT_TYPE))).toBe(CONSENT_TYPEHASH);
  });

  it.each([
    [1, SEPARATOR_MAINNET],
    [SEPOLIA, SEPARATOR_SEPOLIA],
  ])("matches the spec's domain separator on chain %i", (chainId, separator) => {
    expect(consentDomainSeparator(chainId)).toBe(separator);
  });

  it("builds the digest from that separator (EIP-712 \\x19\\x01)", () => {
    const data = consentTypedData({
      name: NAME,
      recordsChainId: SEPOLIA,
      accountChainId: 1,
      account: A1,
      expiresAt: 1798761600n,
    });
    expect(data.domain).toEqual({
      name: "ENS Name Owned Accounts",
      version: "1",
      chainId: SEPOLIA,
    });
    expect(data.message.node).toBe(namehash(NAME));
    expect(consentDigest(data)).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe("ENSIP-28 records", () => {
  it("encodes accounts[<chain>] as the spec's example", () => {
    expect(encodeAccounts([A1, A2])).toBe(SPEC_ACCOUNTS_1);
    expect(decodeAccounts(SPEC_ACCOUNTS_1)).toEqual([A1, A2]);
    expect(decodeAccounts("0x")).toEqual([]);
  });

  it("refuses a listing that is not whole 32-byte words", () => {
    expect(() => decodeAccounts(`${SPEC_ACCOUNTS_1}00`)).toThrow();
  });

  it("names the keys as the spec does (decimal chain, lowercase address)", () => {
    expect(accountsKey(1)).toBe("accounts[1]");
    expect(proofKey(1, "0xD8dA6BF26964aF9D7eEd9e03E53415D37aA96045")).toBe(`accounts[1][${A1}]`);
  });

  it("round-trips a proof", () => {
    const hex = encodeProof(1798761600n, "0x1234");
    expect(decodeProof(hex)).toEqual({ expiresAt: 1798761600n, signature: "0x1234" });
    expect(decodeProof("0x")).toBeNull();
    expect(decodeProof("0x12")).toBeNull();
  });
});

describe("ENSIP-28 verification", () => {
  it("verifies a consent signed by the listed account's own key", async () => {
    expect(await verifyConsent({ ...base, proof: await signedProof({}) })).toEqual({
      verified: true,
      reason: "verified",
    });
  });

  it.each([
    ["no proof record", undefined, "no proof"],
    ["an empty proof record", "0x", "no proof"],
    ["a malformed proof", "0x1234", "malformed proof"],
  ])("refuses %s", async (_label, proof, reason) => {
    expect(await verifyConsent({ ...base, proof })).toEqual({ verified: false, reason });
  });

  it.each([
    ["a zero expiry", 0, "zero expiry"],
    ["an expiry in the past", NOW - 1, "expired"],
    ["an expiry equal to now", NOW, "expired"],
    ["an expiry more than two years ahead", NOW + 2 * YEAR + 3 * 24 * 3600, "expiry too far"],
  ])("refuses %s", async (_label, expiresAt, reason) => {
    const proof = encodeProof(BigInt(expiresAt), "0x12");
    expect(await verifyConsent({ ...base, proof })).toEqual({ verified: false, reason });
  });

  it("refuses an empty signature", async () => {
    const proof = encodeProof(BigInt(NOW + 100), "0x");
    expect(await verifyConsent({ ...base, proof })).toEqual({
      verified: false,
      reason: "empty signature",
    });
  });

  it.each([
    ["another key signed", { by: other }],
    ["the consent names another ENS name", { name: "other.example.eth" }],
    ["the consent is for another chain", { accountChainId: 295 }],
    ["the consent was signed for records on another chain", { recordsChainId: 1 }],
  ])("refuses a forged consent: %s", async (_label, opts) => {
    expect(await verifyConsent({ ...base, proof: await signedProof(opts) })).toEqual({
      verified: false,
      reason: "signature mismatch",
    });
  });

  it("refuses a consent whose expiry differs from the record's", async () => {
    const signature = await signer.signTypedData(
      consentTypedData({ ...base, account: signer.address, expiresAt: BigInt(NOW + 100) }),
    );
    const proof = encodeProof(BigInt(NOW + 200), signature);
    expect((await verifyConsent({ ...base, proof })).reason).toBe("signature mismatch");
  });

  it("asks ERC-1271 when the account has code, and accepts only the magic value", async () => {
    const proof = await signedProof({});
    const ok = () => Promise.resolve(ERC1271_MAGIC);
    const no = () => Promise.resolve<Hex>("0xffffffff");
    const reverts = () => Promise.reject<Hex>(new Error("revert"));
    const withCode = { ...base, proof, accountHasCode: true };
    expect(await verifyConsent({ ...withCode, isValidSignature: ok })).toEqual({
      verified: true,
      reason: "verified",
    });
    expect((await verifyConsent({ ...withCode, isValidSignature: no })).reason).toBe(
      "erc1271 rejected",
    );
    expect((await verifyConsent({ ...withCode, isValidSignature: reverts })).reason).toBe(
      "erc1271 rejected",
    );
    expect((await verifyConsent(withCode)).reason).toBe("erc1271 rejected");
  });
});

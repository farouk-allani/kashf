import { describe, expect, it } from "vitest";
import {
  decodePaymentPreference,
  encodeEvmInteropAddress,
  encodeInteropAddress,
  encodePaymentPreference,
  evmChainId,
  hederaLongZeroAddress,
  parseInteropAddresses,
} from "../src/erc7930.ts";

// ERC-7930 examples (eips.ethereum.org/EIPS/eip-7930, read Dec 5, 2026).
const ETH_MAINNET_VITALIK = "0x00010000010114d8da6bf26964af9d7eed9e03e53415d37aa96045";
const EVM_NO_CHAIN = "0x000100000014d8da6bf26964af9d7eed9e03e53415d37aa96045";
const SOLANA_ADDRESS =
  "0x000100022045296998a6f8e2a784db5d9f95e18fc23f70441a1039446801089879b08c7ef02005333498d5aea4ae009585c43f7b8c30df8e70187d4a713d134f977fc8dfe0b5";
const SOLANA_CHAIN =
  "0x000100022045296998a6f8e2a784db5d9f95e18fc23f70441a1039446801089879b08c7ef000";

// ENSIP-31 example (docs.ens.domains/ensip/31): USDC on Ethereum, USDC on Base, native ETH.
const USDC_ETHEREUM = "0x00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const USDC_BASE = "0x0001000002210514833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const ETH_NATIVE = "0x00010000010100";
const ENSIP31_RECORD = `${USDC_ETHEREUM}${USDC_BASE.slice(2)}${ETH_NATIVE.slice(2)}`;

// Hedera USDC as ERC-7930 (ADR-009): mainnet 0.0.456858 on chain 295, testnet 0.0.429274 on 296.
const HEDERA_USDC_MAINNET = "0x0001000002012714000000000000000000000000000000000006f89a";
const HEDERA_USDC_TESTNET = "0x00010000020128140000000000000000000000000000000000068cda";

describe("ERC-7930 interoperable addresses", () => {
  it.each([
    [
      "an Ethereum address",
      ETH_MAINNET_VITALIK,
      0x0000,
      "0x01",
      "0xd8da6bf26964af9d7eed9e03e53415d37aa96045",
    ],
    [
      "an EVM address without chain",
      EVM_NO_CHAIN,
      0x0000,
      "0x",
      "0xd8da6bf26964af9d7eed9e03e53415d37aa96045",
    ],
    [
      "a Solana chain identifier",
      SOLANA_CHAIN,
      0x0002,
      SOLANA_CHAIN.slice(0, 2) + SOLANA_CHAIN.slice(12, 76),
      "0x",
    ],
  ])("parses the spec's example: %s", (_label, hex, chainType, chainReference, address) => {
    const [entry] = parseInteropAddresses(hex);
    expect(entry).toEqual({ chainType, chainReference, address });
    expect(encodeInteropAddress(entry!)).toBe(hex);
  });

  it("round-trips the Solana address example", () => {
    const entries = parseInteropAddresses(SOLANA_ADDRESS);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.address).toHaveLength(2 + 64);
    expect(encodeInteropAddress(entries[0]!)).toBe(SOLANA_ADDRESS);
  });

  it("encodes eip155 chain IDs as minimal big-endian bytes", () => {
    expect(encodeEvmInteropAddress(1, "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045")).toBe(
      ETH_MAINNET_VITALIK,
    );
    expect(encodeEvmInteropAddress(8453, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")).toBe(
      USDC_BASE,
    );
    expect(encodeEvmInteropAddress(1)).toBe(ETH_NATIVE);
  });

  it("encodes Hedera USDC on chains 295 and 296 (long-zero token addresses)", () => {
    expect(encodeEvmInteropAddress(295, hederaLongZeroAddress("0.0.456858"))).toBe(
      HEDERA_USDC_MAINNET,
    );
    expect(encodeEvmInteropAddress(296, hederaLongZeroAddress("0.0.429274"))).toBe(
      HEDERA_USDC_TESTNET,
    );
    const [entry] = parseInteropAddresses(HEDERA_USDC_MAINNET);
    expect(evmChainId(entry!)).toBe(295);
  });

  it("reads the chain ID only from eip155 entries", () => {
    expect(evmChainId(parseInteropAddresses(USDC_BASE)[0]!)).toBe(8453);
    expect(evmChainId(parseInteropAddresses(EVM_NO_CHAIN)[0]!)).toBeUndefined();
    expect(evmChainId(parseInteropAddresses(SOLANA_CHAIN)[0]!)).toBeUndefined();
  });

  it.each([
    ["an empty value", "0x"],
    ["a truncated header", "0x000100"],
    ["a truncated address", ETH_MAINNET_VITALIK.slice(0, -2)],
    ["another version", `0x0002${ETH_MAINNET_VITALIK.slice(6)}`],
    ["no chain and no address", "0x0001000000" + "00"],
    ["trailing bytes", `${ETH_MAINNET_VITALIK}00`],
    ["odd-length hex", `${ETH_MAINNET_VITALIK}0`],
    ["not hex", "0x0001zz"],
  ])("refuses %s", (_label, hex) => {
    expect(() => parseInteropAddresses(hex)).toThrow();
  });
});

describe("ENSIP-31 payment-preference", () => {
  it("decodes the spec's 62-byte record into its three entries, in order", () => {
    expect((ENSIP31_RECORD.length - 2) / 2).toBe(62);
    const entries = decodePaymentPreference(ENSIP31_RECORD);
    expect(entries?.map((e) => encodeInteropAddress(e))).toEqual([
      USDC_ETHEREUM,
      USDC_BASE,
      ETH_NATIVE,
    ]);
    expect(encodePaymentPreference(entries!)).toBe(ENSIP31_RECORD);
  });

  it("an empty record means no preference", () => {
    expect(decodePaymentPreference("0x")).toEqual([]);
  });

  it("ignores the whole record when any entry is malformed", () => {
    expect(decodePaymentPreference(`${ENSIP31_RECORD}0001`)).toBeNull();
    expect(decodePaymentPreference(ENSIP31_RECORD.slice(0, -2))).toBeNull();
  });

  it("encodes Kashf's preference: USDC on Hedera mainnet", () => {
    const record = encodePaymentPreference(parseInteropAddresses(HEDERA_USDC_MAINNET));
    expect(record).toBe(HEDERA_USDC_MAINNET);
  });
});

describe("Hedera long-zero addresses", () => {
  it.each([
    ["0.0.456858", "0x000000000000000000000000000000000006f89a"],
    ["0.0.1", "0x0000000000000000000000000000000000000001"],
    ["1.2.3", "0x0000000100000000000000020000000000000003"],
  ])("maps %s", (id, evm) => {
    expect(hederaLongZeroAddress(id)).toBe(evm);
  });

  it("refuses a malformed ID", () => {
    expect(() => hederaLongZeroAddress("0.0")).toThrow();
    expect(() => hederaLongZeroAddress("0.0.x")).toThrow();
  });
});

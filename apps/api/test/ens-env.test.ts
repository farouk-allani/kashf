import { describe, expect, it } from "vitest";
import { loadEnsEnv } from "../src/env.ts";
import { FAKE_KEY } from "./env-samples.ts";

// Synthetic values only.
const UR = `0x${"24".repeat(20)}`;
const ON = {
  API_ENS_ENTITIES: "true",
  ENS_CHAIN: "sepolia",
  ENS_RPC_URL: "https://sepolia-rpc.example",
  ENS_UNIVERSAL_RESOLVER: UR,
  ENS_CACHE_SECONDS: "30",
  HEDERA_TESTNET_EVM_CHAIN_ID: "296",
  HEDERA_TESTNET_RPC_URL: "https://testnet-relay.example",
  HEDERA_MAINNET_EVM_CHAIN_ID: "295",
};

describe("loadEnsEnv (T3.1)", () => {
  it("is off unless API_ENS_ENTITIES is true", () => {
    expect(loadEnsEnv({}, "testnet")).toBeUndefined();
    expect(loadEnsEnv({ ...ON, API_ENS_ENTITIES: "false" }, "testnet")).toBeUndefined();
    expect(() => loadEnsEnv({ API_ENS_ENTITIES: "yes" }, "testnet")).toThrow(
      "API_ENS_ENTITIES: must be true or false",
    );
  });

  it("reads the network's own Hedera chain and relay, with no writer by default", () => {
    expect(loadEnsEnv(ON, "testnet")).toEqual({
      chain: "sepolia",
      rpcUrl: "https://sepolia-rpc.example",
      universalResolver: UR,
      cacheSeconds: 30,
      accountsChainId: 296,
      hederaRpcUrl: "https://testnet-relay.example",
      writer: undefined,
    });
  });

  it("needs the mainnet relay to run on mainnet, by name", () => {
    expect(() => loadEnsEnv(ON, "mainnet")).toThrow(
      "HEDERA_MAINNET_RPC_URL is missing (see .env.example)",
    );
  });

  it("writes the record only with both the key and the record key", () => {
    const env = { ...ON, KASHF_ENS_PRIVATE_KEY: FAKE_KEY, ENS_RECORD_KEY: "kashf" };
    expect(loadEnsEnv(env, "testnet")?.writer).toEqual({
      privateKey: `0x${FAKE_KEY}`,
      recordKey: "kashf",
    });
    expect(() => loadEnsEnv({ ...ON, KASHF_ENS_PRIVATE_KEY: FAKE_KEY }, "testnet")).toThrow(
      "set both to write the record, or neither",
    );
  });

  it("names the problems, never their values", () => {
    const env = { ...ON, ENS_CHAIN: "mainnet", KASHF_ENS_PRIVATE_KEY: "0xnot-a-key" };
    let message = "";
    try {
      loadEnsEnv(env, "testnet");
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain("ENS_CHAIN: must be sepolia");
    expect(message).toContain("KASHF_ENS_PRIVATE_KEY: must be a 32-byte hex key");
    expect(message).not.toContain("0xnot-a-key");
  });
});

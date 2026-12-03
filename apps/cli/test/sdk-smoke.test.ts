import { createRequire } from "node:module";
import { Client, PrivateKey } from "@hiero-ledger/sdk";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);

describe("Hedera SDK smoke test (offline)", () => {
  it("is @hiero-ledger/sdk 2.90.1 exactly (the version @x402/hedera pins)", () => {
    const pkg = require("@hiero-ledger/sdk/package.json") as { version: string };
    expect(pkg.version).toBe("2.90.1");
  });

  it("makes ECDSA keys that carry an EVM alias and survive fromStringECDSA", () => {
    // In-memory only; a key is never printed, logged or written (CLAUDE.md, Secrets).
    const key = PrivateKey.generateECDSA();
    expect(key.publicKey.toEvmAddress()).toMatch(/^[0-9a-f]{40}$/);

    const again = PrivateKey.fromStringECDSA(key.toStringRaw());
    expect(again.publicKey.toStringRaw()).toBe(key.publicKey.toStringRaw());
    expect(again.publicKey.toEvmAddress()).toBe(key.publicKey.toEvmAddress());
  });

  it("builds testnet and mainnet clients without touching the network", () => {
    for (const [client, name] of [
      [Client.forTestnet({ scheduleNetworkUpdate: false }), "testnet"],
      [Client.forMainnet({ scheduleNetworkUpdate: false }), "mainnet"],
    ] as const) {
      try {
        expect(client.ledgerId?.toString()).toBe(name);
        expect(Object.keys(client.network).length).toBeGreaterThan(0);
      } finally {
        client.close();
      }
    }
  });
});

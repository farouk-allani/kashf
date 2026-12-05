import { keccak256, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import type { Entity } from "../src/entity.ts";
import { ensEntityService } from "../src/service.ts";

// Nothing here reaches a network: the URLs are never called.
const BASE = {
  ensRpcUrl: "https://sepolia-rpc.invalid",
  universalResolver: `0x${"24".repeat(20)}` as const,
  accountsChainId: 296,
  hederaRpcUrl: "https://relay.invalid",
  hederaId: () => Promise.resolve(null),
  cacheSeconds: 30,
};
const KEY = keccak256(toHex("kashf ens service test key"));

describe("ensEntityService", () => {
  it("resolves only, with no writer", () => {
    const s = ensEntityService(BASE);
    expect(typeof s.resolve).toBe("function");
    expect(s.writeRecord).toBeUndefined();
    expect(s.wallet).toBeUndefined();
  });

  it("writes with Kashf's ENS wallet, and shows only its public address", () => {
    const s = ensEntityService({ ...BASE, writer: { privateKey: KEY, recordKey: "kashf" } });
    expect(s.wallet).toBe(privateKeyToAccount(KEY).address);
    expect(typeof s.writeRecord).toBe("function");
    expect(JSON.stringify(s)).not.toContain(KEY.slice(2));
  });

  it("refuses to write on a name with no resolver, before sending anything", async () => {
    const s = ensEntityService({ ...BASE, writer: { privateKey: KEY, recordKey: "kashf" } });
    const entity: Entity = {
      name: "nobody.example.eth",
      resolver: null,
      accounts: [],
      kashfGrant: null,
      kashfRecord: null,
    };
    await expect(s.writeRecord?.(entity, "{}")).rejects.toThrow("has no resolver");
  });
});

describe("ensEntityService reader", () => {
  it("takes Kashf's wallet address for reads without holding a key", () => {
    const s = ensEntityService({
      ...BASE,
      reader: { wallet: privateKeyToAccount(KEY).address, recordKey: "kashf" },
    });
    expect(s.writeRecord).toBeUndefined();
    expect(s.wallet).toBeUndefined();
  });
});

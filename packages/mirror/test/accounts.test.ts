import { describe, expect, it } from "vitest";
import {
  accountInfo,
  checkAccount,
  compareIds,
  creatorOf,
  isSystemAccount,
  keyHolders,
  payerOf,
  publicKeyOf,
} from "../src/accounts.ts";
import { MirrorClient } from "../src/client.ts";
import { BASE, FakeMirror } from "./fake.ts";

const ECDSA = "02" + "ab".repeat(32);
const ED = "cd".repeat(32);
const client = (m: FakeMirror) =>
  new MirrorClient({ baseUrl: BASE, maxRps: 20, fetch: m.fetch, sleep: m.sleep, now: m.now });

describe("small rules", () => {
  it("treats 0.0.0–0.0.999 as system accounts", () => {
    expect(isSystemAccount("0.0.3")).toBe(true);
    expect(isSystemAccount("0.0.800")).toBe(true);
    expect(isSystemAccount("0.0.999")).toBe(true);
    expect(isSystemAccount("0.0.1000")).toBe(false);
    expect(isSystemAccount("0.1.3")).toBe(false);
  });

  it("reads the payer from a transaction ID and refuses non-IDs before they reach a URL", () => {
    expect(payerOf("0.0.5001-1796300000-000000001")).toBe("0.0.5001");
    expect(checkAccount("0.0.5001")).toBe("0.0.5001");
    expect(() => checkAccount("0.0.5001/../x")).toThrow("not an account ID");
    expect(() => checkAccount("0.0.1?x=1")).toThrow("not an account ID");
  });

  it("orders IDs numerically", () => {
    expect(["0.0.10", "0.0.9", "0.0.100"].sort(compareIds)).toEqual(["0.0.9", "0.0.10", "0.0.100"]);
  });
});

describe("account facts", () => {
  it("reads account info without its transaction list", async () => {
    const m = new FakeMirror().ok("/api/v1/accounts/0.0.5001?transactions=false", {
      account: "0.0.5001",
      created_timestamp: "1796300000.000000001",
      key: { _type: "ECDSA_SECP256K1", key: ECDSA },
    });
    expect((await accountInfo(client(m), "0.0.5001"))?.created_timestamp).toBe(
      "1796300000.000000001",
    );
  });

  it("finds the creator as the payer of the transaction at created_timestamp", async () => {
    const m = new FakeMirror().ok("/api/v1/transactions?timestamp=1796300000.000000001", {
      transactions: [{ transaction_id: "0.0.6001-1796299990-000000000", entity_id: "0.0.5001" }],
    });
    const info = { account: "0.0.5001", created_timestamp: "1796300000.000000001", key: null };
    expect(await creatorOf(client(m), info)).toBe("0.0.6001");
  });

  it("prefers the record that created this account when a timestamp lists several", async () => {
    const m = new FakeMirror().ok("/api/v1/transactions?timestamp=1796300000.000000002", {
      transactions: [
        { transaction_id: "0.0.6009-1796299990-000000000", entity_id: "0.0.5999" },
        { transaction_id: "0.0.6001-1796299990-000000000", entity_id: "0.0.5001" },
      ],
    });
    const info = { account: "0.0.5001", created_timestamp: "1796300000.000000002", key: null };
    expect(await creatorOf(client(m), info)).toBe("0.0.6001");
  });

  it("returns null when the creation record is missing or the timestamp is unusable", async () => {
    const m = new FakeMirror().ok("/api/v1/transactions?timestamp=1796300000.000000003", {
      transactions: [],
    });
    const c = client(m);
    const base = { account: "0.0.5001", key: null };
    expect(await creatorOf(c, { ...base, created_timestamp: "1796300000.000000003" })).toBeNull();
    expect(await creatorOf(c, { ...base, created_timestamp: null })).toBeNull();
    expect(await creatorOf(c, { ...base, created_timestamp: "1&x=1" })).toBeNull();
    expect(m.calls).toHaveLength(1);
  });

  it("keeps single ECDSA and ED25519 keys, and no key for hollow accounts or key lists", () => {
    const info = (key: unknown) =>
      ({ account: "0.0.5001", created_timestamp: null, key }) as Parameters<typeof publicKeyOf>[0];
    expect(publicKeyOf(info({ _type: "ECDSA_SECP256K1", key: ECDSA.toUpperCase() }))).toBe(ECDSA);
    expect(publicKeyOf(info({ _type: "ED25519", key: ED }))).toBe(ED);
    expect(publicKeyOf(info(null))).toBeNull();
    expect(publicKeyOf(info({ _type: "ProtobufEncoded", key: "2a0a" }))).toBeNull();
    expect(publicKeyOf(null)).toBeNull();
  });

  it("lists every account with the same key, sorted, across pages", async () => {
    const path = `/api/v1/accounts?account.publickey=${ECDSA}&limit=100`;
    const m = new FakeMirror()
      .ok(path, { accounts: [{ account: "0.0.5010" }], links: { next: `${path}&p=2` } })
      .ok(`${path}&p=2`, { accounts: [{ account: "0.0.5002" }, { account: "0.0.5010" }] });
    expect(await keyHolders(client(m), ECDSA)).toEqual({
      accounts: ["0.0.5002", "0.0.5010"],
      complete: true,
    });
    await expect(keyHolders(client(m), "xyz")).rejects.toThrow("not a raw public key");
  });
});

import { describe, expect, it } from "vitest";
import { PUBLIC_ENV_NAMES, pickPublicEnv, SECRET_NAME } from "../public-env.ts";
import { parseConfig } from "../src/config.ts";

// Placeholder IDs in the shard.realm.num form; not real accounts.
const id = (n: number) => ["0", "0", String(n)].join(".");

const common = {
  MIRROR_MAX_RPS: "10",
  MIRROR_REQUEST_BUDGET: "400",
  LINEAGE_HOPS: "3",
  HUB_MIN_CREATIONS: "10",
  FUNDING_WINDOW_DAYS: "7",
};
const testnet = {
  TESTNET_MIRROR_URL: "https://mirror.example/",
  TESTNET_USDC_TOKEN_ID: id(5),
  TESTNET_FACILITATOR_FEE_PAYERS: `${id(9)}, ${id(7)}`,
  KASHF_TESTNET_ID: id(11),
  TESTNET_ATTEST_TOPIC_ID: id(12),
  TESTNET_LEDGER_TOPIC_ID: id(13),
};
const mainnet = {
  MAINNET_MIRROR_URL: "https://mirror.main.example",
  MAINNET_USDC_TOKEN_ID: id(21),
  FACILITATOR_FEE_PAYERS: id(22),
  KASHF_MAINNET_ID: id(23),
  MAINNET_ATTEST_TOPIC_ID: id(24),
  MAINNET_LEDGER_TOPIC_ID: id(25),
};

describe("public env", () => {
  it("never lists a name that could hold a secret", () => {
    expect(PUBLIC_ENV_NAMES.filter((n) => SECRET_NAME.test(n))).toEqual([]);
  });

  it("copies only the listed names", () => {
    const picked = pickPublicEnv({
      ...common,
      KASHF_MAINNET_KEY: "abc",
      KASHF_ENS_PRIVATE_KEY: "def",
      HOL_API_KEY: "ghi",
      KASHF_TESTNET_ID: ` ${id(11)} `,
      API_PUBLIC_URL: "",
    });
    expect(Object.keys(picked).sort()).toEqual([...Object.keys(common), "KASHF_TESTNET_ID"].sort());
    expect(picked.KASHF_TESTNET_ID).toBe(id(11));
  });

  it.each(["KASHF_MAINNET_KEY", "HOL_API_KEY", "X_SECRET", "SEED_PHRASE", "AUTH_TOKEN"])(
    "recognises %s as a secret name",
    (name) => expect(SECRET_NAME.test(name)).toBe(true),
  );

  it("does not take a token ID for a secret", () => {
    expect(SECRET_NAME.test("MAINNET_USDC_TOKEN_ID")).toBe(false);
  });
});

describe("parseConfig", () => {
  it("offers a network only when it is complete, and falls back to it", () => {
    const r = parseConfig({ ...common, ...testnet, WEB_DEFAULT_NETWORK: "mainnet" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.config.networks)).toEqual(["testnet"]);
    expect(r.config.defaultNetwork).toBe("testnet");
    expect(r.config.networks.testnet?.mirrorUrl).toBe("https://mirror.example");
    expect(r.config.networks.testnet?.facilitatorFeePayers).toEqual([id(7), id(9)]);
    expect(r.config.params).toEqual({ hops: 3, hubMin: 10, fundingWindowDays: 7 });
    expect(r.config.networks.testnet?.apiUrl).toBeNull();
  });

  it("keeps dated facilitator entries for the rebuild, `since` as a consensus timestamp (ADR-029)", () => {
    const r = parseConfig({
      ...common,
      ...testnet,
      TESTNET_FACILITATOR_FEE_PAYERS: `${id(9)}@2026-12-05T18:00:00Z, ${id(7)}`,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.networks.testnet?.facilitatorFeePayers).toEqual([
      id(7),
      `${id(9)}@1796493600.000000000`,
    ]);
  });

  it("gives each network its own API address, and ignores the single one once any is set", () => {
    const r = parseConfig({
      ...common,
      ...testnet,
      ...mainnet,
      TESTNET_API_PUBLIC_URL: "https://api.testnet.example/",
      API_PUBLIC_URL: "https://legacy.example",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.networks.testnet?.apiUrl).toBe("https://api.testnet.example");
    // The mainnet view must never link to another network's API.
    expect(r.config.networks.mainnet?.apiUrl).toBeNull();
  });

  it("still reads the single API address when no network has its own", () => {
    const r = parseConfig({ ...common, ...testnet, API_PUBLIC_URL: "https://api.example/" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.networks.testnet?.apiUrl).toBe("https://api.example");
  });

  it("names a malformed API address once", () => {
    const r = parseConfig({ ...common, ...testnet, ...mainnet, API_PUBLIC_URL: "ftp://nope" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.filter((p) => p.startsWith("API_PUBLIC_URL"))).toHaveLength(1);
  });

  it("names every problem of a half-set network", () => {
    const r = parseConfig({ ...common, ...testnet, KASHF_MAINNET_ID: "nope" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.some((p) => p.startsWith("KASHF_MAINNET_ID"))).toBe(true);
    expect(r.problems.some((p) => p.startsWith("MAINNET_MIRROR_URL"))).toBe(true);
  });

  it("refuses an empty environment with a reason", () => {
    const r = parseConfig({});
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.length).toBeGreaterThan(0);
  });

  const ens = {
    VITE_ENS_RPC_URL: "https://rpc.example/",
    ENS_UNIVERSAL_RESOLVER: `0x${"ab".repeat(20)}`,
    KASHF_ENS_NAME: "Books.eth",
    ENS_KASHF_RECORD: "books",
  };

  it("has no ENS when no ENS name is set", () => {
    const r = parseConfig({ ...common, ...testnet });
    expect(r.ok && r.config.ens).toBeNull();
  });

  it("reads ENS (lowercased names, the demo name optional) and each network's EVM side", () => {
    const r = parseConfig({
      ...common,
      ...testnet,
      ...ens,
      DEMO_ENTITY_ENS_NAME: "example-entity.eth",
      HEDERA_TESTNET_EVM_CHAIN_ID: "296",
      HEDERA_TESTNET_RPC_URL: "https://relay.example/api/",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.ens).toEqual({
      rpcUrl: "https://rpc.example",
      universalResolver: ens.ENS_UNIVERSAL_RESOLVER,
      kashfName: "books.eth",
      recordKey: "books",
      demoName: "example-entity.eth",
    });
    expect(r.config.networks.testnet?.evmChainId).toBe(296);
    expect(r.config.networks.testnet?.rpcUrl).toBe("https://relay.example/api");
  });

  it("names the ENS settings that are missing or malformed when some are set", () => {
    const r = parseConfig({
      ...common,
      ...testnet,
      VITE_ENS_RPC_URL: "https://rpc.example",
      ENS_UNIVERSAL_RESOLVER: "nope",
      HEDERA_TESTNET_EVM_CHAIN_ID: "x",
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems).toEqual(
      expect.arrayContaining([
        "ENS_UNIVERSAL_RESOLVER: expected a 0x address",
        "KASHF_ENS_NAME is missing",
        "ENS_KASHF_RECORD is missing",
        "HEDERA_TESTNET_EVM_CHAIN_ID: expected a whole number",
      ]),
    );
  });
});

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
    expect(r.config.apiUrl).toBeNull();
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
});

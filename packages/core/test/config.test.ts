import { spawnSync } from "node:child_process";
import { inspect } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { ConfigError, Secret, loadConfig } from "../src/config.ts";

// Synthetic values only: made-up IDs and a made-up 64-hex key.
const FAKE_KEY = "ab".repeat(32);

function validEnv(): Record<string, string> {
  return {
    KASHF_NETWORK: "testnet",
    MIRROR_MAX_RPS: "20",
    MIRROR_REQUEST_BUDGET: "400",
    LINEAGE_HOPS: "3",
    HUB_MIN_CREATIONS: "25",
    FUNDING_WINDOW_DAYS: "7",
    TESTNET_MIRROR_URL: "https://mirror.example/",
    TESTNET_FACILITATOR_URL: "https://facilitator.example",
    TESTNET_USDC_TOKEN_ID: "0.0.8001",
    TESTNET_FACILITATOR_FEE_PAYERS: "0.0.7002, 0.0.7001",
    KASHF_TESTNET_ID: "0.0.5001",
    KASHF_TESTNET_KEY: FAKE_KEY,
    TESTNET_ATTEST_TOPIC_ID: "0.0.9001",
    TESTNET_LEDGER_TOPIC_ID: "0.0.9002",
    PRICE_BASE_USDC: "0.10",
    PRICE_PER_100_TX_USDC: "0.02",
    PRICE_CAP_USDC: "1.00",
    ACCEPT_HBAR_MAINNET: "true",
    MAX_HCS_MESSAGES_PER_DAY: "500",
    MAX_INPUT_SPEND_USDC_PER_DAY: "2",
    MAX_INPUT_PRICE_USDC: "0.05",
    MIN_BALANCE_HBAR: "10",
    SUPPLIER_ALLOWLIST: "",
    NOTE_MIN_BALANCE_USDC: "0.50",
    POLICY_LEAN_BALANCE_MULTIPLE: "2",
    POLICY_LEAN_RUNWAY_DAYS: "7",
    POLICY_COST_WINDOW_DAYS: "3",
    POLICY_LEAN_PRICE_FACTOR: "1.5",
    API_PORT: "4600",
    RATE_LIMIT_PER_IP_PER_HOUR: "60",
  };
}

function problems(env: Record<string, string | undefined>, options = {}): string[] {
  try {
    loadConfig(env, options);
  } catch (err) {
    if (err instanceof ConfigError) return err.problems;
    throw err;
  }
  return [];
}

describe("loadConfig", () => {
  it("reads dated facilitator entries (ADR-029): `since` kept as a consensus timestamp", () => {
    const c = loadConfig({
      ...validEnv(),
      TESTNET_FACILITATOR_FEE_PAYERS: "0.0.7002@2026-12-05T18:00:00Z, 0.0.7001",
    });
    expect(c.facilitatorFeePayers).toEqual(["0.0.7001", "0.0.7002@1796493600.000000000"]);
    expect(
      problems({ ...validEnv(), TESTNET_FACILITATOR_FEE_PAYERS: "0.0.7001, 0.0.7002@soon" }),
    ).toEqual([
      'TESTNET_FACILITATOR_FEE_PAYERS: "soon" is not a date-time with a zone or a consensus timestamp',
    ]);
  });

  it("resolves the network's values, amounts in smallest units", () => {
    const c = loadConfig(validEnv(), { signer: true, service: true });
    expect(c.network).toBe("testnet");
    expect(c.mirrorUrl).toBe("https://mirror.example");
    expect(c.facilitatorFeePayers).toEqual(["0.0.7001", "0.0.7002"]);
    expect(c.books).toEqual({ hops: 3, hubMin: 25, fundingWindowDays: 7 });
    expect(c.signer?.accountId).toBe("0.0.5001");
    expect(c.signer?.key.reveal()).toBe(FAKE_KEY);
    expect(c.service?.price).toEqual({
      base: "100000",
      per100Tx: "20000",
      cap: "1000000",
      acceptHbarMainnet: true,
    });
    expect(c.service?.envelope.minBalanceTinybar).toBe("1000000000");
    expect(c.service?.envelope.supplierAllowlist).toEqual([]);
    expect(c.service?.policy.leanPriceFactor).toBe(1.5);
    expect(c.service?.supplier).toBeUndefined();
  });

  it("reads the supplier allowlist of the network in use (ADR-008): IDs differ per network", () => {
    const env = {
      ...validEnv(),
      SUPPLIER_ALLOWLIST: "0.0.6001",
      TESTNET_SUPPLIER_ALLOWLIST: "0.0.6003, 0.0.6002",
      SUPPLIER_URL: "https://supplier.example/v1/",
      SUPPLIER_MODEL: "maker/model-1",
    };
    const t = loadConfig(env, { service: true });
    expect(t.service?.envelope.supplierAllowlist).toEqual(["0.0.6002", "0.0.6003"]);
    expect(t.service?.supplier).toEqual({
      url: "https://supplier.example/v1",
      model: "maker/model-1",
    });
    const m = loadConfig(
      {
        ...env,
        KASHF_NETWORK: "mainnet",
        MAINNET_MIRROR_URL: "https://mirror.example",
        MAINNET_FACILITATOR_URL: "https://facilitator.example",
        MAINNET_USDC_TOKEN_ID: "0.0.8002",
        FACILITATOR_FEE_PAYERS: "0.0.7001",
      },
      { service: true },
    );
    expect(m.service?.envelope.supplierAllowlist).toEqual(["0.0.6001"]);
  });

  it("treats an absent testnet list or supplier as none: every payment refused, template notes", () => {
    const env = { ...validEnv(), SUPPLIER_URL: "https://supplier.example", SUPPLIER_MODEL: "" };
    const c = loadConfig(env, { service: true });
    expect(c.service?.envelope.supplierAllowlist).toEqual([]);
    expect(c.service?.supplier).toBeUndefined();
    expect(
      problems({ ...validEnv(), TESTNET_SUPPLIER_ALLOWLIST: "rhizo" }, { service: true }),
    ).toHaveLength(1);
    expect(problems({ ...validEnv(), SUPPLIER_URL: "ftp://x" }, { service: true })).toHaveLength(1);
  });

  it("needs no key or caps for read-only commands", () => {
    const env = validEnv();
    delete env.KASHF_TESTNET_KEY;
    delete env.PRICE_BASE_USDC;
    const c = loadConfig(env);
    expect(c.signer).toBeUndefined();
    expect(c.service).toBeUndefined();
  });

  it("reads mainnet names when KASHF_NETWORK is mainnet", () => {
    const env = { ...validEnv(), KASHF_NETWORK: "mainnet" };
    expect(problems(env)).toEqual([
      "MAINNET_MIRROR_URL is missing (see .env.example)",
      "MAINNET_FACILITATOR_URL is missing (see .env.example)",
      "MAINNET_USDC_TOKEN_ID is missing (see .env.example)",
      "FACILITATOR_FEE_PAYERS is missing (see .env.example)",
    ]);
  });

  it("lists every problem at once, each with its variable's name", () => {
    const env = {
      ...validEnv(),
      TESTNET_MIRROR_URL: "ftp://mirror.example",
      TESTNET_USDC_TOKEN_ID: "USDC",
      TESTNET_FACILITATOR_FEE_PAYERS: "",
      KASHF_TESTNET_KEY: "",
      MIN_BALANCE_HBAR: "ten",
      API_PORT: "4600.5",
      ACCEPT_HBAR_MAINNET: "yes",
      PRICE_BASE_USDC: "0.0000001",
    };
    const list = problems(env, { signer: true, service: true });
    for (const name of [
      "TESTNET_MIRROR_URL",
      "TESTNET_USDC_TOKEN_ID",
      "TESTNET_FACILITATOR_FEE_PAYERS",
      "KASHF_TESTNET_KEY",
      "MIN_BALANCE_HBAR",
      "API_PORT",
      "ACCEPT_HBAR_MAINNET",
    ]) {
      expect(
        list.some((p) => p.startsWith(`${name}`)),
        name,
      ).toBe(true);
    }
    // An empty value is reported once, not again by every later check.
    expect(list.filter((p) => p.startsWith("KASHF_TESTNET_KEY"))).toEqual([
      "KASHF_TESTNET_KEY: is empty",
    ]);
  });

  it("refuses an unknown network with a plain sentence", () => {
    expect(problems({ ...validEnv(), KASHF_NETWORK: "previewnet" })).toEqual([
      "KASHF_NETWORK: must be mainnet or testnet",
    ]);
  });

  it("never quotes a value in a problem (a value may be a key)", () => {
    const leaky = `0x${"cd".repeat(31)}zz`; // malformed key: refused, but must not be echoed
    const env = { ...validEnv(), KASHF_TESTNET_KEY: leaky, TESTNET_USDC_TOKEN_ID: leaky };
    const text = problems(env, { signer: true }).join("\n");
    expect(text).toMatch(/KASHF_TESTNET_KEY/);
    expect(text).not.toContain("cdcd");
  });
});

describe("Secret", () => {
  it("prints [redacted] in strings, JSON and inspect", () => {
    const s = new Secret(FAKE_KEY);
    const config = loadConfig(validEnv(), { signer: true });
    expect(String(s)).toBe("[redacted]");
    expect(`${String(s)}`).toBe("[redacted]");
    expect([s].join()).toBe("[redacted]");
    expect(JSON.stringify(config)).not.toContain(FAKE_KEY);
    expect(inspect(config, { depth: 5 })).not.toContain(FAKE_KEY);
    expect(s.reveal()).toBe(FAKE_KEY);
  });
});

describe("loadConfigOrExit", () => {
  it("exits 1 with a clear message on an invalid environment", () => {
    const configModule = fileURLToPath(new URL("../src/config.ts", import.meta.url));
    const script = `import { loadConfigOrExit } from ${JSON.stringify(
      pathToFileURL(configModule).href,
    )}; loadConfigOrExit(); console.log("should not get here");`;
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: {
        PATH: process.env.PATH ?? "",
        KASHF_NETWORK: "devnet",
        SystemRoot: process.env.SystemRoot ?? "",
      },
      encoding: "utf8",
    });
    expect(run.status).toBe(1);
    expect(run.stdout).not.toContain("should not get here");
    expect(run.stderr).toContain("Kashf's environment is invalid:");
    expect(run.stderr).toContain("  - KASHF_NETWORK: must be mainnet or testnet");
    expect(run.stderr).toContain("  - MIRROR_MAX_RPS is missing (see .env.example)");
    expect(run.stderr).toContain("Fix these in .env (see .env.example), then run again.");
  });
});

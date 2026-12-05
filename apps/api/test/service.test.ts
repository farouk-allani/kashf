import { describe, expect, it } from "vitest";
import { ConfigError } from "@kashf/core/config";
import { MainnetNotApproved, composeApi } from "../src/service.ts";

// Synthetic values only: made-up IDs and a made-up 64-hex key.
const FAKE_KEY = "cd".repeat(32);

function mainnetEnv(): Record<string, string> {
  return {
    KASHF_NETWORK: "mainnet",
    MIRROR_MAX_RPS: "20",
    MIRROR_REQUEST_BUDGET: "400",
    LINEAGE_HOPS: "3",
    HUB_MIN_CREATIONS: "25",
    FUNDING_WINDOW_DAYS: "7",
    MAINNET_MIRROR_URL: "https://mirror.example",
    MAINNET_FACILITATOR_URL: "https://facilitator.example",
    MAINNET_USDC_TOKEN_ID: "0.0.8001",
    FACILITATOR_FEE_PAYERS: "0.0.7001",
    KASHF_MAINNET_ID: "0.0.5001",
    KASHF_MAINNET_KEY: FAKE_KEY,
    MAINNET_ATTEST_TOPIC_ID: "0.0.9001",
    MAINNET_LEDGER_TOPIC_ID: "0.0.9002",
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
    WEB_PUBLIC_URL: "https://kashf.example",
    API_TRUST_PROXY: "1",
    API_MAINNET_APPROVED: "false",
  };
}

describe("composeApi", () => {
  it("refuses mainnet without Farouk's approval, before any client or signer is built", async () => {
    const logs: string[] = [];
    await expect(composeApi(mainnetEnv(), (l) => logs.push(l))).rejects.toBeInstanceOf(
      MainnetNotApproved,
    );
    expect(logs).toEqual([]);
  });

  it("refuses to host Kashf's books on mainnet without the worker's own approval", async () => {
    const env = {
      ...mainnetEnv(),
      API_MAINNET_APPROVED: "true",
      CRON_SECRET: "s".repeat(40),
      WORKER_INTERVAL_SECONDS: "300",
      WORKER_MAINNET_APPROVED: "false",
    };
    const err = await composeApi(env, () => {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MainnetNotApproved);
    expect((err as Error).message).toContain("WORKER_MAINNET_APPROVED");
  });

  it("refuses a bad environment with the names of the problems, never their values", async () => {
    const env = { ...mainnetEnv(), WEB_PUBLIC_URL: "not a url", KASHF_MAINNET_KEY: "" };
    const err = await composeApi(env, () => {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as ConfigError).message).toContain("KASHF_MAINNET_KEY");
    expect((err as ConfigError).message).not.toContain(FAKE_KEY);
  });
});

import { describe, expect, it } from "vitest";
import { ConfigError } from "@kashf/core/config";
import { MainnetNotApproved, composeApi } from "../src/service.ts";
import { FAKE_KEY, mainnetEnv } from "./env-samples.ts";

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

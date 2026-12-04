import { describe, expect, it } from "vitest";
import { ConfigError } from "@kashf/core/config";
import { loadWorkerEnv } from "../src/env.ts";

describe("loadWorkerEnv", () => {
  it("reads the interval and the mainnet approval", () => {
    expect(
      loadWorkerEnv({ WORKER_INTERVAL_SECONDS: "300", WORKER_MAINNET_APPROVED: "false" }),
    ).toEqual({ intervalSeconds: 300, mainnetApproved: false });
    expect(
      loadWorkerEnv({ WORKER_INTERVAL_SECONDS: "60", WORKER_MAINNET_APPROVED: "true" })
        .mainnetApproved,
    ).toBe(true);
  });

  it("lists every problem by name, never the value", () => {
    try {
      loadWorkerEnv({ WORKER_INTERVAL_SECONDS: "5", WORKER_MAINNET_APPROVED: "secret-ish" });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const problems = (err as ConfigError).problems;
      expect(problems).toEqual([
        "WORKER_INTERVAL_SECONDS: must be at least 60",
        "WORKER_MAINNET_APPROVED: must be true or false",
      ]);
      expect(problems.join(" ")).not.toContain("secret-ish");
    }
  });

  it("names a missing variable", () => {
    expect(() => loadWorkerEnv({ WORKER_MAINNET_APPROVED: "false" })).toThrow(
      /WORKER_INTERVAL_SECONDS is missing/,
    );
  });
});

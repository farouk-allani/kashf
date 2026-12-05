import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorBody } from "@kashf/core";
import { ConfigError } from "@kashf/core/config";
import { createApp } from "../src/app.ts";
import { loadApiEnv } from "../src/env.ts";
import { serve } from "./serve.ts";

describe("createApp", () => {
  let s: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => {
    s = await serve(createApp({ trustProxy: 0, rateLimitPerHour: 100, log: () => {} }));
  });
  afterAll(() => s.close());

  it("answers an unknown route with a JSON 404", async () => {
    const r = await fetch(`${s.url}/nope`);
    expect(r.status).toBe(404);
    expect(ErrorBody.parse(await r.json()).error).toBe("not_found");
    expect(r.headers.get("x-powered-by")).toBeNull();
  });

  it("refuses a body that is not JSON with a 400", async () => {
    const r = await fetch(`${s.url}/v1/statement`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    expect(r.status).toBe(400);
    expect(ErrorBody.parse(await r.json())).toEqual({
      error: "bad_request",
      message: "The body is not valid JSON.",
    });
  });
});

describe("GET /.well-known/market-challenge (h402, T2.15)", () => {
  const CHALLENGE = `h402-${"0f".repeat(16)}`;
  let s: Awaited<ReturnType<typeof serve>>;
  let off: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => {
    s = await serve(
      createApp({
        trustProxy: 0,
        rateLimitPerHour: 100,
        marketChallenge: CHALLENGE,
        log: () => {},
      }),
    );
    off = await serve(createApp({ trustProxy: 0, rateLimitPerHour: 100, log: () => {} }));
  });
  afterAll(async () => {
    await s.close();
    await off.close();
  });

  it("serves the challenge on its own line, as plain text, never cached", async () => {
    const r = await fetch(`${s.url}/.well-known/market-challenge`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const lines = (await r.text()).split("\n").map((l) => l.trim());
    expect(lines).toContain(CHALLENGE);
  });

  it("is a 404 when MARKET_CHALLENGE is not set", async () => {
    const r = await fetch(`${off.url}/.well-known/market-challenge`);
    expect(r.status).toBe(404);
  });
});

describe("loadApiEnv: MARKET_CHALLENGE (optional, T2.15)", () => {
  const base = {
    WEB_PUBLIC_URL: "https://kashf.example",
    API_TRUST_PROXY: "1",
    API_MAINNET_APPROVED: "false",
  };
  it("reads one token, and is off when absent or empty", () => {
    const challenge = `h402-${"ab".repeat(16)}`;
    expect(loadApiEnv({ ...base, MARKET_CHALLENGE: challenge }).marketChallenge).toBe(challenge);
    expect(loadApiEnv(base).marketChallenge).toBeUndefined();
    expect(loadApiEnv({ ...base, MARKET_CHALLENGE: "" }).marketChallenge).toBeUndefined();
  });
  it("refuses a value with spaces or line breaks, by name only", () => {
    expect(() => loadApiEnv({ ...base, MARKET_CHALLENGE: "two words" })).toThrow(
      "MARKET_CHALLENGE: must be one token (letters, digits, - and _)",
    );
  });
});

describe("GET / and GET /healthz", () => {
  let s: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => {
    const about = {
      network: "testnet" as const,
      webUrl: "https://kashf.example",
      facilitatorUrl: "https://facilitator.example/x402",
    };
    s = await serve(createApp({ trustProxy: 0, rateLimitPerHour: 100, about, log: () => {} }));
  });
  afterAll(() => s.close());

  it("says what this Kashf is, its network, its page and its routes", async () => {
    const r = await fetch(`${s.url}/`);
    expect(r.status).toBe(200);
    const body = (await r.json()) as {
      name: string;
      network: string;
      page: string;
      routes: { route: string; paid: boolean }[];
    };
    expect(body.name).toBe("Kashf");
    expect(body.network).toBe("testnet");
    expect(body.page).toBe("https://kashf.example");
    expect((body as unknown as { pay: string }).pay).toBe(
      "testnet USDC on Hedera testnet, over x402, settled by facilitator.example",
    );
    expect(body.routes.filter((x) => x.paid).map((x) => x.route)).toEqual(["POST /v1/statement"]);
    expect(body.routes[0]?.route).toContain("network=testnet");
  });

  it("answers the host's health check with the network only", async () => {
    const r = await fetch(`${s.url}/healthz`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, network: "testnet" });
  });
});

describe("loadApiEnv: hosting Kashf's own books (optional)", () => {
  const base = {
    WEB_PUBLIC_URL: "https://kashf.example",
    API_TRUST_PROXY: "1",
    API_MAINNET_APPROVED: "false",
  };
  it("is off when the names are absent or empty", () => {
    expect(loadApiEnv(base)).toMatchObject({ runBooks: false, cronSecret: undefined });
    expect(loadApiEnv({ ...base, API_RUN_BOOKS: "", CRON_SECRET: "" })).toMatchObject({
      runBooks: false,
      cronSecret: undefined,
    });
  });
  it("lets a host's PORT win over API_PORT", () => {
    expect(loadApiEnv(base).port).toBeUndefined();
    expect(loadApiEnv({ ...base, PORT: "10000" }).port).toBe(10000);
    expect(() => loadApiEnv({ ...base, PORT: "ten" })).toThrow("PORT: must be a whole number");
  });
  it("reads API_RUN_BOOKS and a long CRON_SECRET, and refuses a short one by name only", () => {
    const secret = "s".repeat(40);
    expect(loadApiEnv({ ...base, API_RUN_BOOKS: "true", CRON_SECRET: secret })).toMatchObject({
      runBooks: true,
      cronSecret: secret,
    });
    let err: ConfigError | undefined;
    try {
      loadApiEnv({ ...base, CRON_SECRET: "short-secret" });
    } catch (e) {
      err = e as ConfigError;
    }
    expect(err?.problems).toEqual(["CRON_SECRET: must be at least 32 characters"]);
    expect(err?.message).not.toContain("short-secret");
  });
});

describe("loadApiEnv: the marketplace example input (optional, T2.15)", () => {
  const base = {
    WEB_PUBLIC_URL: "https://kashf.example",
    API_TRUST_PROXY: "1",
    API_MAINNET_APPROVED: "false",
  };
  const example = {
    H402_TEST_BUYER: "0.0.6400",
    H402_EXAMPLE_FROM: "2026-12-04T00:00:00Z",
    H402_EXAMPLE_TO: "2026-12-05T00:00:00Z",
  };
  it("reads the test buyer and its fixed period", () => {
    expect(loadApiEnv({ ...base, ...example }).marketExample).toEqual({
      account: "0.0.6400",
      from: "2026-12-04T00:00:00Z",
      to: "2026-12-05T00:00:00Z",
    });
  });
  it("is off when the names are absent or empty", () => {
    expect(loadApiEnv(base).marketExample).toBeUndefined();
    const empty = { H402_TEST_BUYER: "", H402_EXAMPLE_FROM: "", H402_EXAMPLE_TO: "" };
    expect(loadApiEnv({ ...base, ...empty }).marketExample).toBeUndefined();
  });
  it("needs all three, a real account and a period in order", () => {
    const problems = (env: Record<string, string>) => {
      try {
        loadApiEnv({ ...base, ...env });
      } catch (e) {
        return (e as ConfigError).problems;
      }
      return [];
    };
    expect(problems({ H402_TEST_BUYER: "0.0.6400" })).toEqual([
      "H402_EXAMPLE_FROM, H402_EXAMPLE_TO: set all three H402_* names, or none",
    ]);
    expect(problems({ ...example, H402_TEST_BUYER: "buyer" })).toEqual([
      "H402_TEST_BUYER: expected shard.realm.num",
    ]);
    expect(problems({ ...example, H402_EXAMPLE_TO: "2026-12-03T00:00:00Z" })).toEqual([
      "H402_EXAMPLE_TO: must be after H402_EXAMPLE_FROM",
    ]);
  });
});

describe("loadApiEnv", () => {
  it("reads the page URL, the proxy count and the mainnet approval", () => {
    const env = { WEB_PUBLIC_URL: "https://kashf.example/", API_TRUST_PROXY: "1" };
    expect(loadApiEnv({ ...env, API_MAINNET_APPROVED: "false" })).toEqual({
      webPublicUrl: "https://kashf.example",
      trustProxy: 1,
      mainnetApproved: false,
      runBooks: false,
      cronSecret: undefined,
      port: undefined,
      marketExample: undefined,
    });
    expect(loadApiEnv({ ...env, API_MAINNET_APPROVED: "true" }).mainnetApproved).toBe(true);
  });

  it("lists every problem by name, never the value", () => {
    try {
      loadApiEnv({
        WEB_PUBLIC_URL: "not a url secret-ish",
        API_TRUST_PROXY: undefined,
        API_MAINNET_APPROVED: "yes",
      });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const problems = (err as ConfigError).problems;
      expect(problems).toEqual([
        "WEB_PUBLIC_URL: must be an http(s) URL",
        "API_TRUST_PROXY is missing (see .env.example)",
        "API_MAINNET_APPROVED: must be true or false",
      ]);
      expect(problems.join(" ")).not.toContain("secret-ish");
    }
  });
});

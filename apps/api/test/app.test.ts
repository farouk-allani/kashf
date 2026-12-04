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

describe("loadApiEnv", () => {
  it("reads the page URL and the proxy count", () => {
    expect(loadApiEnv({ WEB_PUBLIC_URL: "https://kashf.example/", API_TRUST_PROXY: "1" })).toEqual({
      webPublicUrl: "https://kashf.example",
      trustProxy: 1,
    });
  });

  it("lists every problem by name, never the value", () => {
    try {
      loadApiEnv({ WEB_PUBLIC_URL: "not a url secret-ish", API_TRUST_PROXY: undefined });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const problems = (err as ConfigError).problems;
      expect(problems).toEqual([
        "WEB_PUBLIC_URL: must be an http(s) URL",
        "API_TRUST_PROXY is missing (see .env.example)",
      ]);
      expect(problems.join(" ")).not.toContain("secret-ish");
    }
  });
});

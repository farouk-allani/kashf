import { describe, expect, it } from "vitest";
import { ErrorBody } from "@kashf/core";
import { createApp } from "../src/app.ts";
import { RateLimiter } from "../src/rate-limit.ts";
import { serve } from "./serve.ts";

describe("RateLimiter", () => {
  it("allows the limit per hour per address, then gives the wait", () => {
    let now = 1_000_000;
    const l = new RateLimiter(2, () => now);
    expect(l.take("a").ok).toBe(true);
    expect(l.take("a").ok).toBe(true);
    expect(l.take("b").ok).toBe(true);
    now += 600_000;
    expect(l.take("a")).toEqual({ ok: false, retryAfterSeconds: 3000 });
    now += 3_000_000;
    expect(l.take("a").ok).toBe(true);
  });

  it("refuses a limit under 1", () => {
    expect(() => new RateLimiter(0)).toThrow();
  });
});

describe("rate limit on the API", () => {
  it("answers 429 with Retry-After once an address is over its limit", async () => {
    const s = await serve(createApp({ trustProxy: 0, rateLimitPerHour: 2, log: () => {} }));
    try {
      expect((await fetch(`${s.url}/v1/quote`)).status).not.toBe(429);
      expect((await fetch(`${s.url}/v1/quote`)).status).not.toBe(429);
      const r = await fetch(`${s.url}/v1/quote`);
      expect(r.status).toBe(429);
      expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(3500);
      expect(ErrorBody.parse(await r.json()).error).toBe("rate_limited");
      // Routes outside /v1 are not counted.
      expect((await fetch(`${s.url}/other`)).status).toBe(404);
    } finally {
      await s.close();
    }
  });

  it("uses the forwarded address when one proxy is trusted", async () => {
    const s = await serve(createApp({ trustProxy: 1, rateLimitPerHour: 1, log: () => {} }));
    try {
      const as = (ip: string) => fetch(`${s.url}/v1/quote`, { headers: { "x-forwarded-for": ip } });
      expect((await as("192.0.2.1")).status).not.toBe(429);
      expect((await as("192.0.2.2")).status).not.toBe(429);
      expect((await as("192.0.2.1")).status).toBe(429);
    } finally {
      await s.close();
    }
  });
});

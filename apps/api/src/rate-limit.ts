// Per-IP rate limit (RATE_LIMIT_PER_IP_PER_HOUR): a fixed one-hour window per address, in memory.
// Every /v1 request counts, including the unpaid first call of an x402 exchange. A refused request
// never reaches the payment step, so it is never charged.
import type { RequestHandler } from "express";
import { sendError } from "./http.ts";

const HOUR_MS = 3_600_000;

export class RateLimiter {
  readonly #limit: number;
  readonly #now: () => number;
  readonly #windows = new Map<string, { start: number; count: number }>();

  constructor(limitPerHour: number, now: () => number = () => Date.now()) {
    if (!(limitPerHour >= 1)) throw new Error("the rate limit must be at least 1 per hour");
    this.#limit = limitPerHour;
    this.#now = now;
  }

  /** Counts one request; returns the seconds to wait when the address is over its limit. */
  take(ip: string): { ok: true } | { ok: false; retryAfterSeconds: number } {
    const now = this.#now();
    if (this.#windows.size > 10_000) this.#sweep(now);
    let w = this.#windows.get(ip);
    if (!w || now - w.start >= HOUR_MS) {
      w = { start: now, count: 0 };
      this.#windows.set(ip, w);
    }
    if (w.count >= this.#limit) {
      return { ok: false, retryAfterSeconds: Math.ceil((w.start + HOUR_MS - now) / 1000) };
    }
    w.count++;
    return { ok: true };
  }

  #sweep(now: number): void {
    for (const [ip, w] of this.#windows) if (now - w.start >= HOUR_MS) this.#windows.delete(ip);
  }
}

export function rateLimit(limiter: RateLimiter): RequestHandler {
  return (req, res, next) => {
    const r = limiter.take(req.ip ?? "unknown");
    if (r.ok) return next();
    res.setHeader("Retry-After", String(r.retryAfterSeconds));
    sendError(
      res,
      429,
      "rate_limited",
      `Too many requests from this address. Try again in ${r.retryAfterSeconds} seconds.`,
    );
  };
}

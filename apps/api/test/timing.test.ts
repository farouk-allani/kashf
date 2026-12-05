import { describe, expect, it } from "vitest";
import { mirrorTimer } from "../src/timing.ts";

describe("mirrorTimer", () => {
  it("describes the time and the mirror reads since it started", () => {
    const c = { requests: 10, retries: 1, hits: 4 };
    let t = 1_000;
    const done = mirrorTimer(c, () => t);
    c.requests = 185;
    c.retries = 9;
    c.hits = 30;
    t = 64_000;
    expect(done()).toBe("63000 ms, 175 mirror requests (8 retries, 26 cache hits)");
  });
});

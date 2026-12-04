// The built page, checked as shipped: a key planted in the build environment never reaches the
// bundle (only public-env.ts names do), and no banned word (ADR-004) appears in it.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findBannedWords } from "../../../test/helpers/guards.ts";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const PLANTED = "f00dfeed".repeat(8);
const PLANTED_NAMES = ["KASHF_MAINNET_KEY", "KASHF_TESTNET_KEY", "HOL_API_KEY", "VITE_LEAK"];
let out = "";
let text = "";

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "kashf-web-"));
  const saved = [...PLANTED_NAMES, "LINEAGE_HOPS"].map((n) => [n, process.env[n]] as const);
  for (const n of PLANTED_NAMES) process.env[n] = PLANTED;
  process.env.LINEAGE_HOPS = "3";
  try {
    await build({
      root: WEB,
      configFile: join(WEB, "vite.config.ts"),
      logLevel: "silent",
      build: { outDir: out, emptyOutDir: true, sourcemap: false },
    });
  } finally {
    for (const [n, v] of saved) {
      if (v === undefined) delete process.env[n];
      else process.env[n] = v;
    }
  }
  const files = readdirSync(join(out, "assets"))
    .filter((f) => /\.(js|css)$/.test(f))
    .map((f) => join(out, "assets", f));
  text = [join(out, "index.html"), ...files].map((f) => readFileSync(f, "utf8")).join("\n");
}, 120_000);

afterAll(() => {
  if (out) rmSync(out, { recursive: true, force: true });
});

describe("the built page", () => {
  it("carries no key from the build environment", () => {
    expect(text.length).toBeGreaterThan(10_000);
    expect(text.includes(PLANTED)).toBe(false);
  });

  it("does carry the public settings (the guard above is not vacuous)", () => {
    expect(text).toMatch(/LINEAGE_HOPS/);
  });

  it("contains no banned word", () => {
    expect(findBannedWords(text).map((h) => h.value)).toEqual([]);
  });
});

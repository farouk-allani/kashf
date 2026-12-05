// The built page, checked as shipped: a key planted in the build environment never reaches the
// bundle (only public-env.ts names do), no banned word (ADR-004) appears in it, and no Hedera account
// ID ships in it unless the public settings name it (ADR-005: no third-party ID on the page).
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { build, loadEnv } from "vite";
import { pickPublicEnv } from "../public-env.ts";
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

  it("ships no account ID the public settings do not name", () => {
    const root = fileURLToPath(new URL("../../..", import.meta.url));
    const example = join(root, ".env.example");
    const env = {
      ...parseEnv(readFileSync(example, "utf8")),
      ...loadEnv("production", root, ""),
      ...process.env,
    };
    const ids = (t: string) => new Set(t.match(/\b\d+\.\d+\.\d+\b/g) ?? []);
    const allowed = ids(Object.values(pickPublicEnv(env)).join(" "));
    // Version strings (x.y.z) are not account IDs: only the 0.0.x form is.
    const shipped = [...ids(text)].filter((x) => x.startsWith("0.0.") && x.length > 6);
    expect(shipped.length).toBeGreaterThan(0);
    expect(shipped.filter((x) => !allowed.has(x))).toEqual([]);
  });
});

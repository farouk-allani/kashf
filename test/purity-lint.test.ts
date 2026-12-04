import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint, type Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const PURITY_RULES = new Set([
  "no-restricted-imports",
  "no-restricted-globals",
  "no-restricted-properties",
  "no-restricted-syntax",
  "no-eval",
  "no-new-func",
]);

// The repo's real eslint.config.js. Type-aware rules are switched off because the probe files
// below exist only in memory; the purity rules need no type information.
const eslint = new ESLint({
  cwd: ROOT,
  overrideConfig: tseslint.configs.disableTypeChecked as Linter.Config,
});

async function purityViolations(file: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(ROOT, file) });
  if (!result) throw new Error("ESLint returned no result");
  const fatal = result.messages.find((m) => m.fatal);
  if (fatal) throw new Error(`probe did not parse: ${fatal.message}`);
  return result.messages.flatMap((m) => (m.ruleId && PURITY_RULES.has(m.ruleId) ? [m.ruleId] : []));
}

const FORBIDDEN: [string, string, string][] = [
  ["Date.now()", "export const t = Date.now();\n", "no-restricted-globals"],
  ["new Date()", "export const d = new Date(0);\n", "no-restricted-globals"],
  ["Math.random()", "export const r = Math.random();\n", "no-restricted-properties"],
  [
    "a node: built-in",
    'import { readFileSync } from "node:fs";\nexport const f = readFileSync;\n',
    "no-restricted-imports",
  ],
  ["a bare built-in", 'import fs from "fs";\nexport { fs };\n', "no-restricted-imports"],
  [
    "the Hedera SDK",
    'import { Client } from "@hiero-ledger/sdk";\nexport { Client };\n',
    "no-restricted-imports",
  ],
  [
    "Kashf's mirror client",
    'import * as mirror from "@kashf/mirror";\nexport { mirror };\n',
    "no-restricted-imports",
  ],
  ["fetch", 'export const p = fetch("https://example.invalid");\n', "no-restricted-globals"],
  ["process.env", "export const e = process.env.X;\n", "no-restricted-globals"],
  ["globalThis", "export const g = globalThis.Date;\n", "no-restricted-globals"],
  ["crypto randomness", "export const u = crypto.randomUUID();\n", "no-restricted-globals"],
  ["console output", 'console.log("x");\n', "no-restricted-globals"],
  ["timers", "setTimeout(() => undefined, 1);\n", "no-restricted-globals"],
  ["a dynamic import", 'export const m = import("node:fs");\n', "no-restricted-syntax"],
  ["eval", 'export const v: unknown = eval("1");\n', "no-eval"],
];

describe("purity lint rule", () => {
  for (const pkg of ["books", "policy", "core"]) {
    describe(`refuses in packages/${pkg}/src`, () => {
      it.each(FORBIDDEN)("%s", async (_label, code, rule) => {
        expect(await purityViolations(`packages/${pkg}/src/probe.ts`, code)).toContain(rule);
      });
    });
  }

  it("allows pure imports and arithmetic in packages/books/src", async () => {
    const code = [
      'import { z } from "zod";',
      'import { sha256 } from "@noble/hashes/sha2";',
      'import * as core from "@kashf/core";',
      'import { helper } from "./helper";',
      "export const all = [z, sha256, core, helper, Math.max(1, 2), JSON.stringify({})];",
      "",
    ].join("\n");
    expect(await purityViolations("packages/books/src/probe.ts", code)).toEqual([]);
  });

  it("does not apply to packages that do I/O", async () => {
    const code =
      'import { readFileSync } from "node:fs";\nexport const x = [readFileSync, Date.now()];\n';
    expect(await purityViolations("packages/mirror/src/probe.ts", code)).toEqual([]);
  });

  it("does not apply to @kashf/core's env loader (the config subpath)", async () => {
    const code = "export const e = process.env.X;\n";
    expect(await purityViolations("packages/core/src/config.ts", code)).toEqual([]);
  });

  it("does not apply to the books tests (fixtures are read from disk)", async () => {
    const code = 'import { readFileSync } from "node:fs";\nexport const x = readFileSync;\n';
    expect(await purityViolations("packages/books/test/probe.test.ts", code)).toEqual([]);
  });
});

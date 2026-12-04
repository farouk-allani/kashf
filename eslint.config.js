// @ts-check
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import globals from "globals";
import tseslint from "typescript-eslint";

/**
 * Pure packages: the same facts must give the same statement (and hash) in the API, the CLI and
 * the browser. No network, files, clock, randomness, environment or logging. Tests are exempt.
 */
const PURE_SOURCES = [
  "packages/books/src/**/*.ts",
  "packages/policy/src/**/*.ts",
  // @kashf/core's main entry is imported by books and the browser; only its env loader may do I/O.
  "packages/core/src/**/*.ts",
];

/** The one impure file under a pure path: the env loader, on the "@kashf/core/config" subpath. */
const PURE_EXCEPTIONS = ["packages/core/src/config.ts"];

/** What pure code may import. Anything else (every Node built-in, SDK or HTTP client) is refused. */
const PURE_IMPORT_ALLOWLIST = [
  "\\.{1,2}/",
  "@kashf/core(?:/|$)",
  "zod(?:/|$)",
  "@noble/hashes(?:/|$)",
];

const PURE_MESSAGE =
  "packages/books, packages/policy and @kashf/core's main entry are pure: pass facts in, never fetch them.";

const IMPURE_GLOBALS = [
  "Date",
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "process",
  "require",
  "Buffer",
  "crypto",
  "performance",
  "console",
  "setTimeout",
  "setInterval",
  "setImmediate",
  "globalThis",
  "global",
  "window",
  "self",
  "document",
  "navigator",
  "localStorage",
  "sessionStorage",
  "indexedDB",
];

/** @type {import("eslint").Linter.RulesRecord} */
const pureRules = {
  "no-restricted-imports": [
    "error",
    {
      patterns: [
        {
          regex: `^(?!(?:${PURE_IMPORT_ALLOWLIST.join("|")}))`,
          message: `${PURE_MESSAGE} Allowed imports: relative files, @kashf/core, zod, @noble/hashes.`,
        },
      ],
    },
  ],
  "no-restricted-globals": [
    "error",
    ...IMPURE_GLOBALS.map((name) => ({ name, message: `${name}: ${PURE_MESSAGE}` })),
  ],
  "no-restricted-properties": [
    "error",
    { object: "Math", property: "random", message: `Math.random: ${PURE_MESSAGE}` },
  ],
  "no-restricted-syntax": [
    "error",
    { selector: "ImportExpression", message: `Dynamic import: ${PURE_MESSAGE}` },
  ],
  "no-eval": "error",
  "no-new-func": "error",
};

export default tseslint.config(
  {
    // Local-only planning files and generated output are never linted.
    ignores: ["**/node_modules/", "**/dist/", "**/coverage/", "logs/", "docs/", ".claude/"],
  },
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      eqeqeq: ["error", "always"],
      "no-var": "error",
      "prefer-const": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
    },
  },
  { files: PURE_SOURCES, ignores: PURE_EXCEPTIONS, rules: pureRules },
  // The page runs in the browser.
  { files: ["apps/web/src/**/*.{ts,tsx}"], languageOptions: { globals: { ...globals.browser } } },
  prettier,
);

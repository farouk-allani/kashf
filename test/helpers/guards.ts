import { execFileSync } from "node:child_process";

/**
 * ADR-004: Kashf speaks accounting. These words never appear in the UI, the API, HCS messages,
 * the README or the video. Kashf puts payments in columns; it accuses no one.
 */
const BANNED_WORDS =
  /\b(trust ?scores?|reputations?|reputational|ratings?|credit ?scores?|fraud\w*|fakes?|faked|faking|cheat\w*|guilty|wash ?trad\w*)\b/gi;

/** Hedera entity IDs (0.0.N), EVM addresses and ENS names belong in config, never in code. */
const HARD_CODED_IDS: [kind: string, pattern: RegExp][] = [
  ["Hedera entity ID", /(?<![\d.])0\.0\.\d+(?!\d|\.\d)/g],
  ["EVM address", /\b0x[0-9a-fA-F]{40}\b/g],
  ["ENS name", /\b[a-z0-9-]+\.eth\b/gi],
];

export type Hit = { line: number; kind: string; value: string };

/** Splits camelCase and snake_case so `isFake` and `TRUST_SCORE` read as words. */
function asWords(line: string): string {
  return line.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ");
}

export function findBannedWords(text: string): Hit[] {
  return text.split("\n").flatMap((line, i) =>
    [...asWords(line).matchAll(BANNED_WORDS)].map((m) => ({
      line: i + 1,
      kind: "banned word",
      value: m[0],
    })),
  );
}

export function findHardCodedIds(text: string): Hit[] {
  return text
    .split("\n")
    .flatMap((line, i) =>
      HARD_CODED_IDS.flatMap(([kind, pattern]) =>
        [...line.matchAll(pattern)].map((m) => ({ line: i + 1, kind, value: m[0] })),
      ),
    );
}

/** Files git would commit: tracked plus new, minus ignored and local-only (.git/info/exclude). */
export function repoFiles(root: string): string[] {
  return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean);
}

/** Product surfaces where ADR-004's words are banned: code, the page, integrations, public docs. */
export const WORD_SCOPE = [
  /^(packages|apps)\/[^/]+\/(src|public)\//,
  /^apps\/web\/index\.html$/,
  /^integrations\//,
  /^README\.md$/,
  /^docs\/FEEDBACK_(HEDERA|ENS)\.md$/,
];

/** Code where IDs must come from config. Docs and fixtures may show them; code may not. */
export const ID_SCOPE = [
  /^(packages|apps)\/[^/]+\/src\/.*\.(ts|tsx|js|mjs|cjs|html)$/,
  /^apps\/web\/index\.html$/,
  /^integrations\/.*\.(ts|tsx|js|mjs|cjs)$/,
];

/**
 * Config modules allowed to hold IDs. Empty on purpose: IDs come from the environment
 * (.env.example documents them). Add a path here only with a reason in the commit message.
 */
export const ID_CONFIG_FILES: string[] = [];

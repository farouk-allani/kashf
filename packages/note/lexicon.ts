// ADR-004: Kashf speaks accounting. These words never appear in the UI, the API, HCS messages, the
// README, the video or a note. The one list, read by the repo's word test (test/guards.test.ts) and
// by the note guard at run time. It lives outside src/ because src/ is where the test bans them.

export const BANNED_WORDS =
  /\b(trust ?scores?|reputations?|reputational|ratings?|credit ?scores?|fraud\w*|fakes?|faked|faking|cheat\w*|guilty|wash ?trad\w*)\b/gi;

/** Splits camelCase and snake_case so `isFake` and `TRUST_SCORE` read as words. */
export function asWords(line: string): string {
  return line.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ");
}

/** Every banned word in `text`, with its line number (1-based). */
export function bannedWordsIn(text: string): { line: number; value: string }[] {
  return text
    .split("\n")
    .flatMap((line, i) =>
      [...asWords(line).matchAll(BANNED_WORDS)].map((m) => ({ line: i + 1, value: m[0] })),
    );
}

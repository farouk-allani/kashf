// The note guard (ADR-014): a bought note is used only if every number in it appears in the facts it
// was written from (which come from the statement), it is at most 80 words, it names no account,
// and it uses none of ADR-004's words. Anything else falls back to the template. Pure.
import { bannedWordsIn } from "../lexicon.ts";

export const MAX_NOTE_WORDS = 80;

/** A number as written ("1,000", "0.10", "03") in one canonical form ("1000", "0.1", "3"). */
function canonical(raw: string): string {
  const plain = raw.replace(/,(?=\d{3}(\D|$))/g, "");
  if (!/^\d+(\.\d+)?$/.test(plain)) return plain;
  const [int = "0", frac = ""] = plain.split(".");
  const i = int.replace(/^0+(?=\d)/, "");
  const f = frac.replace(/0+$/, "");
  return f ? `${i}.${f}` : i;
}

/**
 * Every number in `text`, canonical. A run like an account ID or "2026-12-03" is split where a reader
 * would split it, except that a dotted run of three parts is kept whole: it reads as an account ID.
 */
export function numbersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const raw = m[0];
    if (/^\d+\.\d+\.\d+/.test(raw)) out.push(raw);
    else out.push(canonical(raw));
  }
  return out;
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export type GuardResult = { ok: true; note: string } | { ok: false; reason: string };

/** Checks a bought note against the facts it was written from. */
export function guardNote(text: string, facts: string): GuardResult {
  const note = text.replace(/\s+/g, " ").trim();
  if (!note) return { ok: false, reason: "empty note" };
  const words = wordCount(note);
  if (words > MAX_NOTE_WORDS)
    return { ok: false, reason: `${words} words (max ${MAX_NOTE_WORDS})` };
  const banned = bannedWordsIn(note);
  if (banned.length) return { ok: false, reason: `ADR-004 word "${banned[0]?.value}"` };
  if (/\b0x[0-9a-fA-F]{6,}/.test(note) || /\b\d+\.\d+\.\d+\b/.test(note)) {
    return { ok: false, reason: "names an account" };
  }
  const allowed = new Set(numbersIn(facts));
  const invented = numbersIn(note).filter((n) => !allowed.has(n));
  if (invented.length) return { ok: false, reason: `number not in the statement: ${invented[0]}` };
  return { ok: true, note };
}

// One note per paid statement (ADR-014): bought from the supplier when a buyer is set, checked by
// the guard, and the template otherwise. Never throws, never touches the statement or its hash.
import type { Statement } from "@kashf/core";
import type { NoteBuyer, Purchase } from "./buyer.ts";
import { guardNote } from "./guard.ts";
import { noteMessages, statementFacts } from "./prompt.ts";

export type NoteResult = {
  note: string;
  source: "inference" | "template";
  /** Why the template was used. */
  reason?: string;
  /** The x402 purchase, when one was paid (even if its note was then refused by the guard). */
  purchase?: Purchase;
};

export const NOTE_TIMEOUT_MS = 20_000;

export async function writeNote(
  s: Statement,
  o: {
    usdcTokenId: string;
    /** The template note for this statement: the fallback, always available. */
    template: string;
    buyer?: NoteBuyer;
    timeoutMs?: number;
  },
): Promise<NoteResult> {
  const fallback = (reason: string, purchase?: Purchase): NoteResult => ({
    note: o.template,
    source: "template",
    reason,
    ...(purchase ? { purchase } : {}),
  });
  if (!o.buyer) return fallback("no supplier configured");
  const facts = statementFacts(s, o.usdcTokenId);
  try {
    const bought = await o.buyer(
      noteMessages(facts),
      AbortSignal.timeout(o.timeoutMs ?? NOTE_TIMEOUT_MS),
    );
    const g = guardNote(bought.text, facts);
    if (!g.ok) return fallback(`guard: ${g.reason}`, bought.purchase);
    return { note: g.note, source: "inference", purchase: bought.purchase };
  } catch (err) {
    const purchase = (err as { purchase?: Purchase }).purchase;
    return fallback((err as Error).message || "note purchase failed", purchase);
  }
}

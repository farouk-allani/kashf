// The examiner's note on a statement (ADR-014): inference bought over x402 from the ADR-008 supplier
// inside the ADR-007 envelope, a number guard, and the template as fallback. Never part of the hash.
export { Refused, x402NoteBuyer, type Bought, type NoteBuyer, type Purchase } from "./buyer.ts";
export {
  offerRefusal,
  pickOffer,
  type Envelope,
  type EnvelopeFacts,
  type Offer,
} from "./envelope.ts";
export { guardNote, MAX_NOTE_WORDS, numbersIn } from "./guard.ts";
export { NOTE_TIMEOUT_MS, writeNote, type NoteResult } from "./note.ts";
export { noteMessages, statementFacts, SYSTEM_PROMPT, type ChatMessage } from "./prompt.ts";
export { paidToSuppliers, SpendReader, utcDayStart } from "./spend.ts";
export { CustomerLedger, payersIn, supplierRefusal, type SupplierRefusal } from "./supplier.ts";

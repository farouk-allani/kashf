// Labels for printing: on mainnet every third-party account becomes `acct-N` (stable within a
// run), so spike output can be quoted in PROGRESS without exposing anyone (ADR-005).
// System accounts and the configured facilitator fee payers are public config and stay as is.
import { isSystem } from "./facts.ts";

export class Labels {
  private readonly map = new Map<string, string>();
  private readonly named = new Map<string, string>();
  private readonly anonymize: boolean;
  private readonly keep: Set<string>;

  constructor(anonymize: boolean, keep: string[] = []) {
    this.anonymize = anonymize;
    this.keep = new Set(keep);
  }

  /** Gives an account a readable name (e.g. Farouk's own wallet) instead of a number. */
  name(id: string, label: string): void {
    this.named.set(id, label);
  }

  of(id: string | null | undefined): string {
    if (!id) return "none";
    const named = this.named.get(id);
    if (named) return this.anonymize ? named : `${named}(${id})`;
    if (!this.anonymize || isSystem(id) || this.keep.has(id)) return id;
    let label = this.map.get(id);
    if (!label) {
      label = `acct-${this.map.size + 1}`;
      this.map.set(id, label);
    }
    return label;
  }
}

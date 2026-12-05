// ADR-005: the page shows no third-party account IDs. In a statement it displays, only the subject
// and Kashf are named; everyone else gets a role ("creator", "x402 facilitator") or a stable letter
// ("Counterparty A"). Each line keeps its HashScan transaction link: the public record stays one click
// away, but the page itself never lists another team's account.
import { facilitatorAccounts, type Statement } from "@kashf/core";

const ID = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

export type Parties = {
  /** The label for an account ID that appears in the statement or its evidence. */
  label: (account: string) => string;
  /** Labels every account ID in an evidence path; other words pass through. */
  path: (path: readonly string[]) => string[];
};

function letters(n: number): string {
  let s = "";
  for (let i = n; i >= 0; i = Math.floor(i / 26) - 1) s = String.fromCharCode(65 + (i % 26)) + s;
  return s;
}

export function partiesOf(
  s: Statement,
  o: { kashfAccount: string; facilitators: readonly string[] },
): Parties {
  const named = new Map<string, string>();
  named.set(s.subject, s.subject === o.kashfAccount ? "Kashf" : "this account");
  if (s.subject !== o.kashfAccount) named.set(o.kashfAccount, "Kashf");
  for (const p of s.perimeter) if (!named.has(p.account)) named.set(p.account, "declared account");
  for (const f of facilitatorAccounts(o.facilitators)) named.set(f, "x402 facilitator");
  for (const line of s.lines) {
    const cp = line.counterparty;
    if (!cp || named.has(cp)) continue;
    if (line.column === "owner") named.set(cp, "creator");
    if (line.column === "internal") named.set(cp, "declared account");
  }
  let next = 0;
  const label = (account: string): string => {
    let l = named.get(account);
    if (!l) {
      l = `Counterparty ${letters(next++)}`;
      named.set(account, l);
    }
    return l;
  };
  // Letters follow the statement's order: lines first, then evidence paths.
  for (const line of s.lines) {
    if (line.counterparty) label(line.counterparty);
  }
  for (const line of s.lines) {
    for (const e of line.evidence) for (const w of e.path) if (ID.test(w)) label(w);
  }
  return { label, path: (path) => path.map((w) => (ID.test(w) ? label(w) : w)) };
}

/** Removes account IDs from free text (evidence details), using the same labels. */
export function scrubText(text: string, parties: Parties): string {
  return text.replace(/\b(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\b/g, (id) =>
    parties.label(id),
  );
}

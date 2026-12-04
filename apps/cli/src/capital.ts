// T1.8 / ADR-007: KASHF must be created by Farouk's wallet, and every unit it holds at launch must
// be owner capital from that wallet, within the approved caps. Pure: facts in, problems out.

export type Credit = { from: string; asset: string; amount: bigint; at: string };

export type CapitalFacts = {
  account: string;
  creator: string | null;
  owner: string;
  evmAliasMatchesKey: boolean;
  credits: Credit[];
  capHbarTinybars: bigint;
  capUsdcUnits: bigint;
  usdcTokenId: string;
};

export type CapitalCheck = {
  problems: string[];
  /** Unsolicited dust from third parties (spam bots credit new accounts): reported, not capital. */
  unsolicited: Credit[];
  hbarTinybars: bigint;
  usdcUnits: bigint;
};

/** Third-party HBAR up to this total is dust (0.001 HBAR): shown, never booked as capital. */
export const DUST_TINYBARS = 100_000n;

export function checkCapital(f: CapitalFacts): CapitalCheck {
  const problems: string[] = [];
  if (f.creator !== f.owner) {
    problems.push(`creator is ${f.creator ?? "unknown"}, not the owner wallet`);
  }
  if (!f.evmAliasMatchesKey) problems.push("EVM alias does not match KASHF's key");
  let hbarTinybars = 0n;
  let usdcUnits = 0n;
  const unsolicited: Credit[] = [];
  for (const c of f.credits) {
    if (c.from !== f.owner) {
      // Anyone can send to an account; only USDC or more than dust needs a human look.
      if (c.asset === "HBAR") unsolicited.push(c);
      else if (c.asset === f.usdcTokenId) {
        problems.push(`${c.amount} of USDC at ${c.at} is not from the owner wallet`);
      } else unsolicited.push(c);
      continue;
    }
    if (c.asset === "HBAR") hbarTinybars += c.amount;
    else if (c.asset === f.usdcTokenId) usdcUnits += c.amount;
    else problems.push(`unexpected token ${c.asset} at ${c.at}`);
  }
  if (hbarTinybars > f.capHbarTinybars) {
    problems.push(`${hbarTinybars} tinybars of HBAR above the cap of ${f.capHbarTinybars}`);
  }
  if (usdcUnits > f.capUsdcUnits) {
    problems.push(`${usdcUnits} units of USDC above the cap of ${f.capUsdcUnits}`);
  }
  const dust = unsolicited.filter((c) => c.asset === "HBAR").reduce((t, c) => t + c.amount, 0n);
  if (dust > DUST_TINYBARS) {
    problems.push(`${dust} tinybars of HBAR not from the owner wallet (more than dust)`);
  }
  return { problems, unsolicited, hbarTinybars, usdcUnits };
}

export type MirrorTx = {
  consensus_timestamp: string;
  name: string;
  result: string;
  transfers?: { account: string; amount: number }[];
  token_transfers?: { token_id: string; account: string; amount: number }[];
};

const isSystem = (id: string) => Number(id.split(".")[2]) <= 999;

/**
 * Credits into `account`: for each successful transaction that credits it, the debited
 * non-system accounts are the senders. Fee legs (system accounts) and failures are skipped; a lazy
 * creation's child record only carries the payer's fee, so it adds nothing.
 */
export function creditsFrom(account: string, txs: MirrorTx[]): Credit[] {
  const out: Credit[] = [];
  for (const tx of txs) {
    if (tx.result !== "SUCCESS") continue;
    const hbar = tx.transfers ?? [];
    const received = hbar.filter((t) => t.account === account && t.amount > 0);
    if (received.length) {
      for (const t of hbar) {
        if (t.amount < 0 && t.account !== account && !isSystem(t.account)) {
          const amount = received.reduce((s, r) => s + BigInt(r.amount), 0n);
          out.push({ from: t.account, asset: "HBAR", amount, at: tx.consensus_timestamp });
          break; // one sender per transfer in practice; the amount is what the account received
        }
      }
    }
    for (const r of (tx.token_transfers ?? []).filter(
      (t) => t.account === account && t.amount > 0,
    )) {
      const sender = (tx.token_transfers ?? []).find(
        (t) => t.token_id === r.token_id && t.amount < 0 && t.account !== account,
      );
      out.push({
        from: sender?.account ?? "unknown",
        asset: r.token_id,
        amount: BigInt(r.amount),
        at: tx.consensus_timestamp,
      });
    }
  }
  return out;
}

// ADR-007's envelope for input purchases, as pure rules: what Kashf may pay for one note. The facts
// (today's spend, balances) are read elsewhere and passed in; the supplier's ADR-003 check is
// supplierRefusal. Amounts are smallest units (USDC 6 decimals, HBAR in tinybars).

/** What the supplier's 402 asks for (one x402 `accepts` entry). */
export type Offer = { network: string; asset: string; amount: string; payTo: string };

export type Envelope = {
  /** x402 network id: hedera:mainnet or hedera:testnet. */
  network: string;
  usdcTokenId: string;
  allowlist: readonly string[];
  /** MAX_INPUT_PRICE_USDC. */
  maxPrice: string;
  /** MAX_INPUT_SPEND_USDC_PER_DAY. */
  maxPerDay: string;
  /** MIN_BALANCE_HBAR: below it Kashf winds down and buys nothing. */
  minBalanceTinybar: string;
  /** NOTE_MIN_BALANCE_USDC: a purchase may not take USDC below it (Lean: template notes). */
  noteMinBalance: string;
};

export type EnvelopeFacts = { spentToday: string; hbarTinybar: string; usdc: string };

const big = (v: string) => BigInt(v);

/** Why Kashf must not pay this offer, or undefined when the envelope allows it. */
export function offerRefusal(o: Offer, e: Envelope, f: EnvelopeFacts): string | undefined {
  if (o.network !== e.network) return `network ${o.network} is not ${e.network}`;
  if (o.asset !== e.usdcTokenId) return "Kashf pays inputs in USDC only (the caps are in USDC)";
  if (!e.allowlist.includes(o.payTo)) return "not on the supplier allowlist";
  if (!/^[0-9]+$/.test(o.amount) || big(o.amount) === 0n) return "no valid amount asked";
  if (big(o.amount) > big(e.maxPrice)) return "over MAX_INPUT_PRICE_USDC";
  if (big(f.spentToday) + big(o.amount) > big(e.maxPerDay)) {
    return "over MAX_INPUT_SPEND_USDC_PER_DAY";
  }
  if (big(f.hbarTinybar) < big(e.minBalanceTinybar)) return "HBAR balance under MIN_BALANCE_HBAR";
  if (big(f.usdc) - big(o.amount) < big(e.noteMinBalance)) {
    return "USDC balance would go under NOTE_MIN_BALANCE_USDC (Lean: template notes)";
  }
  return undefined;
}

/** The one offer Kashf would take from a 402: the first the envelope allows (USDC on our network). */
export function pickOffer(
  offers: readonly Offer[],
  e: Envelope,
  f: EnvelopeFacts,
): Offer | undefined {
  return offers.find((o) => offerRefusal(o, e, f) === undefined);
}

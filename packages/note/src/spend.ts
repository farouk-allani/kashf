// The envelope's facts, read fresh from the mirror node before each purchase: Kashf's balances and
// what it paid allowlisted suppliers today (UTC). A purchase is also reserved in this process for a
// while, so two statements paid at once cannot both slip under the daily cap before the mirror
// shows either payment (counted twice for that while: the safe side).
import type { MirrorTx } from "@kashf/books";
import type { MirrorClient } from "@kashf/mirror";
import type { EnvelopeFacts } from "./envelope.ts";

type AccountBalance = {
  balance?: {
    balance?: number | string;
    tokens?: { token_id: string; balance: number | string }[];
  };
};
type TxPage = { transactions?: MirrorTx[]; links?: { next?: string | null } };

/** USDC Kashf sent to `suppliers` in one transaction (0 if none). */
export function paidToSuppliers(
  tx: MirrorTx,
  o: { kashf: string; usdcTokenId: string; suppliers: readonly string[] },
): bigint {
  if (tx.result !== "SUCCESS") return 0n;
  const usdc = (tx.token_transfers ?? []).filter((t) => t.token_id === o.usdcTokenId);
  if (!usdc.some((t) => t.account === o.kashf && BigInt(t.amount) < 0n)) return 0n;
  return usdc
    .filter((t) => o.suppliers.includes(t.account) && BigInt(t.amount) > 0n)
    .reduce((sum, t) => sum + BigInt(t.amount), 0n);
}

/** Start of the UTC day holding `nowMs`, as a consensus timestamp. */
export function utcDayStart(nowMs: number): string {
  const d = new Date(nowMs);
  return `${Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000)}.000000000`;
}

export const RESERVE_MS = 120_000;

export class SpendReader {
  private readonly reserved: { amount: bigint; atMs: number }[] = [];
  private readonly o: {
    client: MirrorClient;
    kashf: string;
    usdcTokenId: string;
    suppliers: readonly string[];
    now?: () => number;
    maxPages?: number;
  };

  constructor(o: SpendReader["o"]) {
    this.o = o;
  }

  /** Counts a purchase now, before the mirror shows it. */
  reserve(amount: string): void {
    this.reserved.push({ amount: BigInt(amount), atMs: (this.o.now ?? Date.now)() });
  }

  async facts(): Promise<EnvelopeFacts> {
    const nowMs = (this.o.now ?? Date.now)();
    const acct = await this.o.client.fetchJson<AccountBalance>(
      `/api/v1/accounts/${this.o.kashf}?transactions=false`,
    );
    if (!acct?.balance) throw new Error("Kashf's balance could not be read");
    const usdc = acct.balance.tokens?.find((t) => t.token_id === this.o.usdcTokenId)?.balance ?? 0;
    let spent = 0n;
    let next: string | null =
      `/api/v1/transactions?account.id=${this.o.kashf}&timestamp=gte:${utcDayStart(nowMs)}` +
      `&order=asc&limit=100`;
    for (let pages = 0; next; pages++) {
      if (pages >= (this.o.maxPages ?? 20))
        throw new Error("today's spend could not be read whole");
      const page: TxPage | null = await this.o.client.fetchJson<TxPage>(next);
      for (const tx of page?.transactions ?? []) spent += paidToSuppliers(tx, this.o);
      next = page?.links?.next ?? null;
    }
    const recent = this.reserved.filter((r) => nowMs - r.atMs < RESERVE_MS);
    this.reserved.splice(0, this.reserved.length, ...recent);
    for (const r of recent) spent += r.amount;
    return {
      spentToday: spent.toString(),
      hbarTinybar: String(acct.balance.balance ?? 0),
      usdc: String(usdc),
    };
  }
}

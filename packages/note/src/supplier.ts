// ADR-003: Kashf never buys from a customer. A supplier is paid only if it is on the allowlist for
// this network AND has never paid Kashf, read from Kashf's own history on the mirror node at the
// moment of payment (a supplier that becomes a customer later is refused from then on).
import type { MirrorTx } from "@kashf/books";
import type { MirrorClient } from "@kashf/mirror";

const TS = /^\d+\.\d{9}$/;
/** Entity numbers up to 999 are system and fee accounts: they never "pay Kashf". */
const isSystem = (a: string) => /^0\.0\.([0-9]{1,3})$/.test(a);

/**
 * Accounts that sent Kashf value: in a successful transaction where Kashf was credited in an asset,
 * every other account debited in that same asset. Conservative on purpose: any credit counts (a
 * sale, a plain transfer, a refund), because one wrong purchase breaks ADR-003 and one wrong refusal
 * only costs a template note.
 */
export function payersIn(tx: MirrorTx, kashf: string): string[] {
  if (tx.result !== "SUCCESS") return [];
  const legs = [
    ...(tx.transfers ?? []).map((t) => ({ asset: "HBAR", account: t.account, amount: t.amount })),
    ...(tx.token_transfers ?? []).map((t) => ({
      asset: t.token_id,
      account: t.account,
      amount: t.amount,
    })),
  ];
  const credited = new Set(
    legs.filter((l) => l.account === kashf && BigInt(l.amount) > 0n).map((l) => l.asset),
  );
  return [
    ...new Set(
      legs
        .filter((l) => credited.has(l.asset) && l.account !== kashf && BigInt(l.amount) < 0n)
        .map((l) => l.account)
        .filter((a) => !isSystem(a)),
    ),
  ];
}

export type CustomerLedgerOptions = {
  client: MirrorClient;
  kashfAccount: string;
  /** Kashf's own creation time (consensus timestamp): the scan's lower bound (ADR-006). */
  createdTimestamp: () => Promise<string>;
  maxPages?: number;
};

type TxPage = { transactions?: MirrorTx[]; links?: { next?: string | null } };

/**
 * Everyone who has ever paid Kashf, kept up to date incrementally: the first read scans Kashf's
 * history from its creation, each later read only what came after. Reads are never cached, so a
 * payment that landed a second ago is seen. An incomplete scan throws: unknown means refuse.
 */
export class CustomerLedger {
  private readonly payers = new Set<string>();
  private scannedTo: string | null = null;
  private running: Promise<void> | undefined;

  private readonly o: CustomerLedgerOptions;

  constructor(o: CustomerLedgerOptions) {
    this.o = o;
  }

  /** True if `account` has ever paid Kashf, up to now. */
  async hasPaidKashf(account: string): Promise<boolean> {
    this.running ??= this.catchUp().finally(() => {
      this.running = undefined;
    });
    await this.running;
    return this.payers.has(account);
  }

  private async catchUp(): Promise<void> {
    const lower = this.scannedTo
      ? `gt:${this.scannedTo}`
      : `gte:${await this.o.createdTimestamp()}`;
    if (!TS.test(lower.slice(lower.indexOf(":") + 1))) throw new Error("no lower bound for scan");
    let next: string | null =
      `/api/v1/transactions?account.id=${this.o.kashfAccount}&timestamp=${lower}` +
      `&order=asc&limit=100`;
    let last = this.scannedTo;
    const found: string[] = [];
    for (let pages = 0; next; pages++) {
      if (pages >= (this.o.maxPages ?? 50)) {
        throw new Error("Kashf's history is longer than the scan allows: customers unknown");
      }
      const page: TxPage | null = await this.o.client.fetchJson<TxPage>(next);
      for (const tx of page?.transactions ?? []) {
        found.push(...payersIn(tx, this.o.kashfAccount));
        last = tx.consensus_timestamp;
      }
      next = page?.links?.next ?? null;
    }
    // Only a complete scan moves the cursor, so a failed read is retried from the same point.
    for (const p of found) this.payers.add(p);
    this.scannedTo = last ?? this.scannedTo ?? (await this.o.createdTimestamp());
  }
}

export type SupplierRefusal =
  "not on the supplier allowlist" | "has paid Kashf (ADR-003: Kashf never buys from a customer)";

/** Why Kashf must not pay `account`, or undefined when it may (allowlist first: no read needed). */
export async function supplierRefusal(
  account: string,
  o: { allowlist: readonly string[]; customers: Pick<CustomerLedger, "hasPaidKashf"> },
): Promise<SupplierRefusal | undefined> {
  if (!o.allowlist.includes(account)) return "not on the supplier allowlist";
  if (await o.customers.hasPaidKashf(account)) {
    return "has paid Kashf (ADR-003: Kashf never buys from a customer)";
  }
  return undefined;
}

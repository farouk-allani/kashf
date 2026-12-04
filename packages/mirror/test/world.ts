// A small simulated mirror node: accounts (with creator and key) and transactions, answered through
// the same query shapes the real one takes. Lets the gatherer run end to end into buildStatement.
// IDs are made up: 0.0.5xxx perimeter, 0.0.6xxx others, 0.0.7xxx facilitators, 0.0.8xxx tokens.
import type { FetchLike } from "../src/client.ts";

type Key = { _type: string; key: string } | null;
type Row = {
  transaction_id: string;
  consensus_timestamp: string;
  result: string;
  name: string;
  charged_tx_fee: number;
  entity_id?: string;
  transfers: { account: string; amount: number }[];
  token_transfers: { token_id: string; account: string; amount: number }[];
};

export const NODE = "0.0.3";
export const FEE = 100_000;
export const ts = (secs: number) => `${secs}.000000001`;

export class World {
  readonly accounts = new Map<string, { created: string; key: Key }>();
  readonly rows: Row[] = [];
  readonly calls: string[] = [];

  /** An account created by `creator` at `at` (a CRYPTOCREATEACCOUNT row paid by the creator). */
  account(id: string, o: { creator: string | null; at: number; key?: string | null }): this {
    const created = ts(o.at);
    this.accounts.set(id, {
      created,
      key:
        o.key === null
          ? null
          : { _type: "ECDSA_SECP256K1", key: o.key ?? `02${id.split(".")[2]?.padStart(64, "0")}` },
    });
    if (o.creator) {
      this.rows.push({
        transaction_id: `${o.creator}-${o.at - 2}-000000000`,
        consensus_timestamp: created,
        result: "SUCCESS",
        name: "CRYPTOCREATEACCOUNT",
        charged_tx_fee: FEE,
        entity_id: id,
        transfers: [
          { account: o.creator, amount: -FEE },
          { account: NODE, amount: FEE },
        ],
        token_transfers: [],
      });
    }
    return this;
  }

  /** A transfer paid by `payer`; its fee is added to the payer's HBAR leg, as the mirror writes it. */
  tx(o: {
    payer: string;
    at: number;
    hbar?: [string, number][];
    tokens?: [string, string, number][];
    result?: string;
  }): this {
    const legs = new Map<string, number>();
    for (const [a, v] of o.hbar ?? []) legs.set(a, (legs.get(a) ?? 0) + v);
    legs.set(o.payer, (legs.get(o.payer) ?? 0) - FEE);
    legs.set(NODE, (legs.get(NODE) ?? 0) + FEE);
    this.rows.push({
      transaction_id: `${o.payer}-${o.at - 2}-000000000`,
      consensus_timestamp: ts(o.at),
      result: o.result ?? "SUCCESS",
      name: "CRYPTOTRANSFER",
      charged_tx_fee: FEE,
      transfers: [...legs].map(([account, amount]) => ({ account, amount })),
      token_transfers: (o.tokens ?? []).map(([token_id, account, amount]) => ({
        token_id,
        account,
        amount,
      })),
    });
    return this;
  }

  private involves(r: Row, id: string): boolean {
    return (
      r.transaction_id.startsWith(`${id}-`) ||
      r.transfers.some((t) => t.account === id) ||
      r.token_transfers.some((t) => t.account === id)
    );
  }

  private answer(path: string): { status: number; body?: unknown } {
    const [route = "", query = ""] = path.split("?");
    const q = new URLSearchParams(query);
    const acct = /^\/api\/v1\/accounts\/([\d.]+)$/.exec(route);
    if (acct) {
      const a = this.accounts.get(acct[1] ?? "");
      if (!a) return { status: 404 };
      return { status: 200, body: { account: acct[1], created_timestamp: a.created, key: a.key } };
    }
    if (route === "/api/v1/accounts") {
      const key = q.get("account.publickey");
      const accounts = [...this.accounts]
        .filter(([, a]) => a.key?.key === key)
        .map(([account]) => ({ account }));
      return { status: 200, body: { accounts, links: { next: null } } };
    }
    if (route === "/api/v1/transactions") {
      let rows = [...this.rows];
      const id = q.get("account.id");
      if (id) rows = rows.filter((r) => this.involves(r, id));
      const type = q.get("transactiontype");
      if (type) rows = rows.filter((r) => r.name === type);
      const n = (t: string) => Number(t);
      for (const f of q.getAll("timestamp")) {
        const [op, v] = f.includes(":") ? (f.split(":") as [string, string]) : ["eq", f];
        rows = rows.filter((r) => {
          const x = n(r.consensus_timestamp);
          const y = n(v);
          return op === "gte"
            ? x >= y
            : op === "gt"
              ? x > y
              : op === "lte"
                ? x <= y
                : op === "lt"
                  ? x < y
                  : x === y;
        });
      }
      rows.sort((a, b) => n(a.consensus_timestamp) - n(b.consensus_timestamp));
      if (q.get("order") === "desc") rows.reverse();
      return { status: 200, body: { transactions: rows, links: { next: null } } };
    }
    return { status: 400, body: { _status: { messages: [{ message: `no route ${path}` }] } } };
  }

  readonly fetch: FetchLike = (url) => {
    const path = url.replace(/^https?:\/\/[^/]+/, "");
    this.calls.push(path);
    const a = this.answer(path);
    const text = JSON.stringify(a.body ?? {});
    return Promise.resolve({ status: a.status, text: () => Promise.resolve(text) });
  };
}

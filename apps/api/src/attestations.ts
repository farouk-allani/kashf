// Reads ATTEST messages back from kashf-attestations through the mirror node (skill hcs-ledger):
// oldest first, `sequencenumber=gt:N` after the first read (gt:0 is refused by the mirror), every
// page followed, every message decoded and validated. Only Kashf's own messages count: the payer
// of the submit must be KASHF. Invalid messages are counted, never fatal.
import { decodeMirrorMessage, type Attest, type Network } from "@kashf/core";
import type { MirrorClient } from "@kashf/mirror";

type MirrorMessage = {
  consensus_timestamp: string;
  sequence_number: number;
  payer_account_id: string;
  message: string;
};
type Page = { messages?: MirrorMessage[]; links?: { next?: string | null } };

export type StoredAttest = { sequence: number; consensusTimestamp: string; message: Attest };

export class AttestationIndex {
  readonly #o: {
    client: MirrorClient;
    topicId: string;
    network: Network;
    kashfAccount: string;
    minRefreshMs: number;
    now: () => number;
  };
  readonly #all: StoredAttest[] = [];
  #lastSeq = 0;
  #lastRefresh = -Infinity;
  #refreshing: Promise<void> | undefined;
  /** Messages on the topic that are not a valid ATTEST written by Kashf. */
  invalid = 0;

  constructor(o: {
    client: MirrorClient;
    topicId: string;
    network: Network;
    kashfAccount: string;
    minRefreshMs?: number;
    now?: () => number;
  }) {
    this.#o = { minRefreshMs: 5000, now: () => Date.now(), ...o };
  }

  /** Reads new messages, at most once per `minRefreshMs`; concurrent callers share one read. */
  refresh(): Promise<void> {
    if (this.#o.now() - this.#lastRefresh < this.#o.minRefreshMs) return Promise.resolve();
    this.#refreshing ??= this.#read().finally(() => {
      this.#refreshing = undefined;
    });
    return this.#refreshing;
  }

  async #read(): Promise<void> {
    const after = this.#lastSeq > 0 ? `sequencenumber=gt:${this.#lastSeq}&` : "";
    let next: string | null =
      `/api/v1/topics/${this.#o.topicId}/messages?${after}limit=100&order=asc`;
    while (next) {
      const page: Page | null = await this.#o.client.fetchJson<Page>(next);
      for (const m of page?.messages ?? []) {
        this.#lastSeq = Math.max(this.#lastSeq, m.sequence_number);
        const d = decodeMirrorMessage(m.message);
        if (!d.ok || d.message.t !== "ATTEST" || m.payer_account_id !== this.#o.kashfAccount) {
          this.invalid++;
          continue;
        }
        this.#all.push({
          sequence: m.sequence_number,
          consensusTimestamp: m.consensus_timestamp,
          message: d.message,
        });
      }
      next = page?.links?.next ?? null;
    }
    this.#lastRefresh = this.#o.now();
  }

  /** An account's attestations on this network, newest first. */
  forAccount(account: string, limit = 50): StoredAttest[] {
    return this.#all
      .filter((a) => a.message.subject === account && a.message.net === this.#o.network)
      .sort((a, b) => b.sequence - a.sequence)
      .slice(0, limit);
  }
}

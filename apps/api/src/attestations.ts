// Reads ATTEST messages back from kashf-attestations through the mirror node (skill hcs-ledger),
// with the shared topic reader of @kashf/mirror: oldest first, every page followed, every message
// decoded and validated. Only Kashf's own messages count: the payer of the submit must be KASHF.
// Invalid messages are counted, never fatal.
import type { Attest, Network } from "@kashf/core";
import { readTopicMessages, type MirrorClient } from "@kashf/mirror";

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

  /**
   * Reads new messages, at most once per `minRefreshMs`; concurrent callers share one read. With
   * `force` (a paid retry check, ADR-028), it always reads, after any read already under way.
   */
  async refresh(o: { force?: boolean } = {}): Promise<void> {
    if (o.force) {
      await this.#refreshing?.catch(() => undefined);
    } else if (this.#o.now() - this.#lastRefresh < this.#o.minRefreshMs) {
      return;
    }
    this.#refreshing ??= this.#read().finally(() => {
      this.#refreshing = undefined;
    });
    return this.#refreshing;
  }

  async #read(): Promise<void> {
    const read = await readTopicMessages(this.#o.client, this.#o.topicId, this.#lastSeq);
    this.#lastSeq = read.lastSequence;
    for (const m of read.messages) {
      const d = m.decoded;
      if (!d.ok || d.message.t !== "ATTEST" || m.payer !== this.#o.kashfAccount) {
        this.invalid++;
        continue;
      }
      this.#all.push({
        sequence: m.sequence,
        consensusTimestamp: m.consensusTimestamp,
        message: d.message,
      });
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

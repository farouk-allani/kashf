// What kashf-ledger already holds, read back from the topic: the topic is the worker's cursor, so a
// restart neither re-posts nor skips (skill hcs-ledger, idempotency). Only messages Kashf paid for
// count (the payer of the submit must be KASHF); anything else is counted as invalid.
import { readTopicMessages, type MirrorClient, type TopicRead } from "@kashf/mirror";
import { lineKey } from "./messages.ts";

export class LedgerState {
  readonly kashfAccount: string;
  /** Line keys that already have an ENTRY. */
  readonly entries = new Set<string>();
  /** UTC days that already have a DAILY. */
  readonly days = new Set<string>();
  /**
   * Consensus timestamps of Kashf's own ledger messages, which are also the timestamps of the
   * transactions that submitted them. Their fees are booked in DAILY but get no ENTRY of their own:
   * otherwise every pass would post ENTRYs for the fees of the pass before it, without end.
   */
  readonly ledgerTimestamps = new Set<string>();
  /** Messages that are not valid Kashf messages. */
  invalid = 0;
  /** The last sequence number read: the next read starts after it. */
  lastSequence = 0;

  constructor(kashfAccount: string) {
    this.kashfAccount = kashfAccount;
  }

  /** Adds one read of the topic (pure: no I/O). */
  apply(read: TopicRead): void {
    this.lastSequence = Math.max(this.lastSequence, read.lastSequence);
    for (const m of read.messages) {
      if (m.payer !== this.kashfAccount || !m.decoded.ok) {
        this.invalid++;
        continue;
      }
      this.ledgerTimestamps.add(m.consensusTimestamp);
      const msg = m.decoded.message;
      if (msg.t === "ENTRY") this.entries.add(lineKey(msg));
      else if (msg.t === "DAILY") this.days.add(msg.day);
      else if (msg.t === "ATTEST") this.invalid++; // ATTEST belongs on kashf-attestations
    }
  }

  /** Reads the messages posted since the last read and adds them. */
  async refresh(client: MirrorClient, topicId: string): Promise<void> {
    this.apply(await readTopicMessages(client, topicId, this.lastSequence));
  }
}

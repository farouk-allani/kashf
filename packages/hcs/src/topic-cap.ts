// The ADR-007 daily HCS cap, counted on the topics themselves (T2.10). The API (ATTEST) and the
// worker (ENTRY, DAILY) each hold a DailyCap in memory; alone, a restart would reset it and two
// processes could together pass MAX_HCS_MESSAGES_PER_DAY. A TopicCap re-reads today's count of
// Kashf's own messages on both topics before it gives out a slot (at most every `maxAgeMs`), and
// keeps the higher of that count and its own. Two writers can then pass the cap only by what the
// other posted since the last read plus the mirror's lag (a few seconds): a handful of messages at
// most, about $0.0008 each.
import { utcDay, utcDayBounds } from "@kashf/core";
import { readTopicMessages, type MirrorClient } from "@kashf/mirror";
import { DailyCap } from "./cap.ts";

/** Kashf's messages already on its topics for UTC `day` (YYYY-MM-DD). */
export type CountDay = (day: string) => Promise<number>;

/** Counts the messages KASHF paid for on `topics` during a UTC day; anyone else's do not count. */
export function kashfMessagesOn(
  client: MirrorClient,
  o: { topics: string[]; kashfAccount: string },
): CountDay {
  return async (day) => {
    const { from } = utcDayBounds(day);
    const reads = await Promise.all(
      o.topics.map((topic) => readTopicMessages(client, topic, 0, { since: from })),
    );
    let n = 0;
    for (const read of reads) {
      for (const m of read.messages) {
        if (m.payer === o.kashfAccount && utcDay(m.consensusTimestamp) === day) n++;
      }
    }
    return n;
  };
}

export class TopicCap {
  readonly #cap: DailyCap;
  readonly #count: CountDay;
  readonly #now: () => number;
  readonly #maxAgeMs: number;
  #readAt = -Infinity;
  #readDay = "";
  #reading: Promise<void> | undefined;

  constructor(o: { max: number; count: CountDay; now?: () => number; maxAgeMs?: number }) {
    this.#now = o.now ?? (() => Date.now());
    this.#cap = new DailyCap(o.max, this.#now);
    this.#count = o.count;
    this.#maxAgeMs = o.maxAgeMs ?? 10_000;
  }

  #today(): string {
    return new Date(this.#now()).toISOString().slice(0, 10);
  }

  /** Reads today's count back from the topics (at startup, and before slots when it is stale). */
  read(): Promise<void> {
    this.#reading ??= (async () => {
      const day = this.#today();
      const n = await this.#count(day);
      this.#cap.seed(day, n);
      this.#readAt = this.#now();
      this.#readDay = day;
    })().finally(() => {
      this.#reading = undefined;
    });
    return this.#reading;
  }

  /**
   * Takes one slot, or throws when today's cap is reached. If the count cannot be read back, no
   * slot is given: nothing is sent while the count is unknown.
   */
  async take(): Promise<void> {
    if (this.#readDay !== this.#today() || this.#now() - this.#readAt >= this.#maxAgeMs) {
      await this.read();
    }
    this.#cap.take();
  }

  /** Slots left today, as of the last read and this process's own messages since. */
  remaining(): number {
    return this.#cap.remaining();
  }
}

// The ADR-007 envelope caps HCS messages per UTC day (MAX_HCS_MESSAGES_PER_DAY). Every Kashf
// process that writes to a topic takes a slot before it submits; past the cap nothing is sent.

/** Counts messages per UTC day, in memory. `seed` restores a day's count read back from a topic. */
export class DailyCap {
  readonly #max: number;
  readonly #now: () => number;
  #day = "";
  #count = 0;

  constructor(max: number, now: () => number = () => Date.now()) {
    this.#max = max;
    this.#now = now;
  }

  #today(): string {
    const day = new Date(this.#now()).toISOString().slice(0, 10);
    if (day !== this.#day) {
      this.#day = day;
      this.#count = 0;
    }
    return day;
  }

  /** Takes one slot, or throws when today's cap is reached. */
  take(): void {
    this.#today();
    if (this.#count >= this.#max) {
      throw new Error(`the daily HCS cap of ${this.#max} messages is reached`);
    }
    this.#count++;
  }

  /**
   * Raises today's count to `count` messages already on a topic for UTC `day` (YYYY-MM-DD), so a
   * restart does not reset the cap. A count for another day is ignored; a count never goes down.
   */
  seed(day: string, count: number): void {
    if (day !== this.#today()) return;
    this.#count = Math.max(this.#count, count);
  }

  /** Slots left today. */
  remaining(): number {
    this.#today();
    return Math.max(0, this.#max - this.#count);
  }
}

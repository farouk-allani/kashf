// A small mirror-node client for the spike: ≤ maxRps requests per second, retries with backoff
// (1, 2, 4 s) on 429/5xx/network errors, `links.next` pagination, and counters for the report.
// Every response can be recorded (path → body) so step 5 can turn it into anonymized fixtures.

export type Page<K extends string, T> = { [key in K]?: T[] } & { links?: { next?: string | null } };

export class MirrorError extends Error {
  readonly path: string;
  readonly status: number;

  constructor(path: string, status: number, body: string) {
    super(`mirror ${status} on ${path}: ${body.slice(0, 200)}`);
    this.path = path;
    this.status = status;
  }
}

export class MirrorClient {
  requests = 0;
  retries = 0;
  /** Wall time spent waiting on the mirror, and the slowest requests (for the report). */
  waitMs = 0;
  readonly slowest: { ms: number; path: string }[] = [];
  readonly recorded = new Map<string, unknown>();
  readonly baseUrl: string;
  private readonly record: boolean;
  private readonly minGapMs: number;
  private nextSlot = 0;

  /** Replay mode: answers from a recorded fixture (path → body) and never touches the network. */
  private readonly fixture: Record<string, unknown> | undefined;

  constructor(baseUrl: string, maxRps: number, record = false, fixture?: Record<string, unknown>) {
    this.baseUrl = baseUrl;
    this.record = record;
    this.minGapMs = 1000 / maxRps;
    this.fixture = fixture;
  }

  /** Spaces requests at least 1000/maxRps ms apart (a simple pacer is enough for one process). */
  private async pace(): Promise<void> {
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + this.minGapMs;
    if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
  }

  /** GET a mirror path (`/api/v1/...`). 404 returns null; other failures throw after 3 retries. */
  async get<T>(path: string): Promise<T | null> {
    if (this.fixture) {
      this.requests++;
      if (!(path in this.fixture)) throw new Error(`not in fixture: ${path}`);
      return (this.fixture[path] ?? null) as T | null;
    }
    for (let attempt = 0; ; attempt++) {
      await this.pace();
      this.requests++;
      let status = 0;
      let text: string;
      const t0 = Date.now();
      try {
        const res = await fetch(this.baseUrl + path, { headers: { accept: "application/json" } });
        status = res.status;
        text = await res.text();
      } catch (err) {
        text = err instanceof Error ? err.message : String(err);
      }
      const ms = Date.now() - t0;
      this.waitMs += ms;
      this.slowest.push({ ms, path });
      this.slowest.sort((a, b) => b.ms - a.ms).splice(5);
      if (status === 200) {
        const body = JSON.parse(text) as T;
        if (this.record) this.recorded.set(path, body);
        return body;
      }
      if (status === 404) {
        if (this.record) this.recorded.set(path, null);
        return null;
      }
      const retryable = status === 0 || status === 429 || status >= 500;
      if (!retryable || attempt >= 3) throw new MirrorError(path, status, text);
      this.retries++;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }

  /** Follows `links.next` (a path) up to `maxPages`; says whether it stopped early. */
  async pages<K extends string, T>(
    path: string,
    key: K,
    maxPages = 50,
  ): Promise<{ items: T[]; complete: boolean }> {
    const items: T[] = [];
    let next: string | null | undefined = path;
    let pages = 0;
    while (next && pages < maxPages) {
      const page: Page<K, T> | null = await this.get<Page<K, T>>(next);
      pages++;
      items.push(...(page?.[key] ?? []));
      next = page?.links?.next;
    }
    return { items, complete: !next };
  }
}

/** Seconds since the epoch → mirror consensus timestamp string ("seconds.nanos"). */
export function ts(seconds: number): string {
  return `${Math.floor(seconds)}.000000000`;
}

/** Mirror consensus timestamp → whole seconds. */
export function seconds(timestamp: string): number {
  return Number(timestamp.split(".")[0]);
}

/** Payer of a transaction = the account prefix of its `transaction_id` (`0.0.X-secs-nanos`). */
export function payerOf(transactionId: string): string {
  return transactionId.split("-")[0] ?? "";
}

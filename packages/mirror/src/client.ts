// The mirror-node client every Kashf fact goes through (API, CLI, worker and the browser): at most
// `maxRps` requests per second, retries with backoff (1, 2, 4 s) on 429, 5xx and network errors,
// and `links.next` pagination. Only public reads: nothing private is ever sent. No Node API here,
// so the page can bundle it.

/** The part of `fetch` the client uses, so tests and fixture replays can stand in for the network. */
export type FetchLike = (
  url: string,
  init: { headers: Record<string, string> },
) => Promise<{ status: number; text(): Promise<string> }>;

export type ClientOptions = {
  /** e.g. https://mainnet-public.mirrornode.hedera.com (no trailing slash needed). */
  baseUrl: string;
  /** Public limit is 50 per IP; Kashf uses ≤ 20 (MIRROR_MAX_RPS). */
  maxRps: number;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Waits before each retry; the default is 1, 2 and 4 seconds. */
  backoffMs?: readonly number[];
};

export type Page<K extends string, T> = { [key in K]?: T[] } & { links?: { next?: string | null } };

export class MirrorError extends Error {
  readonly path: string;
  readonly status: number;

  constructor(path: string, status: number, body: string) {
    super(`mirror ${status || "network error"} on ${path}: ${body.slice(0, 200)}`);
    this.name = "MirrorError";
    this.path = path;
    this.status = status;
  }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class MirrorClient {
  readonly baseUrl: string;
  /** Network requests sent (retries included), for reports and request budgets. */
  requests = 0;
  retries = 0;
  private readonly fetchFn: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly backoffMs: readonly number[];
  private readonly minGapMs: number;
  private nextSlot = 0;

  constructor(o: ClientOptions) {
    if (!(o.maxRps > 0)) throw new Error("maxRps must be positive");
    this.baseUrl = o.baseUrl.replace(/\/+$/, "");
    this.fetchFn = o.fetch ?? ((url, init) => fetch(url, init));
    this.sleep = o.sleep ?? defaultSleep;
    this.now = o.now ?? (() => Date.now());
    this.backoffMs = o.backoffMs ?? [1000, 2000, 4000];
    this.minGapMs = 1000 / o.maxRps;
  }

  /** Spaces requests at least 1000/maxRps ms apart, across concurrent callers. */
  private async pace(): Promise<void> {
    const now = this.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + this.minGapMs;
    if (slot > now) await this.sleep(slot - now);
  }

  /**
   * GET a mirror path (`/api/v1/...`, as `links.next` gives it). 404 → null. 429, 5xx and network
   * errors are retried after each backoff step; then, like any other status, they throw.
   */
  async fetchJson<T>(path: string): Promise<T | null> {
    if (!path.startsWith("/api/")) throw new Error(`not a mirror path: ${path}`);
    for (let attempt = 0; ; attempt++) {
      await this.pace();
      this.requests++;
      let status = 0;
      let text: string;
      try {
        const res = await this.fetchFn(this.baseUrl + path, {
          headers: { accept: "application/json" },
        });
        status = res.status;
        text = await res.text();
      } catch (err) {
        text = err instanceof Error ? err.message : String(err);
      }
      if (status === 200) return JSON.parse(text) as T;
      if (status === 404) return null;
      const retryable = status === 0 || status === 429 || status >= 500;
      const wait = this.backoffMs[attempt];
      if (!retryable || wait === undefined) throw new MirrorError(path, status, text);
      this.retries++;
      await this.sleep(wait);
    }
  }

  /** One GET; later steps add the cache and the request budget here. */
  get<T>(path: string): Promise<T | null> {
    return this.fetchJson<T>(path);
  }

  /**
   * Follows `links.next` up to `maxPages` and says whether the list is complete. The mirror can
   * answer with empty pages that still carry a `next` (60-day windows, ADR-006): keep following.
   */
  async pages<K extends string, T>(
    path: string,
    key: K,
    maxPages: number,
  ): Promise<{ items: T[]; complete: boolean; next: string | null }> {
    const items: T[] = [];
    let next: string | null = path;
    for (let pages = 0; next !== null && pages < maxPages; pages++) {
      const page: Page<K, T> | null = await this.get<Page<K, T>>(next);
      items.push(...(page?.[key] ?? []));
      next = page?.links?.next ?? null;
    }
    return { items, complete: next === null, next };
  }
}

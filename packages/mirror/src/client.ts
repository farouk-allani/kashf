// The mirror-node client every Kashf fact goes through (API, CLI, worker and the browser): at most
// `maxRps` requests per second, retries with backoff (1, 2, 4 s) on 429, 5xx and network errors,
// `links.next` pagination, an in-memory cache, one request for concurrent identical reads, and a
// per-statement request budget. Only public reads: nothing private is ever sent. No Node API here,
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
  /** How long a path's answer is kept, in ms (0: not cached). Default: `cacheTtl`. */
  ttl?: (path: string) => number;
  /** Cache size cap; the oldest entries go first. */
  maxEntries?: number;
  /** Called with every answer read from the network (200 body, or null for 404): for fixtures. */
  onRead?: (path: string, body: unknown) => void;
};

const MINUTE = 60_000;

/**
 * Default cache lifetimes (skill mirror-facts): the transaction at one consensus timestamp never
 * changes (it names an account's creator), so it is kept for the process; everything else (account
 * info and keys, key holders, transaction lists) for 10 minutes.
 */
export function cacheTtl(path: string): number {
  if (/^\/api\/v1\/transactions\?timestamp=\d+\.\d+$/.test(path)) return Infinity;
  return 10 * MINUTE;
}

/**
 * A statement's request allowance (MIRROR_REQUEST_BUDGET). Cache hits and shared in-flight reads
 * are free; each new read costs one. When it is spent, reads throw `BudgetExhausted`, and the
 * caller lists what it skipped: the statement is then `partial`, never silently short.
 */
export class Budget {
  readonly limit: number;
  used = 0;

  constructor(limit: number) {
    this.limit = limit;
  }

  get exhausted(): boolean {
    return this.used >= this.limit;
  }
}

export class BudgetExhausted extends Error {
  readonly path: string;

  constructor(path: string, limit: number) {
    super(`request budget of ${limit} reached before ${path}`);
    this.name = "BudgetExhausted";
    this.path = path;
  }
}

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
  private readonly ttl: (path: string) => number;
  private readonly maxEntries: number;
  private readonly cache = new Map<string, { body: unknown; expires: number }>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly onRead: ((path: string, body: unknown) => void) | undefined;
  /** Reads answered from the cache or by a read already in flight. */
  hits = 0;

  constructor(o: ClientOptions) {
    if (!(o.maxRps > 0)) throw new Error("maxRps must be positive");
    this.baseUrl = o.baseUrl.replace(/\/+$/, "");
    this.fetchFn = o.fetch ?? ((url, init) => fetch(url, init));
    this.sleep = o.sleep ?? defaultSleep;
    this.now = o.now ?? (() => Date.now());
    this.backoffMs = o.backoffMs ?? [1000, 2000, 4000];
    this.minGapMs = 1000 / o.maxRps;
    this.ttl = o.ttl ?? cacheTtl;
    this.maxEntries = o.maxEntries ?? 5000;
    this.onRead = o.onRead;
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
      if (status === 200 || status === 404) {
        const body = status === 200 ? (JSON.parse(text) as T) : null;
        this.onRead?.(path, body);
        return body;
      }
      const retryable = status === 0 || status === 429 || status >= 500;
      const wait = this.backoffMs[attempt];
      if (!retryable || wait === undefined) throw new MirrorError(path, status, text);
      this.retries++;
      await this.sleep(wait);
    }
  }

  /**
   * GET through the cache. Concurrent reads of one path share a request. A new read is charged to
   * `budget`, if given, and throws `BudgetExhausted` once it is spent. Failures are not cached.
   */
  async get<T>(path: string, budget?: Budget): Promise<T | null> {
    const cached = this.cache.get(path);
    if (cached && cached.expires > this.now()) {
      this.hits++;
      return cached.body as T | null;
    }
    if (cached) this.cache.delete(path);
    const pending = this.inFlight.get(path);
    if (pending) {
      this.hits++;
      return pending as Promise<T | null>;
    }
    if (budget) {
      if (budget.exhausted) throw new BudgetExhausted(path, budget.limit);
      budget.used++;
    }
    const read = this.fetchJson<T>(path);
    this.inFlight.set(path, read);
    try {
      const body = await read;
      const ttl = this.ttl(path);
      if (ttl > 0) {
        if (this.cache.size >= this.maxEntries) {
          const oldest = this.cache.keys().next();
          if (!oldest.done) this.cache.delete(oldest.value);
        }
        this.cache.set(path, { body, expires: this.now() + ttl });
      }
      return body;
    } finally {
      this.inFlight.delete(path);
    }
  }

  /**
   * Follows `links.next` up to `maxPages` and says whether the list is complete. The mirror can
   * answer with empty pages that still carry a `next` (60-day windows, ADR-006): keep following.
   */
  async pages<K extends string, T>(
    path: string,
    key: K,
    maxPages: number,
    budget?: Budget,
  ): Promise<{ items: T[]; complete: boolean; next: string | null }> {
    const items: T[] = [];
    let next: string | null = path;
    for (let pages = 0; next !== null && pages < maxPages; pages++) {
      const page: Page<K, T> | null = await this.get<Page<K, T>>(next, budget);
      items.push(...(page?.[key] ?? []));
      next = page?.links?.next ?? null;
    }
    return { items, complete: next === null, next };
  }
}

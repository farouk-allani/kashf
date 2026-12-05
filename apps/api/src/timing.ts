// How long a mirror-bound step took and what it cost the process's mirror client, for host logs
// (no account IDs, no keys). The client is shared by concurrent requests, so the counts are the
// process's during the step: an upper bound for the step itself.
export type MirrorCounters = {
  readonly requests: number;
  readonly retries: number;
  readonly hits: number;
};

/** Starts a timer; the returned function describes the time and mirror reads since the start. */
export function mirrorTimer(c: MirrorCounters, now: () => number = Date.now): () => string {
  const t0 = now();
  const { requests, retries, hits } = c;
  return () =>
    `${now() - t0} ms, ${c.requests - requests} mirror requests ` +
    `(${c.retries - retries} retries, ${c.hits - hits} cache hits)`;
}

// A fake mirror for tests: answers paths from a table (or a function), counts calls, and records
// every wait on a frozen clock so pacing and backoff are checked without waiting.
import type { FetchLike } from "../src/client.ts";

export type Answer =
  { status: number; body?: unknown } | (() => { status: number; body?: unknown });

export class FakeMirror {
  readonly calls: string[] = [];
  readonly sleeps: number[] = [];
  clock = 0;
  private readonly routes = new Map<string, Answer[]>();

  /** Answers `path` with `answers` in turn; the last one repeats. A body is sent as JSON. */
  on(path: string, ...answers: Answer[]): this {
    this.routes.set(path, answers);
    return this;
  }

  /** Answers `path` with 200 and `body`. */
  ok(path: string, body: unknown): this {
    return this.on(path, { status: 200, body });
  }

  readonly fetch: FetchLike = (url) => {
    const path = url.replace(/^https?:\/\/[^/]+/, "");
    this.calls.push(path);
    const list = this.routes.get(path);
    if (!list) throw new Error(`fake mirror: no route for ${path}`);
    const next = list.length > 1 ? list.shift() : list[0];
    const answer = typeof next === "function" ? next() : next;
    if (!answer) throw new Error(`fake mirror: empty route for ${path}`);
    const text = JSON.stringify(answer.body ?? {});
    return Promise.resolve({ status: answer.status, text: () => Promise.resolve(text) });
  };

  readonly sleep = (ms: number) => {
    // The clock stands still: concurrent sleepers overlap, as they do in real time.
    this.sleeps.push(ms);
    return Promise.resolve();
  };

  readonly now = () => this.clock;
}

export const BASE = "https://mirror.test";

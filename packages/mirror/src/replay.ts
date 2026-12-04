// Replays recorded mirror answers (path → body, null for a 404) with no network: tests and
// `scripts/live.ts --replay` run the real gatherer against a committed fixture.
import type { FetchLike } from "./client.ts";

export function replayFetch(responses: Readonly<Record<string, unknown>>): FetchLike {
  return (url) => {
    const path = url.replace(/^https?:\/\/[^/]+/, "");
    if (!(path in responses)) {
      // 418: not retried, so a gap in a fixture fails at once and names the path.
      const text = JSON.stringify({ error: `not in fixture: ${path}` });
      return Promise.resolve({ status: 418, text: () => Promise.resolve(text) });
    }
    const body = responses[path];
    const text = JSON.stringify(body ?? {});
    return Promise.resolve({
      status: body === null ? 404 : 200,
      text: () => Promise.resolve(text),
    });
  };
}

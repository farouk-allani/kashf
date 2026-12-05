// Test stand-ins: a simulated mirror node (packages/mirror's World plus the exchange rate and topic
// messages) and the clients built on it. Account IDs are made up.
import { MirrorClient } from "@kashf/mirror";
import { World } from "../../../packages/mirror/test/world.ts";

export { World, ts, FEE, NODE } from "../../../packages/mirror/test/world.ts";

export const T0 = 1796342400; // 2026-12-04T00:00:00Z
export const NOW_MS = (T0 + 86_400) * 1000;
export const USDC = "0.0.8001";
export const PRICE = { base: "100000", per100Tx: "20000", cap: "1000000" };

export type TopicMessage = { seq: number; ts: string; payer: string; text: string };

/** The World, plus `/network/exchangerate` and `/topics/{id}/messages` (base64, paged by seq). */
export class Mirror {
  readonly world = new World();
  readonly topics = new Map<string, TopicMessage[]>();
  rate = { cent_equivalent: 12, hbar_equivalent: 1 };
  readonly calls: string[] = [];

  post(topic: string, payer: string, text: string, at: number): void {
    const list = this.topics.get(topic) ?? [];
    list.push({ seq: list.length + 1, ts: `${at}.000000002`, payer, text });
    this.topics.set(topic, list);
  }

  client(): MirrorClient {
    return new MirrorClient({
      baseUrl: "https://mirror.test",
      maxRps: 10_000,
      sleep: () => Promise.resolve(),
      backoffMs: [],
      ttl: (p) => (p.includes("/topics/") ? 0 : 600_000),
      fetch: (url, init) => {
        const path = url.replace(/^https?:\/\/[^/]+/, "");
        this.calls.push(path);
        const reply = (status: number, body: unknown) =>
          Promise.resolve({ status, text: () => Promise.resolve(JSON.stringify(body)) });
        if (path === "/api/v1/network/exchangerate") {
          return reply(200, { current_rate: this.rate });
        }
        const topic = /^\/api\/v1\/topics\/([\d.]+)\/messages\?(.*)$/.exec(path);
        if (topic) {
          const q = new URLSearchParams(topic[2]);
          const gt = q.get("sequencenumber");
          if (gt === "gt:0") return reply(400, { _status: { messages: [{ message: "bad" }] } });
          const after = gt ? Number(gt.slice(3)) : 0;
          const limit = Number(q.get("limit") ?? 100);
          // `timestamp=gte:<seconds.nanos>`: messages at or after a consensus timestamp.
          const since = q.get("timestamp");
          const atOrAfter = (t: string) => !since || Number(t) >= Number(since.slice(4));
          const all = (this.topics.get(topic[1] ?? "") ?? []).filter(
            (m) => m.seq > after && atOrAfter(m.ts),
          );
          const page = all.slice(0, limit);
          const last = page.at(-1);
          return reply(200, {
            messages: page.map((m) => ({
              consensus_timestamp: m.ts,
              sequence_number: m.seq,
              payer_account_id: m.payer,
              topic_id: topic[1],
              message: Buffer.from(m.text, "utf8").toString("base64"),
            })),
            links: {
              next:
                all.length > limit && last
                  ? `/api/v1/topics/${topic[1]}/messages?${since ? `timestamp=${since}&` : ""}sequencenumber=gt:${last.seq}&limit=${limit}&order=asc`
                  : null,
            },
          });
        }
        return this.world.fetch(url, init);
      },
    });
  }
}

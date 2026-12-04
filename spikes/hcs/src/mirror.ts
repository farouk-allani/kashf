// T1.5: reading a topic back from the mirror node. Pages with links.next, decodes base64.
import { mirrorGet } from "./env.ts";

export type MirrorMessage = {
  consensus_timestamp: string;
  message: string; // base64
  payer_account_id: string;
  running_hash: string;
  sequence_number: number;
  topic_id: string;
  chunk_info: { number: number; total: number } | null;
};
type Page = { messages: MirrorMessage[]; links: { next: string | null } };

export type Decoded = MirrorMessage & { bytes: number; json: unknown };

/** Not JSON → null, counted as invalid by the caller. */
function parseOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Every message after `afterSeq`, oldest first, `limit` per page. Counts pages (= requests). */
export async function readTopic(
  topicId: string,
  opts: { afterSeq?: number; limit?: number } = {},
): Promise<{ messages: Decoded[]; pages: number }> {
  // The mirror node rejects `sequencenumber=gt:0` (400 "Invalid parameter: sequencenumber"):
  // from the start, leave the filter out.
  const after = opts.afterSeq ? `sequencenumber=gt:${opts.afterSeq}&` : "";
  const params = `${after}limit=${opts.limit ?? 100}&order=asc`;
  let next: string | null = `/api/v1/topics/${topicId}/messages?${params}`;
  const messages: Decoded[] = [];
  let pages = 0;
  while (next) {
    const page: Page = await mirrorGet<Page>(next);
    pages++;
    for (const m of page.messages) {
      const raw = Buffer.from(m.message, "base64");
      messages.push({ ...m, bytes: raw.length, json: parseOrNull(raw.toString("utf8")) });
    }
    next = page.links.next; // a path relative to the mirror host, or null on the last page
  }
  return { messages, pages };
}

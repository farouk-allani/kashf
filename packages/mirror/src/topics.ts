// Reads an HCS topic through the mirror node (skill hcs-ledger): oldest first, every page followed,
// never cached (a topic read must see new messages). The first read omits the sequence filter
// (`sequencenumber=gt:0` is refused with HTTP 400, T1.5); later reads ask for `gt:N`. Each message
// is decoded and validated; an invalid one is returned as such, never fatal.
import { decodeMirrorMessage, type Decoded } from "@kashf/core";
import type { MirrorClient } from "./client.ts";

type MirrorMessage = {
  consensus_timestamp: string;
  sequence_number: number;
  payer_account_id: string;
  message: string;
};
type MessagesPage = { messages?: MirrorMessage[]; links?: { next?: string | null } };

export type TopicMessage = {
  sequence: number;
  /** Also the consensus timestamp of the transaction that submitted it. */
  consensusTimestamp: string;
  /** Who paid for the submit: only Kashf's own messages count for Kashf. */
  payer: string;
  decoded: Decoded;
};

export type TopicRead = {
  messages: TopicMessage[];
  /** The highest sequence number seen (or `after` when nothing new): pass it to the next read. */
  lastSequence: number;
};

/**
 * Every message on `topicId` with a sequence number above `after` (0: from the start). With `since`
 * (a consensus timestamp), only messages at or after it: a day's messages cost a day's pages, not the
 * whole topic's history (the ADR-007 daily cap counts them, T2.10).
 */
export async function readTopicMessages(
  client: MirrorClient,
  topicId: string,
  after = 0,
  o: { since?: string } = {},
): Promise<TopicRead> {
  const filter =
    (after > 0 ? `sequencenumber=gt:${after}&` : "") + (o.since ? `timestamp=gte:${o.since}&` : "");
  let next: string | null = `/api/v1/topics/${topicId}/messages?${filter}limit=100&order=asc`;
  const messages: TopicMessage[] = [];
  let lastSequence = after;
  while (next) {
    const page: MessagesPage | null = await client.fetchJson<MessagesPage>(next);
    for (const m of page?.messages ?? []) {
      if (m.sequence_number <= lastSequence) continue;
      lastSequence = m.sequence_number;
      messages.push({
        sequence: m.sequence_number,
        consensusTimestamp: m.consensus_timestamp,
        payer: m.payer_account_id,
        decoded: decodeMirrorMessage(m.message),
      });
    }
    next = page?.links?.next ?? null;
  }
  return { messages, lastSequence };
}

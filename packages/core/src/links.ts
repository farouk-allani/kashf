// HashScan links. Every on-chain effect Kashf reports carries one, labelled with its network.
import type { Network } from "./ids.ts";

const HASHSCAN = "https://hashscan.io";

const MIRROR_TX_RE = /^([0-9]+\.[0-9]+\.[0-9]+)-([0-9]+)-([0-9]+)$/;

/** Mirror `transaction_id` (`0.0.X-secs-nanos`) → the SDK / HashScan form (`0.0.X@secs.nanos`). */
export function txIdForHashscan(transactionId: string): string {
  const m = MIRROR_TX_RE.exec(transactionId);
  return m ? `${m[1]}@${m[2]}.${m[3]}` : transactionId;
}

/** A transaction, by ID in either form (mirror `0.0.X-s-n` or SDK `0.0.X@s.n`). */
export function hashscanTx(network: Network, transactionId: string): string {
  return `${HASHSCAN}/${network}/transaction/${txIdForHashscan(transactionId)}`;
}

/**
 * A transaction by consensus timestamp: unique, and how a topic message is linked (its submit
 * transaction's consensus timestamp is the message's timestamp).
 */
export function hashscanAtTimestamp(network: Network, consensusTimestamp: string): string {
  return `${HASHSCAN}/${network}/transaction/${consensusTimestamp}`;
}

export function hashscanAccount(network: Network, accountId: string): string {
  return `${HASHSCAN}/${network}/account/${accountId}`;
}

export function hashscanTopic(network: Network, topicId: string): string {
  return `${HASHSCAN}/${network}/topic/${topicId}`;
}

export function hashscanToken(network: Network, tokenId: string): string {
  return `${HASHSCAN}/${network}/token/${tokenId}`;
}

/** "mainnet" or "testnet" next to every link Kashf prints (CLAUDE.md, Definition of done). */
export function labelledLink(network: Network, url: string): string {
  return `${url} (${network})`;
}

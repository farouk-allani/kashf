// T1.5: publish the worst-case ATTEST on kashf-attestations (testnet), then read it back.
//   pnpm --filter @kashf/spike-hcs publish-attest
// payTx is the idempotency key: if the topic already holds an ATTEST for it, nothing is sent.
import { isDeepStrictEqual } from "node:util";
import { TopicMessageSubmitTransaction } from "@hiero-ledger/sdk";
import { encodeMessage, worstCaseAttest } from "./attest.ts";
import { hashscan, optional, party, sleep, testnetClient } from "./env.ts";
import { type Decoded, readTopic } from "./mirror.ts";

const topicId = optional("TESTNET_ATTEST_TOPIC_ID");
if (!topicId) throw new Error("TESTNET_ATTEST_TOPIC_ID is empty: run the topics script first");
const kashf = party("KASHF_TESTNET_ID", "KASHF_TESTNET_KEY");
const attest = worstCaseAttest("testnet");

const isOurs = (m: Decoded) => (m.json as { payTx?: string } | null)?.payTx === attest.payTx;

const before = await readTopic(topicId);
const already = before.messages.find(isOurs);
if (already) {
  console.log(`[attest] payTx already posted at seq ${already.sequence_number}: nothing sent`);
} else {
  const body = encodeMessage(attest); // throws above 1000 bytes
  const client = testnetClient(kashf);
  const response = await new TopicMessageSubmitTransaction()
    .setTopicId(topicId)
    .setMessage(body)
    .setMaxChunks(1) // a Kashf message is never split across chunks
    .execute(client);
  const receipt = await response.getReceipt(client);
  client.close();
  console.log(
    `[attest] submit ${receipt.status.toString()} · seq ${receipt.topicSequenceNumber?.toString()} · ` +
      `${Buffer.byteLength(body)} bytes · payer KASHF`,
  );
  console.log(`[attest] ${hashscan("transaction", response.transactionId.toString())}`);
}

// Read back: one message per page to exercise links.next; wait for the mirror to catch up.
const started = Date.now();
for (let attempt = 0; attempt < 20; attempt++) {
  const { messages, pages } = await readTopic(topicId, { limit: 1 });
  const ours = messages.find(isOurs);
  if (ours) {
    console.log(
      `[read] ${messages.length} message(s) in ${pages} page(s) of 1 · mirror lag ≤ ${Date.now() - started} ms`,
    );
    for (const m of messages) {
      console.log(
        `[read] seq ${m.sequence_number} · payer ${m.payer_account_id} · ${m.bytes} bytes · ` +
          `chunks ${m.chunk_info ? `${m.chunk_info.number}/${m.chunk_info.total}` : "none"} · ` +
          `t=${(m.json as { t?: string } | null)?.t ?? "not JSON"} · ts ${m.consensus_timestamp}`,
      );
    }
    console.log(
      `[read] decoded ATTEST equals what was sent: ${isDeepStrictEqual(ours.json, attest)}`,
    );
    process.exit(0);
  }
  await sleep(1000);
}
throw new Error("the ATTEST never reached the mirror node");

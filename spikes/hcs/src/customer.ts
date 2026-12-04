// T1.5: a customer-owned ledger topic Kashf may also write to ("your topic, our pen", T3.7).
//   pnpm --filter @kashf/spike-hcs customer-topic [-- <topicId>]   (reuses the topic if given)
// customer = TESTNET_SECOND_PORTAL (creates and owns the topic), kashf = KASHF_TESTNET,
// outsider = TESTNET_OPERATOR. Submit key: KeyList([customer, kashf], threshold 1).
import {
  KeyList,
  ReceiptStatusError,
  StatusError,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
} from "@hiero-ledger/sdk";
import { encodeMessage } from "./attest.ts";
import { type Party, hashscan, mirrorGet, party, sleep, testnetClient } from "./env.ts";
import { readTopic } from "./mirror.ts";

const customer = party("TESTNET_SECOND_PORTAL_ID", "TESTNET_SECOND_PORTAL_KEY");
const kashf = party("KASHF_TESTNET_ID", "KASHF_TESTNET_KEY");
const outsider = party("TESTNET_OPERATOR_ID", "TESTNET_OPERATOR_KEY");

async function createTopic(): Promise<string> {
  const client = testnetClient(customer); // the customer pays for and owns its topic
  const response = await new TopicCreateTransaction()
    .setTopicMemo("customer ledger (Kashf T1.5 spike)")
    .setSubmitKey(new KeyList([customer.key.publicKey, kashf.key.publicKey], 1))
    .setAdminKey(customer.key.publicKey)
    .setAutoRenewAccountId(customer.id)
    .execute(client);
  const receipt = await response.getReceipt(client);
  client.close();
  if (!receipt.topicId) throw new Error(`topic create: ${receipt.status.toString()}`);
  console.log(`[topic] created ${receipt.topicId.toString()} (payer: customer, admin: customer)`);
  console.log(`[topic] ${hashscan("transaction", response.transactionId.toString())}`);
  return receipt.topicId.toString();
}

/** Submits as `who` (fee payer and only signer). Returns the status code, success or not. */
async function submitAs(name: string, who: Party, topicId: string): Promise<string> {
  const body = encodeMessage({ v: 1, t: "ENTRY", note: "T1.5 spike", by: name });
  const client = testnetClient(who);
  try {
    const response = await new TopicMessageSubmitTransaction()
      .setTopicId(topicId)
      .setMessage(body)
      .setMaxChunks(1)
      .execute(client);
    const link = hashscan("transaction", response.transactionId.toString());
    try {
      const receipt = await response.getReceipt(client);
      console.log(
        `[submit] ${name}: ${receipt.status.toString()} · seq ${receipt.topicSequenceNumber?.toString()} · ${link}`,
      );
      return receipt.status.toString();
    } catch (err) {
      if (err instanceof ReceiptStatusError) {
        console.log(`[submit] ${name}: REJECTED at consensus · ${err.status.toString()} · ${link}`);
        return err.status.toString();
      }
      throw err;
    }
  } catch (err) {
    if (err instanceof StatusError && !(err instanceof ReceiptStatusError)) {
      console.log(`[submit] ${name}: REJECTED at precheck · ${err.status.toString()}`);
      return err.status.toString();
    }
    throw err;
  } finally {
    client.close();
  }
}

const topicId = process.argv[2] ?? (await createTopic());

type MirrorTopic = { submit_key: { _type: string } | null; admin_key: { _type: string } | null };
await sleep(4000); // let the mirror node see the topic
const t = await mirrorGet<MirrorTopic>(`/api/v1/topics/${topicId}`);
console.log(`[topic] mirror: submit key ${t.submit_key?._type}, admin key ${t.admin_key?._type}`);

const results = {
  kashf: await submitAs("kashf", kashf, topicId),
  customer: await submitAs("customer", customer, topicId),
  outsider: await submitAs("outsider", outsider, topicId),
};

await sleep(5000);
const { messages, pages } = await readTopic(topicId, { limit: 1 });
console.log(`[read] ${messages.length} message(s) in ${pages} page(s) of 1`);
for (const m of messages) {
  const by = (m.json as { by?: string } | null)?.by ?? "?";
  console.log(`[read] seq ${m.sequence_number} · payer ${m.payer_account_id} · by ${by}`);
}
const ok =
  results.kashf === "SUCCESS" && results.customer === "SUCCESS" && results.outsider !== "SUCCESS";
console.log(`[result] kashf + customer accepted, outsider refused: ${ok} (${results.outsider})`);
console.log(`[result] ${hashscan("topic", topicId)}`);

// Submits one message to a Kashf topic (ADR-019): one chunk only, KASHF signs and pays (it is the
// topics' submit key), and the receipt must say SUCCESS. Callers pass text from encodeMessage, which
// already refused anything over 1000 bytes.
import { Client, PrivateKey, TopicMessageSubmitTransaction } from "@hiero-ledger/sdk";
import type { Network } from "@kashf/core";
import type { Secret } from "@kashf/core/config";

/** Submits one message text to a topic and returns the transaction ID (SDK form). */
export type Submit = (topicId: string, text: string) => Promise<string>;

/** The real submitter, one SDK client per process. Call `close` on shutdown. */
export function sdkSubmitter(o: { network: Network; accountId: string; key: Secret }): {
  submit: Submit;
  close: () => void;
} {
  const client = (o.network === "mainnet" ? Client.forMainnet() : Client.forTestnet()).setOperator(
    o.accountId,
    PrivateKey.fromStringECDSA(o.key.reveal()),
  );
  return {
    submit: async (topicId, text) => {
      const response = await new TopicMessageSubmitTransaction()
        .setTopicId(topicId)
        .setMessage(text)
        .setMaxChunks(1)
        .execute(client);
      const receipt = await response.getReceipt(client);
      const status = receipt.status.toString();
      if (status !== "SUCCESS") throw new Error(`topic message submit: ${status}`);
      return response.transactionId.toString();
    },
    close: () => client.close(),
  };
}

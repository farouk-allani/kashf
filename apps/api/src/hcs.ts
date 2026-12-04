// ATTEST on kashf-attestations (ADR-019): canonical JSON through encodeMessage (≤1000 bytes, else it
// throws), one chunk only, signed by KASHF (the topic's submit key). The ADR-007 envelope caps HCS
// messages per UTC day (MAX_HCS_MESSAGES_PER_DAY); past the cap nothing is submitted.
import { Client, PrivateKey, TopicMessageSubmitTransaction } from "@hiero-ledger/sdk";
import { encodeMessage, type Attest, type Network } from "@kashf/core";
import type { Secret } from "@kashf/core/config";
import type { AttestPublisher } from "./routes/statement.ts";

/** Counts messages per UTC day, in memory. A restart starts the day's count again. */
export class DailyCap {
  readonly #max: number;
  readonly #now: () => number;
  #day = "";
  #count = 0;

  constructor(max: number, now: () => number = () => Date.now()) {
    this.#max = max;
    this.#now = now;
  }

  /** Takes one slot, or throws when today's cap is reached. */
  take(): void {
    const day = new Date(this.#now()).toISOString().slice(0, 10);
    if (day !== this.#day) {
      this.#day = day;
      this.#count = 0;
    }
    if (this.#count >= this.#max) {
      throw new Error(`the daily HCS cap of ${this.#max} messages is reached`);
    }
    this.#count++;
  }
}

/** Submits one message text to a topic and returns the transaction ID (SDK form). */
export type Submit = (topicId: string, text: string) => Promise<string>;

export function attestPublisher(o: {
  topicId: string;
  cap: DailyCap;
  submit: Submit;
}): AttestPublisher {
  return async (attest: Attest) => {
    const text = encodeMessage(attest);
    o.cap.take();
    return { txId: await o.submit(o.topicId, text) };
  };
}

/** The real submitter: KASHF signs and pays; the receipt must say SUCCESS. */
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

// ATTEST on kashf-attestations (ADR-019): canonical JSON through encodeMessage (≤1000 bytes, else it
// throws), one chunk only, signed by KASHF (the topic's submit key). The ADR-007 envelope caps HCS
// messages per UTC day (MAX_HCS_MESSAGES_PER_DAY); past the cap nothing is submitted. The cap is a
// TopicCap shared with the worker's rules: today's count is read back from both Kashf topics, so a
// restart never resets it (T2.10). The cap and the submitter live in @kashf/hcs.
import { encodeMessage, type Attest } from "@kashf/core";
import type { Submit, TopicCap } from "@kashf/hcs";
import type { AttestPublisher } from "./routes/statement.ts";

export function attestPublisher(o: {
  topicId: string;
  cap: Pick<TopicCap, "take">;
  submit: Submit;
}): AttestPublisher {
  return async (attest: Attest) => {
    const text = encodeMessage(attest);
    await o.cap.take();
    return { txId: await o.submit(o.topicId, text) };
  };
}

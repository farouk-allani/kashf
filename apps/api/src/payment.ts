// Who is paying: read from the signed transfer inside PAYMENT-SIGNATURE, before anything settles
// (ADR-001 Q4). The facilitator settles exactly this transaction, so its one debited account is the
// payer and its transaction ID is the settlement's ID (payTx). This is what the consent check
// (ADR-005) compares with the account to be booked.
import type { PaymentPayload } from "@x402/core/types";
import { inspectHederaTransaction } from "@x402/hedera";

export type PaymentFacts = { payer: string; payTx: string };

export function paymentFacts(payload: PaymentPayload): PaymentFacts | { error: string } {
  const raw = payload.payload["transaction"];
  if (typeof raw !== "string" || raw === "") {
    return { error: "The payment carries no Hedera transaction." };
  }
  let tx;
  try {
    tx = inspectHederaTransaction(raw);
  } catch {
    return { error: "The payment's Hedera transaction could not be read." };
  }
  if (tx.hasNonTransferOperations) {
    return { error: "The payment's Hedera transaction does more than transfer value." };
  }
  const legs = [...tx.hbarTransfers, ...Object.values(tx.tokenTransfers).flat()];
  const debited = [...new Set(legs.filter((l) => BigInt(l.amount) < 0n).map((l) => l.accountId))];
  if (debited.length !== 1 || !debited[0]) {
    return { error: "The payment must come from exactly one account." };
  }
  return { payer: debited[0], payTx: tx.transactionId };
}

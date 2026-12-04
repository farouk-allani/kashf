// Builds real Hedera transfer transactions (no network) as an x402 client puts them in
// PAYMENT-SIGNATURE: frozen, signed by the payer, base64. IDs are made up.
import {
  AccountId,
  Hbar,
  PrivateKey,
  Timestamp,
  TokenId,
  TransactionId,
  TransferTransaction,
} from "@hiero-ledger/sdk";

export const FEE_PAYER = "0.0.7001";

export async function transferBase64(o: {
  legs: [account: string, tinybars: number][];
  tokenLegs?: [token: string, account: string, amount: number][];
  validStart?: number;
}): Promise<{ base64: string; txId: string }> {
  const txId = TransactionId.withValidStart(
    AccountId.fromString(FEE_PAYER),
    // A fixed valid start keeps the ID stable across runs.
    new Timestamp(o.validStart ?? 1796400000, 123),
  );
  const t = new TransferTransaction()
    .setTransactionId(txId)
    .setNodeAccountIds([AccountId.fromString("0.0.3")]);
  for (const [a, v] of o.legs) t.addHbarTransfer(AccountId.fromString(a), Hbar.fromTinybars(v));
  for (const [tok, a, v] of o.tokenLegs ?? []) {
    t.addTokenTransfer(TokenId.fromString(tok), AccountId.fromString(a), v);
  }
  t.freeze();
  await t.sign(PrivateKey.generateECDSA());
  return { base64: Buffer.from(t.toBytes()).toString("base64"), txId: txId.toString() };
}

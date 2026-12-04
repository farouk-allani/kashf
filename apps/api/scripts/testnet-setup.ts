// Testnet only: lets KASHF_TESTNET receive testnet USDC (ADR-016: testnet statements are paid in
// testnet USDC). Idempotent: if the token is already associated, nothing is sent.
//   pnpm --filter api testnet:setup
import { Client, PrivateKey, TokenAssociateTransaction } from "@hiero-ledger/sdk";
import { hashscanTx } from "@kashf/core";
import { loadConfigOrExit } from "@kashf/core/config";

const cfg = loadConfigOrExit({ signer: true });
if (cfg.network !== "testnet" || !cfg.signer) {
  throw new Error("testnet-setup runs on testnet only (KASHF_NETWORK=testnet)");
}
const { accountId, key } = cfg.signer;
const r = (await (
  await fetch(`${cfg.mirrorUrl}/api/v1/accounts/${accountId}/tokens?token.id=${cfg.usdcTokenId}`)
).json()) as { tokens: unknown[] };
if (r.tokens.length > 0) {
  console.log("KASHF_TESTNET already holds testnet USDC's association: unchanged");
} else {
  const privateKey = PrivateKey.fromStringECDSA(key.reveal());
  const client = Client.forTestnet().setOperator(accountId, privateKey);
  const tx = await new TokenAssociateTransaction()
    .setAccountId(accountId)
    .setTokenIds([cfg.usdcTokenId])
    .freezeWith(client)
    .sign(privateKey);
  const response = await tx.execute(client);
  const receipt = await response.getReceipt(client);
  client.close();
  console.log(`TOKENASSOCIATE ${receipt.status.toString()} (testnet)`);
  console.log(hashscanTx("testnet", response.transactionId.toString()));
}

// T1.5 setup (testnet, idempotent): KASHF's testnet account and its two topics.
//   pnpm --filter @kashf/spike-hcs topics   (node --env-file=../../.env src/setup.ts)
// 1. KASHF_TESTNET: ECDSA key with its EVM alias, created and funded by TESTNET_OPERATOR.
// 2. kashf-attestations and kashf-ledger: submit key and admin key KASHF, created and paid by KASHF.
// IDs and the key go straight into .env; the key is never printed. A second run creates nothing.
import {
  AccountCreateTransaction,
  Hbar,
  PrivateKey,
  TopicCreateTransaction,
  TopicId,
} from "@hiero-ledger/sdk";
import {
  type Party,
  assertTestnet,
  hashscan,
  mirrorGet,
  optional,
  party,
  saveToEnv,
  sleep,
  testnetClient,
} from "./env.ts";

type MirrorAccount = { account: string; evm_address: string | null; key: { _type: string } };
type MirrorTopic = {
  topic_id: string;
  memo: string;
  submit_key: { _type: string; key: string } | null;
  admin_key: { _type: string; key: string } | null;
  auto_renew_account: string | null;
};

assertTestnet();
const operator = party("TESTNET_OPERATOR_ID", "TESTNET_OPERATOR_KEY");

async function ensureKashf(): Promise<Party> {
  if (optional("KASHF_TESTNET_ID")) {
    console.log("[kashf] KASHF_TESTNET_ID already set: unchanged");
    return party("KASHF_TESTNET_ID", "KASHF_TESTNET_KEY");
  }
  const key = PrivateKey.generateECDSA();
  const client = testnetClient(operator);
  const response = await new AccountCreateTransaction()
    .setECDSAKeyWithAlias(key)
    .setInitialBalance(new Hbar(20))
    .setAccountMemo("Kashf (testnet)")
    .execute(client);
  const receipt = await response.getReceipt(client);
  client.close();
  if (receipt.status.toString() !== "SUCCESS" || !receipt.accountId) {
    throw new Error(`account create: ${receipt.status.toString()}`);
  }
  // Save before anything else can fail, so a rerun never creates a second account.
  saveToEnv("KASHF_TESTNET_KEY", key.toStringRaw());
  saveToEnv("KASHF_TESTNET_ID", receipt.accountId.toString());
  console.log(`[kashf] created ${receipt.accountId.toString()} (payer: operator)`);
  console.log(`[kashf] ${hashscan("transaction", response.transactionId.toString())}`);
  return { id: receipt.accountId, key };
}

async function checkAlias(kashf: Party): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const a = await mirrorGet<MirrorAccount>(`/api/v1/accounts/${kashf.id.toString()}`);
      const expected = `0x${kashf.key.publicKey.toEvmAddress()}`.toLowerCase();
      const alias = (a.evm_address ?? "").toLowerCase() === expected;
      console.log(`[kashf] mirror: key ${a.key._type}, evm_address is the key alias: ${alias}`);
      return;
    } catch {
      await sleep(1500); // the mirror node lags consensus by a few seconds
    }
  }
  throw new Error("mirror never returned the KASHF account");
}

async function ensureTopic(kashf: Party, envName: string, memo: string): Promise<void> {
  const existing = optional(envName);
  if (existing) {
    console.log(`[topic] ${memo}: ${envName} already set: unchanged`);
    return;
  }
  const client = testnetClient(kashf); // Kashf pays for its own topics (a cost in its books)
  const response = await new TopicCreateTransaction()
    .setTopicMemo(memo)
    .setSubmitKey(kashf.key.publicKey)
    .setAdminKey(kashf.key.publicKey)
    .setAutoRenewAccountId(kashf.id)
    .execute(client);
  const receipt = await response.getReceipt(client);
  client.close();
  if (receipt.status.toString() !== "SUCCESS" || !receipt.topicId) {
    throw new Error(`topic create ${memo}: ${receipt.status.toString()}`);
  }
  saveToEnv(envName, receipt.topicId.toString());
  console.log(`[topic] ${memo}: created ${receipt.topicId.toString()} (payer: KASHF)`);
  console.log(`[topic] ${hashscan("transaction", response.transactionId.toString())}`);
}

async function checkTopic(kashf: Party, envName: string): Promise<void> {
  const id = TopicId.fromString(optional(envName) ?? "");
  const kashfKey = kashf.key.publicKey.toStringRaw();
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const t = await mirrorGet<MirrorTopic>(`/api/v1/topics/${id.toString()}`);
      console.log(
        `[topic] mirror ${t.memo}: submit key is KASHF: ${t.submit_key?.key === kashfKey}, ` +
          `admin key is KASHF: ${t.admin_key?.key === kashfKey}, ` +
          `auto-renew KASHF: ${t.auto_renew_account === kashf.id.toString()} · ` +
          hashscan("topic", t.topic_id),
      );
      return;
    } catch {
      await sleep(1500);
    }
  }
  throw new Error(`mirror never returned topic ${id.toString()}`);
}

const kashf = await ensureKashf();
await checkAlias(kashf);
await ensureTopic(kashf, "TESTNET_ATTEST_TOPIC_ID", "kashf-attestations");
await ensureTopic(kashf, "TESTNET_LEDGER_TOPIC_ID", "kashf-ledger");
await checkTopic(kashf, "TESTNET_ATTEST_TOPIC_ID");
await checkTopic(kashf, "TESTNET_LEDGER_TOPIC_ID");

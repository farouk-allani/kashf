// T1.4 step: the demo entity's two declared Hedera testnet accounts, DEMO_SELLER and DEMO_TREASURY:
// ECDSA keys created WITH their EVM alias (ENSIP-28 consent is ecrecover against that address),
// created and funded by TESTNET_OPERATOR, memo labelled as a demo. T1.7 reuses them.
// Idempotent: an account already in .env is only checked. Keys go straight to .env, never printed.
//   pnpm --filter @kashf/spike-ens demo-accounts
import { AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey } from "@hiero-ledger/sdk";
import { need, saveToEnv, setting } from "./env.ts";

type MirrorAccount = { account: string; evm_address: string | null; key: { _type: string } };

if ((process.env["KASHF_NETWORK"] ?? "testnet") !== "testnet") {
  throw new Error("demo accounts are testnet only (KASHF_NETWORK=testnet)");
}
const mirror = need("TESTNET_MIRROR_URL");
const rpc = need("HEDERA_TESTNET_RPC_URL");
const hashscan = (kind: string, id: string) => `https://hashscan.io/testnet/${kind}/${id}`;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function mirrorAccount(id: string): Promise<MirrorAccount> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const res = await fetch(`${mirror}/api/v1/accounts/${id}`);
    if (res.ok) return (await res.json()) as MirrorAccount;
    await sleep(1500); // the mirror lags consensus by a few seconds
  }
  throw new Error(`mirror never returned ${id}`);
}

/** eth_getCode on Hedera's JSON-RPC relay: ENSIP-28 takes the ERC-1271 path if this is not empty. */
async function evmCode(evm: string): Promise<string> {
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getCode", params: [evm, "latest"] }),
  });
  const body = (await res.json()) as { result?: string; error?: { message: string } };
  if (!body.result) throw new Error(`eth_getCode: ${body.error?.message ?? res.status}`);
  return body.result;
}

const operator = {
  id: AccountId.fromString(need("TESTNET_OPERATOR_ID")),
  key: PrivateKey.fromStringECDSA(need("TESTNET_OPERATOR_KEY")),
};

for (const role of ["DEMO_SELLER", "DEMO_TREASURY"] as const) {
  const idVar = `${role}_ID`;
  const keyVar = `${role}_KEY`;
  let id = setting(idVar);
  if (id) {
    console.log(`[${role}] already in .env: ${id}`);
  } else {
    const key = PrivateKey.generateECDSA();
    const client = Client.forTestnet().setOperator(operator.id, operator.key);
    const response = await new AccountCreateTransaction()
      .setECDSAKeyWithAlias(key)
      .setInitialBalance(new Hbar(5))
      .setAccountMemo(`Kashf demo entity: ${role.toLowerCase().replace("_", " ")} (test fixture)`)
      .execute(client);
    const receipt = await response.getReceipt(client);
    client.close();
    if (receipt.status.toString() !== "SUCCESS" || !receipt.accountId) {
      throw new Error(`account create: ${receipt.status.toString()}`);
    }
    // Save before anything else can fail, so a rerun never creates a second account.
    saveToEnv(keyVar, key.toStringRaw());
    saveToEnv(idVar, receipt.accountId.toString());
    id = receipt.accountId.toString();
    console.log(`[${role}] created ${id} (payer: operator)`);
    console.log(`  ${hashscan("transaction", response.transactionId.toString())}`);
  }

  const key = PrivateKey.fromStringECDSA(need(keyVar));
  const expected = `0x${key.publicKey.toEvmAddress()}`.toLowerCase();
  const account = await mirrorAccount(id);
  const aliased = (account.evm_address ?? "").toLowerCase() === expected;
  console.log(`  ${hashscan("account", id)}`);
  console.log(`  key ${account.key._type}; evm_address is the key alias: ${aliased ? "✓" : "✗"}`);
  if (!aliased)
    throw new Error(`${role}: no key-derived EVM alias, ENSIP-28 consent cannot verify`);
  const code = await evmCode(expected);
  console.log(
    `  eth_getCode on the relay: ${code === "0x" ? "empty (ecrecover path) ✓" : `${(code.length - 2) / 2} bytes ✗`}`,
  );
}

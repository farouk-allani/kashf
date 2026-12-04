// T1.8: Kashf on Hedera mainnet, one step at a time (ADR-007). Every transaction is confirmed by
// Farouk in the session first; steps that sign need `--confirm <step>` so nothing is sent by
// accident. Idempotent: a step already done changes nothing.
//   pnpm --filter @kashf/cli setup:mainnet key        generate KASHF's ECDSA key into .env (no tx)
//   pnpm --filter @kashf/cli setup:mainnet verify     after Farouk's transfer: creator + capital check
//   pnpm --filter @kashf/cli setup:mainnet associate -- --confirm associate   USDC association (≈$0.05)
//   pnpm --filter @kashf/cli setup:mainnet topics -- --confirm topics         2 topics (≈$0.01 each)
//   pnpm --filter @kashf/cli setup:mainnet lock-associations -- --confirm lock-associations
//                                                    max automatic token associations → 0 (≈$0.0002)
// The key goes straight into .env and is never printed; only the public EVM address is shown.
import {
  AccountId,
  AccountUpdateTransaction,
  Client,
  Hbar,
  PrivateKey,
  TokenAssociateTransaction,
  TokenId,
  TopicCreateTransaction,
  type TransactionId,
} from "@hiero-ledger/sdk";
import { type MirrorTx, checkCapital, creditsFrom } from "./capital.ts";
import { hashscanAccount, hashscanTopic, hashscanTx } from "@kashf/core";
import { need, optional, saveToEnv } from "./env.ts";

type MirrorAccount = {
  account: string;
  created_timestamp: string;
  evm_address: string | null;
  key: { _type: string; key: string } | null;
  balance: { balance: number; tokens?: { token_id: string; balance: number }[] };
  max_automatic_token_associations?: number;
};
type Page = { transactions?: (MirrorTx & { transaction_id: string })[]; links?: { next?: string } };

/** Mainnet mirror GET; 404 → null. The mirror lags consensus by a few seconds. */
async function mirror<T>(path: string): Promise<T | null> {
  const res = await fetch(`${need("MAINNET_MIRROR_URL")}${path}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`mirror ${res.status} on ${path}`);
  return (await res.json()) as T;
}

async function allTransactions(account: string, from: string) {
  const txs: NonNullable<Page["transactions"]> = [];
  let next: string | undefined =
    `/api/v1/transactions?account.id=${account}&timestamp=gte:${from}&order=asc&limit=100`;
  for (let i = 0; next && i < 20; i++) {
    const page: Page | null = await mirror<Page>(next);
    txs.push(...(page?.transactions ?? []));
    next = page?.links?.next;
  }
  return txs;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A signing step runs only with `--confirm <step>`: Farouk's yes is given in the session first. */
function confirmed(step: string): void {
  const i = process.argv.indexOf("--confirm");
  if (i < 0 || process.argv[i + 1] !== step) {
    throw new Error(
      `${step} signs a mainnet transaction: rerun with --confirm ${step} after Farouk's yes`,
    );
  }
}

/** A mainnet client paid and signed by KASHF (its own costs, in its own books). */
function kashfClient(): { client: Client; id: AccountId; key: PrivateKey } {
  const id = AccountId.fromString(need("KASHF_MAINNET_ID"));
  const key = kashfKey();
  return { client: Client.forMainnet().setOperator(id, key), id, key };
}

/** ADR-007 floor: never sign if KASHF would end up near MIN_BALANCE_HBAR. */
async function assertAboveFloor(id: string, feeHbar: number): Promise<number> {
  const info = await mirror<MirrorAccount>(`/api/v1/accounts/${id}?transactions=false`);
  const hbar = (info?.balance.balance ?? 0) / 1e8;
  const floor = Number(need("MIN_BALANCE_HBAR"));
  if (hbar - feeHbar < floor) {
    throw new Error(`balance ${hbar} HBAR − fee ${feeHbar} would cross MIN_BALANCE_HBAR ${floor}`);
  }
  return hbar;
}

/**
 * Reads the transaction back from the mirror: every record under its ID (a hollow account's first
 * transaction also carries the CRYPTOUPDATEACCOUNT that sets its key) and the total fee charged.
 */
async function readBack(txId: TransactionId): Promise<string> {
  const [payer, rest] = txId.toString().split("@");
  const mirrorId = `${payer}-${(rest ?? "").replace(".", "-")}`;
  for (let i = 0; i < 15; i++) {
    const page = await mirror<{
      transactions?: { name: string; result: string; charged_tx_fee: number }[];
    }>(`/api/v1/transactions/${mirrorId}`);
    const txs = page?.transactions ?? [];
    if (txs.length) {
      const fee = txs.reduce((t, x) => t + x.charged_tx_fee, 0) / 1e8;
      return `${txs.map((x) => `${x.name} ${x.result}`).join(" + ")}, fee ${fee} HBAR`;
    }
    await sleep(2000);
  }
  return "not on the mirror yet";
}

function kashfKey(): PrivateKey {
  return PrivateKey.fromStringECDSA(need("KASHF_MAINNET_KEY"));
}

/** Step 1: KASHF's key. Reused if present; the EVM address is what Farouk sends the capital to. */
function key(): void {
  if (optional("KASHF_MAINNET_KEY")) {
    console.log("[key] KASHF_MAINNET_KEY already set: unchanged");
  } else {
    saveToEnv("KASHF_MAINNET_KEY", PrivateKey.generateECDSA().toStringRaw());
    console.log("[key] new ECDSA key saved to .env as KASHF_MAINNET_KEY (not printed)");
  }
  const evm = `0x${kashfKey().publicKey.toEvmAddress()}`;
  console.log(`[key] KASHF's EVM address (public): ${evm}`);
  if (!optional("KASHF_MAINNET_ID")) {
    console.log(
      `[key] next: from FAROUK_MAINNET_WALLET_ID, send at most ${need("KASHF_CAPITAL_HBAR")} HBAR ` +
        "to that address (owner capital, ADR-007). The transfer creates KASHF on mainnet with " +
        "this key's EVM alias; then run `setup:mainnet verify`.",
    );
  }
}

/**
 * Step 2: after Farouk's transfer. Finds KASHF by its EVM address, checks that his wallet created
 * it and that everything it received is his capital within the caps (ADR-007), then saves its ID.
 */
async function verify(): Promise<void> {
  const key = kashfKey();
  const evm = `0x${key.publicKey.toEvmAddress()}`;
  const info = await mirror<MirrorAccount>(`/api/v1/accounts/${evm}?transactions=false`);
  if (!info) {
    console.log(`[verify] no account at ${evm} yet: send the capital first, then rerun`);
    return;
  }
  const created = await mirror<Page>(`/api/v1/transactions?timestamp=${info.created_timestamp}`);
  const creation = created?.transactions?.[0];
  const creator = creation?.transaction_id.split("-")[0] ?? null;
  const credits = creditsFrom(
    info.account,
    await allTransactions(info.account, info.created_timestamp),
  );
  const usdc = need("MAINNET_USDC_TOKEN_ID");
  const check = checkCapital({
    account: info.account,
    creator,
    owner: need("FAROUK_MAINNET_WALLET_ID"),
    evmAliasMatchesKey: (info.evm_address ?? "").toLowerCase() === evm.toLowerCase(),
    credits,
    capHbarTinybars: BigInt(Math.round(Number(need("KASHF_CAPITAL_HBAR")) * 1e8)),
    capUsdcUnits: BigInt(Math.round(Number(need("KASHF_CAPITAL_USDC")) * 1e6)),
    usdcTokenId: usdc,
  });
  console.log(
    `[verify] KASHF = ${info.account} · creator ${creator === need("FAROUK_MAINNET_WALLET_ID") ? "FAROUK_MAINNET_WALLET_ID" : creator} · ` +
      `key ${info.key?._type ?? "none yet (hollow until KASHF signs its first transaction)"}`,
  );
  console.log(
    `[verify] owner capital received: ${Number(check.hbarTinybars) / 1e8} HBAR, ` +
      `${Number(check.usdcUnits) / 1e6} USDC · balance now ${info.balance.balance / 1e8} HBAR`,
  );
  if (creation) {
    console.log(`[verify] creation (mainnet): ${hashscanTx("mainnet", creation.transaction_id)}`);
  }
  console.log(`[verify] account (mainnet): ${hashscanAccount("mainnet", info.account)}`);
  for (const u of check.unsolicited) {
    console.log(
      `[verify] unsolicited: ${u.asset === "HBAR" ? `${Number(u.amount) / 1e8} HBAR` : `${u.amount} of ${u.asset}`} ` +
        `at ${u.at} from a third party (not owner capital, not revenue; Kashf's books will show it)`,
    );
  }
  if (check.problems.length) {
    for (const p of check.problems) console.log(`[verify] PROBLEM: ${p}`);
    throw new Error("KASHF does not match the ADR-007 envelope: stop and tell Farouk");
  }
  if (optional("KASHF_MAINNET_ID") === info.account) {
    console.log("[verify] KASHF_MAINNET_ID already set: unchanged");
  } else {
    saveToEnv("KASHF_MAINNET_ID", info.account);
    console.log("[verify] KASHF_MAINNET_ID saved to .env");
  }
}

/**
 * Step 3: associate mainnet USDC, signed and paid by KASHF. For an account created by a transfer
 * to its EVM address this first transaction also sets its key (hollow → complete, T1.3).
 */
async function associate(): Promise<void> {
  const id = need("KASHF_MAINNET_ID");
  const usdc = need("MAINNET_USDC_TOKEN_ID");
  const rel = await mirror<{ tokens?: { token_id: string }[] }>(
    `/api/v1/accounts/${id}/tokens?token.id=${usdc}`,
  );
  if (rel?.tokens?.some((t) => t.token_id === usdc)) {
    console.log("[associate] USDC already associated: unchanged");
  } else {
    confirmed("associate");
    const before = await assertAboveFloor(id, 2);
    const k = kashfClient();
    const response = await new TokenAssociateTransaction()
      .setAccountId(k.id)
      .setTokenIds([TokenId.fromString(usdc)])
      .setMaxTransactionFee(new Hbar(2))
      .execute(k.client);
    const receipt = await response.getReceipt(k.client);
    k.client.close();
    console.log(`[associate] ${receipt.status.toString()} (balance before ${before} HBAR)`);
    console.log(`[associate] mirror: ${await readBack(response.transactionId)}`);
    console.log(
      `[associate] tx (mainnet): ${hashscanTx("mainnet", response.transactionId.toString())}`,
    );
  }
  for (let i = 0; i < 15; i++) {
    const info = await mirror<MirrorAccount>(`/api/v1/accounts/${id}?transactions=false`);
    const tokens = await mirror<{ tokens?: { token_id: string }[] }>(
      `/api/v1/accounts/${id}/tokens?token.id=${usdc}`,
    );
    const hasKey = info?.key?._type === "ECDSA_SECP256K1";
    const hasUsdc = Boolean(tokens?.tokens?.some((t) => t.token_id === usdc));
    if (hasKey && hasUsdc) {
      console.log(
        "[associate] mirror: key ECDSA_SECP256K1 set (no longer hollow), USDC associated",
      );
      return;
    }
    await sleep(2000);
  }
  throw new Error("mirror does not show the key and the USDC association yet: rerun to check");
}

type MirrorTopic = {
  topic_id: string;
  memo: string;
  submit_key: { key: string } | null;
  admin_key: { key: string } | null;
  auto_renew_account: string | null;
};

/**
 * Step 4: Kashf's two topics (ADR-019): submit key, admin key and auto-renew account = KASHF, so
 * only Kashf writes, and its submit key can be rotated if the key ever leaks. Paid by KASHF.
 */
async function topics(): Promise<void> {
  const wanted: [envName: string, memo: string][] = [
    ["MAINNET_ATTEST_TOPIC_ID", "kashf-attestations"],
    ["MAINNET_LEDGER_TOPIC_ID", "kashf-ledger"],
  ];
  for (const [envName, memo] of wanted) {
    if (optional(envName)) {
      console.log(`[topics] ${memo}: ${envName} already set: unchanged`);
      continue;
    }
    confirmed("topics");
    await assertAboveFloor(need("KASHF_MAINNET_ID"), 5);
    const k = kashfClient();
    const response = await new TopicCreateTransaction()
      .setTopicMemo(memo)
      .setSubmitKey(k.key.publicKey)
      .setAdminKey(k.key.publicKey)
      .setAutoRenewAccountId(k.id)
      .setMaxTransactionFee(new Hbar(5))
      .execute(k.client);
    const receipt = await response.getReceipt(k.client);
    k.client.close();
    if (receipt.status.toString() !== "SUCCESS" || !receipt.topicId) {
      throw new Error(`topic ${memo}: ${receipt.status.toString()}`);
    }
    // Save before anything else can fail, so a rerun never creates a second topic.
    saveToEnv(envName, receipt.topicId.toString());
    console.log(
      `[topics] ${memo}: created ${receipt.topicId.toString()}, ${envName} saved to .env`,
    );
    console.log(`[topics] mirror: ${await readBack(response.transactionId)}`);
    console.log(
      `[topics] tx (mainnet): ${hashscanTx("mainnet", response.transactionId.toString())}`,
    );
  }
  const kashf = kashfKey().publicKey.toStringRaw();
  for (const [envName] of wanted) {
    const id = need(envName);
    let t: MirrorTopic | null = null;
    for (let i = 0; i < 15 && !t; i++) {
      t = await mirror<MirrorTopic>(`/api/v1/topics/${id}`);
      if (!t) await sleep(2000);
    }
    if (!t) throw new Error(`mirror does not show topic ${id} yet: rerun to check`);
    const ok =
      t.submit_key?.key === kashf &&
      t.admin_key?.key === kashf &&
      t.auto_renew_account === need("KASHF_MAINNET_ID");
    console.log(
      `[topics] mirror ${t.memo}: submit, admin and auto-renew are KASHF: ${ok} · ` +
        `topic (mainnet): ${hashscanTopic("mainnet", t.topic_id)}`,
    );
    if (!ok) throw new Error(`topic ${t.memo} keys are not KASHF's: stop and tell Farouk`);
  }
}

/**
 * Step 5 (Farouk's yes, Dec 4): KASHF's max automatic token associations -1 (unlimited) → 0, so no
 * one can airdrop a token into Kashf's books. USDC is associated explicitly and stays. Paid by KASHF.
 */
async function lockAssociations(): Promise<void> {
  const id = need("KASHF_MAINNET_ID");
  const read = () => mirror<MirrorAccount>(`/api/v1/accounts/${id}?transactions=false`);
  const before = (await read())?.max_automatic_token_associations;
  if (before === 0) {
    console.log("[lock-associations] max automatic token associations already 0: unchanged");
    return;
  }
  console.log(`[lock-associations] max automatic token associations now ${before}; setting 0`);
  confirmed("lock-associations");
  const balance = await assertAboveFloor(id, 1);
  const k = kashfClient();
  const response = await new AccountUpdateTransaction()
    .setAccountId(k.id)
    .setMaxAutomaticTokenAssociations(0)
    .setMaxTransactionFee(new Hbar(1))
    .execute(k.client);
  const receipt = await response.getReceipt(k.client);
  k.client.close();
  console.log(`[lock-associations] ${receipt.status.toString()} (balance before ${balance} HBAR)`);
  console.log(`[lock-associations] mirror: ${await readBack(response.transactionId)}`);
  console.log(
    `[lock-associations] tx (mainnet): ${hashscanTx("mainnet", response.transactionId.toString())}`,
  );
  for (let i = 0; i < 15; i++) {
    const after = (await read())?.max_automatic_token_associations;
    if (after === 0) {
      console.log("[lock-associations] mirror: max automatic token associations 0");
      return;
    }
    await sleep(2000);
  }
  throw new Error("mirror does not show max automatic token associations 0 yet: rerun to check");
}

const steps: Record<string, () => void | Promise<void>> = {
  key,
  verify,
  associate,
  topics,
  "lock-associations": lockAssociations,
};
const step = process.argv[2] ?? "";
const run = steps[step];
if (!run) {
  throw new Error(`usage: setup-mainnet.ts <${Object.keys(steps).join("|")}>`);
}
await run();

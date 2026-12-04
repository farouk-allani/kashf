// T1.8: Kashf on Hedera mainnet, one step at a time (ADR-007). Every transaction is confirmed by
// Farouk in the session first; steps that sign need `--confirm <step>` so nothing is sent by
// accident. Idempotent: a step already done changes nothing.
//   pnpm --filter @kashf/cli setup:mainnet key        generate KASHF's ECDSA key into .env (no tx)
//   pnpm --filter @kashf/cli setup:mainnet verify     after Farouk's transfer: creator + capital check
// The key goes straight into .env and is never printed; only the public EVM address is shown.
import { PrivateKey } from "@hiero-ledger/sdk";
import { type MirrorTx, checkCapital, creditsFrom } from "./capital.ts";
import { hashscan, need, optional, saveToEnv, txIdForHashscan } from "./env.ts";

type MirrorAccount = {
  account: string;
  created_timestamp: string;
  evm_address: string | null;
  key: { _type: string; key: string } | null;
  balance: { balance: number; tokens?: { token_id: string; balance: number }[] };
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
    console.log(
      `[verify] creation (mainnet): ${hashscan("mainnet", "transaction", txIdForHashscan(creation.transaction_id))}`,
    );
  }
  console.log(`[verify] account (mainnet): ${hashscan("mainnet", "account", info.account)}`);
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

const steps: Record<string, () => void | Promise<void>> = { key, verify };
const step = process.argv[2] ?? "";
const run = steps[step];
if (!run) {
  throw new Error(`usage: setup-mainnet.ts <${Object.keys(steps).join("|")}>`);
}
await run();

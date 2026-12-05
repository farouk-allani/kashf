// The only environment the page build may read. Everything here ends up in a public bundle, so the
// list names public values only: account and topic IDs, mirror URLs, the method's parameters and the
// API's address. A test refuses any name that could hold a key. Vite's own `import.meta.env` import
// is switched off (vite.config.ts), so nothing outside this list can reach the page.

export const PUBLIC_ENV_NAMES = [
  "WEB_DEFAULT_NETWORK",
  "API_PUBLIC_URL",
  "MAINNET_API_PUBLIC_URL",
  "TESTNET_API_PUBLIC_URL",
  "MIRROR_MAX_RPS",
  "MIRROR_REQUEST_BUDGET",
  "LINEAGE_HOPS",
  "HUB_MIN_CREATIONS",
  "FUNDING_WINDOW_DAYS",
  "MAINNET_MIRROR_URL",
  "MAINNET_USDC_TOKEN_ID",
  "FACILITATOR_FEE_PAYERS",
  "KASHF_MAINNET_ID",
  "MAINNET_ATTEST_TOPIC_ID",
  "MAINNET_LEDGER_TOPIC_ID",
  "TESTNET_MIRROR_URL",
  "TESTNET_USDC_TOKEN_ID",
  "TESTNET_FACILITATOR_FEE_PAYERS",
  "KASHF_TESTNET_ID",
  "TESTNET_ATTEST_TOPIC_ID",
  "TESTNET_LEDGER_TOPIC_ID",
  // ENS, read live in the browser (T3.2): a public RPC with no key, the UniversalResolver, Kashf's
  // own name, the labelled demo entity's name, the text key Kashf writes (ENS_RECORD_KEY, renamed
  // because a public name never says KEY) and each Hedera network's EVM chain ID and JSON-RPC relay.
  "VITE_ENS_RPC_URL",
  "ENS_UNIVERSAL_RESOLVER",
  "KASHF_ENS_NAME",
  "DEMO_ENTITY_ENS_NAME",
  "ENS_KASHF_RECORD",
  "HEDERA_MAINNET_EVM_CHAIN_ID",
  "HEDERA_TESTNET_EVM_CHAIN_ID",
  "HEDERA_MAINNET_RPC_URL",
  "HEDERA_TESTNET_RPC_URL",
] as const;

export type PublicEnvName = (typeof PUBLIC_ENV_NAMES)[number];
export type PublicEnv = Partial<Record<PublicEnvName, string>>;

/** A name that could hold a secret. The list above must never match it. */
export const SECRET_NAME = /KEY|SECRET|PRIVATE|PASSWORD|MNEMONIC|SEED|TOKEN(?!_ID)/;

/** Copies the listed names (trimmed, non-empty) and nothing else. */
export function pickPublicEnv(env: Record<string, string | undefined>): PublicEnv {
  const out: PublicEnv = {};
  for (const name of PUBLIC_ENV_NAMES) {
    if (SECRET_NAME.test(name)) throw new Error(`${name} looks like a secret; it cannot be public`);
    const value = env[name]?.trim();
    if (value) out[name] = value;
  }
  return out;
}

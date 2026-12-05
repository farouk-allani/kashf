// The page's configuration, from the public environment the build copied in (public-env.ts). A
// network is offered only when everything it needs is set; the page says what is missing instead
// of guessing.
import { AccountId, FacilitatorEntry, Network } from "@kashf/core";
import { z } from "zod";
import type { PublicEnv } from "../public-env.ts";

declare const __KASHF_PUBLIC_ENV__: PublicEnv;

export type NetworkConfig = {
  network: Network;
  mirrorUrl: string;
  usdcTokenId: string;
  /** `0.0.x` or `0.0.x@<consensus ts>` (ADR-029): gather resolves them at each statement's asOf. */
  facilitatorFeePayers: string[];
  kashfAccount: string;
  attestTopic: string;
  ledgerTopic: string;
  /** The hosted API serving this network (quote links), or null when none is set. */
  apiUrl: string | null;
  /** ENSIP-28 lists this network's accounts under its EVM chain ID; null when not set. */
  evmChainId: number | null;
  /** The network's public JSON-RPC relay (code and ERC-1271 checks for ENSIP-28); null when not set. */
  rpcUrl: string | null;
};

/** ENS, resolved live in the browser (T3.2). Null when the build has no ENS settings. */
export type EnsConfig = {
  rpcUrl: string;
  universalResolver: `0x${string}`;
  /** Kashf's own name: its address holds the grant, its records say where to buy a statement. */
  kashfName: string;
  /** The text key Kashf writes on an entity's name. */
  recordKey: string;
  /** The labelled demo entity, offered as an example; null when not set. */
  demoName: string | null;
};

export type WebConfig = {
  defaultNetwork: Network;
  networks: Partial<Record<Network, NetworkConfig>>;
  params: { hops: number; hubMin: number; fundingWindowDays: number };
  mirror: { maxRps: number; requestBudget: number };
  ens: EnsConfig | null;
};

export type ConfigResult = { ok: true; config: WebConfig } | { ok: false; problems: string[] };

const positiveInt = z.coerce.number().int().positive();
const url = z.url({ protocol: /^https?$/ }).transform((u) => u.replace(/\/+$/, ""));
/** Facilitator fee payers: `0.0.x` or `0.0.x@<since>` (ADR-029), resolved per statement. */
const idList = z
  .string()
  .transform((s) => s.split(",").map((x) => x.trim()))
  .pipe(z.array(FacilitatorEntry).min(1))
  .transform((ids) => [...new Set(ids)].sort());

const Common = z.object({
  MIRROR_MAX_RPS: positiveInt,
  MIRROR_REQUEST_BUDGET: positiveInt,
  LINEAGE_HOPS: positiveInt,
  HUB_MIN_CREATIONS: positiveInt,
  FUNDING_WINDOW_DAYS: positiveInt,
});

const NAMES = {
  mainnet: {
    mirrorUrl: "MAINNET_MIRROR_URL",
    usdcTokenId: "MAINNET_USDC_TOKEN_ID",
    facilitatorFeePayers: "FACILITATOR_FEE_PAYERS",
    kashfAccount: "KASHF_MAINNET_ID",
    attestTopic: "MAINNET_ATTEST_TOPIC_ID",
    ledgerTopic: "MAINNET_LEDGER_TOPIC_ID",
  },
  testnet: {
    mirrorUrl: "TESTNET_MIRROR_URL",
    usdcTokenId: "TESTNET_USDC_TOKEN_ID",
    facilitatorFeePayers: "TESTNET_FACILITATOR_FEE_PAYERS",
    kashfAccount: "KASHF_TESTNET_ID",
    attestTopic: "TESTNET_ATTEST_TOPIC_ID",
    ledgerTopic: "TESTNET_LEDGER_TOPIC_ID",
  },
} as const satisfies Record<
  Network,
  Record<keyof Omit<NetworkConfig, "network" | "apiUrl" | "evmChainId" | "rpcUrl">, string>
>;

/** Each network's API. The single API_PUBLIC_URL (one API for the whole page) is read only when no
 *  network has its own, so a view never links to the API of another network. */
const API_NAMES = {
  mainnet: "MAINNET_API_PUBLIC_URL",
  testnet: "TESTNET_API_PUBLIC_URL",
} as const satisfies Record<Network, string>;

function apiUrls(env: PublicEnv, problems: string[]): Record<Network, string | null> {
  const perNetwork = Network.options.some((n) => env[API_NAMES[n]]);
  const out = {} as Record<Network, string | null>;
  for (const network of Network.options) {
    const name = perNetwork ? API_NAMES[network] : "API_PUBLIC_URL";
    const raw = env[name];
    const parsed = raw ? url.safeParse(raw) : null;
    if (parsed && !parsed.success) {
      const problem = `${name}: expected an http(s) URL`;
      if (!problems.includes(problem)) problems.push(problem);
    }
    out[network] = parsed?.success ? parsed.data : null;
  }
  return out;
}

const EVM = {
  mainnet: { chainId: "HEDERA_MAINNET_EVM_CHAIN_ID", rpcUrl: "HEDERA_MAINNET_RPC_URL" },
  testnet: { chainId: "HEDERA_TESTNET_EVM_CHAIN_ID", rpcUrl: "HEDERA_TESTNET_RPC_URL" },
} as const satisfies Record<Network, Record<"chainId" | "rpcUrl", string>>;

function evmOf(env: PublicEnv, network: Network, problems: string[]) {
  const names = EVM[network];
  const chainId = env[names.chainId] ? positiveInt.safeParse(env[names.chainId]) : null;
  const rpcUrl = env[names.rpcUrl] ? url.safeParse(env[names.rpcUrl]) : null;
  if (chainId && !chainId.success) problems.push(`${names.chainId}: expected a whole number`);
  if (rpcUrl && !rpcUrl.success) problems.push(`${names.rpcUrl}: expected an http(s) URL`);
  return {
    evmChainId: chainId?.success ? chainId.data : null,
    rpcUrl: rpcUrl?.success ? rpcUrl.data : null,
  };
}

const ENS_NAMES = [
  "VITE_ENS_RPC_URL",
  "ENS_UNIVERSAL_RESOLVER",
  "KASHF_ENS_NAME",
  "ENS_KASHF_RECORD",
] as const;
const ensName = z
  .string()
  .regex(/^[^\s.]+(\.[^\s.]+)+$/, "expected a dotted ENS name")
  .transform((n) => n.toLowerCase());
const Ens = z.object({
  VITE_ENS_RPC_URL: url,
  ENS_UNIVERSAL_RESOLVER: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/, "expected a 0x address")
    .transform((a) => a as `0x${string}`),
  KASHF_ENS_NAME: ensName,
  ENS_KASHF_RECORD: z.string().regex(/^[a-z0-9-]+$/, "expected one text key"),
  DEMO_ENTITY_ENS_NAME: ensName.optional(),
});

/** ENS is on when its names are set; some set and some missing is a problem, never a guess. */
function ensConfig(env: PublicEnv, problems: string[]): EnsConfig | null {
  if (!ENS_NAMES.some((n) => env[n])) return null;
  const parsed = Ens.safeParse(env);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const name = issue.path.join(".");
      problems.push(
        env[name as keyof PublicEnv] ? `${name}: ${issue.message}` : `${name} is missing`,
      );
    }
    return null;
  }
  const d = parsed.data;
  return {
    rpcUrl: d.VITE_ENS_RPC_URL,
    universalResolver: d.ENS_UNIVERSAL_RESOLVER,
    kashfName: d.KASHF_ENS_NAME,
    recordKey: d.ENS_KASHF_RECORD,
    demoName: d.DEMO_ENTITY_ENS_NAME ?? null,
  };
}

function networkConfig(env: PublicEnv, network: Network, problems: string[]) {
  const n = NAMES[network];
  const schema = z.object({
    [n.mirrorUrl]: url,
    [n.usdcTokenId]: AccountId,
    [n.facilitatorFeePayers]: idList,
    [n.kashfAccount]: AccountId,
    [n.attestTopic]: AccountId,
    [n.ledgerTopic]: AccountId,
  });
  if (!Object.values(n).some((name) => env[name])) return undefined;
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    for (const issue of parsed.error.issues)
      problems.push(`${issue.path.join(".")}: ${issue.message}`);
    return undefined;
  }
  const d = parsed.data as Record<string, string & string[]>;
  return {
    network,
    mirrorUrl: d[n.mirrorUrl],
    usdcTokenId: d[n.usdcTokenId],
    facilitatorFeePayers: d[n.facilitatorFeePayers],
    kashfAccount: d[n.kashfAccount],
    attestTopic: d[n.attestTopic],
    ledgerTopic: d[n.ledgerTopic],
    apiUrl: null,
    evmChainId: null,
    rpcUrl: null,
  } as NetworkConfig;
}

export function parseConfig(env: PublicEnv): ConfigResult {
  const problems: string[] = [];
  const common = Common.safeParse(env);
  if (!common.success) {
    for (const issue of common.error.issues)
      problems.push(`${issue.path.join(".")}: ${issue.message}`);
  }
  const networks: WebConfig["networks"] = {};
  const apis = apiUrls(env, problems);
  for (const network of Network.options) {
    const c = networkConfig(env, network, problems);
    if (c) networks[network] = { ...c, apiUrl: apis[network], ...evmOf(env, network, problems) };
  }
  const ens = ensConfig(env, problems);
  const available = Network.options.filter((n) => networks[n]);
  if (available.length === 0 && problems.length === 0) {
    problems.push("no network is configured (set the MAINNET_* or TESTNET_* names)");
  }
  const wanted = Network.safeParse(env.WEB_DEFAULT_NETWORK);
  const defaultNetwork = wanted.success && networks[wanted.data] ? wanted.data : available[0];
  if (problems.length > 0 || !common.success || !defaultNetwork) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    config: {
      defaultNetwork,
      networks,
      params: {
        hops: common.data.LINEAGE_HOPS,
        hubMin: common.data.HUB_MIN_CREATIONS,
        fundingWindowDays: common.data.FUNDING_WINDOW_DAYS,
      },
      mirror: {
        maxRps: common.data.MIRROR_MAX_RPS,
        requestBudget: common.data.MIRROR_REQUEST_BUDGET,
      },
      ens,
    },
  };
}

/** The configuration this build was made with. */
export const CONFIG: ConfigResult = parseConfig(
  typeof __KASHF_PUBLIC_ENV__ === "undefined" ? {} : __KASHF_PUBLIC_ENV__,
);

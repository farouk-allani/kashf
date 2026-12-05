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
};

export type WebConfig = {
  defaultNetwork: Network;
  networks: Partial<Record<Network, NetworkConfig>>;
  params: { hops: number; hubMin: number; fundingWindowDays: number };
  mirror: { maxRps: number; requestBudget: number };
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
  Record<keyof Omit<NetworkConfig, "network" | "apiUrl">, string>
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
    if (c) networks[network] = { ...c, apiUrl: apis[network] };
  }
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
    },
  };
}

/** The configuration this build was made with. */
export const CONFIG: ConfigResult = parseConfig(
  typeof __KASHF_PUBLIC_ENV__ === "undefined" ? {} : __KASHF_PUBLIC_ENV__,
);

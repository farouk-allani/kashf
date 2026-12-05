// The env loader ("@kashf/core/config"), the one file in @kashf/core that touches Node: it reads
// process.env. Every ID, URL, cap and key comes from the environment (.env.example documents each
// one); nothing has a default in code. An invalid environment stops the process with one line per
// problem, naming the variable and never echoing its value (a value may be a key).
import { z } from "zod";
import { FacilitatorEntry } from "./facilitators.ts";
import { AccountId, Network } from "./ids.ts";
import { HBAR_DECIMALS, USDC_DECIMALS, toSmallest } from "./units.ts";

/** A secret that stays out of logs: String(), JSON and console.log all print "[redacted]". */
export class Secret {
  readonly #value: string;
  constructor(value: string) {
    this.#value = value;
  }
  reveal(): string {
    return this.#value;
  }
  toString(): string {
    return "[redacted]";
  }
  toJSON(): string {
    return "[redacted]";
  }
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return "[redacted]";
  }
}

const text = z.string().trim().min(1, { error: "is empty", abort: true });
const url = text.pipe(z.url({ protocol: /^https?$/, error: "must be an http(s) URL" }));
const account = text.pipe(AccountId);
const accountList = (allowEmpty: boolean) =>
  z
    .string()
    .trim()
    .transform((v) => (v ? v.split(",").map((s) => s.trim()) : []))
    .pipe(
      z.array(AccountId).min(allowEmpty ? 0 : 1, "needs at least one account ID (comma-separated)"),
    );
/** ADR-029: `0.0.x` or `0.0.x@<since>`, comma-separated, at least one. */
const facilitatorList = z
  .string()
  .trim()
  .transform((v) => (v ? v.split(",").map((s) => s.trim()) : []))
  .pipe(z.array(FacilitatorEntry).min(1, "needs at least one account ID (comma-separated)"));
const int = (min: number) =>
  text
    .regex(/^[0-9]+$/, "must be a whole number")
    .transform(Number)
    .refine((v) => v >= min, `must be at least ${min}`);
const decimal = text.regex(/^[0-9]+(\.[0-9]+)?$/, "must be a decimal number like 0.10");
const factor = decimal.transform(Number);
/** A decimal amount → smallest units; more decimals than the asset has is a problem, not a throw. */
const units = (decimals: number, asset: string) =>
  decimal
    .refine((v) => (v.split(".")[1] ?? "").length <= decimals, {
      message: `has more than ${decimals} decimal places (${asset})`,
    })
    .transform((v) => toSmallest(v, decimals));
const usdc = units(USDC_DECIMALS, "USDC");
const hbar = units(HBAR_DECIMALS, "HBAR");
const bool = text.pipe(z.enum(["true", "false"], { error: "must be true or false" }));
const key = text
  .regex(/^(0x)?[0-9a-fA-F]{64,}$/, "must be a hex private key (ECDSA)")
  .transform((v) => new Secret(v));

/** Variables every Kashf process needs, whatever the network. */
const Common = z.object({
  KASHF_NETWORK: text.pipe(z.enum(Network.options, { error: "must be mainnet or testnet" })),
  MIRROR_MAX_RPS: int(1),
  MIRROR_REQUEST_BUDGET: int(1),
  LINEAGE_HOPS: int(1),
  HUB_MIN_CREATIONS: int(1),
  FUNDING_WINDOW_DAYS: int(1),
});

/** Per network, from the MAINNET_* / TESTNET_* names in .env.example. */
const networkSchema = (net: "mainnet" | "testnet") => {
  const P = net === "mainnet" ? "MAINNET" : "TESTNET";
  return z.object({
    [`${P}_MIRROR_URL`]: url,
    [`${P}_FACILITATOR_URL`]: url,
    [`${P}_USDC_TOKEN_ID`]: account,
    [net === "mainnet" ? "FACILITATOR_FEE_PAYERS" : "TESTNET_FACILITATOR_FEE_PAYERS"]:
      facilitatorList,
  });
};

const signerSchema = (net: "mainnet" | "testnet") => {
  const P = net === "mainnet" ? "MAINNET" : "TESTNET";
  return z.object({
    [`KASHF_${P}_ID`]: account,
    [`KASHF_${P}_KEY`]: key,
    [`${P}_ATTEST_TOPIC_ID`]: account,
    [`${P}_LEDGER_TOPIC_ID`]: account,
  });
};

/** The paid service (API + worker): prices, the ADR-007 envelope and the ADR-014 policy. */
const Service = z.object({
  PRICE_BASE_USDC: usdc,
  PRICE_PER_100_TX_USDC: usdc,
  PRICE_CAP_USDC: usdc,
  ACCEPT_HBAR_MAINNET: bool,
  MAX_HCS_MESSAGES_PER_DAY: int(0),
  MAX_INPUT_SPEND_USDC_PER_DAY: usdc,
  MAX_INPUT_PRICE_USDC: usdc,
  MIN_BALANCE_HBAR: hbar,
  NOTE_MIN_BALANCE_USDC: usdc,
  POLICY_LEAN_BALANCE_MULTIPLE: factor,
  POLICY_LEAN_RUNWAY_DAYS: int(1),
  POLICY_COST_WINDOW_DAYS: int(1),
  POLICY_LEAN_PRICE_FACTOR: factor,
  API_PORT: int(1),
  RATE_LIMIT_PER_IP_PER_HOUR: int(1),
});

/**
 * The ADR-008 input supplier, per network: an account ID names a different account on each network,
 * so mainnet reads SUPPLIER_ALLOWLIST and testnet TESTNET_SUPPLIER_ALLOWLIST (like the fee payers).
 * SUPPLIER_URL or SUPPLIER_MODEL empty or absent: no supplier, every note is the template. The
 * testnet list and both supplier values may be absent (hosts set up before T2.9), and absent is the
 * safe side: an empty allowlist refuses every payment.
 */
const supplierSchema = (net: "mainnet" | "testnet") =>
  z.object({
    [net === "mainnet" ? "SUPPLIER_ALLOWLIST" : "TESTNET_SUPPLIER_ALLOWLIST"]:
      net === "mainnet" ? accountList(true) : accountList(true).optional(),
    SUPPLIER_URL: z.union([z.literal(""), url]).optional(),
    SUPPLIER_MODEL: z.string().trim().optional(),
  });

export type Signer = { accountId: string; key: Secret; attestTopic: string; ledgerTopic: string };

export type Config = {
  network: Network;
  mirrorUrl: string;
  facilitatorUrl: string;
  usdcTokenId: string;
  /** Fee-payer entries, `0.0.x` or `0.0.x@<consensus ts>` (ADR-029): resolve with facilitatorsAt. */
  facilitatorFeePayers: string[];
  mirror: { maxRps: number; requestBudget: number };
  books: { hops: number; hubMin: number; fundingWindowDays: number };
  /** Present when loaded with `signer: true` (anything that submits or signs). */
  signer?: Signer;
  /** Present when loaded with `service: true` (API and worker). Amounts in smallest units. */
  service?: {
    price: { base: string; per100Tx: string; cap: string; acceptHbarMainnet: boolean };
    envelope: {
      maxHcsMessagesPerDay: number;
      maxInputSpendPerDay: string;
      maxInputPrice: string;
      minBalanceTinybar: string;
      /** ADR-003/ADR-008: the only accounts Kashf's buyer pays, for this network. */
      supplierAllowlist: string[];
    };
    /** The inference seller the note is bought from (ADR-008); absent: template notes only. */
    supplier?: { url: string; model: string };
    policy: {
      noteMinBalance: string;
      leanBalanceMultiple: number;
      leanRunwayDays: number;
      costWindowDays: number;
      leanPriceFactor: number;
    };
    api: { port: number; rateLimitPerIpPerHour: number };
  };
};

export class ConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Kashf's environment is invalid:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

type Env = Record<string, string | undefined>;

/**
 * One line per issue: the variable's name and the schema's message. Every message is written here
 * or is zod's default, and neither quotes the value, so a key never reaches a terminal or a log.
 */
function problemsOf(error: z.ZodError, env: Env): string[] {
  return error.issues.map((issue) => {
    const name = String(issue.path[0] ?? "?");
    return env[name] === undefined
      ? `${name} is missing (see .env.example)`
      : `${name}: ${issue.message}`;
  });
}

function parse<T extends z.ZodType>(
  schema: T,
  env: Env,
  problems: string[],
): z.infer<T> | undefined {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  problems.push(...problemsOf(result.error, env));
  return undefined;
}

/**
 * Reads and checks the environment. Throws ConfigError listing every problem at once.
 * `signer`: also require KASHF's account, key and topics for the network.
 * `service`: also require prices, the ADR-007 caps and the ADR-014 thresholds.
 */
export function loadConfig(
  env: Env,
  options: { signer?: boolean; service?: boolean } = {},
): Config {
  const problems: string[] = [];
  const common = parse(Common, env, problems);
  if (!common) throw new ConfigError(problems);
  const net = common.KASHF_NETWORK;
  const P = net === "mainnet" ? "MAINNET" : "TESTNET";
  const n = parse(networkSchema(net), env, problems) as Record<string, unknown> | undefined;
  const s = options.signer
    ? (parse(signerSchema(net), env, problems) as Record<string, unknown> | undefined)
    : undefined;
  const svc = options.service ? parse(Service, env, problems) : undefined;
  const sup = options.service
    ? (parse(supplierSchema(net), env, problems) as Record<string, string | string[]> | undefined)
    : undefined;
  if (problems.length || !n) throw new ConfigError(problems);

  const config: Config = {
    network: net,
    mirrorUrl: (n[`${P}_MIRROR_URL`] as string).replace(/\/+$/, ""),
    facilitatorUrl: (n[`${P}_FACILITATOR_URL`] as string).replace(/\/+$/, ""),
    usdcTokenId: n[`${P}_USDC_TOKEN_ID`] as string,
    facilitatorFeePayers: [
      ...(n[
        net === "mainnet" ? "FACILITATOR_FEE_PAYERS" : "TESTNET_FACILITATOR_FEE_PAYERS"
      ] as string[]),
    ].sort(),
    mirror: { maxRps: common.MIRROR_MAX_RPS, requestBudget: common.MIRROR_REQUEST_BUDGET },
    books: {
      hops: common.LINEAGE_HOPS,
      hubMin: common.HUB_MIN_CREATIONS,
      fundingWindowDays: common.FUNDING_WINDOW_DAYS,
    },
  };
  if (s) {
    config.signer = {
      accountId: s[`KASHF_${P}_ID`] as string,
      key: s[`KASHF_${P}_KEY`] as Secret,
      attestTopic: s[`${P}_ATTEST_TOPIC_ID`] as string,
      ledgerTopic: s[`${P}_LEDGER_TOPIC_ID`] as string,
    };
  }
  if (svc) {
    config.service = {
      price: {
        base: svc.PRICE_BASE_USDC,
        per100Tx: svc.PRICE_PER_100_TX_USDC,
        cap: svc.PRICE_CAP_USDC,
        acceptHbarMainnet: svc.ACCEPT_HBAR_MAINNET === "true",
      },
      envelope: {
        maxHcsMessagesPerDay: svc.MAX_HCS_MESSAGES_PER_DAY,
        maxInputSpendPerDay: svc.MAX_INPUT_SPEND_USDC_PER_DAY,
        maxInputPrice: svc.MAX_INPUT_PRICE_USDC,
        minBalanceTinybar: svc.MIN_BALANCE_HBAR,
        supplierAllowlist: [
          ...((sup?.[net === "mainnet" ? "SUPPLIER_ALLOWLIST" : "TESTNET_SUPPLIER_ALLOWLIST"] ??
            []) as string[]),
        ].sort(),
      },
      policy: {
        noteMinBalance: svc.NOTE_MIN_BALANCE_USDC,
        leanBalanceMultiple: svc.POLICY_LEAN_BALANCE_MULTIPLE,
        leanRunwayDays: svc.POLICY_LEAN_RUNWAY_DAYS,
        costWindowDays: svc.POLICY_COST_WINDOW_DAYS,
        leanPriceFactor: svc.POLICY_LEAN_PRICE_FACTOR,
      },
      api: { port: svc.API_PORT, rateLimitPerIpPerHour: svc.RATE_LIMIT_PER_IP_PER_HOUR },
    };
    const supplierUrl = (sup?.SUPPLIER_URL as string | undefined) ?? "";
    const supplierModel = (sup?.SUPPLIER_MODEL as string | undefined) ?? "";
    if (supplierUrl && supplierModel) {
      config.service.supplier = { url: supplierUrl.replace(/\/+$/, ""), model: supplierModel };
    }
  }
  return config;
}

/** loadConfig(process.env), or print every problem to stderr and exit 1. For entry points. */
export function loadConfigOrExit(options: { signer?: boolean; service?: boolean } = {}): Config {
  try {
    return loadConfig(process.env, options);
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    process.stderr.write(`${err.message}\nFix these in .env (see .env.example), then run again.\n`);
    process.exit(1);
  }
}

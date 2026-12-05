// T1.4 spike: every name, address and URL comes from config, never from code.
// Secrets and Kashf's own values come from the repo's .env (node --env-file). Public defaults
// (Sepolia ENSv2 deployments, a public RPC) come from .env.example, which never holds a secret.
// Keys are read here and never printed or logged. Sepolia only.
import { readFileSync, writeFileSync } from "node:fs";
import {
  type Address,
  type Hex,
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
  isHex,
} from "viem";
import { type PrivateKeyAccount, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

export const ENV_FILE = new URL("../../../.env", import.meta.url);
const EXAMPLE_FILE = new URL("../../../.env.example", import.meta.url);

let example: Map<string, string> | undefined;

function exampleValue(name: string): string | undefined {
  if (!example) {
    example = new Map();
    for (const line of readFileSync(EXAMPLE_FILE, "utf8").split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=([^#]*)/.exec(line);
      if (m?.[1] && m[2]?.trim()) example.set(m[1], m[2].trim());
    }
  }
  return example.get(name);
}

/** The value in .env, else the public default in .env.example, else undefined. */
export function setting(name: string): string | undefined {
  return process.env[name]?.trim() || exampleValue(name);
}

export function need(name: string): string {
  const value = setting(name);
  if (!value) throw new Error(`${name} is empty: set it in .env (see .env.example)`);
  return value;
}

export function address(name: string): Address {
  return getAddress(need(name));
}

export function assertSepolia(): void {
  if (need("ENS_CHAIN") !== "sepolia") {
    throw new Error("The T1.4 spike runs on Sepolia only (ENS_CHAIN=sepolia)");
  }
}

export const publicClient = () => {
  assertSepolia();
  return createPublicClient({ chain: sepolia, transport: http(need("ENS_RPC_URL")) });
};

/** A Sepolia EVM key from .env (with or without 0x). Never printed. */
export function evmAccount(keyVar: string): PrivateKeyAccount {
  const raw = need(keyVar);
  const hex = (raw.startsWith("0x") ? raw : `0x${raw}`) as Hex;
  if (!isHex(hex) || hex.length !== 66) throw new Error(`${keyVar} is not a 32-byte hex key`);
  return privateKeyToAccount(hex);
}

export function walletClient(keyVar: string) {
  assertSepolia();
  return createWalletClient({
    account: evmAccount(keyVar),
    chain: sepolia,
    transport: http(need("ENS_RPC_URL")),
  });
}

/** The ENS names in config: Kashf's own and the labelled demo entity's. */
export type Side = {
  role: "kashf" | "demo";
  name: string;
  keyVar: string;
  resolverVar: string;
};

export const sides = (): Side[] => [
  {
    role: "kashf",
    name: need("KASHF_ENS_NAME"),
    keyVar: "KASHF_ENS_PRIVATE_KEY",
    resolverVar: "KASHF_ENS_RESOLVER",
  },
  {
    role: "demo",
    name: need("DEMO_ENTITY_ENS_NAME"),
    keyVar: "DEMO_ENTITY_ENS_PRIVATE_KEY",
    resolverVar: "DEMO_ENTITY_ENS_RESOLVER",
  },
];

/** The label of a second-level .eth name (`<label>.eth`), as the ETHRegistry stores it. */
export function ethLabel(name: string): string {
  const m = /^([^.]+)\.eth$/.exec(name);
  if (!m?.[1]) throw new Error(`expected a second-level .eth name, got "${name}"`);
  return m[1];
}

export const etherscanTx = (hash: string) => `https://sepolia.etherscan.io/tx/${hash}`;
export const etherscanAddress = (a: string) => `https://sepolia.etherscan.io/address/${a}`;

/**
 * Writes NAME=value into .env: fills an empty `NAME=` line (keeping its comment) or appends one.
 * Refuses to overwrite a value that is already set. Never prints the value.
 */
export function saveToEnv(name: string, value: string, file: URL | string = ENV_FILE): void {
  const text = readFileSync(file, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const line = new RegExp(`^${name}=([^#\\r\\n]*)(#[^\\r\\n]*)?(?=\\r?$)`, "gm");
  const matches = [...text.matchAll(line)];
  if (matches.some((m) => (m[1] ?? "").trim())) {
    throw new Error(`${name} is already set in .env; not overwriting it`);
  }
  const next = matches.length
    ? text.replace(line, (_all, _value, comment?: string) =>
        comment ? `${name}=${value}  ${comment}` : `${name}=${value}`,
      )
    : `${text.replace(/\s*$/, "")}${eol}${name}=${value}${eol}`;
  writeFileSync(file, next, "utf8");
  process.env[name] = value;
  console.log(`[env] ${name} saved to .env`);
}

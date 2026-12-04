// T1.5 spike: every ID and URL comes from the repo's .env (node --env-file), never from code.
// Testnet only. Keys are read here and never printed or logged.
import { readFileSync, writeFileSync } from "node:fs";
import { AccountId, Client, PrivateKey } from "@hiero-ledger/sdk";

export const ENV_FILE = new URL("../../../.env", import.meta.url);

export type Party = { id: AccountId; key: PrivateKey };

function need(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is empty: set it in .env (see .env.example)`);
  }
  return value;
}

export function optional(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

export function assertTestnet(): void {
  if ((process.env["KASHF_NETWORK"] ?? "testnet") !== "testnet") {
    throw new Error("The T1.5 spike runs on testnet only (KASHF_NETWORK=testnet)");
  }
}

export function party(idVar: string, keyVar: string): Party {
  return { id: AccountId.fromString(need(idVar)), key: PrivateKey.fromStringECDSA(need(keyVar)) };
}

export function mirrorUrl(): string {
  return need("TESTNET_MIRROR_URL");
}

/** A testnet client whose operator (fee payer and default signer) is `payer`. */
export function testnetClient(payer: Party): Client {
  assertTestnet();
  return Client.forTestnet().setOperator(payer.id, payer.key);
}

/**
 * Writes NAME=value into .env: fills an empty `NAME=` line (keeping its comment) or appends one.
 * Refuses to overwrite a value that is already set. Never prints the value.
 */
export function saveToEnv(name: string, value: string, file: URL | string = ENV_FILE): void {
  const text = readFileSync(file, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  // Lines may end in CRLF on Windows: stop before \r and let the lookahead accept it.
  const line = new RegExp(`^${name}=([^#\\r\\n]*)(#[^\\r\\n]*)?(?=\\r?$)`, "gm");
  const matches = [...text.matchAll(line)];
  if (matches.some((m) => (m[1] ?? "").trim())) {
    throw new Error(`${name} is already set in .env; not overwriting it`);
  }
  // A name listed twice gets the value on every line, so no later empty line can override it.
  const next = matches.length
    ? text.replace(line, (_all, _value, comment?: string) =>
        comment ? `${name}=${value}  ${comment}` : `${name}=${value}`,
      )
    : `${text.replace(/\s*$/, "")}${eol}${name}=${value}${eol}`;
  writeFileSync(file, next, "utf8");
  process.env[name] = value;
  console.log(`[env] ${name} saved to .env`);
}

export function hashscan(kind: "transaction" | "account" | "topic", id: string): string {
  return `https://hashscan.io/testnet/${kind}/${id}`;
}

export async function mirrorGet<T>(path: string): Promise<T> {
  const url = path.startsWith("http") ? path : `${mirrorUrl()}${path}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`mirror ${res.status} for ${url}`);
  return (await res.json()) as T;
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

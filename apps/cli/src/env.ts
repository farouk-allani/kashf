// Environment for `kashf` commands: every ID, URL and key comes from the repo's .env
// (node --env-file), never from code. Keys are read here and never printed or logged.
import { readFileSync, writeFileSync } from "node:fs";

export const ENV_FILE = new URL("../../../.env", import.meta.url);

export function need(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is empty: set it in .env (see .env.example)`);
  return value;
}

export function optional(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

/**
 * Writes NAME=value into .env: fills an empty `NAME=` line (keeping its comment) or appends one.
 * Refuses to overwrite a value that is already set, so a rerun can never replace a key that holds
 * money. Never prints the value.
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
}

export type Network = "mainnet" | "testnet";

export function hashscan(
  network: Network,
  kind: "transaction" | "account" | "topic",
  id: string,
): string {
  return `https://hashscan.io/${network}/${kind}/${id}`;
}

/** Mirror `transaction_id` (`0.0.X-secs-nanos`) → the SDK / HashScan form (`0.0.X@secs.nanos`). */
export function txIdForHashscan(mirrorTransactionId: string): string {
  const [payer, secs, nanos] = mirrorTransactionId.split("-");
  return `${payer}@${secs}.${nanos}`;
}

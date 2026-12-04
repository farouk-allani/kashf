// T1.3: turns a raw recording (pass.ts --record, kept under logs/) into a committed fixture.
//   node src/fixture.ts <raw.json> <out.json>             anonymize (third-party accounts)
//   node src/fixture.ts <raw.json> <out.json> --keep-real  own testnet accounts: no mapping
// Anonymizing keeps the structure the books engine reads (who created whom, shared keys, amounts,
// intervals) and removes what leads back to a real account:
//   - account IDs → 0.0.9000001… (system accounts, facilitator fee payers and token IDs kept)
//   - public keys → anon-key-N; EVM addresses, aliases → random values of the same shape
//   - every consensus timestamp shifted by one secret offset (intervals and order unchanged),
//     because an exact timestamp finds the real transaction on the mirror
//   - transaction hashes, memos and signatures blanked; account balances and token holdings dropped
// The mapping and the offset live in memory only and are never written (skill mirror-facts).
import { randomBytes, randomInt } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

type Recording = {
  network: string;
  subject: string;
  asOf: string;
  responses: Record<string, unknown>;
};

const ACCOUNT = /(?<![\d.])0\.0\.(\d+)(?!\d|\.\d)/g;
const TIMESTAMP = /\b(\d{10})\.(\d{9})\b/g;
const TX_ID_TIME = /(0\.0\.\d+)-(\d{10})-(\d{9})/g;
const EVM = /0x[0-9a-fA-F]{40}\b/g;
const BLANK = new Set(["transaction_hash", "memo_base64", "memo", "bytes", "signature"]);

function walk(
  v: unknown,
  fn: (key: string, value: unknown, parent: Record<string, unknown>) => void,
) {
  if (Array.isArray(v)) v.forEach((x) => walk(x, fn));
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      fn(k, x, v as Record<string, unknown>);
      walk(x, fn);
    }
  }
}

/** `real`: own testnet accounts keep their IDs and timestamps; keys and hashes still go. */
export function anonymize(rec: Recording, keep: string[], real = false): Recording {
  const tokens = new Set<string>();
  const keys = new Set<string>();
  const aliases = new Set<string>();
  walk(rec.responses, (k, v, parent) => {
    if (k === "token_id" && typeof v === "string") tokens.add(v);
    if (k === "key" && typeof v === "string" && typeof parent["_type"] === "string") keys.add(v);
    if (k === "alias" && typeof v === "string" && v) aliases.add(v);
    if (BLANK.has(k) && typeof v === "string") parent[k] = "";
    // Balances and token holdings fingerprint an account (search holders of a rare token at an
    // exact balance) and the engine never reads them from facts: drop them.
    if (k === "balance" && v && typeof v === "object" && "balance" in v) {
      parent[k] = { balance: 0, timestamp: null, tokens: [] };
    }
  });
  for (const path of Object.keys(rec.responses)) {
    const m = /account\.publickey=([0-9a-fA-F]+)/.exec(path);
    if (m?.[1]) keys.add(m[1]);
  }

  const keepIds = new Set([...keep, ...tokens]);
  const ids = new Map<string, string>();
  const hex = new Map<string, string>();
  const offset = randomInt(30, 400) * 86_400 + randomInt(0, 86_400);
  const sameShape = (s: string) => {
    let out = hex.get(s.toLowerCase());
    if (!out) {
      const head = /^(0x|0[23])/.exec(s)?.[0] ?? "";
      out =
        head +
        randomBytes(s.length)
          .toString("hex")
          .slice(0, s.length - head.length);
      hex.set(s.toLowerCase(), out);
    }
    return out;
  };
  // Public keys become readable placeholders (equal keys stay equal, `_type` is kept). Random hex
  // would look like a private key to the pre-commit secret check, and rightly so.
  const keyList = [...keys].sort((a, b) => b.length - a.length);
  const keyNames = new Map(keyList.map((k, i) => [k, `anon-key-${i + 1}`]));

  const text = (s: string): string => {
    let out = s;
    for (const k of keyList) out = out.split(k).join(keyNames.get(k) ?? "");
    for (const a of aliases)
      out = out.split(a).join(`ALIAS${sameShape(a).slice(0, 12).toUpperCase()}`);
    if (real) return out;
    out = out.replace(EVM, (m) => sameShape(m));
    out = out.replace(
      TX_ID_TIME,
      (_m, acct: string, s2: string, n: string) => `${acct}-${Number(s2) + offset}-${n}`,
    );
    out = out.replace(TIMESTAMP, (_m, s2: string, n: string) => `${Number(s2) + offset}.${n}`);
    out = out.replace(ACCOUNT, (m, n: string) => {
      if (Number(n) <= 999 || keepIds.has(m)) return m;
      let id = ids.get(m);
      if (!id) {
        id = `0.0.${9_000_001 + ids.size}`;
        ids.set(m, id);
      }
      return id;
    });
    return out;
  };

  const responses: Record<string, unknown> = {};
  for (const [path, body] of Object.entries(rec.responses)) {
    responses[text(path)] = JSON.parse(text(JSON.stringify(body))) as unknown;
  }
  return { network: rec.network, subject: text(rec.subject), asOf: text(rec.asOf), responses };
}

if (process.argv[1]?.endsWith("fixture.ts")) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error("usage: fixture.ts <raw.json> <out.json> [--keep-real]");
  const rec = JSON.parse(readFileSync(input, "utf8")) as Recording;
  const feePayers =
    `${process.env["FACILITATOR_FEE_PAYERS"] ?? ""},${process.env["TESTNET_FACILITATOR_FEE_PAYERS"] ?? ""}`
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  const keepReal = process.argv.includes("--keep-real");
  const out = anonymize(rec, feePayers, keepReal);
  const note = keepReal
    ? "Recorded from Kashf's own testnet accounts: real IDs and timestamps (ADR-005 allows it); public keys mapped to anon-key-N, hashes and memos blanked."
    : "Anonymized mirror responses: account IDs, keys, EVM addresses mapped; timestamps shifted by a secret constant; hashes, memos and balances blanked. Structure and transfer amounts kept.";
  writeFileSync(output, `${JSON.stringify({ note, ...out })}\n`);
  console.log(
    `${Object.keys(out.responses).length} responses → ${output}${keepReal ? " (real)" : " (anonymized)"}`,
  );
}

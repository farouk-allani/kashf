// Canonical JSON and sha256: the bytes a statement hash is computed over. The API, the CLI and the
// browser must produce the same bytes for the same statement, so the format leaves no choice open:
// object keys sorted, no whitespace, integers only (amounts and decimals travel as strings), and
// anything JSON cannot say exactly (undefined in arrays, NaN, floats, bigint, Date) is refused.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { utf8ToBytes } from "./codec.ts";

function encode(value: unknown, path: string): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isSafeInteger(value)) {
        throw new Error(
          `canonicalJSON: ${path} is ${value}; only safe integers are allowed (put amounts in strings)`,
        );
      }
      return Object.is(value, -0) ? "0" : String(value);
    case "object": {
      if (Array.isArray(value)) {
        const items = value.map((item: unknown, i) => {
          if (item === undefined) throw new Error(`canonicalJSON: ${path}[${i}] is undefined`);
          return encode(item, `${path}[${i}]`);
        });
        return `[${items.join(",")}]`;
      }
      const proto = Object.getPrototypeOf(value) as unknown;
      if (proto !== Object.prototype && proto !== null) {
        throw new Error(`canonicalJSON: ${path} is not a plain object`);
      }
      const record = value as Record<string, unknown>;
      const fields = Object.keys(record)
        .filter((key) => record[key] !== undefined) // an absent optional field, as in JSON.stringify
        .sort()
        .map((key) => `${JSON.stringify(key)}:${encode(record[key], `${path}.${key}`)}`);
      return `{${fields.join(",")}}`;
    }
    case "bigint":
    case "function":
    case "symbol":
    case "undefined":
      break;
  }
  throw new Error(`canonicalJSON: ${path} has type ${typeof value}, which JSON cannot hold`);
}

/** Sorted keys, no whitespace, integers only. Throws on anything that would not round-trip. */
export function canonicalJSON(value: unknown): string {
  return encode(value, "$");
}

/** sha256 of the UTF-8 bytes of `text`, as 64 lowercase hex characters. Works in Node and browsers. */
export function sha256Hex(text: string): string {
  return bytesToHex(sha256(utf8ToBytes(text)));
}

/** sha256Hex(canonicalJSON(value)). */
export function canonicalHash(value: unknown): string {
  return sha256Hex(canonicalJSON(value));
}

/** UTF-8 length of a string: HCS limits are in bytes, not characters. */
export function utf8Bytes(text: string): number {
  return utf8ToBytes(text).length;
}

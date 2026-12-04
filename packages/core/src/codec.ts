// UTF-8 and base64 without platform globals. @kashf/core's main entry compiles with no DOM or Node
// types (books imports it with `types: []`), so TextEncoder, TextDecoder, atob and Buffer are out.
import { utf8ToBytes } from "@noble/hashes/utils.js";

export { utf8ToBytes };

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_INDEX = new Map([...B64].map((c, i) => [c, i]));

/** Standard base64 (with or without padding) → bytes. Throws on any other character. */
export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/=+$/, "");
  if (clean.length % 4 === 1) throw new Error("base64 has an impossible length");
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const c of clean) {
    const v = B64_INDEX.get(c);
    if (v === undefined) throw new Error("not base64");
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

/** Bytes → text, refusing anything that is not well-formed UTF-8 (overlongs, surrogates, junk). */
export function bytesToUtf8Strict(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length;) {
    const b0 = bytes[i] ?? 0;
    let length: number;
    let min: number;
    let cp: number;
    if (b0 < 0x80) [length, min, cp] = [1, 0, b0];
    else if (b0 >= 0xc2 && b0 < 0xe0) [length, min, cp] = [2, 0x80, b0 & 0x1f];
    else if (b0 >= 0xe0 && b0 < 0xf0) [length, min, cp] = [3, 0x800, b0 & 0x0f];
    else if (b0 >= 0xf0 && b0 < 0xf5) [length, min, cp] = [4, 0x10000, b0 & 0x07];
    else throw new Error("not UTF-8");
    for (let k = 1; k < length; k++) {
      const b = bytes[i + k];
      if (b === undefined || (b & 0xc0) !== 0x80) throw new Error("not UTF-8");
      cp = (cp << 6) | (b & 0x3f);
    }
    if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) throw new Error("not UTF-8");
    text += String.fromCodePoint(cp);
    i += length;
  }
  return text;
}

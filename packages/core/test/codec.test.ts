import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToUtf8Strict, utf8ToBytes } from "../src/codec.ts";

describe("base64ToBytes", () => {
  it("agrees with Buffer for every length and byte value", () => {
    for (let n = 0; n < 70; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 0xff);
      const b64 = Buffer.from(bytes).toString("base64");
      expect(base64ToBytes(b64)).toEqual(bytes);
      expect(base64ToBytes(b64.replace(/=+$/, ""))).toEqual(bytes);
    }
  });

  it("refuses characters outside the alphabet and impossible lengths", () => {
    expect(() => base64ToBytes("@@@@")).toThrow(/not base64/);
    expect(() => base64ToBytes("abcde")).toThrow(/impossible length/);
  });
});

describe("bytesToUtf8Strict", () => {
  it("round-trips ASCII, Arabic, symbols and astral characters", () => {
    for (const text of ["", "kashf", "كشف حساب", "✓ €", "𝔨 😀"]) {
      expect(bytesToUtf8Strict(utf8ToBytes(text))).toBe(text);
      expect(bytesToUtf8Strict(Buffer.from(text, "utf8"))).toBe(text);
    }
  });

  it.each([
    ["a lone continuation byte", [0x80]],
    ["an invalid lead byte", [0xff]],
    ["a truncated sequence", [0xe2, 0x9c]],
    ["an overlong slash", [0xc0, 0xaf]],
    ["an overlong 3-byte form", [0xe0, 0x80, 0xaf]],
    ["a UTF-16 surrogate", [0xed, 0xa0, 0x80]],
    ["a code point above U+10FFFF", [0xf4, 0x90, 0x80, 0x80]],
  ])("refuses %s", (_label, bytes) => {
    expect(() => bytesToUtf8Strict(Uint8Array.from(bytes))).toThrow(/not UTF-8/);
  });
});

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalHash, canonicalJSON, sha256Hex, utf8Bytes } from "../src/canonical.ts";

describe("canonicalJSON", () => {
  it("sorts keys at every depth and drops whitespace", () => {
    expect(canonicalJSON({ b: 1, a: { d: [3, { z: true, y: null }], c: "x" } })).toBe(
      '{"a":{"c":"x","d":[3,{"y":null,"z":true}]},"b":1}',
    );
  });

  it("gives the same bytes whatever the key insertion order", () => {
    const one = { subject: "s", totals: { HBAR: { net: "1", costs: "2" } }, v: 1 };
    const two = { v: 1, totals: { HBAR: { costs: "2", net: "1" } }, subject: "s" };
    expect(canonicalJSON(one)).toBe(canonicalJSON(two));
    expect(canonicalHash(one)).toBe(canonicalHash(two));
  });

  it("keeps array order (arrays are ordered by the engine, not here)", () => {
    expect(canonicalJSON(["b", "a"])).toBe('["b","a"]');
  });

  it("omits undefined object fields, like an absent optional field", () => {
    expect(canonicalJSON({ a: 1, entity: undefined })).toBe('{"a":1}');
  });

  it("escapes strings as JSON does and parses back to the same value", () => {
    const value = { s: 'quote " backslash \\ newline \n unicode كشف ✓' };
    expect(JSON.parse(canonicalJSON(value))).toEqual(value);
  });

  it("writes -0 as 0", () => {
    expect(canonicalJSON({ n: -0 })).toBe('{"n":0}');
  });

  it.each([
    ["a float", { x: 0.1 }, /only safe integers/],
    ["NaN", { x: NaN }, /only safe integers/],
    ["an unsafe integer", { x: 2 ** 53 }, /only safe integers/],
    ["undefined in an array", { x: [1, undefined] }, /\$\.x\[1\] is undefined/],
    ["a bigint", { x: 1n }, /type bigint/],
    ["a Date", { x: new Date(0) }, /not a plain object/],
    ["a function", { x: () => 1 }, /type function/],
  ])("refuses %s", (_label, value, message) => {
    expect(() => canonicalJSON(value)).toThrow(message);
  });
});

describe("sha256Hex", () => {
  it("matches the known vector for 'abc'", () => {
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("matches node:crypto on UTF-8 text", () => {
    const text = canonicalJSON({ name: "كشف", amount: "2000000" });
    expect(sha256Hex(text)).toBe(createHash("sha256").update(text, "utf8").digest("hex"));
  });
});

describe("utf8Bytes", () => {
  it("counts bytes, not characters", () => {
    expect(utf8Bytes("abc")).toBe(3);
    expect(utf8Bytes("كشف")).toBe(6);
    expect(utf8Bytes("✓")).toBe(3);
  });
});

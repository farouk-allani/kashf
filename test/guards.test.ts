import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  findBannedWords,
  findHardCodedIds,
  ID_CONFIG_FILES,
  ID_SCOPE,
  repoFiles,
  WORD_SCOPE,
} from "./helpers/guards";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const files = repoFiles(ROOT);
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
const inScope = (scope: RegExp[]) => (file: string) => scope.some((r) => r.test(file));

describe("ADR-004 banned words", () => {
  it("are absent from every product surface", () => {
    const scoped = files.filter(inScope(WORD_SCOPE));
    expect(scoped.length).toBeGreaterThan(0);
    const hits = scoped.flatMap((f) =>
      findBannedWords(read(f)).map((h) => `${f}:${h.line} "${h.value}"`),
    );
    expect(hits).toEqual([]);
  });

  it.each([
    ["a plain word", "This agent has a high reputation."],
    ["a camelCase identifier", "const isFake = true;"],
    ["a CONSTANT", "const TRUST_SCORE = 1;"],
    ["a two-word phrase", "Kashf is not a credit score."],
    ["an inflected form", "We found fraudulent payments."],
    ["a hyphenated form", "no wash-trading here"],
  ])("are caught in %s", (_label, text) => {
    expect(findBannedWords(text)).not.toEqual([]);
  });

  it.each([
    ["generating", "We are generating the statement."],
    ["operating", "operating envelope"],
    ["trusted setup", "a trusted facilitator"],
    ["accounting words", "related-party receipts and owner capital"],
  ])("leave ordinary words alone: %s", (_label, text) => {
    expect(findBannedWords(text)).toEqual([]);
  });
});

describe("no hard-coded IDs in code", () => {
  it("finds none outside config", () => {
    const scoped = files.filter(inScope(ID_SCOPE)).filter((f) => !ID_CONFIG_FILES.includes(f));
    expect(scoped.length).toBeGreaterThan(0);
    const hits = scoped.flatMap((f) =>
      findHardCodedIds(read(f)).map((h) => `${f}:${h.line} ${h.kind} "${h.value}"`),
    );
    expect(hits).toEqual([]);
  });

  it.each([
    ["Hedera entity ID", "const usdc = '0.0.456858';"],
    ["Hedera entity ID", "pay 0.0.1234."],
    ["EVM address", `const a = "0x${"1f".repeat(20)}";`],
    ["ENS name", "resolve('kashf-demo.eth')"],
  ])("catches a %s", (kind, text) => {
    expect(findHardCodedIds(text).map((h) => h.kind)).toContain(kind);
  });

  it.each([
    ["a bind address", "app.listen(port, '0.0.0.0')"],
    ["a version string", "sdk 2.90.1"],
    ["a dotted run longer than an entity ID", "0.0.123.4"],
    ["a 32-byte hash", `const h = "0x${"ab".repeat(32)}";`],
    ["an ENS placeholder", "set <label>.eth in .env"],
    ["ethers", "import { ethers } from 'ethers';"],
  ])("leaves %s alone", (_label, text) => {
    expect(findHardCodedIds(text)).toEqual([]);
  });
});

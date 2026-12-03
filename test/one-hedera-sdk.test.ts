import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// CLAUDE.md, Pinned versions: @hiero-ledger/sdk@2.90.1 exactly, and one copy of the Hedera SDK.
// A second copy (another version, or @hashgraph/sdk) needs an ADR before it lands.
const lockfile = readFileSync(fileURLToPath(new URL("../pnpm-lock.yaml", import.meta.url)), "utf8");

function lockedVersions(name: string): string[] {
  const escaped = name.replace(/[/@.]/g, (c) => `\\${c}`);
  const entry = new RegExp(`^ {2}'?${escaped}@([^:'(]+)`, "gm");
  return [...new Set([...lockfile.matchAll(entry)].flatMap((m) => (m[1] ? [m[1]] : [])))];
}

describe("one Hedera SDK", () => {
  it("locks @hiero-ledger/sdk at 2.90.1 and nothing else", () => {
    expect(lockedVersions("@hiero-ledger/sdk")).toEqual(["2.90.1"]);
  });

  it("does not also pull in @hashgraph/sdk", () => {
    expect(lockedVersions("@hashgraph/sdk")).toEqual([]);
  });
});

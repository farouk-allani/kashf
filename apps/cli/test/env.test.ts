import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { saveToEnv, txIdForHashscan } from "../src/env.ts";

function envFile(text: string): string {
  const file = join(mkdtempSync(join(tmpdir(), "kashf-env-")), ".env");
  writeFileSync(file, text, "utf8");
  return file;
}

describe("saveToEnv", () => {
  it("fills an empty line and keeps its comment", () => {
    const file = envFile("A=1\nKASHF_MAINNET_ID=            # created by Farouk's wallet\nB=2\n");
    saveToEnv("KASHF_MAINNET_ID", "value-1", file);
    expect(readFileSync(file, "utf8")).toBe(
      "A=1\nKASHF_MAINNET_ID=value-1  # created by Farouk's wallet\nB=2\n",
    );
  });

  it("appends a missing name and keeps CRLF line endings", () => {
    const file = envFile("A=1\r\n");
    saveToEnv("NEW_NAME", "v", file);
    expect(readFileSync(file, "utf8")).toBe("A=1\r\nNEW_NAME=v\r\n");
  });

  it("fills every empty copy of a name listed twice", () => {
    const file = envFile("X=\nY=1\nX=\n");
    saveToEnv("X", "v", file);
    expect(readFileSync(file, "utf8")).toBe("X=v\nY=1\nX=v\n");
  });

  it("refuses to overwrite a value that is set (a key may hold money)", () => {
    const file = envFile("KASHF_MAINNET_KEY=already\n");
    expect(() => saveToEnv("KASHF_MAINNET_KEY", "other", file)).toThrow(/already set/);
    expect(readFileSync(file, "utf8")).toBe("KASHF_MAINNET_KEY=already\n");
  });
});

describe("txIdForHashscan", () => {
  it("turns the mirror form into the HashScan form", () => {
    expect(txIdForHashscan("0.0.5-1796378290-917189257")).toBe("0.0.5@1796378290.917189257");
  });
});

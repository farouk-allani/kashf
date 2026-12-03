import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { git, gitBash, run } from "./helpers/shell";

const SCRIPT = fileURLToPath(new URL("../scripts/check-secrets.sh", import.meta.url));
const BASH = gitBash();

// Secret-shaped values are assembled at runtime so this file never trips the hook it tests.
const HEX64 = "ab".repeat(32);
const ED25519_DER = ["302e0201", "00300506032b6570"].join("");
const ECDSA_DER = ["3030020100300706", "052b8104000a"].join("");
const PEM = ["-----", "BEGIN EC PRIVATE KEY-----"].join("");
const SK_TOKEN = ["s", "k-", "A".repeat(24)].join("");
const PRIVATE_KEY_LINE = ["HEDERA_PRIVATE", "_KEY=abc123"].join("");
const EMPTY_PRIVATE_KEY_LINE = ["HEDERA_PRIVATE", "_KEY="].join("");

const repos: string[] = [];

async function repo(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "kashf-secrets-"));
  repos.push(dir);
  await git(dir, "init", "-q");
  // Byte-exact staging whatever the machine's global line-ending setting is.
  await git(dir, "config", "core.autocrlf", "false");
  await git(dir, "config", "user.email", "test@example.invalid");
  await git(dir, "config", "user.name", "test");
  return dir;
}

async function stage(dir: string, files: Record<string, string | Buffer>): Promise<void> {
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  await git(dir, "add", "--", ...Object.keys(files));
}

function check(dir: string) {
  return run(BASH, [SCRIPT], dir);
}

// Tests run concurrently (each spawns git, bash and gitleaks), so clean up once at the end.
afterAll(() => {
  for (const dir of repos.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("check-secrets.sh blocks", () => {
  const cases: [string, string, string][] = [
    ["an ED25519 private key (DER)", "a.txt", `id=${ED25519_DER}${HEX64}\n`],
    ["an ECDSA private key (DER)", "a.txt", `id=${ECDSA_DER}${HEX64}\n`],
    ["a raw 0x-prefixed 32-byte key", "a.ts", `const k = "0x${HEX64}";\n`],
    ["a bare 32-byte hex next to privateKey", "a.ts", `const privateKey = "${HEX64}";\n`],
    ["a PEM block", "a.pem", `${PEM}\n`],
    ["an sk- API secret", "a.ts", `const t = "${SK_TOKEN}";\n`],
    ["a PRIVATE_KEY assignment with a value", "a.sh", `${PRIVATE_KEY_LINE}\n`],
    [".env", ".env", "X=1\n"],
    [".env.production", ".env.production", "X=1\n"],
  ];

  it.concurrent.each(cases)("%s", async (_label, file, content) => {
    const dir = await repo();
    await stage(dir, { [file]: content });
    const r = await check(dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`BLOCKED ${file}`);
  });
});

describe("check-secrets.sh lets through", () => {
  const cases: [string, string, string | Buffer][] = [
    ["ordinary source", "a.ts", "export const one = 1;\n"],
    [".env.example", ".env.example", `${EMPTY_PRIVATE_KEY_LINE}\n`],
    ["an Etherscan transaction link", "a.md", `https://sepolia.etherscan.io/tx/0x${HEX64}\n`],
    ["a statement hash with no key word", "a.json", `{"hash":"${HEX64}"}\n`],
    ["an EVM signature (65 bytes, not 32)", "a.ts", `const sig = "0x${"cd".repeat(65)}";\n`],
    ["a placeholder value", "a.md", "HEDERA_PRIVATE_KEY=<your key>\n"],
    ["binary data", "a.bin", Buffer.from([0, 1, 2, 3, 0, 255])],
  ];

  it.concurrent.each(cases)("%s", async (_label, file, content) => {
    const dir = await repo();
    await stage(dir, { [file]: content });
    const r = await check(dir);
    expect(r.stderr).not.toContain("BLOCKED");
    expect(r.status).toBe(0);
  });
});

describe("check-secrets.sh reads the staged copy", () => {
  it.concurrent("blocks a key that is staged even if the working file was cleaned", async () => {
    const dir = await repo();
    await stage(dir, { "a.txt": `id=${ED25519_DER}${HEX64}\n` });
    writeFileSync(join(dir, "a.txt"), "clean now\n");
    expect((await check(dir)).status).toBe(1);
  });

  it.concurrent("ignores a key that is only in the working tree", async () => {
    const dir = await repo();
    await stage(dir, { "a.txt": "clean\n" });
    writeFileSync(join(dir, "a.txt"), `id=${ED25519_DER}${HEX64}\n`);
    expect((await check(dir)).status).toBe(0);
  });
});

import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The bash that git itself uses. On Windows a bare `bash` can resolve to WSL, which cannot see
 * the temp repos these tests create, so we take Git Bash from git's own install folder.
 */
export function gitBash(): string {
  if (process.platform !== "win32") return "bash";
  const execPath = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim();
  const candidate = resolve(execPath, "../../../bin/bash.exe");
  return existsSync(candidate) ? candidate : "bash";
}

export type RunResult = { status: number | null; stdout: string; stderr: string };

/** Runs a command to completion and reports its exit status (never rejects on a non-zero exit). */
export function run(cmd: string, args: string[], cwd: string): Promise<RunResult> {
  return new Promise((done, fail) => {
    const child = spawn(cmd, args, { cwd });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    child.on("error", fail);
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

/** Runs git and rejects if it fails. */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await run("git", args, cwd);
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout;
}

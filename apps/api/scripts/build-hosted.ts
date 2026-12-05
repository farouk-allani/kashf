// Builds the API for a host as bundled Node code with every dependency inside, so only built files
// leave the machine (no source, no .env). Two outputs:
//   apps/api/dist/<project>/.vercel/output   Vercel prebuilt output (Build Output API v3): one
//     function, deployed with `cd apps/api/dist/<project> && vercel deploy --prebuilt --prod`;
//     `--project` names the Vercel project (default kashf-api, the testnet API; kashf-api-mainnet
//     for mainnet), and each folder keeps its own link. The network comes from the project's settings.
//   apps/api/dist/kashf-api-node             a long-running server (`npm start` = node server.mjs)
//     for a warm host; with API_RUN_BOOKS=true it also keeps Kashf's own books (one service)
// The host's environment settings hold the configuration (see .env.example); the bundles have none.
// Guard: if this process has key variables (run with --env-file), their values must not appear in
// either bundle; if one does, that output is deleted and the build fails.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const apiDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const i = process.argv.indexOf("--project");
const project = i >= 0 ? (process.argv[i + 1] ?? "") : "kashf-api";
if (!/^kashf-api(-[a-z0-9]+)*$/.test(project)) {
  process.stderr.write(`--project must name a kashf-api Vercel project, not "${project}"\n`);
  process.exit(1);
}
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

async function bundle(entry: string, outDir: string, file: string): Promise<string> {
  await build({
    configFile: false,
    envDir: false,
    root: apiDir,
    logLevel: "warn",
    ssr: { noExternal: true, target: "node" },
    build: {
      ssr: entry,
      outDir,
      emptyOutDir: false,
      target: "node22",
      minify: false,
      sourcemap: false,
      copyPublicDir: false,
      rollupOptions: { output: { format: "esm", entryFileNames: file } },
    },
  });
  return join(outDir, file);
}

/** Deletes `dir` and fails the build if a key value of this environment is in `file`. */
function guard(file: string, dir: string): void {
  const text = readFileSync(file, "utf8");
  const leaks = Object.entries(process.env).filter(
    ([name, value]) =>
      /KEY|SECRET|PRIVATE|TOKEN$/.test(name) &&
      !name.endsWith("_TOKEN_ID") &&
      value !== undefined &&
      value.trim().length >= 16 &&
      text.includes(value.trim()),
  );
  if (leaks.length) {
    rmSync(dir, { recursive: true, force: true });
    process.stderr.write(
      `${file} contains the value of ${leaks.map(([n]) => n).join(", ")}: output deleted\n`,
    );
    process.exit(1);
  }
  console.log(
    `built ${file} (${Math.round(text.length / 1024)} KiB); no key value from this environment in it`,
  );
}

// 1. Vercel. Keep dist/<project>/.vercel/project.json (the link to the project); rebuild the output.
const output = join(apiDir, "dist", project, ".vercel", "output");
const funcDir = join(output, "functions", "api.func");
rmSync(output, { recursive: true, force: true });
mkdirSync(funcDir, { recursive: true });
const fn = await bundle("src/hosted.ts", funcDir, "index.mjs");
writeFileSync(
  join(funcDir, ".vc-config.json"),
  json({
    runtime: "nodejs22.x",
    handler: "index.mjs",
    launcherType: "Nodejs",
    shouldAddHelpers: false,
    // A paid statement usually takes 10-20 s, but cold mainnet mirror pages for an old creator's
    // history took 70 s on Dec 5 (504 at 60 s, nothing charged). The buyer's signed transfer stays
    // valid about 120 s (SDK default), so give the function room to finish inside that window.
    maxDuration: 300,
  }),
);
writeFileSync(join(funcDir, "package.json"), json({ type: "module" }));
// The host's cron runs Kashf's own books pass once a day (Hobby allows one run a day), shortly
// after UTC midnight so the day's DAILY closes; the route answers only with CRON_SECRET set.
const crons = [{ path: "/internal/books", schedule: "5 0 * * *" }];
writeFileSync(
  join(output, "config.json"),
  json({ version: 3, routes: [{ src: "/(.*)", dest: "/api" }], crons }),
);
guard(fn, output);

// 2. A long-running server for a warm host.
const nodeDir = join(apiDir, "dist", "kashf-api-node");
rmSync(nodeDir, { recursive: true, force: true });
mkdirSync(nodeDir, { recursive: true });
const server = await bundle("src/index.ts", nodeDir, "server.mjs");
writeFileSync(
  join(nodeDir, "package.json"),
  json({
    name: "kashf-api",
    private: true,
    type: "module",
    engines: { node: ">=22" },
    scripts: { start: "node server.mjs" },
  }),
);
guard(server, nodeDir);

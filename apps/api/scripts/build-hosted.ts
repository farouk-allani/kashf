// Builds the API for a Vercel deploy as prebuilt output (Build Output API v3): one bundled Node
// function with every dependency inside, so only built files leave the machine (no source, no .env).
//   pnpm --filter api build:hosted   →   apps/api/dist/kashf-api/.vercel/output
//   cd apps/api/dist/kashf-api && vercel deploy --prebuilt --prod --scope <team>
// The host's environment settings hold the configuration (see .env.example); the bundle has none.
// Guard: if this process has key variables (run with --env-file), their values must not appear in
// the bundle; if one does, the output is deleted and the build fails.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const apiDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const outRoot = join(apiDir, "dist", "kashf-api");
const output = join(outRoot, ".vercel", "output");
const funcDir = join(output, "functions", "api.func");

// Keep outRoot/.vercel/project.json (the link to the Vercel project); rebuild only the output.
rmSync(output, { recursive: true, force: true });
mkdirSync(funcDir, { recursive: true });

await build({
  configFile: false,
  envDir: false,
  root: apiDir,
  logLevel: "warn",
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: "src/hosted.ts",
    outDir: funcDir,
    emptyOutDir: false,
    target: "node22",
    minify: false,
    sourcemap: false,
    copyPublicDir: false,
    rollupOptions: { output: { format: "esm", entryFileNames: "index.mjs" } },
  },
});

writeFileSync(
  join(funcDir, ".vc-config.json"),
  `${JSON.stringify(
    {
      runtime: "nodejs22.x",
      handler: "index.mjs",
      launcherType: "Nodejs",
      shouldAddHelpers: false,
      // A paid statement takes about 10 s (mirror facts, settlement, ATTEST); x402 waits up to 180 s.
      maxDuration: 60,
    },
    null,
    2,
  )}\n`,
);
writeFileSync(join(funcDir, "package.json"), `${JSON.stringify({ type: "module" })}\n`);
// The host's cron runs Kashf's own books pass once a day (Hobby allows one run a day), shortly
// after UTC midnight so the day's DAILY closes; the route answers only with CRON_SECRET set.
const crons = [{ path: "/internal/books", schedule: "5 0 * * *" }];
writeFileSync(
  join(output, "config.json"),
  `${JSON.stringify({ version: 3, routes: [{ src: "/(.*)", dest: "/api" }], crons }, null, 2)}\n`,
);

const bundle = readFileSync(join(funcDir, "index.mjs"), "utf8");
const leaks = Object.entries(process.env).filter(
  ([name, value]) =>
    /KEY|SECRET|PRIVATE|TOKEN$/.test(name) &&
    !name.endsWith("_TOKEN_ID") &&
    value !== undefined &&
    value.trim().length >= 16 &&
    bundle.includes(value.trim()),
);
if (leaks.length) {
  rmSync(output, { recursive: true, force: true });
  process.stderr.write(
    `the bundle contains the value of ${leaks.map(([n]) => n).join(", ")}: output deleted\n`,
  );
  process.exit(1);
}
console.log(
  `built ${join(funcDir, "index.mjs")} (${Math.round(bundle.length / 1024)} KiB); ` +
    `no key value from this environment in it`,
);

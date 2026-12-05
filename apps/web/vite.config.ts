import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { defineConfig, loadEnv } from "vite";
import { pickPublicEnv } from "./public-env.ts";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig(({ mode }) => {
  // .env.example's public defaults (ENS deployments, relays), then the repo's .env locally, then the
  // host's settings on a deploy (each wins over the one before). Only the public list is copied into
  // the bundle (public-env.ts).
  const example = `${repoRoot}.env.example`;
  const defaults = existsSync(example) ? parseEnv(readFileSync(example, "utf8")) : {};
  // An empty value means unset (as in pickPublicEnv), so it never hides the layer below it.
  const set = (o: Record<string, string | undefined>) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v?.trim()));
  const env: Record<string, string | undefined> = {
    ...set(defaults),
    ...set(loadEnv(mode, repoRoot, "")),
    ...set(process.env),
  };
  // The one text key Kashf writes on an entity's name: public, but its setting's name says KEY.
  env.ENS_KASHF_RECORD ??= env.ENS_RECORD_KEY;
  return {
    plugins: [react(), tailwindcss()],
    // No prefix any variable has: `import.meta.env` never carries the environment into the page.
    envPrefix: "KASHF_WEB_NEVER_EXPOSE_",
    define: { __KASHF_PUBLIC_ENV__: JSON.stringify(pickPublicEnv(env)) },
    server: { port: 5173, strictPort: true },
    build: { target: "es2022", sourcemap: true },
  };
});

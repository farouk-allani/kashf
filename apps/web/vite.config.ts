import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import { pickPublicEnv } from "./public-env.ts";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig(({ mode }) => {
  // The repo's .env locally, the host's settings on a deploy (those win). Only the public list is
  // copied into the bundle (public-env.ts).
  const env = { ...loadEnv(mode, repoRoot, ""), ...process.env };
  return {
    plugins: [react(), tailwindcss()],
    // No prefix any variable has: `import.meta.env` never carries the environment into the page.
    envPrefix: "KASHF_WEB_NEVER_EXPOSE_",
    define: { __KASHF_PUBLIC_ENV__: JSON.stringify(pickPublicEnv(env)) },
    server: { port: 5173, strictPort: true },
    build: { target: "es2022", sourcemap: true },
  };
});

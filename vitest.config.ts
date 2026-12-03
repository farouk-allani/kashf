import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts", "packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    // Repo-wide tests spawn git and bash; give them room on a slow disk.
    testTimeout: 30_000,
  },
});

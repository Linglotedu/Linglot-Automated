import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts", "packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts", "packs/*/test/**/*.test.ts", "packs/*/features/*/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "zalo-bot/**", ".tools/**", ".superpowers/**"],
  },
});

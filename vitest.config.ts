import { defineConfig } from "vitest/config";

const exclude = ["**/node_modules/**", "**/dist/**", "zalo-bot/**", ".tools/**", ".superpowers/**"];

/** Tests that must give the same answer whatever time zone the machine is set to. */
const timeZoneTests = ["packages/core/src/time/**/*.test.ts", "packages/testkit/src/scheduler.integration.test.ts"];
const timeZones = ["UTC", "Asia/Ho_Chi_Minh", "America/New_York"];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "default",
          include: ["test/**/*.test.ts", "packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts", "apps/*/src/**/*.test.ts", "packs/*/test/**/*.test.ts", "packs/*/features/*/**/*.test.ts", "packages/*/src/**/*.test.ts"],
          exclude: [...exclude, ...timeZoneTests],
        },
      },
      ...timeZones.map((tz) => ({
        test: {
          name: `time ${tz}`,
          include: timeZoneTests,
          exclude,
          pool: "forks" as const,
          env: { TZ: tz },
        },
      })),
    ],
  },
});

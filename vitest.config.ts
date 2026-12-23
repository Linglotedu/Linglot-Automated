import { defineConfig } from "vitest/config";
import { useTempBesideRepo } from "./test/temp.js";

useTempBesideRepo();

const exclude = ["**/node_modules/**", "**/dist/**", ".tools/**", ".superpowers/**"];

/** Tests that must give the same answer whatever time zone the machine is set to. */
const timeZoneTests = ["packages/core/src/time/**/*.test.ts", "packages/testkit/src/scheduler.integration.test.ts", "packs/linglot/src/domain/calendar.test.ts"];
const timeZones = ["UTC", "Asia/Ho_Chi_Minh", "America/New_York"];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "default",
          include: ["test/**/*.test.ts", "packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts", "apps/*/src/**/*.test.ts", "packs/*/test/**/*.test.ts", "packs/*/features/*/**/*.test.ts", "packs/*/src/**/*.test.ts", "packages/*/src/**/*.test.ts", "installer/**/*.test.ts"],
          exclude: [...exclude, ...timeZoneTests],
          // Integration tests run real databases and timers; 5 s was flaky when the whole suite runs at once.
          testTimeout: 20_000,
        },
      },
      ...timeZones.map((tz) => ({
        test: {
          name: `time ${tz}`,
          include: timeZoneTests,
          exclude,
          pool: "forks" as const,
          testTimeout: 20_000,
          env: { TZ: tz },
        },
      })),
    ],
  },
});

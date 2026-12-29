import { defineConfig } from "vitest/config";
import { useTempBesideRepo } from "./test/temp.js";

useTempBesideRepo();

const exclude = ["**/node_modules/**", "**/dist/**", ".tools/**", ".superpowers/**"];

/** Tests that must give the same answer whatever time zone the machine is set to. */
const timeZoneTests = ["packages/core/src/time/**/*.test.ts", "packages/testkit/src/scheduler.integration.test.ts", "packs/linglot/src/domain/calendar.test.ts"];
const timeZones = ["UTC", "Asia/Ho_Chi_Minh", "America/New_York"];

/** Tests of the compiled program itself: `npm run typecheck` first. */
const builtTests = ["apps/bot/test/start-imports.test.ts", "test/repo/zalo-program.test.ts"];

/** Tests read the packages' sources (the export condition `linglot-src`, set nowhere else): nothing has to be compiled first, and no old `dist` answers. */
const conditions = ["linglot-src", "module", "node", "development|production"];
const fromSource = { resolve: { conditions }, ssr: { resolve: { conditions } } };

export default defineConfig({
  test: {
    projects: [
      {
        ...fromSource,
        test: {
          name: "default",
          include: ["test/**/*.test.ts", "packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts", "apps/*/src/**/*.test.ts", "packs/*/test/**/*.test.ts", "packs/*/features/*/**/*.test.ts", "packs/*/src/**/*.test.ts", "packages/*/src/**/*.test.ts", "installer/**/*.test.ts"],
          exclude: [...exclude, ...timeZoneTests, ...builtTests],
          // Integration tests run real databases and timers; 5 s was flaky when the whole suite runs at once.
          testTimeout: 20_000,
        },
      },
      { test: { name: "built", include: builtTests, exclude, testTimeout: 20_000 } },
      ...timeZones.map((tz) => ({
        ...fromSource,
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

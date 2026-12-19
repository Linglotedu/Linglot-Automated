import type { FeatureCtx, JobDef } from "@linglot/core";
import { cronAt } from "../../src/domain/text.js";
import { generateAll, modeOf, type Ctx } from "./engine.js";
import type { TimetableSettings } from "./settings.js";

const asCtx = (c: FeatureCtx<unknown>): Ctx => c as Ctx;

export const timetableJobs: JobDef[] = [
  {
    // Every night (00:05): the sessions of the next horizonDays days for every active class. Internal data only, so it
    // runs in every mode but off; the first run also copies the registry's class sheets into the class table.
    id: "generate",
    schedule: (s) => ({ cron: cronAt((s as TimetableSettings).generateAt) }),
    catchUpMinutes: 720,
    run(c) {
      const ctx = asCtx(c);
      if (modeOf(ctx) === "off") return Promise.resolve();
      ctx.log.info(generateAll(ctx), "sessions generated");
      return Promise.resolve();
    },
  },
];

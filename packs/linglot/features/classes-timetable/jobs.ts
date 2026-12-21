import type { FeatureCtx, JobDef } from "@linglot/core";
import { cronAt } from "../../src/domain/text.js";
import { generateAll, keptNames, matchNames, modeOf, type Ctx } from "./engine.js";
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
  {
    // Every hour of the day while a name waits: who teaches a class was said before that person was in a staff group.
    id: "match-names",
    schedule: () => ({ cron: "7 7-22 * * *" }),
    catchUpMinutes: 30,
    async run(c) {
      const ctx = asCtx(c);
      if (!["off", "shadow"].includes(modeOf(ctx)) && keptNames(ctx).length > 0) await matchNames(ctx);
    },
  },
];

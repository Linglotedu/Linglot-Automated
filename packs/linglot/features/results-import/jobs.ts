import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const resultsImportJobs: JobDef[] = [
  {
    // Every minute: what staff sent since, the Friday, Sunday and Monday asks, and the reminders every 10 minutes. Each ask and each
    // reminder has its own key, so a tick missed while the bot was down is simply done by the next one.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return tick(c as Ctx);
    },
  },
];

import type { FeatureCtx, JobDef } from "@linglot/core";
import type { Ctx } from "./engine.js";
import { tick } from "./tick.js";

export const weeklyPlanJobs: JobDef[] = [
  {
    // Every minute: the Thursday ask, the Friday reminder, the Saturday draft, the GV's corrections and the Sunday steps
    // (post, reminders, BQL's decision, the 10:00 check). The step ledger runs each step once and skips one whose window
    // closed, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return tick(c as Ctx);
    },
  },
];

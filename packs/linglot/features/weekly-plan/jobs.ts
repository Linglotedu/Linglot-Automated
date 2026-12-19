import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const weeklyPlanJobs: JobDef[] = [
  {
    // Every minute: the Thursday ask, the Friday reminder and the Saturday draft for the coming week. The step ledger runs
    // each step once and skips one whose window closed, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return tick(c as Ctx);
    },
  },
];

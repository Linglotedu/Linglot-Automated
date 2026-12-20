import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const monthlyReportJobs: JobDef[] = [
  {
    // Every minute: keeps the month's AI percentage and, on the 1st from 08:00, sends the report. The step ledger runs it once
    // and skips it when its window closed, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return tick(c as Ctx);
    },
  },
];

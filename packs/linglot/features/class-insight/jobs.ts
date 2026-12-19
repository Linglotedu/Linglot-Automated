import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const classInsightJobs: JobDef[] = [
  {
    // Every minute: the brief of each session 30 minutes before it. The step ledger runs it once and skips one whose session
    // already began, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      tick(c as Ctx);
      return Promise.resolve();
    },
  },
];

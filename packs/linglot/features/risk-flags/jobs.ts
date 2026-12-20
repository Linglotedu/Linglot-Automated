import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const riskFlagsJobs: JobDef[] = [
  {
    // Every minute: the Điều 11.5 reminder the Monday evening after a week with nothing handed in. The step ledger runs it
    // once and skips one whose window closed, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      tick(c as Ctx);
      return Promise.resolve();
    },
  },
];

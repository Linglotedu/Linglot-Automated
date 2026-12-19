import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const fridayProgressJobs: JobDef[] = [
  {
    // Every minute: each class's Friday table. The step ledger runs it once and skips one whose window closed, so a short
    // catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return tick(c as Ctx);
    },
  },
];

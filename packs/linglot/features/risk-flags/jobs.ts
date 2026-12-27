import type { FeatureCtx, JobDef } from "@linglot/core";
import { askOwnWork, type Ctx } from "./engine.js";

export const riskFlagsJobs: JobDef[] = [
  {
    // Every minute: the questions about own work that still wait for a good moment.
    id: "ask",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      askOwnWork(c as Ctx);
      return Promise.resolve();
    },
  },
];

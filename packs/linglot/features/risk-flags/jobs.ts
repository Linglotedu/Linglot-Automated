import type { FeatureCtx, JobDef } from "@linglot/core";
import { askOwnWork, tellNews, type Ctx } from "./engine.js";

export const riskFlagsJobs: JobDef[] = [
  {
    // Every minute: what the operations group has not heard yet, and the questions about own work that still wait for a good moment.
    id: "ask",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      tellNews(c as Ctx);
      askOwnWork(c as Ctx);
      return Promise.resolve();
    },
  },
];

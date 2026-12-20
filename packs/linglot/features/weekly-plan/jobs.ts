import type { FeatureCtx, JobDef } from "@linglot/core";
import type { Ctx } from "./engine.js";
import { tick } from "./read.js";

export const weeklyPlanJobs: JobDef[] = [
  {
    // Every minute: the class files whose reading is due, the new week on Sunday morning, posted pictures, open questions.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return tick(c as Ctx);
    },
  },
];

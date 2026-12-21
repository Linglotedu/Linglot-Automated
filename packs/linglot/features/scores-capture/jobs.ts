import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const scoresCaptureJobs: JobDef[] = [
  {
    // Every minute: screenshots waiting are read (vision tier).
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return tick(c as Ctx);
    },
  },
];

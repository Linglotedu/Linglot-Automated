import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const submissionsJobs: JobDef[] = [
  {
    // Every minute: bursts of photos quiet for burstMinutes are finished (vision tier when unsure, the screenshot hand-off).
    // A burst left open by a stop is finished on the next tick, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return tick(c as Ctx);
    },
  },
];

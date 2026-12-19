import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const scoresCaptureJobs: JobDef[] = [
  {
    // Every minute: screenshots waiting are read (vision tier), and notebook work received gets its proposed "Đầy đủ".
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return tick(c as Ctx);
    },
  },
];

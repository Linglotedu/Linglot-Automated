import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const classWatchJobs: JobDef[] = [
  {
    // Every minute: the rotation turn (Monday 08:00) and the new-student line (20:00). The step ledger runs each once and
    // skips one whose window closed, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      tick(c as Ctx);
      return Promise.resolve();
    },
  },
];

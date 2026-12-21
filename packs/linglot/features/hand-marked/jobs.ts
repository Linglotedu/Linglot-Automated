import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const handMarkedJobs: JobDef[] = [
  {
    // Every minute: each class's Monday message, and a changed choice told again. The step ledger runs each once and skips one
    // whose window closed, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      tick(c as Ctx);
      return Promise.resolve();
    },
  },
];

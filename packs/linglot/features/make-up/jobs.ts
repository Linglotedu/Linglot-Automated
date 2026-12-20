import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const makeUpJobs: JobDef[] = [
  {
    // Every five minutes is close enough for the morning's steps; the ledger runs each once a day, also after a late start.
    id: "tick",
    schedule: () => ({ cron: "*/5 * * * *" }),
    catchUpMinutes: 5,
    run: (c: FeatureCtx<unknown>) => tick(c as Ctx),
  },
];

import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const lapsesLedgerJobs: JobDef[] = [
  {
    // Every minute: the Monday message (08:30). The step ledger runs it once per week and skips it when the window closed while
    // the bot was down, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return tick(c as Ctx);
    },
  },
];

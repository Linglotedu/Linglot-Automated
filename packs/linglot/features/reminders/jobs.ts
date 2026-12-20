import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const remindersJobs: JobDef[] = [
  {
    // Every minute: the Saturday deadline reminder and the day-before and one-hour reminders of a new class's sessions. The step
    // ledger runs each step once and skips one whose window closed, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return tick(c as Ctx);
    },
  },
];

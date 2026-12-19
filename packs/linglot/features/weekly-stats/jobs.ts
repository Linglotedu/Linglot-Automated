import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";
import { readNotes } from "./observers.js";

export const weeklyStatsJobs: JobDef[] = [
  {
    // Every minute: the Sunday close and the Monday steps of each class's stats, then the GV's corrections written to the
    // approval. The step ledger runs each step once and skips one whose window closed, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    async run(c: FeatureCtx<unknown>) {
      await tick(c as Ctx);
      await readNotes(c as Ctx);
    },
  },
];

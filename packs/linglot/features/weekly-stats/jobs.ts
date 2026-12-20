import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";
import { readNotes, readPictures } from "./observers.js";

export const weeklyStatsJobs: JobDef[] = [
  {
    // Every minute: what teachers posted and answered, then the Sunday close and the Monday steps of each class. Each step runs
    // once and one whose window closed is skipped, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    async run(c: FeatureCtx<unknown>) {
      await readPictures(c as Ctx);
      await readNotes(c as Ctx);
      await tick(c as Ctx);
    },
  },
];

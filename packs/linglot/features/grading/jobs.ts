import type { FeatureCtx, JobDef } from "@linglot/core";
import { sweepPages, tick, type Ctx } from "./engine.js";

export const gradingJobs: JobDef[] = [
  {
    // Every minute: queued work is graded as it arrives, and work waiting for a key or the month's budget is looked at
    // again (without any AI call until it can go on). A missed minute needs no catching up: the next tick does it.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return tick(c as Ctx);
    },
  },
  {
    // Once a day: page files made for grading go when the media they came from goes (30 days).
    id: "pages",
    schedule: () => ({ cron: "40 3 * * *" }),
    catchUpMinutes: 24 * 60,
    async run(c: FeatureCtx<unknown>) {
      const ctx = c as Ctx;
      ctx.log.info({ removed: await sweepPages(ctx) }, "old grading pages deleted");
    },
  },
];

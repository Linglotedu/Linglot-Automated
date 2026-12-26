import type { FeatureCtx, JobDef } from "@linglot/core";
import { sweepPages, tick, type Ctx } from "./engine.js";
import { remindReturns, sendDue, takeBackUndelivered } from "./flow.js";

export const gradingJobs: JobDef[] = [
  {
    // Every minute: queued work is marked as it arrives (work waiting for a key or the month's budget is looked at again, with no
    // AI call until it can go on), then the pieces whose 30 minutes are over go to their teachers. A missed minute needs no
    // catching up: the next tick does it.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    async run(c: FeatureCtx<unknown>) {
      const ctx = c as Ctx;
      await tick(ctx, () => sendDue(ctx));
      takeBackUndelivered(ctx);
      remindReturns(ctx);
    },
  },
  {
    // Once a day: page files made for grading go when the media they came from goes (30 days), their marked copies after 7.
    id: "pages",
    schedule: () => ({ cron: "40 3 * * *" }),
    catchUpMinutes: 24 * 60,
    async run(c: FeatureCtx<unknown>) {
      const ctx = c as Ctx;
      ctx.log.info({ removed: await sweepPages(ctx) }, "old grading pages deleted");
    },
  },
];

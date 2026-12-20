import type { FeatureCtx, JobDef } from "@linglot/core";
import { readNotes } from "./corrections.js";
import { sweepPages, tick, type Ctx } from "./engine.js";
import { tellReviewGate } from "./gate.js";
import { returnTick } from "./returns.js";
import { reviewTick } from "./review.js";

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
    // Every minute: the GV's review (feature design §5.1 "Review"): the Sunday batch, its reminder, the Monday report to
    // BQL and each day's late batch, once each through the step ledger; and what the GV wrote to a batch's approval.
    id: "review",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    async run(c: FeatureCtx<unknown>) {
      const ctx = c as Ctx;
      await reviewTick(ctx);
      await readNotes(ctx);
    },
  },
  {
    // Every minute: approved work goes back to each student's family (outside quiet hours), its score recorded.
    id: "returns",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      return returnTick(c as Ctx);
    },
  },
  {
    // Once a day: a level that first reached the §5.1 accuracy gate over four weeks is told to BQL (reported, never acted on).
    id: "accuracy",
    schedule: () => ({ cron: "30 7 * * *" }),
    catchUpMinutes: 12 * 60,
    run(c: FeatureCtx<unknown>) {
      tellReviewGate(c as Ctx);
      return Promise.resolve();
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

import type { FeatureCtx, JobDef } from "@linglot/core";
import { tellExcused, tick, type Ctx } from "./engine.js";

export const lateStudentsJobs: JobDef[] = [
  {
    // Every minute: a child told some minutes ago who neither answered nor joined goes to the teacher group. No catch-up: a lesson
    // that ended while the bot was down is not worth a message.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 0,
    run(c: FeatureCtx<unknown>) {
      tick(c as Ctx);
      tellExcused(c as Ctx);
      return Promise.resolve();
    },
  },
];

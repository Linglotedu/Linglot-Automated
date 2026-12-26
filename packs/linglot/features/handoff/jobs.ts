import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

export const handoffJobs: JobDef[] = [
  {
    // Every minute: family questions left without a reply are handed to a person, what waits to be asked is asked, and questions
    // nobody answered go to the management and, later, back to the main teacher. A tick missed while the bot was down is simply done by the next.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      tick(c as Ctx);
      return Promise.resolve();
    },
  },
];

import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";

const asCtx = (c: FeatureCtx<unknown>): Ctx => c as Ctx;

export const teacherWatchJobs: JobDef[] = [
  {
    // Every minute: the steps due around today's lessons (T−15 DM, T−5 alert). The step ledger runs each step once and
    // skips one whose window closed, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c) {
      tick(asCtx(c));
      return Promise.resolve();
    },
  },
];

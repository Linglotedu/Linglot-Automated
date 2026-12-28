import type { FeatureCtx, JobDef } from "@linglot/core";
import type { Ctx } from "./engine.js";
import { lookAtPosts } from "./recognise.js";
import { sendTables } from "./send.js";
import { clean, readBack } from "./take.js";

export const postCheckJobs: JobDef[] = [
  {
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    async run(c: FeatureCtx<unknown>) {
      const ctx = c as Ctx;
      // What waits is looked at first, so that a table due now knows of it.
      await lookAtPosts(ctx);
      await sendTables(ctx);
      await readBack(ctx);
    },
  },
  {
    id: "clean",
    schedule: () => ({ cron: "40 3 * * *" }),
    catchUpMinutes: 24 * 60,
    run(c: FeatureCtx<unknown>) {
      clean(c as Ctx);
      return Promise.resolve();
    },
  },
];

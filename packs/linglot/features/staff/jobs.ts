import type { FeatureCtx, JobDef } from "@linglot/core";
import { cronAt } from "../../src/domain/text.js";
import { checkReach, modeOf, type Ctx } from "./engine.js";
import type { StaffSettings } from "./settings.js";

const asCtx = (c: FeatureCtx<unknown>): Ctx => c as Ctx;

export const staffJobs: JobDef[] = [
  {
    // Every morning (08:00): which staff did not get the bot's direct messages. Internal data only (the morning digest
    // reads it), so it runs in every mode but off; a missed run catches up within 12 hours.
    id: "reachability",
    schedule: (s) => ({ cron: cronAt((s as StaffSettings).reachabilityAt) }),
    catchUpMinutes: 720,
    run(c) {
      const ctx = asCtx(c);
      if (modeOf(ctx) === "off") return Promise.resolve();
      ctx.log.info(checkReach(ctx), "staff DM reachability checked");
      return Promise.resolve();
    },
  },
];

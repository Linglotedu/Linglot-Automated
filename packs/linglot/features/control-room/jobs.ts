import type { FeatureCtx, JobDef } from "@linglot/core";
import { modeOf, releaseHeld, reportProgress, type Ctx } from "./engine.js";
import { tellMachineAlerts } from "./admins.js";
import { tellUndelivered } from "./undelivered.js";

const asCtx = (c: FeatureCtx<unknown>): Ctx => c as Ctx;

export const controlRoomJobs: JobDef[] = [
  {
    // Half way and at the end of a broadcast started from the control room.
    id: "progress",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 5,
    run(c) {
      const ctx = asCtx(c);
      // Held broadcasts are looked at even while the feature is off, so a stale one expires.
      releaseHeld(ctx);
      if (modeOf(ctx) !== "off") reportProgress(ctx);
      return Promise.resolve();
    },
  },
  {
    // Every minute: a message somebody asked for that did not arrive.
    id: "undelivered",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 5,
    run(c) {
      const ctx = asCtx(c);
      if (modeOf(ctx) !== "off") tellUndelivered(ctx);
      return Promise.resolve();
    },
  },
  {
    // Every minute: something wrong with the machine itself, for whoever looks after him.
    id: "machine-alerts",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 5,
    run(c) {
      const ctx = asCtx(c);
      if (modeOf(ctx) !== "off") tellMachineAlerts(ctx);
      return Promise.resolve();
    },
  },
];

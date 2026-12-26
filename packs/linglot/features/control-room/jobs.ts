import type { FeatureCtx, JobDef } from "@linglot/core";
import { cronAt } from "../../src/domain/text.js";
import { noteControlRoom, modeOf, releaseHeld, reportProgress, sendDigest, type Ctx } from "./engine.js";
import type { ControlRoomSettings } from "./settings.js";
import { tellUndelivered } from "./undelivered.js";

const asCtx = (c: FeatureCtx<unknown>): Ctx => c as Ctx;

export const controlRoomJobs: JobDef[] = [
  {
    // One message at `digestAt` (07:30 by default, Vietnam), however many drafts there are.
    id: "digest",
    schedule: (s) => ({ cron: cronAt((s as ControlRoomSettings).digestAt) }),
    catchUpMinutes: 240,
    async run(c) {
      const ctx = asCtx(c);
      if (modeOf(ctx) === "off") return;
      ctx.log.info({ out: await sendDigest(ctx) }, "morning message");
    },
  },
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
    // A safety net: the control group may have been classified before this feature existed.
    id: "first-roles",
    schedule: () => ({ cron: "*/10 * * * *" }),
    catchUpMinutes: 30,
    run(c) {
      const ctx = asCtx(c);
      if (modeOf(ctx) !== "off") noteControlRoom(ctx);
      return Promise.resolve();
    },
  },
];

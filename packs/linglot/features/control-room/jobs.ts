import type { FeatureCtx, JobDef } from "@linglot/core";
import { grantFirstRoles, modeOf, releaseHeld, reportProgress, sendDigest, type Ctx } from "./engine.js";
import type { ControlRoomSettings } from "./settings.js";

const cronAt = (hhmm: string): string => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return `${m} ${h} * * *`;
};

const asCtx = (c: FeatureCtx<unknown>): Ctx => c as Ctx;

export const controlRoomJobs: JobDef[] = [
  {
    // One message at 07:30 (Vietnam), however many drafts there are.
    id: "digest",
    schedule: (s) => ({ cron: cronAt((s as ControlRoomSettings).digestAt) }),
    catchUpMinutes: 240,
    run(c) {
      const ctx = asCtx(c);
      if (modeOf(ctx) === "off") return Promise.resolve();
      ctx.log.info({ out: sendDigest(ctx) }, "morning message");
      return Promise.resolve();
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
    // A safety net for the first roles: the group may have been classified before this feature existed.
    id: "first-roles",
    schedule: () => ({ cron: "*/10 * * * *" }),
    catchUpMinutes: 30,
    async run(c) {
      const ctx = asCtx(c);
      if (modeOf(ctx) === "off") return;
      await grantFirstRoles(ctx);
    },
  },
];

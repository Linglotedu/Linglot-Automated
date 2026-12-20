import type { FeatureCtx, JobDef } from "@linglot/core";
import { cronAt } from "../../src/domain/text.js";
import { linkTick, type Ctx } from "./engine.js";
import { followUp } from "./follow-up.js";
import { markingTick } from "./marking.js";
import { reportTick } from "./report.js";
import { sheetCheck } from "./sheet-check.js";
import type { WatchSettings } from "./settings.js";

const asCtx = (c: FeatureCtx<unknown>): Ctx => c as Ctx;

export const teacherWatchJobs: JobDef[] = [
  {
    // Every minute: the steps due around the lessons and on Saturday evening, then the follow-ups. The step ledger and the
    // tasks' own marks run each step once, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c) {
      const ctx = asCtx(c);
      linkTick(ctx);
      reportTick(ctx);
      markingTick(ctx);
      return followUp(ctx);
    },
  },
  {
    // Each morning (setting sheetCheckAt): the lessons of the day before that have a report, checked against the class
    // file. Late by up to 4 hours after a restart it still runs; the request goes once per lesson.
    id: "sheet-check",
    schedule: (settings) => ({ cron: cronAt((settings as WatchSettings).sheetCheckAt) }),
    catchUpMinutes: 240,
    run(c, info) {
      return sheetCheck(asCtx(c), info.scheduledFor);
    },
  },
];

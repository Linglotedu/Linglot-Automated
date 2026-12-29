import type { JobDef } from "@linglot/core";
import { cronAt } from "../../src/domain/text.js";
import { beforeLessonTick } from "./before-lesson.js";
import { linkTick, type Ctx } from "./engine.js";
import { followUp } from "./follow-up.js";
import { markingTick } from "./marking.js";
import { readWaiting, reportTick } from "./report.js";
import { sheetCheck } from "./sheet-check.js";
import type { WatchSettings } from "./settings.js";

export const teacherWatchJobs: JobDef[] = [
  {
    // Every minute: the steps due around the lessons and on Saturday evening, then the follow-ups. The step ledger and the
    // tasks' own marks run each step once, so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    async run(c) {
      const ctx = c as Ctx;
      beforeLessonTick(ctx);
      linkTick(ctx);
      await readWaiting(ctx);
      reportTick(ctx);
      markingTick(ctx);
      return followUp(ctx);
    },
  },
  {
    // Each morning (setting sheetCheckAt): the lessons of the day before that have a report, checked against the class
    // file. When the PC was off then, it still runs any time later the same day; the request goes once per lesson.
    id: "sheet-check",
    schedule: (settings) => ({ cron: cronAt((settings as WatchSettings).sheetCheckAt) }),
    catchUpMinutes: 16 * 60,
    run(c, info) {
      return sheetCheck(c as Ctx, info.scheduledFor);
    },
  },
];

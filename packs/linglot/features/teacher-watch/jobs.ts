import type { FeatureCtx, JobDef } from "@linglot/core";
import { tick, type Ctx } from "./engine.js";
import { reportTick } from "./report.js";
import { sheetCheck } from "./sheet-check.js";
import type { WatchSettings } from "./settings.js";
import { cronAt } from "../../src/domain/text.js";

const asCtx = (c: FeatureCtx<unknown>): Ctx => c as Ctx;

export const teacherWatchJobs: JobDef[] = [
  {
    // Every minute: the steps due around the lessons (T−15 DM and T−5 alert for the Zoom link; end + 2 h DM and
    // end + 3 h fact for the lesson report). The step ledger runs each step once and skips one whose window closed,
    // so a short catch-up is enough.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c) {
      tick(asCtx(c));
      reportTick(asCtx(c));
      return Promise.resolve();
    },
  },
  {
    // Each morning (setting sheetCheckAt): the lessons of the day before that have a report, checked against the class
    // sheet (GV-7). Late by up to 4 hours after a restart it still runs; the offer is idempotent per lesson.
    id: "sheet-check",
    schedule: (settings) => ({ cron: cronAt((settings as WatchSettings).sheetCheckAt) }),
    catchUpMinutes: 240,
    run(c, info) {
      return sheetCheck(asCtx(c), info.scheduledFor);
    },
  },
];

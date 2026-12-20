import type { FeatureCtx, JobDef } from "@linglot/core";
import { cronAt } from "../../src/domain/text.js";
import { askMissing, type Ctx } from "./engine.js";
import type { AnswerKeysSettings } from "./settings.js";

export const answerKeysJobs: JobDef[] = [
  {
    // Once a day (08:00 by default): each GV gets one message with the pages still without a key and the classes whose
    // book nobody named. A day missed while the bot was down is asked the next day.
    id: "ask",
    schedule: (s) => ({ cron: cronAt((s as AnswerKeysSettings).askAt) }),
    catchUpMinutes: 240,
    run(c: FeatureCtx<unknown>) {
      const ctx = c as Ctx;
      ctx.log.info({ sent: askMissing(ctx) }, "missing answer keys asked");
      return Promise.resolve();
    },
  },
];

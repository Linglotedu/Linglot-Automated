import type { FeatureCtx, JobDef } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import { cyclesOf, cycleTestsOf, inHours, modeOf, testsOf, type Ctx } from "./engine.js";
import { examStep, settleSeen } from "./exams.js";
import { feesTick } from "./fees.js";
import type { TestCyclesSettings } from "./settings.js";

/** A course's tests are written down this many days after its last one (scores are typed a few days later). */
const CLOSE_AFTER_DAYS = 7;

/** A week after the course's last test its tests are written down once, for the monthly report. Nobody is told. */
function closeStep(ctx: Ctx, classId: string, cycle: number, today: string): void {
  const ct = cycleTestsOf(ctx, classId, cycle);
  const last = testsOf(ct).at(-1)?.session?.date;
  if (last === undefined || today < addDays(last, CLOSE_AFTER_DAYS) || today > addDays(last, 2 * CLOSE_AFTER_DAYS)) return;
  ctx.pack.tests.close({
    classId,
    cycle,
    ...(ct.midterm ? { midtermSessionId: ct.midterm.id } : {}),
    ...(ct.final ? { finalSessionId: ct.final.id } : {}),
    students: ct.students,
    midtermScores: ct.midtermEntries.scores,
    finalScores: ct.finalEntries.scores,
    comments: ct.midtermEntries.comments + ct.finalEntries.comments,
  });
}

/** Once a minute, in the daytime: each class's exam questions and reminders, and the fees. Nothing of a class that is off that day. */
export function tick(ctx: Ctx): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  const today = vnDay(now);
  const attempt = (what: string, classId: string | undefined, step: () => void): void => {
    try {
      step();
    } catch (err) {
      ctx.log.error({ ...(classId !== undefined ? { classId } : {}), err: msgOf(err) }, `course milestone failed: ${what}`);
    }
  };
  attempt("follow-ups", undefined, () => settleSeen(ctx));
  // One learner's lessons are counted skill by skill, not as a course of so many.
  const classIds = ctx.pack.classes.list({ status: "active" }).filter((c) => c.kind === "group").map((c) => c.id).filter((id) => inHours(now, ctx.settings.get<TestCyclesSettings>(id).askAt) && !ctx.pack.classes.offOn(id, today));
  for (const id of classIds) {
    for (const cycle of cyclesOf(ctx, id)) {
      attempt("midterm", id, () => examStep(ctx, id, cycle, "midterm", today));
      attempt("final", id, () => examStep(ctx, id, cycle, "final", today));
      if (mode !== "shadow") attempt("closing", id, () => closeStep(ctx, id, cycle, today));
    }
  }
  attempt("fees", undefined, () => feesTick(ctx, classIds, today));
}

export const testCyclesJobs: JobDef[] = [
  {
    // Every minute: the step ledger runs each thing once, and still does it when the machine was off that morning.
    id: "tick",
    schedule: () => ({ cron: "* * * * *" }),
    catchUpMinutes: 2,
    run(c: FeatureCtx<unknown>) {
      tick(c as Ctx);
      return Promise.resolve();
    },
  },
];

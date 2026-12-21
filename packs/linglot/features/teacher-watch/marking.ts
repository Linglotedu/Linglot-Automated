import { isoWeekVn } from "@linglot/core";
import { evalPasses, type EvalGate } from "../../src/domain/accuracy.js";
import { addDays } from "../../src/domain/calendar.js";
import { levelOf } from "../../src/domain/classes.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { addressOf, ledgerOf, MIN, modeOf, msgOf, ownKey, tell, type Ctx } from "./engine.js";
import type { WatchSettings } from "./settings.js";

/** The reminder is of use for an hour: after it the night begins. */
const OPEN_MIN = 60;

const atVn = (day: string, hm: string): Date => {
  const { h, m } = parseHm(hm);
  return new Date(Date.parse(`${day}T00:00:00+07:00`) + (h * 60 + m) * MIN);
};

/** Vinh marks this class's Workbooks: the marking runs for real and the class's level has passed its trial set. */
function vinhMarks(ctx: Ctx, classId: string): boolean {
  const mode = ctx.pack.modeOf("grading");
  const level = levelOf(classId);
  if ((mode !== "auto" && mode !== "confirm") || level === undefined) return false;
  return evalPasses(ctx.pack.accuracy.evals.of(level), ctx.pack.settings.effective<{ gate: EvalGate }>("grading").gate);
}

/**
 * Whether work of this week still waits for a teacher's mark, as far as Vinh can tell: the written summary is marked on the web page,
 * so a child without a mark for it counts; a Workbook counts once it was handed in and has no mark, and only while Vinh does not
 * mark Workbooks himself.
 */
function unmarkedWork(ctx: Ctx, classId: string, isoWeek: string): boolean {
  const scores = ctx.pack.scores.forWeek(classId, isoWeek);
  const marked = (studentId: string, kind: string): boolean => scores.some((s) => s.studentId === studentId && s.kind === kind);
  const set = ctx.pack.weeks.assignments(classId, isoWeek);
  if (set.some((a) => a.kind === "summary")) {
    const students = ctx.pack.students.list(classId);
    if (students.length === 0 || students.some((s) => !marked(s.id, "summary"))) return true;
  }
  if (vinhMarks(ctx, classId)) return false;
  const workbooks = new Set(set.filter((a) => a.kind === "workbook").map((a) => a.id));
  return ctx.pack.submissions.forWeek(classId, isoWeek).some((s) => s.assignmentId !== undefined && workbooks.has(s.assignmentId) && !marked(s.studentId, "workbook"));
}

/** Saturday 21:30, to each class with work still unmarked. The human assistant marks; a class without one, its main teacher. */
export function markingTick(ctx: Ctx): void {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now();
  const week = isoWeekVn(now);
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    try {
      const { markingAt } = ctx.settings.get<WatchSettings>(cls.id);
      const dueAt = atVn(addDays(mondayOfIsoWeek(week), markingAt.weekday - 1), markingAt.at);
      const until = new Date(dueAt.getTime() + OPEN_MIN * MIN);
      if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime()) continue;
      const ledger = ledgerOf(ctx);
      const key = `marking:${cls.id}:${week}`;
      if (ledger.claim(key, { dueAt, until, now }) !== "run") continue;
      if (unmarkedWork(ctx, cls.id, week)) {
        const marker = ctx.pack.people.route("homework", cls.id)[0];
        tell(ctx, {
          key: ownKey("marking", cls.id, week),
          classId: cls.id,
          deadline: until,
          tag: marker ?? false,
          text: ctx.templates.both("watch-marking", addressOf(ctx, marker)),
          task: { text: { vi: `chấm bài tuần này của lớp ${cls.id}`, en: `mark this week's work of class ${cls.id}` } },
        });
      }
      ledger.finish(key, "done");
    } catch (err) {
      ctx.log.error({ classId: cls.id, err: msgOf(err) }, "marking reminder failed");
    }
  }
}

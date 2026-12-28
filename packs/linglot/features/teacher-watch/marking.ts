import { isoWeekVn } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays } from "../../src/domain/calendar.js";
import { parseHm } from "../../src/domain/text.js";
import { sawWeek } from "../../src/domain/submissions.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { addressOf } from "../../src/teachers.js";
import { ledgerOf, MIN, modeOf, ownKey, tell, type Ctx } from "./engine.js";
import type { WatchSettings } from "./settings.js";

/** The reminder is of use for an hour: after it the night begins. */
const OPEN_MIN = 60;

const atVn = (day: string, hm: string): Date => {
  const { h, m } = parseHm(hm);
  return new Date(Date.parse(`${day}T00:00:00+07:00`) + (h * 60 + m) * MIN);
};

/** Vinh marks this class's Workbooks: the marking runs for real. */
function vinhMarks(ctx: Ctx, classId: string): boolean {
  const mode = ctx.pack.modeOf("grading", classId);
  return mode === "auto" || mode === "confirm";
}

/**
 * What of this week still waits for a mark, as far as Vinh can tell. `some`: the written summary is marked on the web page, so a child
 * without a mark for it counts, except in the week he took the class on; a Workbook counts once it was handed in and has no mark, unless
 * Vinh marks them himself. `byHand`: then the students whose Workbook is left to the main teacher's own hand (Điều 7.4).
 */
function unmarkedWork(ctx: Ctx, classId: string, isoWeek: string): { some: boolean; byHand: string[] } {
  const scores = ctx.pack.scores.forWeek(classId, isoWeek);
  const marked = (studentId: string, kind: string): boolean => scores.some((s) => s.studentId === studentId && s.kind === kind);
  const set = ctx.pack.weeks.assignments(classId, isoWeek);
  let some = false;
  if (set.some((a) => a.kind === "summary")) {
    const students = ctx.pack.students.list(classId);
    some = students.length === 0 || (sawWeek(ctx.pack, classId, isoWeek) && students.some((s) => !marked(s.id, "summary")));
  }
  const workbooks = new Set(set.filter((a) => a.kind === "workbook").map((a) => a.id));
  const left = ctx.pack.submissions.forWeek(classId, isoWeek).filter((s) => s.assignmentId !== undefined && workbooks.has(s.assignmentId) && !marked(s.studentId, "workbook")).map((s) => s.studentId);
  if (!vinhMarks(ctx, classId)) return { some: some || left.length > 0, byHand: [] };
  return { some, byHand: [...new Set(left)].filter((id) => ctx.pack.handMarked.holds(classId, isoWeek, id)).map((id) => ctx.pack.students.get(id)?.name ?? id) };
}

/**
 * Saturday 21:30, to each class with work still unmarked that is not off. The human assistant marks; a class without one, its main teacher,
 * who is also asked when only the Workbook they mark by hand is left.
 */
export function markingTick(ctx: Ctx): void {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now();
  const week = isoWeekVn(now);
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    try {
      const { markingAt } = ctx.settings.get<WatchSettings>(cls.id);
      const dueAt = atVn(addDays(mondayOfIsoWeek(week), markingAt.weekday - 1), markingAt.at);
      const until = new Date(dueAt.getTime() + OPEN_MIN * MIN);
      if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime() || ctx.pack.classes.offOn(cls.id)) continue;
      const ledger = ledgerOf(ctx);
      const key = `marking:${cls.id}:${week}`;
      if (ledger.claim(key, { dueAt, until, now }) !== "run") continue;
      const left = unmarkedWork(ctx, cls.id, week);
      if (left.some || left.byHand.length > 0) {
        const marker = left.some ? ctx.pack.people.route("homework", cls.id)[0] : ctx.pack.people.askedOf(cls.id);
        tell(ctx, {
          key: ownKey("marking", cls.id, week),
          classId: cls.id,
          deadline: until,
          tag: marker ?? false,
          text: ctx.templates.both("watch-marking", { ...addressOf(ctx, marker), byHand: left.byHand.length > 0, names: left.byHand.join(", ") }),
          task: { text: { vi: `chấm bài tuần này của lớp ${cls.id}`, en: `mark this week's work of class ${cls.id}` } },
        });
      }
      ledger.finish(key, "done");
    } catch (err) {
      ctx.log.error({ classId: cls.id, err: msgOf(err) }, "marking reminder failed");
    }
  }
}

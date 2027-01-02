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

/**
 * True while the week's written summary still waits for a mark, as far as Vinh can tell: it is marked on the web page, so a child without
 * a mark for it counts, except in the week he took the class on. Nobody marks a Workbook.
 */
function unmarkedWriting(ctx: Ctx, classId: string, isoWeek: string): boolean {
  if (!ctx.pack.weeks.assignments(classId, isoWeek).some((a) => a.kind === "summary")) return false;
  const students = ctx.pack.students.list(classId);
  if (students.length === 0) return true;
  const scores = ctx.pack.scores.forWeek(classId, isoWeek);
  return sawWeek(ctx.pack, classId, isoWeek) && students.some((s) => !scores.some((x) => x.studentId === s.id && x.kind === "summary"));
}

/**
 * Saturday 21:30, to each class with writing still unmarked that is not off. The human assistant marks; a class without one, its main
 * teacher.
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
      if (unmarkedWriting(ctx, cls.id, week)) {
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

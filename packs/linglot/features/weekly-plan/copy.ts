import type { Bi } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { dayName, nextWeekOf, parsePlanTab, weekSpan, type NextWeek, type PlanWeek } from "../../src/sheets/plan-tab.js";
import { changedDays, offLine } from "../../src/sheets/plan-words.js";
import { tellTeachers } from "../../src/teachers.js";
import { atTime, copyKey, ddmmOf, FEATURE_ID, isoWeekOf, ledgerOf, modeOf, PLAN_TAB, postTaskKey, settingsOf, thisMonday, type Ctx } from "./engine.js";
import { follow, followed } from "./follow.js";
import type { WeeklyPlanSettings } from "./settings.js";

/**
 * The week whose plan is made next, and when: on the Sunday before it, or on the class's first day back when it is off that Sunday,
 * so perhaps in the week itself (by Saturday). Undefined while the class is off all that time.
 */
export function copyWindow(ctx: Ctx, classId: string): { monday: string; week: string; dueAt: Date; until: Date } | undefined {
  const set = settingsOf(ctx, classId);
  const now = ctx.clock.now();
  const dayOf = (monday: string): string | undefined => ctx.pack.classes.firstDayOn(classId, addDays(monday, set.copyAt.weekday - 8), addDays(monday, 5));
  const mine = thisMonday(now);
  const late = dayOf(mine);
  const monday = late !== undefined && late >= mine && vnDay(now) <= late ? mine : addDays(mine, 7);
  const day = dayOf(monday);
  if (day === undefined) return undefined;
  const dueAt = atTime(day, set.copyAt.at);
  const until = atTime(day, set.postBefore);
  return { monday, week: isoWeekOf(monday), dueAt, until: until.getTime() > dueAt.getTime() ? until : new Date(dueAt.getTime() + 3_600_000) };
}

/** The holidays (setting `holidays`) that touch the week of `monday`: "Tết Dương lịch (01/01)". Not one the class is said to be off for. */
function holidaysIn(ctx: Ctx, classId: string, set: WeeklyPlanSettings, monday: string): string[] {
  const sunday = addDays(monday, 6);
  return set.holidays.flatMap((h) => {
    const [d, m, y] = h.from.split("/") as [string, string, string?];
    // A holiday of every year: the week may reach into the next one.
    const starts = (y === undefined ? [monday.slice(0, 4), sunday.slice(0, 4)] : [y]).map((yy) => `${yy}-${m}-${d}`);
    const hit = starts.find((from) => from <= sunday && addDays(from, h.days - 1) >= monday);
    if (hit === undefined) return [];
    const [from, to] = [hit < monday ? monday : hit, addDays(hit, h.days - 1)];
    return ctx.pack.classes.firstDayOn(classId, from, to > sunday ? sunday : to) === undefined ? [] : [`${h.name} (${ddmmOf(from)})`];
  });
}

/** True when that day's lesson was called off and none took its place: its number is used by the next one. */
export const calledOff = (ctx: Ctx, classId: string) => (date: string): boolean => ctx.pack.calendar.calledOff(classId, date);

/**
 * Sunday 08:00 (`copyWindow`), once per class and week: the new week's plan. The teachers may have written it already; else it is copied from
 * the last normal week into the class's file (KẾ HOẠCH, or Vinh's own tab when he is kept out of it). Then the teachers are
 * told in their group, with the link: look, change it there, and post it before 13:30.
 */
export async function copyNextWeek(ctx: Ctx, cls: ClassRecord, weeks: PlanWeek[], planCol: number | undefined): Promise<void> {
  const now = ctx.clock.now();
  const set = settingsOf(ctx, cls.id);
  const w = copyWindow(ctx, cls.id);
  if (w === undefined || now.getTime() < w.dueAt.getTime()) return;
  const ledger = ledgerOf(ctx);
  const key = copyKey(cls.id, w.week);
  if (ledger.claim(key, { dueAt: w.dueAt, until: w.until, now }) !== "run") return;
  try {
    const breaks = ctx.pack.classes.breaksOf(cls.id);
    const off = (date: string): string | undefined => breaks.find((b) => b.from <= date && date <= b.to)?.reason;
    if (ctx.pack.classes.firstDayOn(cls.id, w.monday, addDays(w.monday, 6)) === undefined) {
      ledger.finish(key, "done", "the class is off all week");
      return;
    }
    const written = weeks.find((x) => x.monday === w.monday);
    let newStage = false;
    let place: { tab: string; done: boolean } | undefined;
    if (written === undefined) {
      const next = nextWeekOf(weeks, w.monday, { cycleLength: cls.cycleLength, cancelled: calledOff(ctx, cls.id), off });
      if (!next) {
        tell(ctx, cls, "plan-none", { span: weekSpan(w.monday), postBefore: set.postBefore }, `${FEATURE_ID}:none:${cls.id}:${w.week}`);
        ledger.finish(key, "done", "no earlier week to copy");
        return;
      }
      newStage = next.newStage;
      asSaid(ctx, cls, next);
      const own = ctx.pack.sheets.ownTab(cls.id);
      const people = planCol !== undefined && ctx.pack.sheets.mayWrite(cls.id, PLAN_TAB);
      const out = await ctx.pack.sheets.writeBlock(cls.id, people ? { tab: PLAN_TAB, header: next.header, rows: next.rows, col: planCol } : { tab: own, header: next.header, rows: next.rows }, {
        feature: FEATURE_ID,
        mode: modeOf(ctx, cls.id),
      });
      place = { tab: people ? "KẾ HOẠCH" : own, done: out.state === "done" || out.state === "draft" };
      // It counts from now on, as if it had been read back.
      const made = parsePlanTab([[next.header], ...next.rows], vnDay(now)).weeks[0];
      if (made) await follow(ctx, cls, made, [...weeks, made]);
    }
    // A teacher who already posted it needs no invitation.
    if (ctx.pack.weeks.get(cls.id, w.week)?.postedByPerson !== undefined) {
      ledger.finish(key, "done", "posted by a teacher before");
      return;
    }
    const lessons = (followed(ctx, cls.id, w.monday) ?? []).flatMap((d) => d.lessons.map((l) => ({ day: dayName(d.date), ...l })));
    const vi = lessons.map((l) => `${l.n === undefined ? "có buổi học" : `buổi ${l.n}`} ${l.day.vi} lúc ${l.start}`).join(", ");
    const en = lessons.map((l) => `${l.n === undefined ? "a lesson" : `lesson ${l.n}`} on ${l.day.en} at ${l.start}`).join(", ");
    const done = place?.done ?? true;
    const tab = place?.tab ?? "KẾ HOẠCH";
    tell(
      ctx, cls, "plan-ready",
      {
        span: weekSpan(w.monday), existing: written !== undefined, made: written === undefined, newStage, holidays: holidaysIn(ctx, cls.id, set, w.monday).join(", "),
        lessons: lessons.length === 0 ? "" : { vi, en }, tab, written: done, waiting: !done, link: await ctx.pack.sheets.linkTo(cls.id, tab), postBefore: set.postBefore,
      },
      postTaskKey(cls.id, w.week),
      { vi: `xem và đăng kế hoạch tuần ${weekSpan(w.monday)} của lớp ${cls.id} lên nhóm chính`, en: `look at the plan for ${weekSpan(w.monday)} of class ${cls.id} and post it in the main group` },
    );
    ledger.finish(key, "done", written === undefined ? "copied" : "already in the file");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** The copied week with the lessons as they were said since the week it was copied from: a day's word, or a newer timetable. */
function asSaid(ctx: Ctx, cls: ClassRecord, next: NextWeek): void {
  const newer = ctx.pack.classes.timetableNewerThan(cls.id, next.from.monday);
  const days = next.dates.flatMap((date, i) => (date === undefined ? [] : [{ date, i, text: next.rows[i]?.[1] ?? "" }]));
  const first = days[0]?.date;
  if (first === undefined) return;
  const said = ctx.pack.calendar.words(cls.id, first);
  const words = new Map(said.map((w) => [w.date, w.lessons.map((l) => l.start)]));
  const want = new Map(
    days.flatMap(({ date, text }) => {
      const starts = words.get(date) ?? (newer && !text.startsWith("Nghỉ học") ? ctx.pack.classes.slotsOn(cls.id, date).map((s) => s.start) : undefined);
      return starts === undefined ? [] : [[date, starts] as const];
    }),
  );
  const changed = changedDays(days, want, new Map(said.filter((w) => w.lessons.length === 0).map((w) => [w.date, offLine(w.reason)])));
  for (const { date, i } of days) {
    const row = next.rows[i];
    const text = changed.get(date);
    if (text !== undefined && row) row[1] = text;
  }
}

/** Says it to the class's teachers, tagging the one asked; with `reminder` the follow-ups run until the plan is seen in the main group. */
function tell(ctx: Ctx, cls: ClassRecord, template: string, data: Record<string, unknown>, key: string, reminder?: Bi): void {
  const text = render(ctx, cls, template, data);
  const told = tellTeachers(ctx, { key, classId: cls.id, text, orOperations: true, ...(reminder ? { task: { text: reminder } } : {}) });
  if (!told.ok) ctx.log.warn({ classId: cls.id, reason: told.reason.en }, "weekly plan: no teacher to tell");
}

/** A template for the class's teachers, calling the one asked by name: "Cô Lan", or "Thầy cô" while nobody said "cô" or "thầy". */
export function render(ctx: Ctx, cls: ClassRecord, template: string, data: Record<string, unknown>): Bi {
  const called = ctx.pack.people.callOf(ctx.pack.people.askedOf(cls.id) ?? "");
  const text = ctx.templates.both(template, { who: called.endsWith(")") ? "Thầy cô" : called, classId: cls.id, ...data });
  return { vi: text.vi.trim(), en: text.en.trim() };
}

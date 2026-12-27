import type { ActionCtx, Bi } from "@linglot/core";
import { EVERY_CLASS } from "../../src/class-id.js";
import { byOf } from "../../src/common.js";
import { addDays, weekdayOf } from "../../src/domain/calendar.js";
import { spoken } from "../../src/sheets/plan-words.js";
import { dateText, sayDays, sessionsBetweenDays, sessionsOn, timeOfSession, todayOf, type Ctx } from "./engine.js";

/*
 * A class, or the whole centre, is off for some days, or is not after all: its breaks, its lessons and the plan in its file go
 * together. While a class is off he reminds nobody of it (`classes.offOn`); one lesson called off (`class.cancelSession`) is no
 * such day.
 */

export type DaysOff = { classId: string; from: string; to: string; reason: string };
type Span = { from: string; to: string };
type Lesson = { date: string; start: string };
/** `off`: the lessons that fall out; `back`: those that are given again. */
type Changed = { id: string; changed: boolean; off: Lesson[]; back: Lesson[]; said: Bi[] };

/** More lessons than this are only counted, class by class. */
const NAMED = 8;

function daysOf(s: Span): string[] {
  const out: string[] = [];
  for (let d = s.from; d <= s.to; d = addDays(d, 1)) out.push(d);
  return out;
}

export const spanText = (s: Span): Bi => {
  const [from, to] = [dateText(s.from), dateText(s.to)];
  return s.from === s.to ? from : { vi: `từ ${from.vi} đến ${to.vi}`, en: `from ${from.en} to ${to.en}` };
};
const spans = (list: Span[]): Bi => ({ vi: list.map((s) => spanText(s).vi).join(", "), en: list.map((s) => spanText(s).en).join(", ") });

/** The class is off on these days (`off`), or its lessons are given again. */
async function change(ctx: Ctx, actx: ActionCtx, classId: string, a: DaysOff, off: boolean): Promise<Changed> {
  const { classes, calendar } = ctx.pack;
  const by = byOf(actx.requester);
  const now = ctx.clock.now();
  const today = todayOf(ctx);
  const asked = daysOf({ from: a.from > today ? a.from : today, to: a.to });
  const first = asked[0] ?? a.to;
  const before = classes.breaksOf(classId).filter((b) => b.from <= a.to && a.from <= b.to);
  classes.ensure(classId, by);

  const offDays: string[] = [];
  if (off) {
    // Days further on than the calendar goes get their lessons first: called off, they can be named now and given again later.
    calendar.generate(classId, first, asked.length);
    classes.addBreak(classId, a.from, a.to, a.reason, by);
    calendar.generate(classId, first, asked.length);
    const said = calendar.words(classId, first).filter((w) => w.date <= a.to && w.lessons.length > 0).map((w) => w.date);
    // A lesson that somebody had said is given: this word is the newer one.
    for (const s of sessionsBetweenDays(ctx, classId, first, a.to)) if (s.status === "planned" && s.startAt > now) calendar.cancel(s.id, a.reason, by);
    offDays.push(...new Set([...calendar.plannedDays(classId, first).filter((d) => d <= a.to), ...said]));
  } else classes.endBreak(classId, a.from, a.to, by);

  // The days that are free again: their lessons as they were, else as the class usually meets when the plan had only "Nghỉ học" for them.
  const free = off ? before.flatMap(daysOf).filter((d) => d >= today && !classes.inBreak(classId, d)) : asked;
  const [inFile, words, usual] = [new Set(calendar.plannedDays(classId, today)), new Set(calendar.words(classId, today).map((w) => w.date)), calendar.usual(classId)];
  const back = new Map<string, { start: string }[]>();
  let freed = before.length > 0;
  for (const d of free) {
    const there = sessionsOn(ctx, classId, d);
    if (there.some((s) => s.status === "planned" || s.status === "held")) continue;
    const lost = there.filter((s) => s.status === "cancelled" && s.startAt > now).map((s) => ({ start: timeOfSession(s.id) }));
    const lessons = lost.length > 0 || !inFile.has(d) ? lost : usual.filter((s) => s.weekday === weekdayOf(d)).map((s) => ({ start: s.start }));
    if (lessons.length > 0 && (inFile.has(d) || words.has(d))) back.set(d, lessons);
    else if (calendar.giveBack(classId, d)) freed = true;
  }
  const file = [...(await sayDays(ctx, actx, classId, offDays.sort(), () => [], () => a.reason)), ...(await sayDays(ctx, actx, classId, [...back.keys()], (d) => back.get(d) ?? []))];

  const lessonsOf = (days: readonly string[], status: string): Lesson[] =>
    days.flatMap((d) => sessionsOn(ctx, classId, d).filter((s) => s.status === status && s.startAt > now).map((s) => ({ date: d, start: timeOfSession(s.id) })));
  return { id: classId, changed: off || freed || back.size > 0, off: off ? lessonsOf(asked, "cancelled") : [], back: lessonsOf(free, "planned"), said: [...stands(ctx, classId, a, before, off), ...file] };
}

/** How the break stands now, when that is not just what was said: an earlier one was there too. */
function stands(ctx: Ctx, classId: string, a: DaysOff, before: Span[], off: boolean): Bi[] {
  if (before.length === 0) return [];
  const same = (x: Span, y: Span): boolean => x.from === y.from && x.to === y.to;
  const now = ctx.pack.classes.breaksOf(classId).filter((b) => (off ? b.from <= a.from && a.to <= b.to : before.some((o) => o.from <= b.from && b.to <= o.to)));
  const only = now[0];
  if (only === undefined || (off && before.length === 1 && same(before[0] as Span, a) && same(only, a))) return [];
  const [was, is] = [spans(before), spans(now)];
  if (!off || (before.length === 1 && same(before[0] as Span, only))) return [{ vi: `Vẫn nghỉ ${is.vi} như đã ghi.`, en: `Still off ${is.en}, as noted before.` }];
  return [{ vi: `Trước đó {{me}} ghi nghỉ ${was.vi}, giờ là ${is.vi}.`, en: `I had it off ${was.en} before; now it is ${is.en}.` }];
}

const short = (date: string): Bi => ({ vi: dateText(date).vi.replace(/\/\d{4}$/u, ""), en: dateText(date).en.replace(/\/\d{4}$/u, "") });

function lessonsLine(all: Changed[], which: "off" | "back", every: boolean, label: Bi): Bi[] {
  const total = all.reduce((n, x) => n + x[which].length, 0);
  if (total === 0) return [];
  const say = (l: "vi" | "en"): string =>
    all.filter((x) => x[which].length > 0)
      .map((c) => {
        const list = total > NAMED ? `${c[which].length} ${l === "vi" ? "buổi" : "lessons"}` : c[which].map((x) => `${short(x.date)[l]} ${l === "vi" ? `lúc ${spoken(x.start)}` : `at ${x.start}`}`).join(", ");
        return every ? `${c.id} ${list}` : list;
      })
      .join("; ");
  return [{ vi: `${label.vi}: ${say("vi")}.`, en: `${label.en}: ${say("en")}.` }];
}

/** Carries out what was said for one class or, with `EVERY_CLASS`, for every active one, and says it in one answer; nothing when there was nothing to change. */
export async function setDaysOff(ctx: Ctx, actx: ActionCtx, a: DaysOff, off: boolean): Promise<Bi[] | undefined> {
  const every = a.classId === EVERY_CLASS;
  const done: Changed[] = [];
  for (const id of every ? ctx.pack.classes.list({ status: "active" }).map((c) => c.id) : [a.classId]) done.push(await change(ctx, actx, id, a, off));
  const all = done.filter((x) => x.changed);
  if (all.length === 0) return undefined;
  const ids = all.map((x) => x.id).join(", ");
  return [
    ...(every ? [{ vi: `Các lớp: ${ids}.`, en: `Classes: ${ids}.` }] : []),
    ...lessonsLine(all, "off", every, { vi: "Buổi được nghỉ", en: "Lessons off" }),
    ...lessonsLine(all, "back", every, { vi: "Buổi học lại như thường", en: "Lessons given again" }),
    ...all.flatMap((x) => x.said.map((s) => (every ? { vi: `Lớp ${x.id}: ${s.vi}`, en: `Class ${x.id}: ${s.en}` } : s))),
    ...(off ? [{ vi: "Những ngày đó {{me}} không nhắc bài học viên, cũng không giục thầy cô.", en: "On those days I remind no student and chase no teacher." }] : []),
  ];
}

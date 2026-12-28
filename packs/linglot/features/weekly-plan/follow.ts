import { createHash } from "node:crypto";
import { z } from "zod";
import { aiIsAway, foldVi, normalizeVi, vnDate, type Bi } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays, vnDay, type PlannedLesson } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { DEFAULT_WEEK_TIMES } from "../../src/domain/submissions.js";
import { dayName, dueWork, freeDays, readCell, weekSpan, type PlanDay, type PlanWeek, type PlanWork } from "../../src/sheets/plan-tab.js";
import { headingsOf } from "../../src/sheets/stats-tab.js";
import { atTime, FEATURE_ID, isoWeekOf, oneLine, settingsOf, thisMonday, type Ctx } from "./engine.js";

const CELL_PROMPT = "plan-cell";
/** An AI reading of the same words is tried this many times, then left. */
const CELL_TRIES = 3;

/** A day of the plan as it is followed. `off`: no lesson, as its cell or somebody says; `free`: a day off for everything (`freeDays`). */
export type FollowedDay = { date: string; text: string; lessons: PlannedLesson[]; work: PlanWork[]; off?: true; free?: true };

type Row = { hash: string; days_json: string; pending: string | null };

/** The hash of a week read from the class's old file: it counts as never read. */
const OLD_FILE = "";

const rowOf = (ctx: Ctx, classId: string, monday: string): Row | undefined =>
  ctx.db.prepare("SELECT hash, days_json, pending FROM f_weekly_plan_file WHERE class_id = ? AND monday = ? AND hash <> ?").get(classId, monday, OLD_FILE) as Row | undefined;

/** The days of a class's week as Vinh follows them now; undefined when its plan was never read. */
export function followed(ctx: Ctx, classId: string, monday: string): FollowedDay[] | undefined {
  const r = rowOf(ctx, classId, monday);
  return r && (JSON.parse(r.days_json) as FollowedDay[]);
}

export const hashOf = (v: unknown): string => createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v)).digest("hex").slice(0, 16);

// --- words the rules do not know ------------------------------------------------------------------------------------------------------

const cellSchema = z.object({
  items: z.array(z.object({ words: z.string(), kind: z.enum(["workbook", "k12", "shadowing", "summary", "notebook", "workbook_fix", "writing_fix", "supplementary", "other"]) })).max(6),
});

/** The words as the cell has them, with their accents. */
function asWritten(cell: string, said: string): string {
  const c = normalizeVi(cell);
  const at = foldVi(c).length === c.length ? foldVi(c).indexOf(foldVi(said)) : -1;
  const words = at < 0 ? said : c.slice(at, at + said.length);
  return words.charAt(0).toLocaleUpperCase("vi") + words.slice(1);
}

/** Work in a cell the rules could not read, from the fast tier. Each wording is asked once, and an answer counts only when its words are in the cell. */
async function readWords(ctx: Ctx, words: string, cell: string): Promise<PlanWork[]> {
  const known = ctx.db.prepare("SELECT work_json, tries FROM f_weekly_plan_cells WHERE words = ?").get(words) as { work_json: string | null; tries: number } | undefined;
  if (known?.work_json != null) return (JSON.parse(known.work_json) as PlanWork[]).map((w) => ({ ...w, title: asWritten(cell, w.title) }));
  if (known !== undefined && known.tries >= CELL_TRIES) return [];
  const at = ctx.clock.now().toISOString();
  try {
    const got = await ctx.ai.extract(cellSchema, { text: cell, system: `Cần đọc / to read: ${words}` }, { tier: "fast", feature: FEATURE_ID, prompt: CELL_PROMPT });
    const inCell = foldVi(cell);
    const work = got.items.flatMap((i): PlanWork[] => {
      const said = i.words.normalize("NFC").trim();
      return i.kind === "other" || said === "" || !inCell.includes(foldVi(said)) ? [] : [{ kind: i.kind, title: asWritten(cell, said).slice(0, 60) }];
    });
    ctx.db.prepare("INSERT INTO f_weekly_plan_cells (words, work_json, at) VALUES (?, ?, ?) ON CONFLICT (words) DO UPDATE SET work_json = excluded.work_json, at = excluded.at").run(words, JSON.stringify(work), at);
    return work;
  } catch (err) {
    // Nobody was asked: the next reading of the file asks, however long the AI stays away.
    if (aiIsAway(err)) return [];
    ctx.db.prepare("INSERT INTO f_weekly_plan_cells (words, tries, at) VALUES (?, 1, ?) ON CONFLICT (words) DO UPDATE SET tries = tries + 1, at = excluded.at").run(words, at);
    ctx.log.warn({ err: msgOf(err) }, "words of a plan cell not read by the AI; left out");
    return [];
  }
}

// --- the lessons' hours ---------------------------------------------------------------------------------------------------------------

/** When a lesson without an hour starts: as the lesson before it in the file, else as the class's timetable. */
function usualStart(ctx: Ctx, cls: ClassRecord, weeks: PlanWeek[], date: string): string | undefined {
  const days = weeks.flatMap((w) => w.days).filter((d) => d.date < date && d.lessons.some((l) => l.start !== undefined));
  days.sort((a, b) => b.date.localeCompare(a.date));
  const inFile = days[0]?.lessons.find((l) => l.start !== undefined)?.start;
  if (inFile !== undefined) return inFile;
  for (let i = 0; i < 7; i++) {
    const slot = ctx.pack.classes.slotsOn(cls.id, addDays(date, i))[0];
    if (slot) return slot.start;
  }
  return undefined;
}

// --- unusual changes --------------------------------------------------------------------------------------------------------------------

const minutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** What changed in a way worth a question, from today on: a lesson gone, moved to another day or by hours, a day emptied. */
function oddChanges(was: FollowedDay[], now: FollowedDay[], today: string, oddHours: number): { key: string; text: Bi }[] {
  const out: { key: string; text: Bi }[] = [];
  const taken = new Set<string>();
  const at = (date: string): FollowedDay | undefined => now.find((d) => d.date === date);
  const had = (date: string): boolean => was.some((d) => d.date === date && d.lessons.length > 0);
  for (const before of was) {
    if (before.date < today) continue;
    const after = at(before.date);
    const day = dayName(before.date);
    const note = (what: string, text: Bi): void => void out.push({ key: `plan-change:${before.date}:${what}`, text });
    const lesson = before.lessons[0];
    if (lesson && after?.off !== true) {
      const same = after?.lessons[0];
      if (same && Math.abs(minutes(same.start) - minutes(lesson.start)) > oddHours * 60) {
        note(`${lesson.start}>${same.start}`, { vi: `buổi học ${day.vi} đổi từ ${lesson.start} sang ${same.start}, đúng không ạ?`, en: `the lesson of ${day.en} moved from ${lesson.start} to ${same.start}; is that right?` });
        continue;
      }
      if (!same) {
        const moved = now.find((d) => d.date >= today && d.lessons.length > 0 && !had(d.date) && !taken.has(d.date));
        if (moved) {
          taken.add(moved.date);
          const to = dayName(moved.date);
          const start = (moved.lessons[0] as PlannedLesson).start;
          note(`>${moved.date}`, { vi: `buổi học ${day.vi} chuyển sang ${to.vi} lúc ${start}, đúng không ạ?`, en: `the lesson of ${day.en} moved to ${to.en} at ${start}; is that right?` });
        } else {
          note("gone", { vi: `${day.vi} không còn buổi học ${lesson.start} nữa, hôm đó lớp nghỉ ạ?`, en: `the ${lesson.start} lesson of ${day.en} is gone; is the class off that day?` });
        }
        continue;
      }
    }
    if (before.text !== "" && (after === undefined || after.text === "")) {
      note(`empty:${hashOf(before.text)}`, { vi: `${day.vi} đang để trống, trước đó ghi “${oneLine(before.text)}”, hôm đó bỏ hết ạ?`, en: `${day.en} is empty now; it said “${oneLine(before.text)}”. Is all of it dropped?` });
    }
  }
  return out;
}

/** Whether the file still shows what this question is about (`days`: as they are followed now); one that is not about a day or a week of theirs holds. */
export function stillOpen(key: string, days: readonly FollowedDay[]): boolean {
  const [, kind, date, what] = /^plan-(change|no-time|no-lesson):(\d{4}-\d{2}-\d{2}):?(.*)$/u.exec(key) ?? [];
  const from = days.findIndex((d) => d.date === date);
  const day = days[from];
  if (day === undefined || what === undefined) return true;
  const none = (d: FollowedDay): boolean => d.lessons.length === 0 && d.off !== true;
  if (kind === "no-lesson") return days.slice(from, from + 7).every(none);
  if (kind === "no-time") return readCell(day.text).lessons.some((l) => l.start === undefined);
  if (what.startsWith("empty:")) return day.text === "";
  // "gone"; "20:00>17:00", another hour that day; ">2026-12-30", the lesson went to that day.
  const [was, now] = what.split(">");
  if (now === undefined) return none(day);
  return was === "" ? none(day) && days.some((d) => d.date === now && d.lessons.length > 0) : day.lessons[0]?.start === now;
}

// --- following the plan ----------------------------------------------------------------------------------------------------------------------

/** When the week closes on Sunday (setting `weekly-stats.weekClosesAt`); the built-in hour while that feature is not loaded. */
function closeOf(ctx: Ctx, classId: string): string {
  try {
    return ctx.pack.settings.effective<{ weekClosesAt: string }>("weekly-stats", classId).weekClosesAt;
  } catch {
    return DEFAULT_WEEK_TIMES.weekClosesAt;
  }
}

/** When work of that day is due: the end of the day; Saturday's and Sunday's at the hours that close the homework and the week. */
function dueAt(ctx: Ctx, classId: string, date: string, monday: string): Date {
  if (date === addDays(monday, 5)) return atTime(date, settingsOf(ctx, classId).saturdayDeadline);
  if (date === addDays(monday, 6)) return atTime(date, closeOf(ctx, classId));
  return atTime(date, "23:59");
}

/** The plan as text, as the teachers wrote it: what a family hears when it asks for the week's plan. */
const planText = (w: PlanWeek): string => [w.header, ...w.days.filter((d) => d.text !== "").map((d) => `${d.label}: ${oneLine(d.text)}`)].join("\n");

const FIX_KINDS = ["workbook_fix", "writing_fix"] as const;

/**
 * "Nộp vở chép" names every book something is copied into: the lesson notes, and the book of corrections where the class's own statistics keep a
 * column for it.
 */
function withBooks(ctx: Ctx, classId: string, work: PlanWork[]): PlanWork[] {
  const copied = work.find((w) => w.kind === "notebook" && w.title === "Vở chép");
  if (copied === undefined || work.some((w) => (FIX_KINDS as readonly string[]).includes(w.kind))) return work;
  const heads = headingsOf(ctx.db, classId);
  const [book, ...more] = FIX_KINDS.filter((k) => heads.has(k));
  return book === undefined || more.length > 0 ? work : [...work, { ...copied, kind: book, title: book === "writing_fix" ? "Vở chữa bài viết" : "Vở chữa Workbook" }];
}

/** Every day of the week with its lessons' hours and its work, the AI's reading included. `noTime`: lessons whose hour was not written. */
async function daysOf(ctx: Ctx, cls: ClassRecord, week: PlanWeek, weeks: PlanWeek[]): Promise<{ days: PlanDay[]; followed: FollowedDay[]; noTime: { date: string; start?: string }[] }> {
  const days: PlanDay[] = [];
  const out: FollowedDay[] = [];
  const noTime: { date: string; start?: string }[] = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(week.monday, i);
    const found = week.days.find((d) => d.date === date) ?? { date, label: "", text: "", ...readCell("") };
    const day: PlanDay = { ...found, work: [...found.work] };
    for (const words of day.unread) for (const w of await readWords(ctx, words, day.text)) if (!day.work.some((x) => x.kind === w.kind)) day.work.push(w);
    day.work = withBooks(ctx, cls.id, day.work);
    days.push(day);
    const lessons: PlannedLesson[] = [];
    for (const l of day.lessons) {
      const start = l.start ?? usualStart(ctx, cls, weeks, date);
      if (l.start === undefined) noTime.push({ date, ...(start === undefined ? {} : { start }) });
      if (start !== undefined) lessons.push({ start, ...(l.n === undefined ? {} : { n: l.n }) });
    }
    out.push({ date, text: day.text, lessons, work: day.work, ...(day.off ? { off: true as const } : {}) });
  }
  const free = freeDays(out);
  for (const d of out) if (free.has(d.date)) d.free = true;
  return { days, followed: out, noTime };
}

/**
 * What was said in the chat counts over these days' cells, unless a person changed the cell since: then the cell counts, also over
 * a lesson called off or a break said before. Changes `days` in place and returns the dates the chat decided.
 */
function followWords(ctx: Ctx, classId: string, days: FollowedDay[]): Set<string> {
  const told = new Set<string>();
  const first = days[0]?.date;
  if (first === undefined) return told;
  const words = new Map(ctx.pack.calendar.words(classId, first).map((w) => [w.date, w]));
  for (const d of days) {
    const w = words.get(d.date);
    if (!w) continue;
    if (w.texts.length > 0 && !w.texts.includes(d.text)) {
      ctx.pack.calendar.says(classId, { date: d.date, lessons: d.lessons, texts: [d.text], reason: "", by: "file" });
      continue;
    }
    if (w.texts.length === 0) ctx.pack.calendar.acceptText(classId, d.date, [d.text]);
    told.add(d.date);
    d.lessons = w.lessons.map((l, i) => {
      const n = d.lessons[i]?.n ?? l.n;
      return { start: l.start, ...(n === undefined ? {} : { n }) };
    });
    if (w.lessons.length === 0) d.off = true;
    else {
      delete d.off;
      delete d.free;
    }
  }
  return told;
}

/**
 * Follows one week of the class's plan: its lessons, its homework, its exam. Nothing happens while the cells stay as they are. A
 * change that looks odd is followed only when the next reading still shows it (a teacher may be in the middle of typing), and
 * then asked about. `posted`: a teacher has just put this plan in the main group, so it is as they want it: it is followed at once,
 * and only a lesson that is gone without a word is asked about.
 */
export async function follow(ctx: Ctx, cls: ClassRecord, week: PlanWeek, weeks: PlanWeek[], posted = false): Promise<void> {
  const now = ctx.clock.now();
  const today = vnDay(now);
  const iso = isoWeekOf(week.monday);
  const { days, followed: next, noTime } = await daysOf(ctx, cls, week, weeks);
  const told = followWords(ctx, cls.id, next);
  const hash = hashOf([week.header, next]);
  const row = rowOf(ctx, cls.id, week.monday);
  const save = (r: { hash: string; days: string; pending: string | null }): void =>
    void ctx.db
      .prepare(
        "INSERT INTO f_weekly_plan_file (class_id, monday, hash, days_json, pending, applied_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (class_id, monday) DO UPDATE SET hash = excluded.hash, days_json = excluded.days_json, pending = excluded.pending, applied_at = excluded.applied_at",
      )
      .run(cls.id, week.monday, r.hash, r.days, r.pending, now.toISOString());
  if (row?.hash === hash) {
    if (row.pending !== null) save({ hash, days: row.days_json, pending: null });
    markInForce(ctx, cls.id, week.monday, iso, today);
    return;
  }
  const before = row === undefined ? [] : (JSON.parse(row.days_json) as FollowedDay[]);
  // A day somebody spoke about in the chat is no surprise.
  const odd = oddChanges(before, next, today, settingsOf(ctx, cls.id).oddHours).filter((q) => ![...told].some((date) => q.key.includes(date)));
  if (row && odd.length > 0 && row.pending !== hash && !posted) {
    save({ hash: row.hash, days: row.days_json, pending: hash });
    return;
  }
  for (const q of odd) if (!posted || q.key.endsWith(":gone")) ctx.pack.sheetProblems.note({ classId: cls.id, ...q });

  const weekSessions = () => ctx.pack.calendar.list(cls.id, atTime(week.monday, "00:00"), atTime(addDays(week.monday, 7), "00:00"), { status: ["planned", "held"] });
  const planned = weekSessions();
  const noLesson = next.every((d) => d.lessons.length === 0 && d.off !== true);
  if (noLesson && planned.length > 0 && before.every((d) => d.lessons.length === 0)) {
    // The file says nothing of a lesson and nothing of a day off: the timetable holds until the teachers say.
    ctx.pack.sheetProblems.note({
      classId: cls.id, key: `plan-no-lesson:${week.monday}`,
      text: { vi: `kế hoạch tuần ${weekSpan(week.monday)} không ghi buổi học nào, tuần này lớp nghỉ ạ?`, en: `the plan of ${weekSpan(week.monday)} names no lesson; is the class off that week?` },
    });
  } else {
    ctx.pack.calendar.applyPlan(cls.id, { monday: week.monday, days: next.map((d) => ({ date: d.date, lessons: d.lessons, ...(d.free === true ? { off: true as const } : {}) })) });
  }
  for (const l of noTime) {
    if (l.date < today) continue;
    const day = dayName(l.date);
    ctx.pack.sheetProblems.note({
      classId: cls.id, key: `plan-no-time:${l.date}`,
      text:
        l.start === undefined
          ? { vi: `${day.vi} có buổi học mà chưa ghi giờ, lớp học mấy giờ ạ?`, en: `${day.en} has a lesson with no hour; what time is it?` }
          : { vi: `${day.vi} có buổi học mà chưa ghi giờ, em đang tính ${l.start} như buổi trước, đúng không ạ?`, en: `${day.en} has a lesson with no hour; I take ${l.start} as last time, is that right?` },
    });
  }

  const sessions = weekSessions();
  ctx.pack.weeks.replaceAssignments(cls.id, iso, dueWork(days).map((w) => ({ kind: w.kind, title: w.title, dueAt: dueAt(ctx, cls.id, w.date, week.monday) })), FEATURE_ID);
  const status = ctx.pack.weeks.get(cls.id, iso)?.status;
  ctx.pack.weeks.upsert(cls.id, iso, { startDate: week.monday, planText: planText(week), ...(status === "posted" || status === "closed" ? {} : { status: "approved" as const }) }, FEATURE_ID);
  markInForce(ctx, cls.id, week.monday, iso, today);
  for (const d of days) {
    if (d.exam === undefined) continue;
    // Only a day that changed speaks: a teacher's later word about the exam is not undone by an old cell.
    if (before.find((x) => x.date === d.date)?.text === d.text) continue;
    const s = sessions.find((x) => x.date === d.date);
    const n = d.lessons.find((l) => l.n !== undefined)?.n ?? s?.n;
    ctx.pack.exams.set({ classId: cls.id, cycle: s?.cycle ?? lastCycle(ctx, cls.id), kind: d.exam, date: d.date, ...(n === undefined ? {} : { n }), source: "plan", by: FEATURE_ID });
  }
  save({ hash, days: JSON.stringify(next), pending: null });
}

/**
 * A week that is over keeps the plan it had, whatever is written over its cells since. Only what its words mean is read anew: where a rule of his
 * was wrong, the week's homework is set right before its table goes out.
 */
export async function readAgain(ctx: Ctx, cls: ClassRecord, week: PlanWeek, weeks: PlanWeek[]): Promise<void> {
  const row = rowOf(ctx, cls.id, week.monday);
  if (row === undefined) return;
  const before = JSON.parse(row.days_json) as FollowedDay[];
  const { days, followed: next } = await daysOf(ctx, cls, week, weeks);
  const sameWords = before.length === next.length && before.every((d, i) => d.date === next[i]?.date && d.text === next[i]?.text);
  if (!sameWords || before.every((d, i) => JSON.stringify(d.work) === JSON.stringify(next[i]?.work))) return;
  ctx.pack.weeks.replaceAssignments(cls.id, isoWeekOf(week.monday), dueWork(days).map((w) => ({ kind: w.kind, title: w.title, dueAt: dueAt(ctx, cls.id, w.date, week.monday) })), FEATURE_ID);
  ctx.db
    .prepare("UPDATE f_weekly_plan_file SET days_json = ?, applied_at = ? WHERE class_id = ? AND monday = ?")
    .run(JSON.stringify(before.map((d, i) => ({ ...d, work: next[i]?.work ?? d.work }))), ctx.clock.now().toISOString(), cls.id, week.monday);
}

/**
 * The class has another file: what the old one planned from now on counts no more. Its lessons go at once; its homework when the new file is
 * read (`follow`, `dropOldWeeks`), so what was handed in and marked for a week both files have stays on that week's homework.
 */
export function dropFile(ctx: Ctx, classId: string): void {
  const now = ctx.clock.now();
  const today = vnDay(now);
  const last = ctx.pack.calendar.plannedDays(classId, today).at(-1);
  ctx.db.prepare("UPDATE f_weekly_plan_file SET hash = ?, days_json = '[]', pending = NULL WHERE class_id = ? AND monday >= ?").run(OLD_FILE, classId, thisMonday(now));
  ctx.pack.sheetProblems.dropUnsaid(classId);
  if (last === undefined) return;
  ctx.pack.calendar.dropPlan(classId, today);
  ctx.pack.calendar.generate(classId, today, Math.round((Date.parse(last) - Date.parse(today)) / 86_400_000) + 1);
}

/** The class's new file has been read: weeks that only the old one had have no homework any more. A week that is over by then keeps it. */
export function dropOldWeeks(ctx: Ctx, classId: string): void {
  const weeks = ctx.db.prepare("SELECT monday FROM f_weekly_plan_file WHERE class_id = ? AND hash = ? AND monday >= ?").all(classId, OLD_FILE, thisMonday(ctx.clock.now())) as { monday: string }[];
  for (const { monday } of weeks) {
    ctx.pack.weeks.replaceAssignments(classId, isoWeekOf(monday), [], FEATURE_ID);
    ctx.pack.weeks.upsert(classId, isoWeekOf(monday), { planText: "" }, FEATURE_ID);
  }
  ctx.db.prepare("DELETE FROM f_weekly_plan_file WHERE class_id = ? AND hash = ?").run(classId, OLD_FILE);
}

const lastCycle = (ctx: Ctx, classId: string): number => {
  const now = ctx.clock.now();
  return ctx.pack.calendar.list(classId, vnDate(2000, 1, 1), new Date(now.getTime() + 30 * 86_400_000)).filter((s) => s.cycle !== undefined).at(-1)?.cycle ?? 1;
};

/**
 * From its Monday on a week's plan is in force whether or not Vinh recognised the teachers' post of it: the tables and the
 * reminders count against it. `planPostedAt` stays empty then, so nobody is told it was posted.
 */
function markInForce(ctx: Ctx, classId: string, monday: string, iso: string, today: string): void {
  if (today < monday || monday < thisMonday(ctx.clock.now())) return;
  if (ctx.pack.weeks.get(classId, iso)?.status === "approved") ctx.pack.weeks.upsert(classId, iso, { status: "posted" }, FEATURE_ID);
}

import { isoWeekVn } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays, vnDay, type SessionRecord } from "../../src/domain/calendar.js";
import { dayName } from "../../src/sheets/plan-tab.js";
import { addressOf, awayOn, calmNow } from "../../src/teachers.js";
import { DAY_MS, ledgerOf, MIN, modeOf, ownKey, tell, type Ctx } from "./engine.js";
import type { WatchSettings } from "./settings.js";

/**
 * BS-11: a quarter of an hour before a lesson its teacher is reminded in the teachers' group (of every lesson with `beforeLesson.every`).
 * A student who comes into a running class is welcomed and sent the books, stays five minutes after the first lesson to be shown how homework
 * is handed in, and is watched for the next two; a newly opened class is watched as a whole for its first three. Then the teacher says who
 * stays, for the official headcount. Vinh reminds the one asked for the class; he writes nothing to a family.
 */

/** Said before the lesson, it is of use until the lesson is this old. */
const OPEN_MIN = 10;
/** A student is new for this long at most: three lessons, with a holiday between them. */
const NEW_DAYS = 60;
/** The welcome, and the question who stays, are not sent later than this after their time. */
const OPEN_MS = 2 * DAY_MS;
/** Somebody was added in a chat with him: he speaks of what comes next once it has been quiet for so long, on a day off too. */
const CHAT_OVER_MIN = 3;
/** The morning after the third lesson. */
const ASKED_AT_H = 9;

type Newcomer = { id: string; name: string; joinedAt: Date };

/**
 * Who came into the class after its first list. On the day of that list it is still being put right, and half the class or more on one day is a
 * new list of it: no new students. Nor is whoever had a private group before that day: in the class already, and only put on the list late.
 */
function newcomers(ctx: Ctx, classId: string): Newcomer[] {
  const came = ctx.pack.students.joinedSince(classId, new Date(ctx.clock.now().getTime() - NEW_DAYS * DAY_MS));
  const all = ctx.pack.students.list(classId).length;
  const { at: listed } = ctx.db.prepare("SELECT MIN(created_at) AS at FROM p_linglot_students WHERE class_id = ?").get(classId) as { at: string | null };
  const known = ctx.db.prepare("SELECT MIN(created_at) AS at FROM dir_groups WHERE subject_id = ? AND kind = 'private'");
  const before = (s: Newcomer): boolean => { const { at } = known.get(s.id) as { at: string | null }; return at !== null && vnDay(new Date(at)) < vnDay(s.joinedAt); };
  return came.filter((s) => vnDay(s.joinedAt) !== vnDay(new Date(listed ?? 0)) && came.filter((x) => vnDay(x.joinedAt) === vnDay(s.joinedAt)).length * 2 < all && !before(s));
}

/** The lessons of the class since the student joined, up to `until`, without those the student missed or is off for. */
function lessonsOf(ctx: Ctx, s: Newcomer, classId: string, until: Date): SessionRecord[] {
  const { calendar, attendance } = ctx.pack;
  return calendar.list(classId, s.joinedAt, until, { status: ["planned", "held"] }).filter((x) => !(attendance.wasAbsent(s.id, x.id) ?? attendance.away(s.id, x.date)));
}

/** One of the first `lessons` lessons of a class that is really new: the plan numbers the lesson so, and none of its last weeks calls the course a second one (“ĐỢT 2”). */
function ofNewClass(ctx: Ctx, s: SessionRecord, lessons: number): boolean {
  if (s.n === undefined || s.n > lessons || !ctx.pack.calendar.numberInPlan(s) || ctx.pack.classes.get(s.classId)?.kind === "one_to_one") return false;
  const weeks = [...new Set([0, 7, 14, 21, 28].map((d) => isoWeekVn(new Date(s.startAt.getTime() - d * DAY_MS))))];
  return !weeks.some((w) => /(?<!\p{L})đợt\s*0*(?:[2-9]|[1-9]\d)(?!\d)/iu.test((ctx.pack.weeks.get(s.classId, w)?.planText ?? "").normalize("NFC")));
}

const namesOf = (list: readonly Newcomer[]): string => list.map((s) => s.name).join(", ");
const welcomeKey = (s: Newcomer): string => `welcome:${s.id}`;

/** Once a minute. */
export function beforeLessonTick(ctx: Ctx): void {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now();
  const today = ctx.pack.calendar.today(now);
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    try {
      const { beforeLesson: set } = ctx.settings.get<WatchSettings>(cls.id);
      if (set.first === 0 && !set.every) continue;
      const fresh = newcomers(ctx, cls.id);
      for (const s of today) if (s.classId === cls.id && s.status === "planned" && s.createdAt.getTime() < s.startAt.getTime()) remind(ctx, s, fresh, set);
      if (set.first === 0) continue;
      welcome(ctx, cls.id, fresh);
      whoStays(ctx, cls.id, fresh, set.first);
    } catch (err) {
      ctx.log.error({ classId: cls.id, err: msgOf(err) }, "before-lesson step failed");
    }
  }
}

/** One message before the lesson: who is away, and all there is to do in it for a new student or class. */
function remind(ctx: Ctx, s: SessionRecord, fresh: readonly Newcomer[], set: WatchSettings["beforeLesson"]): void {
  const now = ctx.clock.now();
  const [dueAt, until] = [new Date(s.startAt.getTime() - set.min * MIN), new Date(s.startAt.getTime() + OPEN_MIN * MIN)];
  const ledger = ledgerOf(ctx);
  const key = `before-lesson:${s.id}`;
  if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime() || ledger.state(key) !== undefined) return;
  // The lesson counts for who is not off today.
  const nth = new Map(fresh.map((x) => { const l = lessonsOf(ctx, x, s.classId, new Date(s.startAt.getTime() + 1)); return [x, l.at(-1)?.id === s.id ? l.length : 0]; }));
  const first = fresh.filter((x) => set.first > 0 && nth.get(x) === 1);
  const watched = fresh.filter((x) => (nth.get(x) ?? 0) > 1 && (nth.get(x) ?? 0) <= set.first);
  const opened = ofNewClass(ctx, s, set.first);
  const nothing = first.length + watched.length === 0 && !opened;
  if (nothing && !set.every) return;
  if (ledger.claim(key, { dueAt, until, now }) !== "run") return;
  // Joined just now: the welcome goes along instead of coming in the middle of the lesson.
  const greet = first.filter((x) => ledger.claim(welcomeKey(x), { dueAt: x.joinedAt, until: new Date(x.joinedAt.getTime() + OPEN_MS), now }) === "run");
  const minutes = Math.round((s.startAt.getTime() - now.getTime()) / MIN);
  const text = ctx.templates.both("watch-before-lesson", {
    ...addressOf(ctx, ctx.pack.people.askedOf(s.classId)), classId: s.classId, soon: minutes > 0, begun: minutes <= 0, minutes,
    first: namesOf(first), greet: greet.length > 0, watched: watched.map((x) => `${x.name} (buổi thứ ${nth.get(x) ?? 0})`).join(", "), opened, n: s.n ?? 0, nothing, away: awayOn(ctx, s.classId, s.date).join(", "),
  });
  tell(ctx, { key: ownKey("before-lesson", s.classId, s.id), classId: s.classId, text, deadline: until });
  for (const x of greet) ledger.finish(welcomeKey(x), "done");
  ledger.finish(key, "done");
}

/** Somebody joined: all there is to do for a new student, from the welcome and the books to the third lesson. Said once the chat about it is over. */
function welcome(ctx: Ctx, classId: string, fresh: readonly Newcomer[]): void {
  const now = ctx.clock.now();
  const waiting = fresh.filter((s) => now.getTime() - s.joinedAt.getTime() < OPEN_MS && ledgerOf(ctx).state(welcomeKey(s)) === undefined);
  if (waiting.length === 0 || !calmNow(ctx, classId, CHAT_OVER_MIN)) return;
  const due = waiting.filter((s) => ledgerOf(ctx).claim(welcomeKey(s), { dueAt: s.joinedAt, until: new Date(s.joinedAt.getTime() + OPEN_MS), now }) === "run");
  const [one] = due;
  if (one === undefined) return;
  const names = namesOf(due);
  const next = ctx.pack.calendar.list(classId, now, new Date(now.getTime() + NEW_DAYS * DAY_MS), { status: ["planned"] }).find((x) => !ctx.pack.classes.offOn(classId, x.date));
  tell(ctx, {
    key: ownKey("newcomer", classId, one.id), classId, text: ctx.templates.both("watch-newcomer", { ...addressOf(ctx, ctx.pack.people.askedOf(classId)), classId, names, first: next === undefined ? "" : dayName(next.date).vi.toLocaleLowerCase("vi") }),
    task: { text: { vi: `chào bạn mới ${names} lớp ${classId} và gửi tài liệu, file sách`, en: `welcome ${names} to ${classId} and send the books` } },
  });
  for (const s of due) ledgerOf(ctx).finish(welcomeKey(s), "done");
}

/** The morning after the last of these lessons: who stays, for the official headcount. */
function whoStays(ctx: Ctx, classId: string, fresh: readonly Newcomer[], lessons: number): void {
  const now = ctx.clock.now();
  const ledger = ledgerOf(ctx);
  /** The window of the question about a lesson that was the last of them; undefined while it is not open, or once it was asked. */
  const open = (key: string, last: SessionRecord | undefined): { key: string; dueAt: Date; until: Date } | undefined => {
    if (last === undefined || ledger.state(key) !== undefined) return undefined;
    const dueAt = new Date(Date.parse(`${addDays(last.date, 1)}T00:00:00+07:00`) + ASKED_AT_H * 60 * MIN);
    const until = new Date(dueAt.getTime() + OPEN_MS);
    return now.getTime() >= dueAt.getTime() && now.getTime() < until.getTime() ? { key, dueAt, until } : undefined;
  };
  const students = fresh.flatMap((s) => { const w = open(`stays:${s.id}`, lessonsOf(ctx, s, classId, now)[lessons - 1]); return w === undefined ? [] : [{ s, w }]; });
  const last = ctx.pack.calendar.list(classId, new Date(now.getTime() - 4 * DAY_MS), now, { status: ["planned", "held"] }).find((x) => x.n === lessons && ofNewClass(ctx, x, lessons));
  const whole = open(`stays:${classId}:${last?.id ?? ""}`, last);
  if ((students.length === 0 && whole === undefined) || !calmNow(ctx, classId)) return;
  const steps = [...students.map((x) => x.w), ...(whole === undefined ? [] : [whole])].filter((w) => ledger.claim(w.key, { dueAt: w.dueAt, until: w.until, now }) === "run");
  const [one] = steps;
  if (one === undefined) return;
  const names = namesOf(students.map((x) => x.s));
  tell(ctx, {
    key: ownKey("who-stays", classId, one.key), classId,
    text: ctx.templates.both("watch-who-stays", { ...addressOf(ctx, ctx.pack.people.askedOf(classId)), classId, lessons, whole: whole !== undefined, names: whole === undefined ? names : "" }),
    task: { text: whole === undefined ? { vi: `chốt giúp em ${names} có theo lớp ${classId} chính thức không`, en: `whether ${names} stays in ${classId}` } : { vi: `chốt sĩ số chính thức của lớp ${classId}`, en: `the official headcount of ${classId}` } },
  });
  for (const w of steps) ledger.finish(w.key, "done");
}

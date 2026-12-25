import type { Bi, IncomingEvent } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { answersTo, saidToVinh, sentKey } from "../../src/addressing.js";
import { addDays, DEFAULT_CYCLE_LENGTH, vnDay, weekdayOf } from "../../src/domain/calendar.js";
import type { ExamKind } from "../../src/domain/exams.js";
import { finalOf, midtermOf } from "../../src/domain/tests.js";
import { atTime, claimDay, cyclesOf, dayText, ddmmOfDate, FEATURE_ID, ledgerOf, modeOf, mondayOf, tell, WORDS, type Ctx } from "./engine.js";
import { parseExamAnswer, type ExamSays } from "./parse.js";
import type { TestCyclesSettings } from "./settings.js";
import { addressOf } from "../../src/teachers.js";

/*
 * When a class sits its midterm and final. The session numbers in the settings are only the first guess: what the plan
 * in the class file or a teacher says goes before them, and every question and reminder follows it.
 */

/** A question counts as open for an answer this many days. */
const OPEN_DAYS = 10;
/** How far ahead a lesson nobody planned yet is worked out from the timetable. */
const AHEAD_DAYS = 250;
const KINDS = ["midterm", "final"] as const;

type ExamState = "asked" | "fixed" | "moved" | "unknown";
type Row = {
  class_id: string;
  cycle: number;
  kind: ExamKind;
  asked_on: string | null;
  asked_date: string | null;
  asked_key: string | null;
  asked_sure: number;
  state: ExamState;
  fixed_date: string | null;
  ready_at: string | null;
  ready_by: string | null;
};
/** When the exam is, and who says so: `guess` while only the session number in the settings does. */
type ExamWhen = { date: string; n?: number; source: "plan" | "teacher" | "guess" };

const rowOf = (ctx: Ctx, classId: string, cycle: number, kind: ExamKind): Row | undefined =>
  ctx.db.prepare("SELECT * FROM f_test_cycles_exams WHERE class_id = ? AND cycle = ? AND kind = ?").get(classId, cycle, kind) as Row | undefined;

function save(ctx: Ctx, classId: string, cycle: number, kind: ExamKind, change: Partial<Omit<Row, "class_id" | "cycle" | "kind">> & { state: ExamState }): void {
  const r = { asked_on: null, asked_date: null, asked_key: null, asked_sure: 0, fixed_date: null, ready_at: null, ready_by: null, ...rowOf(ctx, classId, cycle, kind), ...change };
  ctx.db
    .prepare(
      `INSERT INTO f_test_cycles_exams (class_id, cycle, kind, asked_on, asked_date, asked_key, asked_sure, state, fixed_date, ready_at, ready_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (class_id, cycle, kind) DO UPDATE SET asked_on = excluded.asked_on, asked_date = excluded.asked_date, asked_key = excluded.asked_key, asked_sure = excluded.asked_sure,
         state = excluded.state, fixed_date = excluded.fixed_date, ready_at = excluded.ready_at, ready_by = excluded.ready_by, updated_at = excluded.updated_at`,
    )
    .run(classId, cycle, kind, r.asked_on, r.asked_date, r.asked_key, r.asked_sure, r.state, r.fixed_date, r.ready_at, r.ready_by, ctx.clock.now().toISOString());
}

// --- dates ------------------------------------------------------------------------------------------------------------------------

export const lengthOf = (ctx: Ctx, classId: string): number => Math.max(1, ctx.pack.classes.get(classId)?.cycleLength ?? DEFAULT_CYCLE_LENGTH);

/** The day of session `n` of a course: from the calendar, else counted on from its last lesson by the class's timetable. */
function dateOfSession(ctx: Ctx, classId: string, cycle: number, n: number): string | undefined {
  const known = ctx.pack.tests.sessionAt(classId, cycle, n)?.date;
  if (known !== undefined) return known;
  const last = ctx.db
    .prepare("SELECT date, n, cycle FROM p_linglot_sessions WHERE class_id = ? AND n IS NOT NULL AND status IN ('planned', 'held') ORDER BY start_at DESC LIMIT 1")
    .get(classId) as { date: string; n: number; cycle: number } | undefined;
  if (!last) return undefined;
  let left = (cycle - last.cycle) * lengthOf(ctx, classId) + n - last.n;
  if (left <= 0) return undefined;
  const breaks = ctx.pack.classes.breaksOf(classId);
  for (let i = 1; i <= AHEAD_DAYS; i++) {
    const day = addDays(last.date, i);
    if (breaks.some((b) => b.from <= day && day <= b.to)) continue;
    left -= ctx.pack.classes.slotsOn(classId, day).filter((s) => s.weekday === weekdayOf(day)).length;
    if (left <= 0) return day;
  }
  return undefined;
}

/** When the class sits the exam of this course, as far as anyone knows. */
function examWhen(ctx: Ctx, classId: string, cycle: number, kind: ExamKind): ExamWhen | undefined {
  const said = ctx.pack.exams.of(classId, cycle, kind);
  if (said) {
    const n = said.n ?? ctx.pack.tests.sessionOn(classId, said.date)?.n;
    return { date: said.date, source: said.source, ...(n !== undefined ? { n } : {}) };
  }
  const set = ctx.settings.get<TestCyclesSettings>(classId);
  const length = lengthOf(ctx, classId);
  const [mid, last] = [midtermOf(length, set.midtermAt), finalOf(length, set.finalAt)];
  // A course so short that both fall on one lesson has one exam.
  if (kind === "final" && mid === last) return undefined;
  const n = kind === "midterm" ? mid : last;
  const date = dateOfSession(ctx, classId, cycle, n);
  return date === undefined ? undefined : { date, n, source: "guess" };
}

/** In the last lesson of the course the paper is needed a week earlier; so it is on a Monday, when that morning is too late. */
function early(ctx: Ctx, classId: string, cycle: number, x: ExamWhen): boolean {
  if (x.date === mondayOf(x.date)) return true;
  const last = dateOfSession(ctx, classId, cycle, lengthOf(ctx, classId));
  return last !== undefined && x.date >= last;
}

// --- what is asked, and when ------------------------------------------------------------------------------------------------------

type Step = "ask" | "prepare" | "ready";
const keyOf = (step: Step, classId: string, cycle: number, kind: ExamKind, date: string): string => `${step}:${classId}:${cycle}:${kind}:${date}`;
const sendKey = (key: string): string => `${FEATURE_ID}:${key}`;
const heardKey = (classId: string, msgId: string): string => sendKey(`heard:${classId}:${msgId}`);

function weekWord(date: string, today: string): Bi {
  const week = mondayOf(date);
  if (week === mondayOf(today)) return { vi: "tuần này", en: "this week" };
  if (week === addDays(mondayOf(today), 7)) return { vi: "tuần sau", en: "next week" };
  return { vi: `tuần ${ddmmOfDate(week)}`, en: `in the week of ${ddmmOfDate(week)}` };
}

/**
 * One exam of one course, on one day. The Monday of the week before it: is it then, or later? The Monday of its own week (a week
 * earlier for a final in the last lesson): prepare the paper. The Monday after that, or the day before the exam if that is
 * sooner: is the paper ready? Each is asked once, and nothing after the exam.
 */
export function examStep(ctx: Ctx, classId: string, cycle: number, kind: ExamKind, today: string): void {
  const x = examWhen(ctx, classId, cycle, kind);
  if (!x) return;
  const { askAt } = ctx.settings.get<TestCyclesSettings>(classId);
  const row = rowOf(ctx, classId, cycle, kind);
  const monday = mondayOf(today);
  const week = mondayOf(x.date);
  const prepareOn = early(ctx, classId, cycle, x) ? addDays(week, -7) : week;
  const ready = row !== undefined && row.ready_at !== null;

  // Nobody knew when: asked again every Monday, also past the first guess, as long as the course runs.
  const again = row?.state === "unknown" && (row.asked_on ?? "") < monday && cycle === ctx.pack.tests.currentCycle(classId);
  if (again || (monday === addDays(week, -7) && row?.fixed_date !== x.date && row?.asked_on !== monday)) {
    ask(ctx, { classId, cycle, kind, x, monday, askAt, today, prepare: prepareOn <= monday && !ready });
    return;
  }
  if (today >= x.date || ready || row?.state === "unknown") return;
  const weekLater = addDays(prepareOn, 7);
  const dayBefore = addDays(x.date, -1);
  const readyOn = weekLater < dayBefore ? weekLater : dayBefore;
  // Asked this very Monday whether the exam is this week: the paper is not asked for in the same breath.
  if (row?.state === "asked" && row.asked_on === readyOn) return;
  if (today >= readyOn) remind(ctx, { classId, cycle, kind, x, step: "ready", day: readyOn, askAt, today });
  // The question of that Monday asked for the paper already.
  else if (row?.asked_on !== prepareOn) remind(ctx, { classId, cycle, kind, x, step: "prepare", day: prepareOn, askAt, today });
}

type One = { classId: string; cycle: number; kind: ExamKind; x: ExamWhen; askAt: string; today: string };

/** Claims a day's step and runs it, recording how it ended. */
function onClaim(ctx: Ctx, key: string, day: string, askAt: string, run: () => void): void {
  if (!claimDay(ctx, key, day, askAt)) return;
  const ledger = ledgerOf(ctx);
  try {
    run();
    ledger.finish(key, "done");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

function ask(ctx: Ctx, o: One & { monday: string; prepare: boolean }): void {
  const { classId, cycle, kind, x, today } = o;
  const key = keyOf("ask", classId, cycle, kind, o.monday);
  onClaim(ctx, key, o.monday, o.askAt, () => {
    const past = x.date <= today;
    const sure = !past && x.source !== "guess";
    const word = WORDS[kind];
    const text = ctx.templates.both("exam-ask", {
      ...addressOf(ctx, ctx.pack.people.gvOf(classId)), classId, kind: word, day: dayText(x.date), when: weekWord(x.date, today),
      n: x.n ?? "", past, sure, guess: !past && !sure, prepare: o.prepare && !past,
    });
    save(ctx, classId, cycle, kind, { state: "asked", asked_on: o.monday, asked_date: x.date, asked_key: sendKey(key), asked_sure: sure ? 1 : 0, fixed_date: null });
    tell(ctx, {
      key: sendKey(key), classId, text, deadline: atTime(today, "21:00"),
      task: { text: { vi: `chốt lịch thi ${word.vi} lớp ${classId}`, en: `settle when ${classId} sits its ${word.en}` } },
    });
  });
}

function remind(ctx: Ctx, o: One & { step: "prepare" | "ready"; day: string }): void {
  const { classId, cycle, kind, x, step, today } = o;
  const key = keyOf(step, classId, cycle, kind, x.date);
  onClaim(ctx, key, o.day, o.askAt, () => {
    const when = x.date === addDays(today, 1) ? { vi: `ngày mai (${ddmmOfDate(x.date)})`, en: `tomorrow (${ddmmOfDate(x.date)})` } : dayText(x.date);
    const word = WORDS[kind];
    const text = ctx.templates.both(step === "prepare" ? "exam-prepare" : "exam-ready", { ...addressOf(ctx, ctx.pack.people.gvOf(classId)), classId, kind: word, when });
    // This takes over from what was asked before about the same exam, so nobody is followed up twice for it.
    closeTasks(ctx, classId, cycle, kind, ["ask", "prepare"]);
    tell(ctx, {
      key: sendKey(key), classId, text, deadline: atTime(today, "21:00"),
      task: {
        text:
          step === "prepare"
            ? { vi: `chuẩn bị đề thi ${word.vi} lớp ${classId}`, en: `prepare the ${word.en} paper of ${classId}` }
            : { vi: `làm xong đề thi ${word.vi} lớp ${classId} rồi báo {{me}}`, en: `finish the ${word.en} paper of ${classId} and tell me` },
      },
    });
  });
}

/** A paper takes days to make: once the teacher has seen the reminder to prepare it, it is not asked for again the same day; whether it is ready is asked later. */
export function settleSeen(ctx: Ctx): void {
  for (const t of ctx.pack.teacherTasks.openTasks()) if (t.key.startsWith(sendKey("prepare:")) && t.ackedAt !== undefined) ctx.pack.teacherTasks.done(t.key);
}

/** Closes what is still being followed up about this exam. */
function closeTasks(ctx: Ctx, classId: string, cycle: number, kind: ExamKind, steps: Step[]): void {
  for (const t of ctx.pack.teacherTasks.openTasks(classId)) if (steps.some((s) => t.key.startsWith(sendKey(`${s}:${classId}:${cycle}:${kind}:`)))) ctx.pack.teacherTasks.done(t.key);
}

// --- what a teacher says ----------------------------------------------------------------------------------------------------------

type Meant = { cycle: number; kind: ExamKind; row: Row | undefined };

/** Where a word about an exam belongs: the exam named, else the one last asked about, else the next one of the course. */
function examMeant(ctx: Ctx, classId: string, kind: ExamKind | undefined): Meant | undefined {
  const cycle = ctx.pack.tests.currentCycle(classId);
  if (cycle === undefined) return undefined;
  const today = vnDay(ctx.clock.now());
  const rows = cyclesOf(ctx, classId)
    .flatMap((c) => KINDS.map((k) => rowOf(ctx, classId, c, k)))
    .filter((r): r is Row => r !== undefined && r.asked_on !== null && r.asked_on >= addDays(today, -OPEN_DAYS) && (kind === undefined || r.kind === kind))
    .sort((a, b) => (b.asked_on ?? "").localeCompare(a.asked_on ?? ""));
  const open = rows.find((r) => r.state === "asked" || r.state === "unknown") ?? rows[0];
  if (open) return { cycle: open.cycle, kind: open.kind, row: open };
  const next =
    kind ??
    KINDS.find((k) => {
      const x = examWhen(ctx, classId, cycle, k);
      return x !== undefined && x.date >= today && x.date <= addDays(today, 14);
    });
  return next === undefined ? undefined : { cycle, kind: next, row: rowOf(ctx, classId, cycle, next) };
}

/** The date somebody means by day and month: the next one, from today. Undefined when there is no such day within four months. */
function nextDate(today: string, d: number, m: number): string | undefined {
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1]) {
    const t = new Date(Date.UTC(y, m - 1, d));
    if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) continue;
    const date = t.toISOString().slice(0, 10);
    if (date >= today && date <= addDays(today, 120)) return date;
  }
  return undefined;
}

type ExamReply = { changed: boolean; text: Bi };

/**
 * Writes down what a teacher said about the exam, and what to answer. Safe to hear twice: the same words give the same date.
 * Undefined when there is no exam it could be about.
 */
export function hearExam(ctx: Ctx, o: { classId: string; kind?: ExamKind; says: ExamSays; by: string }): ExamReply | undefined {
  const { classId, says, by } = o;
  const meant = examMeant(ctx, classId, o.kind);
  if (!meant) return undefined;
  const { cycle, kind, row } = meant;
  const today = vnDay(ctx.clock.now());
  const x = examWhen(ctx, classId, cycle, kind);
  const base = row?.asked_date ?? x?.date;
  const say = (name: string, more: Record<string, unknown> = {}): Bi => ctx.templates.both(name, { classId, kind: WORDS[kind], ...addressOf(ctx, by), ...more });
  const whenThen = (vi = "", en = ""): ExamReply => ({ changed: false, text: say("exam-when", { why: { vi, en }, who: vi === "" ? addressOf(ctx, by).addr : addressOf(ctx, by).Addr }) });

  let date: string | undefined;
  let n: number | undefined;
  switch (says.what) {
    case "paper":
      save(ctx, classId, cycle, kind, { state: row?.state ?? "fixed", ready_at: ctx.clock.now().toISOString(), ready_by: by });
      closeTasks(ctx, classId, cycle, kind, ["prepare", "ready"]);
      return { changed: true, text: say("exam-paper") };
    case "unknown":
      save(ctx, classId, cycle, kind, { state: "unknown", asked_on: row?.asked_on ?? mondayOf(today), fixed_date: null });
      closeTasks(ctx, classId, cycle, kind, ["ask", "prepare", "ready"]);
      return { changed: true, text: say("exam-unknown") };
    case "move":
      return whenThen();
    case "yes":
    case "keep":
      date = base;
      break;
    case "session": {
      n = says.n;
      const length = lengthOf(ctx, classId);
      if (n < 1 || n > length) return whenThen(`Khóa này có ${length} buổi nên {{me}} không thấy buổi ${n}. `, `The course has ${length} sessions, so there is no session ${n}. `);
      date = dateOfSession(ctx, classId, cycle, n);
      if (date === undefined) return whenThen(`{{Me}} chưa tính được buổi ${n} rơi vào ngày nào. `, `I cannot tell yet which day session ${n} falls on. `);
      break;
    }
    case "date":
      date = nextDate(today, says.d, says.m);
      if (date === undefined) return whenThen(`{{Me}} chưa hiểu ngày ${says.d}/${says.m}. `, `I could not read the date ${says.d}/${says.m}. `);
      break;
    case "week":
    case "later": {
      if (base === undefined) return whenThen();
      const target = says.what === "later" ? addDays(mondayOf(base), says.weeks * 7) : addDays(mondayOf(today), says.ahead * 7);
      if (says.what === "week" && target === mondayOf(base)) {
        // "Dời sang tuần sau" about an exam that is next week already: which week is meant is asked, never guessed.
        if (says.moved) return whenThen(`Lịch đang là ${dayText(base).vi} rồi ạ. `, `It is on ${dayText(base).en} already. `);
        date = base;
        break;
      }
      const same = addDays(target, weekdayOf(base) - 1);
      const lessons = ctx.pack.calendar.list(classId, atTime(target, "00:00"), atTime(addDays(target, 7), "00:00"), { status: ["planned", "held"] }).map((s) => s.date);
      date = lessons.includes(same) ? same : (lessons[0] ?? same);
      break;
    }
  }
  if (date === undefined) return whenThen();
  if (date < today) return whenThen(`Buổi ngày ${ddmmOfDate(date)} qua rồi ạ. `, `The lesson of ${ddmmOfDate(date)} has passed. `);

  n ??= ctx.pack.tests.sessionOn(classId, date)?.n ?? (x?.date === date ? x.n : undefined);
  ctx.pack.exams.set({ classId, cycle, kind, date, source: "teacher", by, ...(n !== undefined ? { n } : {}) });
  // Far enough away to be asked about again a week before, or settled with this answer.
  const later = addDays(mondayOf(date), -7) > today;
  save(ctx, classId, cycle, kind, { state: later ? "moved" : "fixed", fixed_date: later ? null : date });
  closeTasks(ctx, classId, cycle, kind, x?.date === date ? ["ask"] : ["ask", "prepare", "ready"]);
  return { changed: true, text: say(later ? "exam-moved" : "exam-fixed", { day: dayText(date), n: n ?? "", paper: !later && (row?.ready_at ?? null) === null }) };
}

/** The class whose confirmed teacher group this is. */
export function teacherClassOf(ctx: Ctx, threadId: string): string | undefined {
  const g = ctx.directory.group(threadId);
  return g?.active && g.kind === "teachers" && g.confirmed ? g.classId : undefined;
}

/**
 * A teacher's answer in the class's teacher group, with no tag: short words count only as an answer to what Vinh last said there
 * (or to the message they quote). What is put to Vinh himself is written down here and answered by the conversation.
 */
export function onTeacherMessage(ctx: Ctx, e: IncomingEvent): void {
  const mode = modeOf(ctx);
  if (mode === "off" || mode === "shadow" || e.kind !== "message" || e.threadKind !== "group" || e.fromSelf === true || !e.text) return;
  const classId = teacherClassOf(ctx, e.threadId);
  if (classId === undefined || !ctx.pack.people.isStaffOf(e.senderId, classId)) return;
  const a = parseExamAnswer(e.text);
  const meant = a ? examMeant(ctx, classId, a.kind) : undefined;
  if (!a || !meant) return;

  const asked = meant.row?.asked_key ?? undefined;
  const x = examWhen(ctx, classId, meant.cycle, meant.kind);
  const paperKeys = x ? (["prepare", "ready"] as const).map((s) => sendKey(keyOf(s, classId, meant.cycle, meant.kind, x.date))) : [];
  const toQuestion = asked === undefined ? undefined : answersTo(ctx, e, asked);
  const toPaper = paperKeys.some((k) => answersTo(ctx, e, k) !== undefined);
  // Vinh's own short answer asked on ("buổi nào, hoặc ngày nào ạ?"), so the next words still belong to it.
  const goesOn = (sentKey(ctx, e.quote ? { msgId: e.quote.msgId } : { lastIn: e.threadId })?.key ?? "").startsWith(heardKey(classId, ""));
  let counts: boolean;
  if (a.says.what === "yes") counts = toQuestion === "asked" && meant.row?.asked_sure === 1;
  // "Xong rồi" may be about anything else that was asked for; "đề xong rồi" is about the paper.
  else if (a.says.what === "paper") counts = a.clear || toPaper;
  else counts = toQuestion !== undefined || toPaper || goesOn || (a.clear && (a.kind !== undefined || meant.row?.state === "asked"));
  if (!counts) return;
  const r = hearExam(ctx, { classId, says: a.says, by: e.senderId, ...(a.kind !== undefined ? { kind: a.kind } : {}) });
  if (!r || saidToVinh(ctx, e)) return;
  tell(ctx, { key: heardKey(classId, e.msgId), classId, text: r.text, tag: e.senderId });
}

import { biText, isoWeekVn, vnDate, type Bi, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { StepLedger } from "../../src/domain/steps.js";
import { nextIsoWeek } from "../../src/domain/submissions.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import type { ClassWatchSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "class-watch";

/** The fact BQL reads when a rotation turn was not done (Điều 7.4); its kind is `rotation-missed`. */
export const ROTATION_RULE = "Điều 7.4: Chưa chấm tay bài của học viên theo lượt";

const MIN = 60_000;
const DAY = 86_400_000;
/** A step missed in the last day and a half is still recorded as skipped (the morning message names it). */
const SKIP_LOOKBACK_MS = 36 * 3_600_000;

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_class_watch_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

/** Ledger keys (also the sends' idempotency keys, after the feature id). */
export const rotationKey = (classId: string, week: string): string => `rotation:${classId}:${week}`;
export const newStudentsKey = (gvId: string, day: string): string => `newstudents:${gvId}:${day}`;

export const ddmmOfDate = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
export const givenName = (full: string): string => full.trim().split(/\s+/u).at(-1) ?? full;

/** The Vietnam instant of `hm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

/** A step's window on `day`: from `at` until `until`, at least a minute long. */
function windowOn(day: string, at: string, until: string): { dueAt: Date; until: Date } {
  const dueAt = atTime(day, at);
  const end = atTime(day, until);
  return { dueAt, until: end.getTime() > dueAt.getTime() ? end : new Date(dueAt.getTime() + MIN) };
}

const nameOf = (ctx: Ctx, studentId: string): string => ctx.pack.students.get(studentId)?.name ?? studentId;

/** True when the class has a planned or held lesson in the week (a break week has no rotation turn). */
function hasLessons(ctx: Ctx, classId: string, week: string): boolean {
  const monday = mondayOfIsoWeek(week);
  return ctx.pack.calendar.list(classId, atTime(monday, "00:00"), atTime(addDays(monday, 7), "00:00"), { status: ["planned", "held"] }).length > 0;
}

// --- the rotation turn (Điều 7.4) --------------------------------------------------------------------------------------------

/**
 * Monday 08:00 (setting `rotation`): the week's student for the GV to grade by hand, by direct message. The turn is stored
 * (Phase 3's grading then holds that student's work out of the batch) only outside shadow; in shadow the message is a draft
 * and nothing is stored.
 */
function rotationStep(ctx: Ctx, cls: ClassRecord, set: ClassWatchSettings, now: Date, mode: Mode): void {
  const week = isoWeekVn(now);
  const day = addDays(mondayOfIsoWeek(week), set.rotation.weekday - 1);
  const { dueAt, until } = windowOn(day, set.rotation.at, set.rotation.until);
  if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime() + SKIP_LOOKBACK_MS) return;
  if (!hasLessons(ctx, cls.id, week)) return;
  const ledger = ledgerOf(ctx);
  const key = rotationKey(cls.id, week);
  if (ledger.claim(key, { dueAt, until, now }) !== "run") return;
  try {
    const gv = ctx.pack.people.gvOf(cls.id);
    if (gv === undefined) {
      ledger.finish(key, "failed", "the class has no GV");
      return;
    }
    const studentId = ctx.pack.rotation.next(cls.id, week, { newDays: set.rotation.newDays });
    if (studentId === undefined) {
      ledger.finish(key, "done", "nobody to pick (no active, unpaused student)");
      return;
    }
    if (mode !== "shadow") ctx.pack.rotation.set(cls.id, week, studentId, "bot");
    const name = nameOf(ctx, studentId);
    const b = ctx.templates.both("rotation", { classId: cls.id, name, given: givenName(name), week: ddmmOfDate(mondayOfIsoWeek(week)) });
    ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 1 });
    ledger.finish(key, "done");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** The week's student's work drafted by the bot is held out of the GV's batch: the GV grades it by hand (Điều 7.4). */
export function onGradingDrafted(ctx: Ctx, e: { gradingId: string; studentId: string; classId: string; isoWeek: string }): void {
  const mode = modeOf(ctx);
  if (mode === "off" || mode === "shadow") return;
  const turn = ctx.pack.rotation.turnOf(e.classId, e.isoWeek);
  if (turn?.studentId !== e.studentId || turn.doneAt !== undefined) return;
  try {
    ctx.pack.gradings.hold(e.gradingId);
  } catch (err) {
    ctx.log.warn({ gradingId: e.gradingId, err: msgOf(err) }, "the rotation student's grading was not held");
  }
}

/** The GV (or TA) entered a score for the week's student: the turn is done. */
export function onScore(ctx: Ctx, e: { classId: string; isoWeek: string; studentId: string; source: string }): void {
  if (modeOf(ctx) === "off" || (e.source !== "gv" && e.source !== "ta")) return;
  const turn = ctx.pack.rotation.turnOf(e.classId, e.isoWeek);
  if (turn?.studentId !== e.studentId || turn.doneAt !== undefined) return;
  ctx.pack.rotation.done(e.classId, e.isoWeek, ctx.pack.people.gvOf(e.classId) ?? e.source);
}

/** True when the student handed in anything for the week (work after the week closed counts in a later week, and is not counted). */
function submittedFor(ctx: Ctx, classId: string, studentId: string, week: string): boolean {
  return [week, nextIsoWeek(week)].flatMap((w) => ctx.pack.submissions.forWeek(classId, w)).some((s) => s.studentId === studentId && s.forWeek === week && !s.late);
}

/**
 * The week closed with the turn not done: one fact for BQL about the GV (Điều 7.4, kind `rotation-missed`), unless the
 * student handed in nothing on time (there was nothing to grade, and a delay that is not the GV's never counts).
 */
export function onWeekClosed(ctx: Ctx, e: { classId: string; isoWeek: string }): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  if (!ctx.settings.get<ClassWatchSettings>(e.classId).rotation.lapse) return;
  const turn = ctx.pack.rotation.turnOf(e.classId, e.isoWeek);
  if (!turn || turn.doneAt !== undefined) return;
  const gv = ctx.pack.people.gvOf(e.classId);
  if (gv === undefined) return;
  if (!submittedFor(ctx, e.classId, turn.studentId, e.isoWeek)) return;
  ctx.pack.lapses.observe({
    personId: gv,
    classId: e.classId,
    rule: ROTATION_RULE,
    subjectKey: `rotation:${e.classId}:${e.isoWeek}`,
    evidence: `Tuần ${ddmmOfDate(mondayOfIsoWeek(e.isoWeek))}: lượt chấm tay bài của ${nameOf(ctx, turn.studentId)} chưa xong khi tuần khóa`,
    coveredByBot: false,
    shadow: mode === "shadow",
    kind: "rotation-missed",
  });
}

// --- new students (Điều 7.5, 12.3) ---------------------------------------------------------------------------------------------

/** A student in their first days: who, since when, and the three facts the GV follows. */
export type NewStudent = { studentId: string; classId: string; name: string; joinedAt: Date; day: number; facts: Bi[] };

/** The class's students in their first `days` days, with what they did since joining. */
export function newStudentsOf(ctx: Ctx, classId: string, now: Date, days: number): NewStudent[] {
  return ctx.pack.students.joinedSince(classId, new Date(now.getTime() - days * DAY)).map((s) => {
    const since = s.joinedAt.toISOString();
    const subs = (ctx.db.prepare("SELECT COUNT(*) AS n FROM p_linglot_submissions WHERE student_id = ? AND received_at >= ?").get(s.id, since) as { n: number }).n;
    const facts: Bi[] = [subs > 0 ? { vi: `đã nộp ${subs} lần bài`, en: `handed in work ${subs} time${subs === 1 ? "" : "s"}` } : { vi: "chưa nộp bài", en: "no work handed in yet" }];
    const family = ctx.pack.families.familyOf(s.id);
    if (!family) facts.push({ vi: "chưa có nhóm riêng được xác nhận", en: "no confirmed private group yet" });
    else {
      const msgs = (ctx.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE thread_id = ? AND direction = 'in' AND at >= ?").get(family.threadId, since) as { n: number }).n;
      facts.push(msgs > 0 ? { vi: "gia đình đã nhắn trong nhóm riêng", en: "the family wrote in the private group" } : { vi: "nhóm riêng chưa ai nhắn", en: "nobody wrote in the private group yet" });
    }
    const last = ctx.pack.attendance.lastHeld(classId, 1, now)[0];
    if (last && last.endAt.getTime() >= s.joinedAt.getTime()) {
      const absent = ctx.pack.attendance.wasAbsent(s.id, last.id);
      facts.push(absent === true ? { vi: `vắng buổi ${ddmmOfDate(last.date)}`, en: `absent on ${ddmmOfDate(last.date)}` } : { vi: `đi học buổi ${ddmmOfDate(last.date)}`, en: `attended on ${ddmmOfDate(last.date)}` });
    } else facts.push({ vi: "chưa có buổi học nào từ khi vào lớp", en: "no lesson yet since joining" });
    return { studentId: s.id, classId, name: s.name, joinedAt: s.joinedAt, day: Math.floor((now.getTime() - s.joinedAt.getTime()) / DAY) + 1, facts };
  });
}

/** One line per new student, for the GV. */
export function newStudentLine(n: NewStudent, withClass: boolean): Bi {
  const head = withClass ? `${n.classId}, ${n.name}` : n.name;
  const joined = n.joinedAt;
  const date = ddmmOfDate(vnDay(joined));
  return {
    vi: `- ${head} (vào lớp ${date}, ngày thứ ${n.day}): ${n.facts.map((f) => f.vi).join("; ")}`,
    en: `- ${head} (joined ${date}, day ${n.day}): ${n.facts.map((f) => f.en).join("; ")}`,
  };
}

/** 20:00 each day: one direct message per GV covering all their new students; nothing on a day with none. */
function newStudentsStep(ctx: Ctx, now: Date): void {
  const byGv = new Map<string, { cls: ClassRecord; set: ClassWatchSettings }[]>();
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    const gv = ctx.pack.people.gvOf(cls.id);
    if (gv === undefined) continue;
    byGv.set(gv, [...(byGv.get(gv) ?? []), { cls, set: ctx.settings.get<ClassWatchSettings>(cls.id) }]);
  }
  const today = vnDay(now);
  const ledger = ledgerOf(ctx);
  for (const [gv, classes] of byGv) {
    const first = classes[0]?.set ?? ctx.settings.get<ClassWatchSettings>();
    const { dueAt, until } = windowOn(today, first.newStudents.at, first.newStudents.until);
    if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime()) continue;
    const list = classes.flatMap(({ cls, set }) => newStudentsOf(ctx, cls.id, now, set.newStudents.days));
    if (list.length === 0) continue;
    const key = newStudentsKey(gv, today);
    if (ledger.claim(key, { dueAt, until, now }) !== "run") continue;
    try {
      const withClass = classes.length > 1;
      const b = ctx.templates.both("new-students", { lines: list.map((n) => newStudentLine(n, withClass)) });
      ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 2 });
      ledger.finish(key, "done");
    } catch (err) {
      ledger.finish(key, "failed", msgOf(err));
      ctx.log.error({ key, err: msgOf(err) }, "new students' line failed");
    }
  }
}

/** Once a minute: each class's rotation turn (Monday 08:00) and the GVs' new-student line (20:00). */
export function tick(ctx: Ctx): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    try {
      rotationStep(ctx, cls, ctx.settings.get<ClassWatchSettings>(cls.id), now, mode);
    } catch (err) {
      ctx.log.error({ classId: cls.id, err: msgOf(err) }, "rotation step failed");
    }
  }
  try {
    newStudentsStep(ctx, now);
  } catch (err) {
    ctx.log.error({ err: msgOf(err) }, "new students' step failed");
  }
}

import { biText, isoWeekVn, vnDate, type Bi, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import { familySendAt } from "../../src/conversation/handoff.js";
import { absenteeOf } from "../../src/domain/attendance.js";
import { addDays } from "../../src/domain/calendar.js";
import type { AssignmentKind } from "../../src/domain/events.js";
import {
  aboveClassRule,
  absentRule,
  fallingRule,
  LEVEL_STEPS,
  missingWorkRule,
  sameAnswers,
  stepOfMark,
  stepOfStars,
  type Evidence,
  type Flag,
  type FlagType,
  type WeekWork,
} from "../../src/domain/flags.js";
import type { GradedPage } from "../../src/domain/gradings.js";
import { k12Level } from "../../src/domain/scores.js";
import { StepLedger } from "../../src/domain/steps.js";
import { nextIsoWeek, weekClosesAt } from "../../src/domain/submissions.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import type { RiskFlagsSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "risk-flags";

const HOUR = 3_600_000;
/** A reminder missed in the last day and a half is still recorded as skipped (the morning message names it). */
const SKIP_LOOKBACK_MS = 36 * HOUR;

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_risk_flags_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

/** The article each flag rests on. */
export const RULES: Record<FlagType, string> = {
  absent: "Điều 12.2",
  "missing-work": "Điều 7.1; Điều 12.2",
  falling: "Điều 7.1; Điều 12.2",
  "no-homework": "Điều 11.5",
  "check-own-work": "Điều 3.2; Điều 11.5",
};

/** What each flag says, as a fact (never a label). */
export const TYPE_TEXT: Record<FlagType, Bi> = {
  absent: { vi: "vắng nhiều buổi gần đây", en: "missed several recent sessions" },
  "missing-work": { vi: "thiếu bài nhiều tuần", en: "work missing in several weeks" },
  falling: { vi: "kết quả bài tập đi xuống", en: "homework results going down" },
  "no-homework": { vi: "không nộp bài nào trong tuần", en: "handed in nothing for a week" },
  "check-own-work": { vi: "bài về nhà cần xem có tự làm không", en: "homework to check was their own" },
};

export const KIND_NAMES: Record<AssignmentKind, Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  k12: { vi: "K12", en: "K12" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "Tóm tắt", en: "Summary" },
  notebook: { vi: "Vở ghi", en: "Notebook" },
  workbook_fix: { vi: "vở chữa Workbook", en: "Workbook corrections" },
  writing_fix: { vi: "vở chữa bài viết", en: "writing corrections" },
  supplementary: { vi: "Bài bổ trợ", en: "Supplementary" },
  test: { vi: "Bài kiểm tra", en: "Test" },
};

const LEVEL_EN: Record<string, string> = { "Rất tốt": "Excellent", "Hoàn thành": "Complete", "Đạt": "Pass", "Chưa đạt": "Not yet" };

// --- time ------------------------------------------------------------------------------------------------------------------

export const ddmmOfDate = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** The Vietnam instant of `hm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

/** The ISO week before `week`. */
export function prevIsoWeek(week: string): string {
  const [y, m, d] = addDays(mondayOfIsoWeek(week), -7).split("-").map(Number) as [number, number, number];
  return isoWeekVn(vnDate(y, m, d, 12));
}

/** When the class's week closes (Sunday 21:00 by default). */
export const closeOf = (ctx: Ctx, classId: string, week: string): Date => weekClosesAt(week, ctx.pack.submissions.weekTimes(classId));

/** The last `n` weeks of the class that closed by `now`, oldest first. */
export function closedWeeks(ctx: Ctx, classId: string, now: Date, n: number): string[] {
  let w = isoWeekVn(now);
  if (closeOf(ctx, classId, w).getTime() > now.getTime()) w = prevIsoWeek(w);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.unshift(w);
    w = prevIsoWeek(w);
  }
  return out;
}

// --- one student's facts ---------------------------------------------------------------------------------------------------

/** The kinds Vinh sees arrive (the Friday table's setting, so every feature counts the same homework); tests are left out. */
function seenKinds(ctx: Ctx, classId: string): (k: AssignmentKind) => boolean {
  try {
    const kinds = ctx.pack.settings.effective<{ kinds: Record<AssignmentKind, boolean> }>("friday-progress", classId).kinds;
    return (k) => kinds[k];
  } catch {
    return (k) => k !== "test";
  }
}

/** True when nudges to the student were paused at some time in [from, to]. */
function pausedDuring(ctx: Ctx, studentId: string, from: Date, to: Date): boolean {
  const r = ctx.db.prepare("SELECT until, paused_at FROM p_linglot_pauses WHERE student_id = ?").get(studentId) as { until: string; paused_at: string } | undefined;
  if (!r) return false;
  return new Date(r.paused_at).getTime() <= to.getTime() && new Date(r.until).getTime() >= from.getTime();
}

/** When a student joined the class after its first list; undefined for a student of the first list. */
export function joinedAtOf(ctx: Ctx, studentId: string): Date | undefined {
  const r = ctx.db
    .prepare("SELECT created_at, (SELECT MIN(created_at) FROM p_linglot_students WHERE class_id = s.class_id) AS first FROM p_linglot_students s WHERE id = ?")
    .get(studentId) as { created_at: string; first: string } | undefined;
  return r && r.created_at > r.first ? new Date(r.created_at) : undefined;
}

/** One closed week of a student: the WeekWork the rules read, and what was handed in and scored. */
export type StudentWeek = WeekWork & {
  closesAt: Date;
  /** The week had homework of the kinds Vinh sees. */
  hasWork: boolean;
  /** Anything was handed in or scored for the week. */
  submittedAny: boolean;
  expected: number;
  received: number;
  workbook?: number;
  k12?: string;
};

/** What the student handed in for a closed week, what was missing, the marks, and whether the week is left out (paused, excused). */
export function studentWeek(ctx: Ctx, classId: string, studentId: string, week: string, set: RiskFlagsSettings): StudentWeek {
  const seen = seenKinds(ctx, classId);
  const monday = mondayOfIsoWeek(week);
  const closesAt = closeOf(ctx, classId, week);
  const assignments = ctx.pack.weeks.assignments(classId, week).filter((a) => seen(a.kind));
  const subs = [week, nextIsoWeek(week)].flatMap((w) => ctx.pack.submissions.forWeek(classId, w)).filter((s) => s.studentId === studentId && s.forWeek === week);
  const scores = ctx.pack.scores.forWeek(classId, week).filter((s) => s.studentId === studentId);
  // Photos not yet matched to an assignment: Vinh cannot say what is missing, so nothing is.
  const unplaced = subs.some((s) => s.assignmentId === undefined);
  const missing: Bi[] = [];
  let received = 0;
  for (const a of assignments) {
    const got = subs.some((s) => s.assignmentId === a.id) || scores.some((s) => s.assignmentId === a.id || (s.assignmentId === undefined && s.kind === a.kind));
    if (got || unplaced) {
      received++;
      continue;
    }
    const ext = ctx.pack.submissions.extensionOf(studentId, a.id);
    if (ext !== undefined && ext.dueAt.getTime() > closesAt.getTime()) continue;
    missing.push(KIND_NAMES[a.kind]);
  }
  const from = atTime(monday, "00:00");
  const excusedByNotice = set.missingWork.excuseNotices && ctx.pack.notices.since(from, { studentId }).some((n) => (n.kind === "excuse" || n.kind === "extension") && n.at.getTime() < closesAt.getTime());
  const wb = scores.filter((s) => s.kind === "workbook" && s.value !== undefined).map((s) => s.value as number);
  const k12 = scores.find((s) => s.kind === "k12" && (s.level !== undefined || (s.correct !== undefined && s.assigned !== undefined)));
  let k12Text: string | undefined;
  if (k12) {
    try {
      k12Text = k12.level ?? k12Level(k12.correct as number, k12.assigned as number);
    } catch {
      k12Text = undefined;
    }
  }
  const out: StudentWeek = {
    isoWeek: week,
    monday,
    missing,
    excluded: pausedDuring(ctx, studentId, from, closesAt) || excusedByNotice,
    closesAt,
    hasWork: assignments.length > 0,
    submittedAny: subs.length > 0 || scores.some((s) => seen(s.kind)),
    expected: assignments.length,
    received,
  };
  if (wb.length > 0) out.workbook = Math.round((wb.reduce((x, y) => x + y, 0) / wb.length) * 100) / 100;
  if (k12Text !== undefined) out.k12 = k12Text;
  return out;
}

/** The student's closed weeks in the window, since they joined, oldest first. */
function weeksOf(ctx: Ctx, classId: string, studentId: string, now: Date, set: RiskFlagsSettings): StudentWeek[] {
  const joined = joinedAtOf(ctx, studentId);
  return closedWeeks(ctx, classId, now, set.window)
    .filter((w) => joined === undefined || closeOf(ctx, classId, w).getTime() > joined.getTime())
    .map((w) => studentWeek(ctx, classId, studentId, w, set));
}

const fmt = (x: number): string => String(Math.round(x * 100) / 100);

// --- raising and telling ---------------------------------------------------------------------------------------------------

const nameOf = (ctx: Ctx, studentId: string): string => ctx.pack.students.get(studentId)?.name ?? studentId;
export const givenName = (full: string): string => full.trim().split(/\s+/u).at(-1) ?? full;
const joinEvidence = (ev: Evidence[]): Bi => ({ vi: ev.map((e) => e.vi).join("; "), en: ev.map((e) => e.en).join("; ") });

/** Tells a new flag at once (Điều 12.2 "ngay"): a direct message to the class's GV, and one line for BQL in the control group. */
export function tellNew(ctx: Ctx, f: Flag): void {
  const name = nameOf(ctx, f.studentId);
  const gv = ctx.pack.people.gvOf(f.classId);
  if (f.type === "check-own-work") {
    // A question to the GV only, worded as a question; never to a family, never to the control group.
    if (gv === undefined) {
      ctx.log.warn({ classId: f.classId, flagId: f.id }, "check-own-work question held: the class has no GV");
      return;
    }
    const b = ctx.templates.both("check-own-work", { classId: f.classId, name, given: givenName(name), evidence: joinEvidence(f.evidence) });
    ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:ask:${f.classId}:${f.id}`, priority: 1 });
    return;
  }
  const data = { classId: f.classId, name, given: givenName(name), what: TYPE_TEXT[f.type], rule: f.rule, evidence: f.evidence.map((e) => ({ vi: e.vi, en: e.en })) };
  if (gv !== undefined) {
    const b = ctx.templates.both("flag-gv", data);
    ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:flag:${f.classId}:${f.id}`, priority: 1 });
  }
  const control = ctx.pack.pinned().controlGroupId;
  if (control !== undefined) {
    const b = ctx.templates.both("flag-bql", { ...data, evidence: joinEvidence(f.evidence), noGv: gv === undefined });
    ctx.send({ threadId: control, threadKind: "group", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:flag-bql:${f.classId}:${f.id}`, priority: 1 });
  }
}

/** Raises a flag when the rule gave evidence, and tells it when it is new. */
function tryRaise(ctx: Ctx, o: { classId: string; studentId: string; type: FlagType; evidence: Evidence[] | undefined; shadow: boolean }): Flag | undefined {
  if (o.evidence === undefined || o.evidence.length === 0) return undefined;
  const f = ctx.pack.flags.raise({ studentId: o.studentId, classId: o.classId, type: o.type, evidence: o.evidence, rule: RULES[o.type], shadow: o.shadow });
  if (f) tellNew(ctx, f);
  return f;
}

/** Facts count for a new flag only after the last flag of the type was closed (one flag per open period). */
const sinceClosed = (ctx: Ctx, studentId: string, type: FlagType, shadow: boolean): number => ctx.pack.flags.lastClosedAt(studentId, type, shadow)?.getTime() ?? 0;

// --- the rules over a student's facts --------------------------------------------------------------------------------------

/** `absent` (Điều 12.2): after a lesson report, the student's missed sessions among the last four held. */
export function checkAbsent(ctx: Ctx, classId: string, studentId: string, now: Date, shadow: boolean): Flag | undefined {
  const set = ctx.settings.get<RiskFlagsSettings>(classId);
  const after = sinceClosed(ctx, studentId, "absent", shadow);
  const absences = ctx.pack.attendance.absences(studentId, set.absent.lastSessions, new Date(now.getTime() + 1)).filter((a) => (ctx.pack.calendar.get(a.sessionId)?.endAt.getTime() ?? 0) > after);
  const held = ctx.pack.attendance.lastHeld(classId, set.absent.lastSessions, new Date(now.getTime() + 1)).length;
  const ev = absentRule(absences, set.absent);
  if (ev) ev.unshift({ date: absences[0]?.date ?? "", vi: `vắng ${absences.filter((a) => set.absent.countExcused || !a.excused).length}/${held} buổi gần nhất`, en: `absent from ${absences.filter((a) => set.absent.countExcused || !a.excused).length} of the last ${held} sessions` });
  return tryRaise(ctx, { classId, studentId, type: "absent", evidence: ev, shadow });
}

/** `missing-work` and `falling` over the closed weeks in the window. */
export function checkWeeks(ctx: Ctx, classId: string, studentId: string, now: Date, shadow: boolean): void {
  const set = ctx.settings.get<RiskFlagsSettings>(classId);
  const weeks = weeksOf(ctx, classId, studentId, now, set);
  const missAfter = sinceClosed(ctx, studentId, "missing-work", shadow);
  tryRaise(ctx, { classId, studentId, type: "missing-work", evidence: missingWorkRule(weeks.filter((w) => w.closesAt.getTime() > missAfter), set.missingWork), shadow });

  const fallAfter = sinceClosed(ctx, studentId, "falling", shadow);
  const recent = weeks.filter((w) => w.closesAt.getTime() > fallAfter);
  const wb = recent.filter((w) => w.workbook !== undefined).map((w) => ({ isoWeek: w.isoWeek, monday: w.monday, value: w.workbook as number, shown: fmt(w.workbook as number) }));
  const k12 = recent
    .filter((w) => w.k12 !== undefined && LEVEL_STEPS[w.k12] !== undefined)
    .map((w) => ({ isoWeek: w.isoWeek, monday: w.monday, value: LEVEL_STEPS[w.k12 as string] as number, shown: w.k12 as string }));
  const ev =
    fallingRule(wb, { weeks: set.falling.weeks, minDrop: set.falling.minDrop, what: KIND_NAMES.workbook }) ??
    fallingRule(k12, { weeks: set.falling.weeks, minDrop: set.falling.minLevels, what: KIND_NAMES.k12 })?.map((e) => ({ ...e, en: e.en.replace(/: (.+)$/u, (_, l: string) => `: ${LEVEL_EN[l] ?? l}`) }));
  tryRaise(ctx, { classId, studentId, type: "falling", evidence: ev, shadow });
}

/** The student's in-class result: the latest test score and the latest stars of a lesson report, in the window. */
function inClassOf(ctx: Ctx, classId: string, studentId: string, weeks: string[]): { step: number; shown: string; date: string } | undefined {
  const found: { step: number; shown: string; date: string }[] = [];
  for (const w of [...weeks].reverse()) {
    const t = ctx.pack.scores.forWeek(classId, w).find((s) => s.studentId === studentId && s.kind === "test" && s.value !== undefined && s.value >= 0 && s.value <= 10);
    if (t) {
      found.push({ step: stepOfMark(t.value as number), shown: `${KIND_NAMES.test.vi} ${fmt(t.value as number)}/10`, date: mondayOfIsoWeek(w) });
      break;
    }
  }
  const roster = ctx.pack.students.list(classId).map((s) => ({ id: s.id, name: s.name }));
  for (const s of [...ctx.pack.attendance.lastHeld(classId, 8)].reverse()) {
    const r = ctx.pack.calendar.reportOf(s.id)?.ratings.find((x) => x.stars !== undefined && absenteeOf(x.name, roster) === studentId);
    if (r?.stars !== undefined) {
      found.push({ step: stepOfStars(r.stars), shown: `${r.stars}★ (${ddmmOfDate(s.date)})`, date: s.date });
      break;
    }
  }
  if (found.length === 0) return undefined;
  // The best of the in-class results: a question is asked only when homework is far above even that.
  return found.sort((a, b) => b.step - a.step)[0];
}

/** `check-own-work` (Điều 3.2): the last closed week's homework far above the class work, or answers the same as another student's. */
export function checkOwnWork(ctx: Ctx, classId: string, studentId: string, now: Date, shadow: boolean): Flag | undefined {
  const set = ctx.settings.get<RiskFlagsSettings>(classId);
  const weeks = closedWeeks(ctx, classId, now, set.window);
  const last = weeks.at(-1);
  if (last === undefined) return undefined;
  // A question already settled after this week closed is not asked again about the same week.
  if (sinceClosed(ctx, studentId, "check-own-work", shadow) > closeOf(ctx, classId, last).getTime()) return undefined;
  const w = studentWeek(ctx, classId, studentId, last, set);
  const homework =
    w.workbook !== undefined
      ? { step: stepOfMark(w.workbook), shown: `Workbook ${fmt(w.workbook)}/10 (${ddmmOfDate(w.monday)})`, date: w.monday }
      : w.k12 !== undefined && LEVEL_STEPS[w.k12] !== undefined
        ? { step: LEVEL_STEPS[w.k12] as number, shown: `K12 ${w.k12} (${ddmmOfDate(w.monday)})`, date: w.monday }
        : undefined;
  let ev = aboveClassRule({ homework, inClass: inClassOf(ctx, classId, studentId, weeks), gap: set.checkOwnWork.gapSteps });
  if (!ev) ev = sameAnswersEvidence(ctx, classId, studentId, last, set);
  return tryRaise(ctx, { classId, studentId, type: "check-own-work", evidence: ev, shadow });
}

/** Pages of the week whose answers are the same as another student's of the class (Phase 3 gradings), wrong ones included. */
function sameAnswersEvidence(ctx: Ctx, classId: string, studentId: string, week: string, set: RiskFlagsSettings): Evidence[] | undefined {
  const rows = ctx.db.prepare("SELECT id FROM p_linglot_gradings WHERE class_id = ? AND iso_week = ? AND state <> 'superseded'").all(classId, week) as { id: string }[];
  const all = rows.map((r) => ctx.pack.gradings.get(r.id)).filter((g): g is NonNullable<typeof g> => g !== undefined);
  const mine = all.filter((g) => g.studentId === studentId);
  const others = all.filter((g) => g.studentId !== studentId);
  const monday = mondayOfIsoWeek(week);
  for (const g of mine) {
    for (const p of g.pages) {
      if (p.page === undefined) continue;
      for (const o of others) {
        const q = o.pages.find((x: GradedPage) => x.page === p.page);
        if (q && sameAnswers(p.items, q.items, { minItems: set.checkOwnWork.sameMinItems, minSameWrong: set.checkOwnWork.sameMinWrong })) {
          const other = nameOf(ctx, o.studentId);
          return [
            {
              date: monday,
              vi: `trang ${p.page} tuần ${ddmmOfDate(monday)}: câu trả lời giống hệt bài của ${other}, kể cả các câu sai`,
              en: `page ${p.page}, week of ${ddmmOfDate(monday)}: the answers are the same as ${other}'s, wrong ones included`,
            },
          ];
        }
      }
    }
  }
  return undefined;
}

// --- Điều 11.5: nothing handed in ------------------------------------------------------------------------------------------

/** The week a no-homework flag is about (its reminder row). */
function noHomeworkWeekOf(ctx: Ctx, flagId: string): string | undefined {
  return (ctx.db.prepare("SELECT iso_week FROM f_risk_flags_reminders WHERE flag_id = ?").get(flagId) as { iso_week: string } | undefined)?.iso_week;
}

/**
 * The week `week` closed: a student who handed in nothing (and was not paused or excused) gets a `no-homework` flag and a
 * neutral reminder the next evening, unless the GV says they reminded him; an open flag of an earlier week with still
 * nothing is escalated to the GV and BQL; anything handed in closes it.
 */
export function checkNoHomework(ctx: Ctx, classId: string, studentId: string, week: string, shadow: boolean): void {
  const set = ctx.settings.get<RiskFlagsSettings>(classId);
  const joined = joinedAtOf(ctx, studentId);
  const w = studentWeek(ctx, classId, studentId, week, set);
  if (joined !== undefined && w.closesAt.getTime() <= joined.getTime()) return;
  const open = ctx.pack.flags.openOf(studentId, "no-homework", shadow);
  const nothing = w.hasWork && !w.excluded && !w.submittedAny;
  if (open) {
    const flagWeek = noHomeworkWeekOf(ctx, open.id);
    if (flagWeek === week) return;
    if (!nothing) {
      if (w.submittedAny) closeWithNote(ctx, open, "bot", { vi: `đã nộp bài tuần ${ddmmOfDate(w.monday)}`, en: `handed in work in the week of ${ddmmOfDate(w.monday)}` });
      return;
    }
    if (open.state === "escalated") return;
    ctx.pack.flags.escalate(open.id);
    tellEscalated(ctx, open, w.monday);
    return;
  }
  if (!nothing) return;
  const f = tryRaise(ctx, {
    classId,
    studentId,
    type: "no-homework",
    evidence: [{ date: w.monday, vi: `tuần ${ddmmOfDate(w.monday)} không nộp bài nào (${w.expected} bài được giao)`, en: `week of ${ddmmOfDate(w.monday)}: nothing handed in (${w.expected} pieces set)` }],
    shadow,
  });
  if (f) ctx.db.prepare("INSERT INTO f_risk_flags_reminders (flag_id, class_id, iso_week, student_id, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING").run(f.id, classId, week, studentId, ctx.clock.now().toISOString());
}

/** Điều 11.5 step 2: still nothing the next week. The GV and BQL are told again. */
function tellEscalated(ctx: Ctx, f: Flag, monday: string): void {
  const name = nameOf(ctx, f.studentId);
  const b = ctx.templates.both("flag-escalated", { classId: f.classId, name, week: ddmmOfDate(monday) });
  const gv = ctx.pack.people.gvOf(f.classId);
  if (gv !== undefined) ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:escalate:${f.classId}:${f.id}`, priority: 1 });
  const control = ctx.pack.pinned().controlGroupId;
  if (control !== undefined) ctx.send({ threadId: control, threadKind: "group", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:escalate-bql:${f.classId}:${f.id}`, priority: 1 });
}

/** Closes a flag and tells the GV why (the flag closed by itself, or by a person in another place). */
export function closeWithNote(ctx: Ctx, f: Flag, by: string, why: Bi): void {
  const closed = ctx.pack.flags.close(f.id, by, why.vi);
  if (closed.closedBy !== by || by !== "bot") return;
  const gv = ctx.pack.people.gvOf(f.classId);
  if (gv === undefined) return;
  const b = ctx.templates.both("flag-closed", { classId: f.classId, name: nameOf(ctx, f.studentId), what: TYPE_TEXT[f.type], why });
  ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:closed:${f.classId}:${f.id}`, priority: 2 });
}

// --- closing by itself -----------------------------------------------------------------------------------------------------

/** True when the student missed a session held in the week. */
function absentInWeek(ctx: Ctx, classId: string, studentId: string, week: string): boolean {
  const monday = mondayOfIsoWeek(week);
  const sunday = addDays(monday, 6);
  return ctx.pack.attendance
    .lastHeld(classId, 14, atTime(addDays(monday, 7), "00:00"))
    .filter((s) => s.date >= monday && s.date <= sunday)
    .some((s) => ctx.pack.attendance.wasAbsent(studentId, s.id) === true);
}

/** After `autoCloseWeeks` clean closed weeks since a flag was raised (everything handed in, no absence), it closes by itself. */
export function autoClose(ctx: Ctx, classId: string, now: Date, shadow: boolean): void {
  const set = ctx.settings.get<RiskFlagsSettings>(classId);
  for (const f of ctx.pack.flags.open({ classId, shadow })) {
    const weeks = closedWeeks(ctx, classId, now, Math.max(set.window, set.autoCloseWeeks) + 1).filter((w) => atTime(mondayOfIsoWeek(w), "00:00").getTime() > f.raisedAt.getTime());
    if (weeks.length < set.autoCloseWeeks) continue;
    const clean = weeks.slice(-set.autoCloseWeeks).every((w) => {
      const sw = studentWeek(ctx, classId, f.studentId, w, set);
      return sw.missing.length === 0 && (sw.submittedAny || !sw.hasWork || sw.excluded) && !absentInWeek(ctx, classId, f.studentId, w);
    });
    if (clean) closeWithNote(ctx, f, "bot", { vi: `${set.autoCloseWeeks} tuần liền nộp đủ bài và đi học đều`, en: `${set.autoCloseWeeks} weeks in a row with all work handed in and no absence` });
  }
}

// --- reactions to the pack's events ----------------------------------------------------------------------------------------

const activeClass = (ctx: Ctx, classId: string): boolean => ctx.pack.classes.get(classId)?.status === "active";

/** Runs one student's check, logging a failure instead of stopping the others. */
function each(ctx: Ctx, classId: string, what: string, fn: (studentId: string) => void): void {
  for (const st of ctx.pack.students.list(classId)) {
    try {
      fn(st.id);
    } catch (err) {
      ctx.log.error({ classId, studentId: st.id, err: msgOf(err) }, `risk flag check failed: ${what}`);
    }
  }
}

/** A lesson report arrived: the absences of the class's students. */
export function onReport(ctx: Ctx, e: { classId: string }): void {
  const mode = modeOf(ctx);
  if (mode === "off" || !activeClass(ctx, e.classId)) return;
  const now = ctx.clock.now();
  each(ctx, e.classId, "absent", (id) => void checkAbsent(ctx, e.classId, id, now, mode === "shadow"));
}

/** The week closed (Sunday 21:00): missing work, falls, nothing handed in, own work, and flags that may close by themselves. */
export function onWeekClosed(ctx: Ctx, e: { classId: string; isoWeek: string; at: Date }): void {
  const mode = modeOf(ctx);
  if (mode === "off" || !activeClass(ctx, e.classId)) return;
  const shadow = mode === "shadow";
  const now = new Date(Math.max(ctx.clock.now().getTime(), e.at.getTime()));
  each(ctx, e.classId, "weekly", (id) => {
    checkWeeks(ctx, e.classId, id, now, shadow);
    checkNoHomework(ctx, e.classId, id, e.isoWeek, shadow);
    checkOwnWork(ctx, e.classId, id, now, shadow);
  });
  autoClose(ctx, e.classId, now, shadow);
}

/** A score was recorded for a closed week (the GV's marks on Monday): falls and own work of that student. */
export function onScore(ctx: Ctx, e: { classId: string; isoWeek: string; studentId: string }): void {
  const mode = modeOf(ctx);
  if (mode === "off" || !activeClass(ctx, e.classId)) return;
  const now = ctx.clock.now();
  if (closeOf(ctx, e.classId, e.isoWeek).getTime() > now.getTime()) return;
  const shadow = mode === "shadow";
  try {
    checkWeeks(ctx, e.classId, e.studentId, now, shadow);
    checkOwnWork(ctx, e.classId, e.studentId, now, shadow);
  } catch (err) {
    ctx.log.error({ classId: e.classId, studentId: e.studentId, err: msgOf(err) }, "risk flag check failed: score");
  }
}

/** The GV approved a week's gradings: answers the same as another student's are looked for. */
export function onBatchApproved(ctx: Ctx, e: { classId: string }): void {
  const mode = modeOf(ctx);
  if (mode === "off" || !activeClass(ctx, e.classId)) return;
  const now = ctx.clock.now();
  each(ctx, e.classId, "own work", (id) => void checkOwnWork(ctx, e.classId, id, now, mode === "shadow"));
}

// --- the tick: the Điều 11.5 reminder ---------------------------------------------------------------------------------------

/** The ledger key of a reminder: `remind:<classId>:<isoWeek>:<studentId>`. */
export const remindKey = (classId: string, week: string, studentId: string): string => `remind:${classId}:${week}:${studentId}`;

/**
 * Once a minute: the neutral reminder of Điều 11.5 in the student's private group, the Monday evening after a week with
 * nothing handed in (`noHomework.remindAt`, 18:00), unless the GV said they reminded the student, the flag closed, or the
 * student is paused. It never names a flag, a rule or AI. Claimed in the ledger first: once whatever the restarts, and
 * skipped (never late) when its window closed while the bot was off.
 */
export function tick(ctx: Ctx): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  const ledger = ledgerOf(ctx);
  const rows = ctx.db.prepare("SELECT flag_id, class_id, iso_week, student_id FROM f_risk_flags_reminders ORDER BY created_at, rowid").all() as { flag_id: string; class_id: string; iso_week: string; student_id: string }[];
  for (const r of rows) {
    const set = ctx.settings.get<RiskFlagsSettings>(r.class_id);
    const day = mondayOfIsoWeek(nextIsoWeek(r.iso_week));
    const dueAt = atTime(day, set.noHomework.remindAt);
    const end = atTime(day, set.noHomework.remindUntil);
    const until = end.getTime() > dueAt.getTime() ? end : new Date(dueAt.getTime() + 60_000);
    if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime() + SKIP_LOOKBACK_MS) continue;
    const key = remindKey(r.class_id, r.iso_week, r.student_id);
    if (ledger.claim(key, { dueAt, until, now }) !== "run") continue;
    try {
      const f = ctx.pack.flags.get(r.flag_id);
      if (!f || f.closedAt !== undefined) {
        ledger.finish(key, "done", "the flag closed before the reminder");
        continue;
      }
      if (f.state === "reminded") {
        ledger.markByPerson(key, f.remindedBy ?? "", f.remindedAt ?? now);
        continue;
      }
      if (ctx.pack.families.pausedUntil(r.student_id) !== undefined) {
        ledger.finish(key, "done", "the student is paused");
        continue;
      }
      const family = ctx.pack.families.familyOf(r.student_id);
      if (!family) {
        ledger.finish(key, "failed", "no confirmed family group");
        continue;
      }
      const at = familySendAt(ctx, now);
      const b = ctx.templates.both("homework-reminder", { name: givenName(nameOf(ctx, r.student_id)) });
      ctx.send({ threadId: family.threadId, threadKind: "group", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 2, ...(at ? { notBefore: at } : {}) });
      ledger.finish(key, "done");
    } catch (err) {
      ledger.finish(key, "failed", msgOf(err));
      ctx.log.error({ key, err: msgOf(err) }, "homework reminder failed");
    }
  }
}

// --- what staff ask --------------------------------------------------------------------------------------------------------

/** One flag as a line for staff: the student, what, the article and the evidence. */
export function flagLine(ctx: Ctx, f: Flag, o: { withClass: boolean }): Bi {
  const name = nameOf(ctx, f.studentId);
  const head = o.withClass ? `${f.classId}, ${name}` : name;
  const state: Bi = f.state === "reminded" ? { vi: " (GV đã nhắc)", en: " (the GV reminded them)" } : f.state === "escalated" ? { vi: " (đã báo lại)", en: " (told again)" } : { vi: "", en: "" };
  const ev = joinEvidence(f.evidence);
  return { vi: `- ${head}: ${TYPE_TEXT[f.type].vi}${state.vi}: ${ev.vi} (${f.rule})`, en: `- ${head}: ${TYPE_TEXT[f.type].en}${state.en}: ${ev.en} (${f.rule})` };
}

/** A student's last closed weeks for staff: work handed in, marks, absences, what the family said, open flags. */
export function overviewText(ctx: Ctx, classId: string, studentId: string, now: Date, shadow: boolean): Bi {
  const set = ctx.settings.get<RiskFlagsSettings>(classId);
  const name = nameOf(ctx, studentId);
  const weeks = weeksOf(ctx, classId, studentId, now, set);
  const vi = [`${name} (${classId}), ${weeks.length} tuần gần nhất:`];
  const en = [`${name} (${classId}), the last ${weeks.length} weeks:`];
  for (const w of weeks) {
    const marks: Bi[] = [];
    if (w.workbook !== undefined) marks.push({ vi: `Workbook ${fmt(w.workbook)}`, en: `Workbook ${fmt(w.workbook)}` });
    if (w.k12 !== undefined) marks.push({ vi: `K12 ${w.k12}`, en: `K12 ${LEVEL_EN[w.k12] ?? w.k12}` });
    const miss = w.missing.length > 0 ? { vi: ` (thiếu ${w.missing.map((m) => m.vi).join(", ")})`, en: ` (missing ${w.missing.map((m) => m.en).join(", ")})` } : { vi: "", en: "" };
    const work = w.hasWork ? { vi: `nộp ${w.received}/${w.expected} bài${miss.vi}`, en: `${w.received}/${w.expected} handed in${miss.en}` } : { vi: "không có bài được giao", en: "no homework set" };
    const paused = w.excluded ? { vi: " (tạm dừng hoặc gia đình đã xin phép)", en: " (paused or excused by the family)" } : { vi: "", en: "" };
    vi.push(`- Tuần ${ddmmOfDate(w.monday)}: ${work.vi}${marks.length > 0 ? `; ${marks.map((m) => m.vi).join(", ")}` : ""}${paused.vi}`);
    en.push(`- Week of ${ddmmOfDate(w.monday)}: ${work.en}${marks.length > 0 ? `; ${marks.map((m) => m.en).join(", ")}` : ""}${paused.en}`);
  }
  const held = ctx.pack.attendance.lastHeld(classId, set.absent.lastSessions * 2);
  const absences = ctx.pack.attendance.absences(studentId, set.absent.lastSessions * 2);
  vi.push(`- Vắng: ${absences.length}/${held.length} buổi gần nhất${absences.length > 0 ? ` (${absences.map((a) => `${ddmmOfDate(a.date)}${a.excused ? " có báo" : ""}`).join(", ")})` : ""}`);
  en.push(`- Absent: ${absences.length} of the last ${held.length} sessions${absences.length > 0 ? ` (${absences.map((a) => `${ddmmOfDate(a.date)}${a.excused ? " told" : ""}`).join(", ")})` : ""}`);
  const from = weeks[0] !== undefined ? atTime(weeks[0].monday, "00:00") : now;
  const notices = ctx.pack.notices.since(from, { studentId }).filter((n) => n.kind !== "lead" && n.kind !== "question");
  const NOTICE: Record<string, Bi> = { absence: { vi: "báo nghỉ", en: "absence" }, excuse: { vi: "xin phép", en: "excuse" }, extension: { vi: "xin gia hạn", en: "extension request" }, dispute: { vi: "thắc mắc điểm", en: "dispute" } };
  if (notices.length > 0) {
    vi.push(`- Gia đình báo: ${notices.map((n) => `${NOTICE[n.kind]?.vi ?? n.kind} (${ddmmOfDate(vnDayOf(n.at))})`).join(", ")}`);
    en.push(`- The family told us: ${notices.map((n) => `${NOTICE[n.kind]?.en ?? n.kind} (${ddmmOfDate(vnDayOf(n.at))})`).join(", ")}`);
  }
  const flags = ctx.pack.flags.open({ studentId, shadow });
  if (flags.length > 0) {
    vi.push("Đang theo dõi:");
    en.push("Open flags:");
    for (const f of flags) {
      const l = flagLine(ctx, f, { withClass: false });
      vi.push(l.vi);
      en.push(l.en);
    }
  } else {
    vi.push("Không có cờ theo dõi nào đang mở.");
    en.push("No open flag.");
  }
  return { vi: vi.join("\n"), en: en.join("\n") };
}

const vnDayOf = (d: Date): string => new Date(d.getTime() + 7 * HOUR).toISOString().slice(0, 10);

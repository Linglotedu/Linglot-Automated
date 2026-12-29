import { isoWeekVn, vnDate, type Bi, type FeatureCtx, type Mode } from "@linglot/core";
import { listBi, msgOf } from "../../src/common.js";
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
import { k12Level, onlyLacks } from "../../src/domain/scores.js";
import { formatScore } from "../../src/domain/scoring.js";
import { nextIsoWeek, sawWeek, weekClosesAt } from "../../src/domain/submissions.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import { addressOf, calmNow, tellTeachers } from "../../src/teachers.js";
import type { RiskFlagsSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "risk-flags";

const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
/** The article each flag rests on. */
const RULES: Record<FlagType, string> = {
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

const KIND_NAMES: Record<AssignmentKind, Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  k12: { vi: "K12", en: "K12" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "Bài viết", en: "Writing" },
  notebook: { vi: "Vở ghi", en: "Notebook" },
  workbook_fix: { vi: "vở chữa Workbook", en: "Workbook corrections" },
  writing_fix: { vi: "vở chữa bài viết", en: "writing corrections" },
  supplementary: { vi: "Bài bổ trợ", en: "Supplementary" },
  test: { vi: "Bài kiểm tra", en: "Test" },
};

const LEVEL_EN: Record<string, string> = { "Rất tốt": "Excellent", "Hoàn thành": "Complete", "Đạt": "Pass", "Chưa đạt": "Not yet" };

// --- time ------------------------------------------------------------------------------------------------------------------

const ddmmOfDate = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** The Vietnam instant of `hm` on `date` (yyyy-mm-dd). */
function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

/** The ISO week before `week`. */
function prevIsoWeek(week: string): string {
  const [y, m, d] = addDays(mondayOfIsoWeek(week), -7).split("-").map(Number) as [number, number, number];
  return isoWeekVn(vnDate(y, m, d, 12));
}

/** When the class's week closes (Sunday 20:00 by default). */
const closeOf = (ctx: Ctx, classId: string, week: string): Date => weekClosesAt(week, ctx.pack.submissions.weekTimes(classId));

/** The last `n` weeks of the class that closed by `now`, oldest first. */
function closedWeeks(ctx: Ctx, classId: string, now: Date, n: number): string[] {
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
function joinedAtOf(ctx: Ctx, studentId: string): Date | undefined {
  const r = ctx.db
    .prepare("SELECT created_at, (SELECT MIN(created_at) FROM p_linglot_students WHERE class_id = s.class_id) AS first FROM p_linglot_students s WHERE id = ?")
    .get(studentId) as { created_at: string; first: string } | undefined;
  return r && r.created_at > r.first ? new Date(r.created_at) : undefined;
}

/** One closed week of a student: the WeekWork the rules read, and what was handed in and scored. */
type StudentWeek = WeekWork & {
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
function studentWeek(ctx: Ctx, classId: string, studentId: string, week: string, set: RiskFlagsSettings): StudentWeek {
  const seen = seenKinds(ctx, classId);
  const monday = mondayOfIsoWeek(week);
  const closesAt = closeOf(ctx, classId, week);
  const assignments = ctx.pack.weeks.assignments(classId, week).filter((a) => seen(a.kind));
  const subs = [week, nextIsoWeek(week)].flatMap((w) => ctx.pack.submissions.forWeek(classId, w)).filter((s) => s.studentId === studentId && s.forWeek === week);
  const scores = ctx.pack.scores.forWeek(classId, week).filter((s) => s.studentId === studentId && !onlyLacks(s));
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
    // Of a week he did not see whole he cannot say what was not handed in.
    excluded: pausedDuring(ctx, studentId, from, closesAt) || excusedByNotice || !sawWeek(ctx.pack, classId, week, studentId),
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

const mark = (x: number): Bi => ({ vi: formatScore(x, "vi"), en: formatScore(x, "en") });
const both = (x: string): Bi => ({ vi: x, en: x });

// --- raising and telling ---------------------------------------------------------------------------------------------------

const nameOf = (ctx: Ctx, studentId: string): string => ctx.pack.students.get(studentId)?.name ?? studentId;
const joinEvidence = (ev: Evidence[]): Bi => ({ vi: ev.map((e) => e.vi).join("; "), en: ev.map((e) => e.en).join("; ") });

/** A message for the management in the operations group; a draft in trial mode. `key` is said once, ever. */
const tellOperations = (ctx: Ctx, classId: string, key: string, text: Bi): void => void ctx.pack.askOperations({ key: `${FEATURE_ID}:${key}`, feature: FEATURE_ID, classId, text });

/** He tells it once nothing more has come up for this long: on a Sunday evening the weeks of all classes close one after the other. */
const TOGETHER_MS = 2 * 60_000;

/** What is told about a flag, each once: that it is new, and that the next week was empty too (`again`). */
type News = { flag: Flag; what: "new" | "again"; at: Date };

/**
 * What the operations group has not heard about the open flags, the classes by code and the children as on the class list. Whether
 * homework is the student's own is a question only the teacher can answer: `askOwnWork` puts it to them.
 */
function untold(ctx: Ctx, shadow: boolean): News[] {
  const told = ctx.db.prepare("SELECT 1 FROM f_risk_flags_told WHERE flag_id = ? AND what = ?");
  const news = ctx.pack.flags.open({ shadow }).flatMap((flag): News[] => {
    const what = flag.escalatedAt === undefined ? "new" : "again";
    return flag.type === "check-own-work" || told.get(flag.id, what) ? [] : [{ flag, what, at: flag.escalatedAt ?? flag.raisedAt }];
  });
  const classes = [...new Set(news.map((n) => n.flag.classId))].sort((a, b) => a.localeCompare(b, "vi", { numeric: true }));
  const listed = classes.flatMap((id) => ctx.pack.students.list(id, { includeInactive: true }).map((s) => s.id));
  return news.sort((a, b) => listed.indexOf(a.flag.studentId) - listed.indexOf(b.flag.studentId));
}

/** A flag in words, with its dated facts. That nothing came in a week is such a fact itself. */
function factOf(f: Flag): Bi {
  const ev = joinEvidence(f.evidence);
  const what = TYPE_TEXT[f.type];
  return f.type === "no-homework" ? ev : { vi: `${what.vi} (${ev.vi})`, en: `${what.en} (${ev.en})` };
}

/** One child is told in a sentence, several in short lists by what it is about. */
function newsText(ctx: Ctx, news: News[]): Bi {
  const again = news.filter((n) => n.what === "again");
  // Who handed in nothing for two weeks has work missing in several weeks: that need not be said as well.
  const fresh = news.filter((n) => n.what === "new" && !(n.flag.type === "missing-work" && again.some((a) => a.flag.studentId === n.flag.studentId)));
  const { classId, studentId } = (news[0] as News).flag;
  if (news.every((n) => n.flag.studentId === studentId)) {
    const child = { classId, name: nameOf(ctx, studentId) };
    const facts = listBi(fresh.map((n) => factOf(n.flag)));
    const second = again[0];
    if (second === undefined) return ctx.templates.both("flag-bql", { ...child, what: facts });
    const week = closedWeeks(ctx, classId, second.at, 1)[0] as string;
    return ctx.templates.both("flag-escalated", { ...child, week: ddmmOfDate(mondayOfIsoWeek(week)), also: facts });
  }
  const byClass = (list: News[]): { classId: string; names: string }[] =>
    [...Map.groupBy(list, (n) => n.flag.classId)].map(([id, of]) => ({ classId: id, names: of.map((n) => nameOf(ctx, n.flag.studentId)).join(", ") }));
  const nothing = fresh.filter((n) => n.flag.type === "no-homework");
  const others = fresh.filter((n) => n.flag.type !== "no-homework");
  return ctx.templates.both("flags-new", {
    weeks: [...Map.groupBy(nothing, (n) => n.flag.evidence[0]?.date ?? "")].map(([monday, of]) => ({ week: ddmmOfDate(monday), classes: byClass(of) })),
    again: byClass(again),
    besides: others.length > 0 && nothing.length + again.length > 0,
    others: others.map((n) => ({ classId: n.flag.classId, name: nameOf(ctx, n.flag.studentId), what: factOf(n.flag) })),
  });
}

/**
 * Once a minute: everything the operations group has not heard goes to it in one message for all classes, two minutes after the last
 * of it came up. It is noted as told and queued in one transaction, so nothing is told twice, not even over a restart.
 */
export function tellNews(ctx: Ctx): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  const all = untold(ctx, mode === "shadow");
  if (all.some((n) => now.getTime() - n.at.getTime() < TOGETHER_MS)) return;
  // What is about classes he has not started with is only drafted, so it is a message of its own.
  for (const news of Map.groupBy(all, (n) => ctx.pack.modeOf(FEATURE_ID, n.flag.classId)).values()) {
    const { flag, what } = news[0] as News;
    ctx.db.transaction(() => {
      const note = ctx.db.prepare("INSERT INTO f_risk_flags_told (flag_id, what, at) VALUES (?, ?, ?)");
      for (const n of news) note.run(n.flag.id, n.what, now.toISOString());
      tellOperations(ctx, flag.classId, `${what}:${flag.id}`, newsText(ctx, news));
    })();
  }
}

/**
 * Once a minute: each open question about own work that was never put (no send under its key) goes to the class's teacher group,
 * with what Vinh saw and no verdict, never to a family; one a class at a time, when it is a good moment (`calmNow`).
 */
export function askOwnWork(ctx: Ctx): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const put = ctx.db.prepare("SELECT 1 FROM outbox WHERE part_group = ? LIMIT 1");
  for (const f of ctx.pack.flags.open({ shadow: mode === "shadow" })) {
    const key = `${FEATURE_ID}:ask:${f.classId}:${f.id}`;
    if (f.type !== "check-own-work" || ctx.pack.classes.get(f.classId)?.status !== "active" || put.get(key) || !calmNow(ctx, f.classId)) continue;
    const data = { classId: f.classId, name: nameOf(ctx, f.studentId), evidence: joinEvidence(f.evidence) };
    const text = ctx.templates.both("check-own-work", { ...data, ...addressOf(ctx, ctx.pack.people.askedOf(f.classId)) });
    const told = tellTeachers(ctx, { key, classId: f.classId, text });
    if (!told.ok) tellOperations(ctx, f.classId, `nobody:${f.classId}`, told.reason);
  }
}

/** Raises a flag when the rule gave evidence and none of the type is open; the minute's job tells it. */
function tryRaise(ctx: Ctx, o: { classId: string; studentId: string; type: FlagType; evidence: Evidence[] | undefined; shadow: boolean }): Flag | undefined {
  if (o.evidence === undefined || o.evidence.length === 0) return undefined;
  return ctx.pack.flags.raise({ studentId: o.studentId, classId: o.classId, type: o.type, evidence: o.evidence, rule: RULES[o.type], shadow: o.shadow });
}

/** Facts count for a new flag only after the last flag of the type was closed (one flag per open period). */
const sinceClosed = (ctx: Ctx, studentId: string, type: FlagType, shadow: boolean): number => ctx.pack.flags.lastClosedAt(studentId, type, shadow)?.getTime() ?? 0;

// --- the rules over a student's facts --------------------------------------------------------------------------------------

/** `absent` (Điều 12.2): after a lesson report, the student's missed sessions among the last four held. */
function checkAbsent(ctx: Ctx, classId: string, studentId: string, now: Date, shadow: boolean): void {
  const set = ctx.settings.get<RiskFlagsSettings>(classId);
  const after = sinceClosed(ctx, studentId, "absent", shadow);
  const absences = ctx.pack.attendance.absences(studentId, set.absent.lastSessions, new Date(now.getTime() + 1)).filter((a) => (ctx.pack.calendar.get(a.sessionId)?.endAt.getTime() ?? 0) > after);
  const held = ctx.pack.attendance.lastHeld(classId, set.absent.lastSessions, new Date(now.getTime() + 1)).length;
  const ev = absentRule(absences, set.absent);
  const counted = absences.filter((a) => set.absent.countExcused || !a.excused).length;
  ev?.unshift({ date: absences[0]?.date ?? "", vi: `vắng ${counted}/${held} buổi gần nhất`, en: `absent from ${counted} of the last ${held} sessions` });
  tryRaise(ctx, { classId, studentId, type: "absent", evidence: ev, shadow });
}

/** `missing-work` and `falling` over the closed weeks in the window. */
function checkWeeks(ctx: Ctx, classId: string, studentId: string, now: Date, shadow: boolean): void {
  const set = ctx.settings.get<RiskFlagsSettings>(classId);
  const weeks = weeksOf(ctx, classId, studentId, now, set);
  const missAfter = sinceClosed(ctx, studentId, "missing-work", shadow);
  tryRaise(ctx, { classId, studentId, type: "missing-work", evidence: missingWorkRule(weeks.filter((w) => w.closesAt.getTime() > missAfter), set.missingWork), shadow });

  const fallAfter = sinceClosed(ctx, studentId, "falling", shadow);
  const recent = weeks.filter((w) => w.closesAt.getTime() > fallAfter);
  const wb = recent.filter((w) => w.workbook !== undefined).map((w) => ({ isoWeek: w.isoWeek, monday: w.monday, value: w.workbook as number, shown: mark(w.workbook as number) }));
  const k12 = recent
    .filter((w) => w.k12 !== undefined && LEVEL_STEPS[w.k12] !== undefined)
    .map((w) => ({ isoWeek: w.isoWeek, monday: w.monday, value: LEVEL_STEPS[w.k12 as string] as number, shown: { vi: w.k12 as string, en: LEVEL_EN[w.k12 as string] ?? (w.k12 as string) } }));
  const ev =
    fallingRule(wb, { weeks: set.falling.weeks, minDrop: set.falling.minDrop, what: KIND_NAMES.workbook }) ??
    fallingRule(k12, { weeks: set.falling.weeks, minDrop: set.falling.minLevels, what: KIND_NAMES.k12 });
  tryRaise(ctx, { classId, studentId, type: "falling", evidence: ev, shadow });
}

/** The student's in-class result: the latest test score and the latest stars of a lesson report, in the window. */
function inClassOf(ctx: Ctx, classId: string, studentId: string, weeks: string[]): { step: number; shown: Bi; date: string } | undefined {
  const found: { step: number; shown: Bi; date: string }[] = [];
  for (const w of [...weeks].reverse()) {
    const t = ctx.pack.scores.forWeek(classId, w).find((s) => s.studentId === studentId && s.kind === "test" && s.value !== undefined && s.value >= 0 && s.value <= 10);
    if (t) {
      found.push({ step: stepOfMark(t.value as number), shown: { vi: `${KIND_NAMES.test.vi} ${formatScore(t.value as number, "vi")}/10`, en: `${KIND_NAMES.test.en} ${formatScore(t.value as number, "en")}/10` }, date: mondayOfIsoWeek(w) });
      break;
    }
  }
  const roster = ctx.pack.students.list(classId).map((s) => ({ id: s.id, name: s.name }));
  for (const s of [...ctx.pack.attendance.lastHeld(classId, 8)].reverse()) {
    const r = ctx.pack.calendar.reportOf(s.id)?.ratings.find((x) => x.stars !== undefined && absenteeOf(x.name, roster) === studentId);
    if (r?.stars !== undefined) {
      found.push({ step: stepOfStars(r.stars), shown: both(`${r.stars}★ (${ddmmOfDate(s.date)})`), date: s.date });
      break;
    }
  }
  if (found.length === 0) return undefined;
  // The best of the in-class results: a question is asked only when homework is far above even that.
  return found.sort((a, b) => b.step - a.step)[0];
}

/** `check-own-work` (Điều 3.2): the last closed week's homework far above the class work, or answers the same as another student's. */
function checkOwnWork(ctx: Ctx, classId: string, studentId: string, now: Date, shadow: boolean): void {
  const set = ctx.settings.get<RiskFlagsSettings>(classId);
  const weeks = closedWeeks(ctx, classId, now, set.window);
  const last = weeks.at(-1);
  if (last === undefined) return;
  // A question already settled after this week closed is not asked again about the same week.
  if (sinceClosed(ctx, studentId, "check-own-work", shadow) > closeOf(ctx, classId, last).getTime()) return;
  const w = studentWeek(ctx, classId, studentId, last, set);
  const homework =
    w.workbook !== undefined
      ? { step: stepOfMark(w.workbook), shown: { vi: `Workbook ${formatScore(w.workbook, "vi")}/10 (${ddmmOfDate(w.monday)})`, en: `Workbook ${formatScore(w.workbook, "en")}/10 (${ddmmOfDate(w.monday)})` }, date: w.monday }
      : w.k12 !== undefined && LEVEL_STEPS[w.k12] !== undefined
        ? { step: LEVEL_STEPS[w.k12] as number, shown: { vi: `K12 ${w.k12} (${ddmmOfDate(w.monday)})`, en: `K12 ${LEVEL_EN[w.k12] ?? w.k12} (${ddmmOfDate(w.monday)})` }, date: w.monday }
        : undefined;
  const ev = aboveClassRule({ homework, inClass: inClassOf(ctx, classId, studentId, weeks), gap: set.checkOwnWork.gapSteps }) ?? sameAnswersEvidence(ctx, classId, studentId, last, set);
  tryRaise(ctx, { classId, studentId, type: "check-own-work", evidence: ev, shadow });
}

/** Pages of the week whose answers are the same as another student's of the class (gradings), wrong ones included. */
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

/** The week a no-homework flag is about (`f_risk_flags_reminders`, named after the reminder that earlier versions sent). */
function noHomeworkWeekOf(ctx: Ctx, flagId: string): string | undefined {
  return (ctx.db.prepare("SELECT iso_week FROM f_risk_flags_reminders WHERE flag_id = ?").get(flagId) as { iso_week: string } | undefined)?.iso_week;
}

/**
 * The week `week` closed: a student who handed in nothing (and was not paused or excused) gets a `no-homework` flag; an open flag
 * of an earlier week with still nothing is told again to the management; anything handed in closes it.
 */
function checkNoHomework(ctx: Ctx, classId: string, studentId: string, week: string, shadow: boolean): void {
  const set = ctx.settings.get<RiskFlagsSettings>(classId);
  const joined = joinedAtOf(ctx, studentId);
  const w = studentWeek(ctx, classId, studentId, week, set);
  if (joined !== undefined && w.closesAt.getTime() <= joined.getTime()) return;
  const open = ctx.pack.flags.openOf(studentId, "no-homework", shadow);
  const nothing = w.hasWork && !w.excluded && !w.submittedAny;
  if (open) {
    const flagWeek = noHomeworkWeekOf(ctx, open.id);
    if (flagWeek === week) return;
    // Still nothing the next week (Điều 11.5): the management is told again, once.
    if (nothing) ctx.pack.flags.escalate(open.id);
    else if (w.submittedAny) ctx.pack.flags.close(open.id, "bot", `đã nộp bài tuần ${ddmmOfDate(w.monday)}`);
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

/** After `autoCloseWeeks` clean closed weeks since a flag was raised (everything handed in, no absence), it closes, and nobody is told. */
function autoClose(ctx: Ctx, classId: string, now: Date, shadow: boolean): void {
  const set = ctx.settings.get<RiskFlagsSettings>(classId);
  for (const f of ctx.pack.flags.open({ classId, shadow })) {
    const weeks = closedWeeks(ctx, classId, now, Math.max(set.window, set.autoCloseWeeks) + 1).filter((w) => atTime(mondayOfIsoWeek(w), "00:00").getTime() > f.raisedAt.getTime());
    if (weeks.length < set.autoCloseWeeks) continue;
    const clean = weeks.slice(-set.autoCloseWeeks).every((w) => {
      const sw = studentWeek(ctx, classId, f.studentId, w, set);
      return sw.missing.length === 0 && (sw.submittedAny || !sw.hasWork || sw.excluded) && !absentInWeek(ctx, classId, f.studentId, w);
    });
    if (clean) ctx.pack.flags.close(f.id, "bot", `${set.autoCloseWeeks} tuần liền nộp đủ bài và đi học đều`);
  }
}

// --- reactions to the pack's events ----------------------------------------------------------------------------------------

/** Whether flags are watched for the class now, and as drafts (trial mode); undefined when the feature is off or the class is not running. */
function watching(ctx: Ctx, classId: string): { shadow: boolean } | undefined {
  const mode = modeOf(ctx);
  return mode === "off" || ctx.pack.classes.get(classId)?.status !== "active" ? undefined : { shadow: mode === "shadow" };
}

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
  const w = watching(ctx, e.classId);
  if (!w) return;
  const now = ctx.clock.now();
  each(ctx, e.classId, "absent", (id) => checkAbsent(ctx, e.classId, id, now, w.shadow));
}

/** The week closed (Sunday 20:00): missing work, falls, nothing handed in, own work, and flags that may close by themselves. */
export function onWeekClosed(ctx: Ctx, e: { classId: string; isoWeek: string; at: Date }): void {
  const w = watching(ctx, e.classId);
  if (!w) return;
  const now = new Date(Math.max(ctx.clock.now().getTime(), e.at.getTime()));
  each(ctx, e.classId, "weekly", (id) => {
    checkWeeks(ctx, e.classId, id, now, w.shadow);
    checkNoHomework(ctx, e.classId, id, e.isoWeek, w.shadow);
    checkOwnWork(ctx, e.classId, id, now, w.shadow);
  });
  autoClose(ctx, e.classId, now, w.shadow);
}

/** A score was recorded for a closed week (the GV's marks on Monday): falls and own work of that student. */
export function onScore(ctx: Ctx, e: { classId: string; isoWeek: string; studentId: string }): void {
  const w = watching(ctx, e.classId);
  const now = ctx.clock.now();
  if (!w || closeOf(ctx, e.classId, e.isoWeek).getTime() > now.getTime()) return;
  try {
    checkWeeks(ctx, e.classId, e.studentId, now, w.shadow);
    checkOwnWork(ctx, e.classId, e.studentId, now, w.shadow);
  } catch (err) {
    ctx.log.error({ classId: e.classId, studentId: e.studentId, err: msgOf(err) }, "risk flag check failed: score");
  }
}

/** Marked work went to the teachers: answers the same as another student's are looked for. */
export function onWorkMarked(ctx: Ctx, e: { classId: string }): void {
  const w = watching(ctx, e.classId);
  if (!w) return;
  const now = ctx.clock.now();
  each(ctx, e.classId, "own work", (id) => checkOwnWork(ctx, e.classId, id, now, w.shadow));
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


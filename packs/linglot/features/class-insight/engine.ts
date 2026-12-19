import { biText, isoWeekVn, vnDate, vnParts, type Bi, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import { addDays, vnDay, type SessionRecord } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import type { StatsState } from "../../src/domain/digest-reads.js";
import type { AssignmentKind } from "../../src/domain/events.js";
import { k12Level } from "../../src/domain/scores.js";
import { StepLedger } from "../../src/domain/steps.js";
import { nextIsoWeek } from "../../src/domain/submissions.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek, type Assignment } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import type { ClassInsightSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "class-insight";

const MIN = 60_000;
const DAY = 86_400_000;
/** How many names a line lists before "and n more". */
const NAMES_SHOWN = 10;

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_class_insight_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

/** The ledger key of a session's brief: `brief:<sessionId>` (the send's idempotency key, after the feature id). */
export const briefKey = (sessionId: string): string => `brief:${sessionId}`;

// --- time and words ---------------------------------------------------------------------------------------------------

const pad = (n: number): string => String(n).padStart(2, "0");
export const hhmm = (d: Date): string => `${pad(vnParts(d).hh)}:${pad(vnParts(d).mm)}`;
export const ddmm = (d: Date): string => `${pad(vnParts(d).d)}/${pad(vnParts(d).m)}`;
export const ddmmOfDate = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
export const pct = (r: number): string => `${Math.round(r * 100)} %`;

/** The Vietnam instant of `hhmm` on `date` (yyyy-mm-dd). */
function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

/** The ISO week before `week`. */
export function prevIsoWeek(week: string): string {
  const [y, m, d] = addDays(mondayOfIsoWeek(week), -7).split("-").map(Number) as [number, number, number];
  return isoWeekVn(vnDate(y, m, d, 12));
}

/** "tuần 21/12–27/12" / "the week 21/12–27/12". */
export function weekText(week: string): Bi {
  const monday = mondayOfIsoWeek(week);
  const span = `${ddmmOfDate(monday)}–${ddmmOfDate(addDays(monday, 6))}`;
  return { vi: `tuần ${span}`, en: `the week ${span}` };
}

/** How each kind is named to staff. */
export const KIND_NAMES: Record<AssignmentKind, Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  k12: { vi: "K12", en: "K12" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "Tóm tắt", en: "Summary" },
  notebook: { vi: "Vở ghi", en: "Notebook" },
  supplementary: { vi: "Bài bổ trợ", en: "Supplementary" },
  test: { vi: "Bài kiểm tra", en: "Test" },
};

/** Names, the first `NAMES_SHOWN` of them and how many more. */
export function namesText(names: string[]): Bi {
  const shown = names.slice(0, NAMES_SHOWN).join(", ");
  const more = names.length - NAMES_SHOWN;
  return more > 0 ? { vi: `${shown} và ${more} bạn khác`, en: `${shown} and ${more} more` } : { vi: shown, en: shown };
}

export const joinBi = (parts: Bi[], sep = "; "): Bi => ({ vi: parts.map((p) => p.vi).join(sep), en: parts.map((p) => p.en).join(sep) });

/**
 * The kinds Vinh can see arrive, from the Friday table's setting (`friday-progress.kinds`) so every feature counts the same
 * homework; tests (done in class) are left out while that feature is not loaded.
 */
function seenKinds(ctx: Ctx, classId: string): (k: AssignmentKind) => boolean {
  try {
    const kinds = ctx.pack.settings.effective<{ kinds: Record<AssignmentKind, boolean> }>("friday-progress", classId).kinds;
    return (k) => kinds[k];
  } catch {
    return (k) => k !== "test";
  }
}

// --- one class's facts --------------------------------------------------------------------------------------------------

/** One assignment: who should hand it in (paused and extended students are not counted), who did, who has not. */
export type Work = { assignment: Assignment; expected: number; received: number; missing: { id: string; name: string }[]; late: number };

/** Where the week's plan stands: posted, waiting for the GV's approval, not made, or skipped on purpose (a break). */
export type PlanState = "posted" | "waiting" | "missing" | "skipped" | "none";

export type ClassFacts = {
  classId: string;
  week: string;
  students: number;
  /** The week's assignments of the kinds Vinh sees, first due first. */
  work: Work[];
  /** The work that counts for "behind": due already, or within `progress.horizonDays`. */
  counted: Work[];
  /** Handed-in share of `counted` (undefined when nothing counts yet). */
  ratio: number | undefined;
  plan: PlanState;
  /** The stats about last week (posted on this Monday). */
  lastStats: StatsState | undefined;
  /** Facts of steps done late this week (Chương VI), real ones only. */
  lapses: string[];
  /** Family messages waiting for a reply now, and passed-on questions not answered yet. */
  waiting: number;
  openCases: number;
};

/** Students of a class, the week's submissions placed on an assignment, and the week's work, counted. */
function workOf(ctx: Ctx, classId: string, week: string, now: Date): Work[] {
  const seen = seenKinds(ctx, classId);
  const roster = ctx.pack.students.list(classId);
  const subs = [week, nextIsoWeek(week)].flatMap((w) => ctx.pack.submissions.forWeek(classId, w)).filter((s) => s.forWeek === week && s.assignmentId !== undefined);
  const scores = ctx.pack.scores.forWeek(classId, week);
  return ctx.pack.weeks
    .assignments(classId, week)
    .filter((a) => seen(a.kind))
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
    .map((a): Work => {
      let expected = 0;
      let received = 0;
      let late = 0;
      const missing: { id: string; name: string }[] = [];
      for (const st of roster) {
        const mine = subs.filter((s) => s.studentId === st.id && s.assignmentId === a.id);
        const scored = scores.some((s) => s.studentId === st.id && (s.assignmentId === a.id || (s.assignmentId === undefined && s.kind === a.kind)));
        if (mine.length > 0 || scored) {
          expected += 1;
          received += 1;
          if (mine.some((s) => s.late)) late += 1;
          continue;
        }
        // A paused student, or one given more time than now, is not counted against the class.
        const ext = ctx.pack.submissions.extensionOf(st.id, a.id);
        if (ctx.pack.families.pausedUntil(st.id) !== undefined || (ext !== undefined && ext.dueAt.getTime() > now.getTime())) continue;
        expected += 1;
        missing.push({ id: st.id, name: st.name });
      }
      return { assignment: a, expected, received, missing, late };
    });
}

function planOf(ctx: Ctx, classId: string, week: string): PlanState {
  const w = ctx.pack.weeks.get(classId, week);
  if (w?.status === "posted" || w?.status === "closed") return "posted";
  if (w?.status === "skipped") return "skipped";
  // No lesson that week (a break): no plan is expected.
  const monday = mondayOfIsoWeek(week);
  const lessons = ctx.pack.calendar.list(classId, atTime(monday, "00:00"), atTime(addDays(monday, 7), "00:00"), { status: ["planned", "held"] });
  if (lessons.length === 0) return "none";
  if (ctx.pack.plansWaiting().some((p) => p.classId === classId && p.isoWeek === week)) return "waiting";
  return "missing";
}

/** Everything known about a class's week at `now`, from the pack's data and the other features' facts. */
export function classFacts(ctx: Ctx, cls: Pick<ClassRecord, "id">, now: Date): ClassFacts {
  const set = ctx.settings.get<ClassInsightSettings>(cls.id);
  const week = isoWeekVn(now);
  const work = workOf(ctx, cls.id, week, now);
  const horizon = now.getTime() + set.progress.horizonDays * DAY;
  const counted = work.filter((w) => w.assignment.dueAt.getTime() <= horizon && w.expected > 0);
  const expected = counted.reduce((n, w) => n + w.expected, 0);
  const received = counted.reduce((n, w) => n + w.received, 0);
  const monday = atTime(mondayOfIsoWeek(week), "00:00");
  const lapses = ctx.pack.lapses
    .since(monday)
    .filter((f) => f.classId === cls.id)
    .map((f) => f.rule);
  const fam = ctx.pack.familiesWaiting().find((f) => f.classId === cls.id);
  return {
    classId: cls.id,
    week,
    students: ctx.pack.students.list(cls.id).length,
    work,
    counted,
    ratio: expected > 0 ? received / expected : undefined,
    plan: planOf(ctx, cls.id, week),
    lastStats: ctx.pack.statsState(cls.id, prevIsoWeek(week)),
    lapses: [...new Set(lapses)],
    waiting: fam?.waiting ?? 0,
    openCases: fam?.openCases ?? 0,
  };
}

/** Below the line of handed-in work, or no plan for a week with lessons. */
export function isBehind(ctx: Ctx, f: ClassFacts): boolean {
  const line = ctx.settings.get<ClassInsightSettings>(f.classId).progress.behindBelow;
  return (f.ratio !== undefined && f.ratio < line) || f.plan === "missing" || f.plan === "waiting";
}

const workName = (w: Work): Bi => ({ vi: `${KIND_NAMES[w.assignment.kind].vi} ${pct(w.received / w.expected)} (hạn ${ddmm(w.assignment.dueAt)})`, en: `${KIND_NAMES[w.assignment.kind].en} ${pct(w.received / w.expected)} (due ${ddmm(w.assignment.dueAt)})` });

const PLAN_TEXT: Record<"waiting" | "missing", Bi> = {
  waiting: { vi: "kế hoạch tuần đang chờ giáo viên duyệt", en: "the weekly plan is waiting for the GV's approval" },
  missing: { vi: "chưa có kế hoạch tuần", en: "no weekly plan yet" },
};
const STATS_TEXT: Partial<Record<StatsState, Bi>> = {
  waiting: { vi: "thống kê tuần trước đang chờ duyệt", en: "last week's stats are waiting for approval" },
  skipped: { vi: "thống kê tuần trước không được đăng (chưa duyệt kịp)", en: "last week's stats were not posted (not approved in time)" },
};

/** Why a class is where it is: the share handed in (and the work below the line), plan, stats, late steps, waiting families. */
export function reasonsOf(ctx: Ctx, f: ClassFacts, o: { all: boolean }): Bi[] {
  const line = ctx.settings.get<ClassInsightSettings>(f.classId).progress.behindBelow;
  const out: Bi[] = [];
  if (f.ratio !== undefined) {
    const low = f.counted.filter((w) => w.received / w.expected < line);
    const shown = o.all ? f.counted : low;
    const detail = shown.length > 0 ? ` (${joinBi(shown.map(workName), ", ").vi})` : "";
    const detailEn = shown.length > 0 ? ` (${joinBi(shown.map(workName), ", ").en})` : "";
    if (o.all || f.ratio < line) out.push({ vi: `${f.ratio < line ? "mới " : ""}${pct(f.ratio)} bài đã nộp${detail}`, en: `${f.ratio < line ? "only " : ""}${pct(f.ratio)} of the homework handed in${detailEn}` });
  } else if (o.all) out.push({ vi: "chưa có bài nào đến hạn", en: "no homework due yet" });
  if (f.plan === "waiting" || f.plan === "missing") out.push(PLAN_TEXT[f.plan]);
  const stats = f.lastStats === undefined ? undefined : STATS_TEXT[f.lastStats];
  if (stats) out.push(stats);
  else if (o.all && (f.lastStats === "posted" || f.lastStats === "by-person")) out.push({ vi: "thống kê tuần trước đã đăng", en: "last week's stats were posted" });
  if (f.lapses.length > 0) out.push({ vi: `việc làm muộn: ${f.lapses.join(", ")}`, en: `steps done late: ${f.lapses.join(", ")}` });
  if (f.waiting > 0) out.push({ vi: `${f.waiting} tin phụ huynh đang chờ trả lời`, en: `${f.waiting} parent message${f.waiting === 1 ? "" : "s"} waiting for a reply` });
  if (f.openCases > 0) out.push({ vi: `${f.openCases} câu hỏi đã chuyển chưa có trả lời`, en: `${f.openCases} passed-on question${f.openCases === 1 ? "" : "s"} not answered` });
  return out;
}

/** The text of `class.week`: the week of one class, for its staff. */
export function classWeekText(ctx: Ctx, cls: Pick<ClassRecord, "id">, now: Date): Bi {
  const f = classFacts(ctx, cls, now);
  const w = weekText(f.week);
  const vi = [`Lớp ${f.classId}, ${w.vi} (${f.students} học viên):`];
  const en = [`${f.classId}, ${w.en} (${f.students} students):`];
  const plan: Record<PlanState, Bi> = {
    posted: { vi: "đã đăng", en: "posted" },
    waiting: { vi: "đang chờ giáo viên duyệt", en: "waiting for the GV's approval" },
    missing: { vi: "chưa có", en: "not made yet" },
    skipped: { vi: "tuần nghỉ, không có kế hoạch", en: "a week off, no plan" },
    none: { vi: "tuần này không có buổi học", en: "no lesson this week" },
  };
  vi.push(`- Kế hoạch tuần: ${plan[f.plan].vi}`);
  en.push(`- Weekly plan: ${plan[f.plan].en}`);
  if (f.work.length === 0) {
    vi.push("- Bài tập: chưa có bài nào được giao trong hệ thống");
    en.push("- Homework: none on record");
  }
  for (const x of f.work) {
    const head = `${KIND_NAMES[x.assignment.kind].vi} (hạn ${ddmm(x.assignment.dueAt)})`;
    const headEn = `${KIND_NAMES[x.assignment.kind].en} (due ${ddmm(x.assignment.dueAt)})`;
    const late = x.late > 0 ? { vi: `, ${x.late} bạn nộp muộn`, en: `, ${x.late} late` } : { vi: "", en: "" };
    const names = namesText(x.missing.map((m) => m.name));
    const miss = x.missing.length > 0 ? { vi: `; chưa nộp: ${names.vi}`, en: `; not handed in: ${names.en}` } : { vi: "", en: "" };
    vi.push(`- ${head}: ${x.received}/${x.expected} đã nộp${late.vi}${miss.vi}`);
    en.push(`- ${headEn}: ${x.received}/${x.expected} handed in${late.en}${miss.en}`);
  }
  const stats: Record<StatsState, Bi> = {
    posted: { vi: "đã đăng", en: "posted" },
    "by-person": { vi: "người trong ban của lớp đã tự đăng", en: "posted by a staff member" },
    waiting: { vi: "đang chờ duyệt", en: "waiting for approval" },
    draft: { vi: "bản nháp ở chế độ thử", en: "a trial-mode draft" },
    skipped: { vi: "không được đăng (chưa duyệt kịp)", en: "not posted (not approved in time)" },
  };
  const s = f.lastStats === undefined ? { vi: "không có", en: "none" } : stats[f.lastStats];
  vi.push(`- Thống kê tuần trước: ${s.vi}`);
  en.push(`- Last week's stats: ${s.en}`);
  vi.push(`- Tin phụ huynh đang chờ trả lời: ${f.waiting}${f.openCases > 0 ? ` (và ${f.openCases} câu hỏi đã chuyển chưa có trả lời)` : ""}`);
  en.push(`- Parent messages waiting for a reply: ${f.waiting}${f.openCases > 0 ? ` (and ${f.openCases} passed-on question${f.openCases === 1 ? "" : "s"} not answered)` : ""}`);
  if (f.lapses.length > 0) {
    vi.push(`- Việc làm muộn tuần này: ${f.lapses.join(", ")}`);
    en.push(`- Steps done late this week: ${f.lapses.join(", ")}`);
  }
  return { vi: vi.join("\n"), en: en.join("\n") };
}

// --- the brief -----------------------------------------------------------------------------------------------------------

/** A K12 score's share right (correct of assigned, capped at 1); undefined without the numbers. */
const k12Share = (s: { correct?: number; assigned?: number }): number | undefined =>
  s.correct !== undefined && s.assigned !== undefined && s.assigned > 0 ? Math.min(s.correct, s.assigned) / s.assigned : undefined;

/** A K12 score's Điều 16 level: as recorded, else from its numbers. */
function levelOfScore(s: { level?: string; correct?: number; assigned?: number }): string | undefined {
  if (s.level !== undefined) return s.level;
  if (s.correct === undefined || s.assigned === undefined) return undefined;
  try {
    return k12Level(s.correct, s.assigned);
  } catch {
    return undefined;
  }
}

const LEVEL_EN: Record<string, string> = { "Rất tốt": "Excellent", "Hoàn thành": "Complete", "Đạt": "Pass", "Chưa đạt": "Not yet" };

/** What the brief says, in both languages, for the template `brief`. */
export type BriefData = {
  classId: string;
  time: string;
  statsLine: Bi | "";
  praise: Bi | "";
  missingLines: Bi[];
  aboveLines: Bi[];
  newLines: Bi[];
  nothing: boolean;
};

/**
 * The pre-class brief (feature architecture §4.8): last week's stats, who to praise, who is missing work, homework far above
 * the student's latest test (a question for the GV, not an accusation), and students in their first weeks.
 */
export function briefOf(ctx: Ctx, classId: string, now: Date, session?: Pick<SessionRecord, "startAt">): BriefData {
  const set = ctx.settings.get<ClassInsightSettings>(classId).brief;
  const week = isoWeekVn(now);
  const last = prevIsoWeek(week);
  const roster = ctx.pack.students.list(classId);
  const nameOf = new Map(roster.map((s) => [s.id, s.name]));

  // Last week's K12 levels and the stats' state.
  const k12 = ctx.pack.scores.forWeek(classId, last).filter((s) => s.kind === "k12" && nameOf.has(s.studentId));
  const levels = new Map<string, number>();
  for (const s of k12) {
    const l = levelOfScore(s);
    if (l !== undefined) levels.set(l, (levels.get(l) ?? 0) + 1);
  }
  const order = ["Rất tốt", "Hoàn thành", "Đạt", "Chưa đạt"];
  const counts = [...levels.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  const state = ctx.pack.statsState(classId, last);
  const posted: Bi = state === "posted" || state === "by-person" ? { vi: "đã đăng", en: "posted" } : state === "waiting" ? { vi: "chưa duyệt", en: "not approved yet" } : state === "skipped" ? { vi: "không được đăng", en: "not posted" } : { vi: "", en: "" };
  const statsLine: Bi | "" =
    counts.length === 0
      ? ""
      : {
          vi: `K12 ${counts.map(([l, n]) => `${n} ${l}`).join(", ")}${posted.vi ? ` (thống kê ${posted.vi})` : ""}`,
          en: `K12 ${counts.map(([l, n]) => `${n} ${LEVEL_EN[l] ?? l}`).join(", ")}${posted.en ? ` (stats ${posted.en})` : ""}`,
        };

  // Praise: K12 "Rất tốt" last week (Điều 16.1).
  const praised = k12.filter((s) => levelOfScore(s) === "Rất tốt").map((s) => nameOf.get(s.studentId) as string);
  const praise: Bi | "" = praised.length > 0 ? namesText(praised) : "";

  // New students: joined in the last weeks (not the class's first list).
  const joined = ctx.pack.students.joinedSince(classId, new Date(now.getTime() - set.newStudentWeeks * 7 * DAY));
  const joinedAt = new Map(joined.map((s) => [s.id, s.joinedAt.getTime()]));

  // Missing: work of last week and this week already due, not received (paused and extended students left out, and work due
  // before a student joined).
  const missing = new Map<string, { name: string; items: Bi[] }>();
  for (const w of [last, week]) {
    for (const x of workOf(ctx, classId, w, now)) {
      if (x.assignment.dueAt.getTime() > now.getTime()) continue;
      for (const m of x.missing) {
        if (x.assignment.dueAt.getTime() < (joinedAt.get(m.id) ?? 0)) continue;
        const e = missing.get(m.id) ?? { name: m.name, items: [] };
        e.items.push({ vi: `${KIND_NAMES[x.assignment.kind].vi} (hạn ${ddmm(x.assignment.dueAt)})`, en: `${KIND_NAMES[x.assignment.kind].en} (due ${ddmm(x.assignment.dueAt)})` });
        missing.set(m.id, e);
      }
    }
  }
  const missingLines = [...missing.values()].map(({ name, items }): Bi => ({ vi: `${name}: ${joinBi(items, ", ").vi}`, en: `${name}: ${joinBi(items, ", ").en}` }));

  // Homework far above the latest test: last week's K12 share against the latest test score (/10) of the last weeks.
  const tests = new Map<string, number>();
  for (let i = 0, w = week; i <= set.testWeeks; i++, w = prevIsoWeek(w)) {
    for (const s of ctx.pack.scores.forWeek(classId, w)) {
      if (s.kind === "test" && s.value !== undefined && s.value >= 0 && s.value <= 10 && !tests.has(s.studentId)) tests.set(s.studentId, s.value);
    }
  }
  const aboveLines: Bi[] = [];
  for (const s of k12) {
    const share = k12Share(s);
    const test = tests.get(s.studentId);
    if (share === undefined || test === undefined || share - test / 10 < set.aboveGap) continue;
    const name = nameOf.get(s.studentId) as string;
    const k = `${s.correct ?? ""}/${s.assigned ?? ""}`;
    aboveLines.push({
      vi: `${name}: K12 tuần trước ${k}, bài kiểm tra gần nhất ${test}/10. Thầy cô có muốn hỏi thêm em ấy làm bài ở nhà thế nào không?`,
      en: `${name}: K12 last week ${k}, latest test ${test}/10. Would you like to ask how they work at home?`,
    });
  }

  const newLines = joined.map((s): Bi => ({ vi: `${s.name} (từ ${ddmm(s.joinedAt)})`, en: `${s.name} (since ${ddmm(s.joinedAt)})` }));

  const nothing = statsLine === "" && praise === "" && missingLines.length === 0 && aboveLines.length === 0 && newLines.length === 0;
  return { classId, time: session ? `${hhmm(session.startAt)} ${ddmm(session.startAt)}` : "", statsLine, praise, missingLines, aboveLines, newLines, nothing };
}

/** The brief as the GV reads it. */
export const renderBrief = (ctx: Ctx, d: BriefData): Bi => ctx.templates.both("brief", d);

/** The class's next session that has not started yet, today or within a day (planned only). */
export function nextSessionOf(ctx: Ctx, classId: string, now: Date): SessionRecord | undefined {
  return ctx.pack.calendar.list(classId, now, new Date(now.getTime() + DAY), { status: ["planned"] }).find((s) => s.startAt.getTime() > now.getTime());
}

// --- the tick -------------------------------------------------------------------------------------------------------------

function briefStep(ctx: Ctx, s: SessionRecord, set: ClassInsightSettings, now: Date): void {
  const ledger = ledgerOf(ctx);
  const key = briefKey(s.id);
  const dueAt = new Date(s.startAt.getTime() - set.brief.minutesBefore * MIN);
  // A session added after its brief's time gets none: the window is already closed.
  if (s.createdAt.getTime() >= s.startAt.getTime()) return;
  if (ledger.claim(key, { dueAt, until: s.startAt, now }) !== "run") return;
  const gv = ctx.pack.people.gvOf(s.classId);
  if (gv === undefined) {
    ledger.finish(key, "failed", "the class has no GV");
    return;
  }
  try {
    const b = renderBrief(ctx, briefOf(ctx, s.classId, now, s));
    // Useless once the lesson started: a brief still queued then (an outage, "dừng gửi") is dropped.
    ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 1, deadline: s.startAt });
    ledger.finish(key, "done");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/**
 * Once a minute: the brief of each planned session today, `brief.minutesBefore` (30) minutes before it, by direct message to
 * the class's GV. The list comes from the calendar each time, so a cancelled or moved session gets nothing at its old time;
 * a brief whose session began while the bot was down is skipped and named in the morning message, never sent late.
 */
export function tick(ctx: Ctx): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  for (const s of ctx.pack.calendar.today(now)) {
    if (s.status !== "planned") continue;
    const cls = ctx.pack.classes.get(s.classId);
    if (!cls || cls.status !== "active") continue;
    try {
      briefStep(ctx, s, ctx.settings.get<ClassInsightSettings>(s.classId), now);
    } catch (err) {
      ctx.log.error({ sessionId: s.id, err: msgOf(err) }, "pre-class brief failed");
    }
  }
}

// --- staff.remind ----------------------------------------------------------------------------------------------------------

/** One step a class's GV is waited on for, as the GV reads it. `key` names it in the reminder's once-a-day key. */
export type WaitingStep = { key: string; what: Bi };

/** What the class's GV is waited on for now: the week's plan, last week's stats, family messages, a lesson report done late. */
export function waitingSteps(ctx: Ctx, classId: string, now: Date): WaitingStep[] {
  const f = classFacts(ctx, { id: classId }, now);
  const out: WaitingStep[] = [];
  const nextWeek = nextIsoWeek(f.week);
  for (const p of ctx.pack.plansWaiting().filter((x) => x.classId === classId && (x.isoWeek === f.week || x.isoWeek === nextWeek))) {
    out.push({ key: `plan:${p.isoWeek}`, what: { vi: `duyệt kế hoạch tuần ${ddmmOfDate(p.startDate)}`, en: `approve the weekly plan for the week of ${ddmmOfDate(p.startDate)}` } });
  }
  if (f.lastStats === "waiting") out.push({ key: `stats:${prevIsoWeek(f.week)}`, what: { vi: `duyệt thống kê bài tập ${weekText(prevIsoWeek(f.week)).vi}`, en: `approve the homework stats for ${weekText(prevIsoWeek(f.week)).en}` } });
  if (f.waiting + f.openCases > 0) {
    const n = f.waiting + f.openCases;
    out.push({ key: "families", what: { vi: `trả lời ${n} tin của phụ huynh đang chờ`, en: `answer ${n} parent message${n === 1 ? "" : "s"} still waiting` } });
  }
  return out;
}

/** The key of a reminder: the class, the day and the steps, so the same reminder goes once a day. */
export const reminderKey = (classId: string, now: Date, steps: WaitingStep[]): string => `${classId}:${vnDay(now)}:${steps.map((s) => s.key).join(",")}`;

/** When the same reminder already went today. */
export function remindedAt(ctx: Ctx, key: string): Date | undefined {
  const r = ctx.db.prepare('SELECT at FROM f_class_insight_reminders WHERE "key" = ?').get(key) as { at: string } | undefined;
  return r ? new Date(r.at) : undefined;
}

export function recordReminder(ctx: Ctx, key: string, classId: string, gvId: string, by: string, at: Date): void {
  ctx.db.prepare('INSERT INTO f_class_insight_reminders ("key", class_id, gv_id, "by", at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING').run(key, classId, gvId, by, at.toISOString());
}

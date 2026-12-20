import { z } from "zod";
import { biText, foldVi, isoWeekVn, vnDate, vnParts, type Bi, type FeatureCtx, type FeatureDb, type Mode, type TemplatesPort } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { addDays, vnDay, weekdayOf } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { StepLedger } from "../../src/domain/steps.js";
import { nextIsoWeek } from "../../src/domain/submissions.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { SheetBlock } from "../../src/sheets/class-sheets.js";
import type { LinglotServices } from "../../src/services.js";
import type { WeeklyStatsSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "weekly-stats";
export const POST_ACTION = "stats.post";
export const BQL_ACTION = "stats.postByBql";

/** The first draft is round 1; the GV (or BQL) may correct it three times (rounds 2 to 4), then BQL is told. */
export const MAX_ROUNDS = 4;
/** The rule a GV breaks when the stats the GV was asked to approve are not posted by Monday 12:00 (feature architecture §4.5). */
export const STATS_RULE = "Điều 19 b";

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A step missed in the last day and a half is still recorded as skipped (the morning message names it); older ones are not looked at. */
const SKIP_LOOKBACK_MS = 36 * HOUR;

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_weekly_stats_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

export const closeKey = (classId: string, week: string): string => `week-close:${classId}:${week}`;
export const draftKey = (classId: string, week: string): string => `stats-draft:${classId}:${week}`;
const lateAskKey = (classId: string, week: string): string => `stats-late-ask:${classId}:${week}`;
const reminderKey = (classId: string, week: string): string => `stats-reminder:${classId}:${week}`;
const bqlKey = (classId: string, week: string): string => `stats-bql:${classId}:${week}`;
const deadlineKey = (classId: string, week: string): string => `stats-deadline:${classId}:${week}`;
/** The idempotency key of the main-group post (after the feature id): one post per class and week, whatever the round. */
export const POST_KEY_PREFIX = `${FEATURE_ID}:stats:`;
export const postSendKey = (classId: string, week: string): string => `${POST_KEY_PREFIX}${classId}:${week}`;

// --- time ----------------------------------------------------------------------------------------------------------------

const pad = (n: number): string => String(n).padStart(2, "0");

/** The Vietnam instant of `hm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

export const ddmmOf = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
export const hhmm = (d: Date): string => `${pad(vnParts(d).hh)}:${pad(vnParts(d).mm)}`;

/** The week whose stats are made on the Monday of `now`'s week: the week before it. */
export const statsWeekAt = (now: Date): string => isoWeekVn(new Date(now.getTime() - 7 * DAY));
/** The Monday (yyyy-mm-dd) after the ISO week `week`: the day its stats are drafted, approved and posted. */
export const statsDay = (week: string): string => addDays(mondayOfIsoWeek(week), 7);

/** The Monday times of the stats of `week`. `deadline` is never before a minute after the draft. */
export function statsTimes(set: WeeklyStatsSettings, week: string): { draftAt: Date; reminderAt: Date; bqlAt: Date; deadline: Date } {
  const day = statsDay(week);
  const draftAt = atTime(day, set.draftAt);
  const deadline = atTime(day, set.deadline);
  return { draftAt, reminderAt: atTime(day, set.reminderAt), bqlAt: atTime(day, set.bqlAt), deadline: deadline.getTime() > draftAt.getTime() ? deadline : new Date(draftAt.getTime() + MIN) };
}

/** The Sunday instant the week closes (setting `weekClosesAt`). */
export const closesAt = (set: WeeklyStatsSettings, week: string): Date => atTime(addDays(mondayOfIsoWeek(week), 6), set.weekClosesAt);

const atLeast = (until: Date, dueAt: Date): Date => (until.getTime() > dueAt.getTime() ? until : new Date(dueAt.getTime() + MIN));

// --- the table -----------------------------------------------------------------------------------------------------------

/** The THỐNG KÊ columns (feature architecture §2.3), in their sheet order. */
export const STAT_KINDS = ["workbook", "k12", "shadowing", "summary", "notebook"] as const;
export type StatKind = (typeof STAT_KINDS)[number];
export const zStatKind = z.enum(STAT_KINDS);

export const KIND_NAMES: Record<StatKind, Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  k12: { vi: "K12", en: "K12" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "Tóm tắt", en: "Summary" },
  notebook: { vi: "Vở ghi", en: "Notebook" },
};

/** The Điều 16 levels and the usual notebook words, in English. A GV's own remark is shown as written. */
const LEVEL_EN: Record<string, string> = {
  "rat tot": "Excellent",
  "hoan thanh": "Complete",
  dat: "Pass",
  "chua dat": "Not yet passed",
  "day du": "Complete",
  thieu: "Incomplete",
};
export const levelEn = (level: string): string => LEVEL_EN[foldVi(level).trim()] ?? level;

const zBi = z.object({ vi: z.string().max(600), en: z.string().max(600) });
/**
 * One cell: a score (a number, a level, or K12's correct/assigned), work handed in with no score yet, work missing, a
 * student not counted (paused or extended), or nothing asked of the student in that column. `proposed`: Vinh's own
 * proposal (notebook "Đầy đủ"), for the GV to confirm; `corrected`: changed by `stats.correct`.
 */
export const zCell = z.object({
  state: z.enum(["score", "handed", "missing", "excused", "none"]),
  value: z.number().min(0).max(1000).optional(),
  level: z.string().min(1).max(60).optional(),
  correct: z.number().int().min(0).max(1000).optional(),
  assigned: z.number().int().min(1).max(1000).optional(),
  proposed: z.boolean().optional(),
  corrected: z.boolean().optional(),
});
export type Cell = z.infer<typeof zCell>;

/** What `stats.post` carries: the whole table of one round, so what the GV approves is exactly what is posted. */
export const statsArgs = z.object({
  classId: zClassId,
  isoWeek: z.string().regex(/^\d{4}-W\d{2}$/u),
  /** The round: "1" for the first draft, one more for each correction. */
  nonce: z.string().min(1).max(10),
  /** The class's GV when the table was made: the person who approves it. */
  gvId: z.string().min(1).optional(),
  columns: z.array(zStatKind).min(1).max(5),
  rows: z.array(z.object({ studentId: z.string().min(1), name: z.string().min(1).max(200), cells: z.array(zCell).max(5) })).min(1).max(80),
  /** Lines only the GV sees (unread screenshots, proposals). */
  notes: z.array(zBi).max(60).default([]),
  /** What the corrections changed, for the corrected round's approval text. */
  changes: z.array(zBi).max(10).default([]),
});
export type StatsArgs = z.infer<typeof statsArgs>;
export type Row = StatsArgs["rows"][number];

const isStatKind = (k: string): k is StatKind => (STAT_KINDS as readonly string[]).includes(k);
/** The end of the week's Saturday (Sunday 00:00): work due before it is asked of every student by the week's close. */
const endOfSaturday = (week: string): number => atTime(addDays(mondayOfIsoWeek(week), 6), "00:00").getTime();

/**
 * The THỐNG KÊ table of a class's week from the data: one row per active student, one column per kind of homework the
 * week has (an assignment or a score of it), first `STAT_KINDS` order. A cell is the student's score of that kind (a
 * person's beats the bot's; with several, the last); else "handed" when work of that kind was received for the week; else
 * "missing" when an assignment of that kind was due by Saturday ("excused" while paused or extended past Saturday); else
 * "none". Undefined when there is nothing to report (no column or no student).
 */
export function tableOf(ctx: Ctx, classId: string, week: string): { columns: StatKind[]; rows: Row[]; notes: Bi[] } | undefined {
  const set = ctx.settings.get<WeeklyStatsSettings>(classId);
  const assignments = ctx.pack.weeks.assignments(classId, week).filter((a) => isStatKind(a.kind));
  const scores = ctx.pack.scores.forWeek(classId, week).filter((s) => isStatKind(s.kind));
  const columns = STAT_KINDS.filter((k) => set.kinds[k] && (assignments.some((a) => a.kind === k) || scores.some((s) => s.kind === k)));
  const students = ctx.pack.students.list(classId);
  if (columns.length === 0 || students.length === 0) return undefined;
  const subs = [week, nextIsoWeek(week)].flatMap((w) => ctx.pack.submissions.forWeek(classId, w)).filter((s) => s.forWeek === week);
  const kindOf = new Map(assignments.map((a) => [a.id, a.kind]));
  const end = endOfSaturday(week);
  const rows: Row[] = students.map((st) => {
    const paused = ctx.pack.families.pausedUntil(st.id) !== undefined;
    const cells = columns.map((k): Cell => {
      const mine = scores.filter((s) => s.studentId === st.id && s.kind === k);
      const person = mine.filter((s) => s.source !== "bot" && s.source !== "screenshot");
      const s = (person.length > 0 ? person : mine).at(-1);
      if (s && (s.value !== undefined || s.level !== undefined)) {
        return {
          state: "score",
          ...(s.value !== undefined ? { value: s.value } : {}),
          ...(s.level !== undefined ? { level: s.level } : {}),
          ...(s.correct !== undefined ? { correct: s.correct } : {}),
          ...(s.assigned !== undefined && s.assigned > 0 ? { assigned: s.assigned } : {}),
          ...(s.source === "bot" && k === "notebook" ? { proposed: true } : {}),
        };
      }
      if (subs.some((x) => x.studentId === st.id && x.assignmentId !== undefined && kindOf.get(x.assignmentId) === k)) return { state: "handed" };
      const due = assignments.filter((a) => a.kind === k && a.dueAt.getTime() < end);
      if (due.length === 0) return { state: "none" };
      const extended = due.every((a) => (ctx.pack.submissions.extensionOf(st.id, a.id)?.dueAt.getTime() ?? 0) >= end);
      return paused || extended ? { state: "excused" } : { state: "missing" };
    });
    return { studentId: st.id, name: st.name, cells };
  });
  const notes: Bi[] = [];
  for (const u of ctx.pack.unreadScreenshots(classId, week)) {
    const name = students.find((s) => s.id === u.studentId)?.name ?? "";
    const kind = KIND_NAMES[u.kind];
    notes.push({
      vi: `Ảnh kết quả ${kind.vi} của ${name} (nhận ${ddmmOf(vnDay(u.receivedAt))}) {{me}} chưa đọc được điểm, {{you}} xem giúp và sửa nếu cần.`,
      en: `I could not read ${name}'s ${kind.en} result screenshot (received ${ddmmOf(vnDay(u.receivedAt))}); please check it and correct the table if needed.`,
    });
  }
  if (rows.some((r) => r.cells.some((c) => c.proposed === true))) {
    notes.push({
      vi: "Vở ghi có dấu * là {{me}} đề xuất “Đầy đủ” vì đã nhận ảnh vở; {{you}} sửa nếu cần (nhận xét đặc biệt như Rất tốt, Cẩu thả, Ghi chép sơ sài).",
      en: "Notebook marks with * are my proposal (“Đầy đủ”, complete) because the notebook photos arrived; correct them if needed (special remarks such as Rất tốt, Cẩu thả, Ghi chép sơ sài).",
    });
  }
  return { columns, rows, notes };
}

// --- rendering ------------------------------------------------------------------------------------------------------------

const num = (v: number): string => String(Math.round(v * 100) / 100);

/** A cell as the table reads it. `forGv`: Vinh's proposals are marked with *. Empty for "none". */
export function cellText(kind: StatKind, c: Cell, lang: "vi" | "en", forGv = false): string {
  const star = forGv && c.proposed === true ? "*" : "";
  if (c.state === "none") return "";
  if (c.state === "excused") return "–";
  if (c.state === "handed") return lang === "vi" ? "đã nộp, chưa có điểm" : "handed in, no score yet";
  if (c.state === "missing") return lang === "vi" ? "chưa nộp" : "not handed in";
  const level = c.level === undefined ? undefined : lang === "vi" ? c.level : levelEn(c.level);
  const counts = c.correct !== undefined && c.assigned !== undefined ? `${c.correct}/${c.assigned}` : undefined;
  if (kind === "k12") return [level, counts === undefined ? undefined : level === undefined ? counts : `(${counts})`].filter((x) => x !== undefined).join(" ") + star;
  if (c.value !== undefined) return num(c.value) + star;
  return (level ?? "") + star;
}

const isLevel = (c: Cell, folded: string): boolean => c.state === "score" && c.level !== undefined && foldVi(c.level).trim() === folded;

/** A K12 "Rất tốt": praised in the post and, by name, in the family's group (Điều 16.1). */
export const isK12Excellent = (c: Cell | undefined): boolean => c !== undefined && isLevel(c, "rat tot");

/** The students praised (K12 or notebook "Rất tốt"), with what for, in both languages. */
export function praiseOf(a: Pick<StatsArgs, "columns" | "rows">): { studentId: string; name: string; what: Bi }[] {
  const out: { studentId: string; name: string; what: Bi }[] = [];
  const k12 = a.columns.indexOf("k12");
  const book = a.columns.indexOf("notebook");
  for (const r of a.rows) {
    const vi: string[] = [];
    const en: string[] = [];
    const c = k12 >= 0 ? r.cells[k12] : undefined;
    if (c && isK12Excellent(c)) {
      const counts = c.correct !== undefined && c.assigned !== undefined ? ` ${c.correct}/${c.assigned}` : "";
      vi.push(`K12${counts}`);
      en.push(`K12${counts}`);
    }
    const n = book >= 0 ? r.cells[book] : undefined;
    if (n && isLevel(n, "rat tot")) {
      vi.push("vở ghi");
      en.push("notebook");
    }
    if (vi.length > 0) out.push({ studentId: r.studentId, name: r.name, what: { vi: vi.join(", "), en: en.join(", ") } });
  }
  return out;
}

/** The students reminded: missing work, K12 "Chưa đạt", a notebook remark other than Đầy đủ / Rất tốt. Never a paused student. */
export function remindOf(a: Pick<StatsArgs, "columns" | "rows">): { name: string; what: Bi }[] {
  const out: { name: string; what: Bi }[] = [];
  for (const r of a.rows) {
    const missing = a.columns.filter((k, i) => r.cells[i]?.state === "missing");
    const vi: string[] = [];
    const en: string[] = [];
    if (missing.length > 0) {
      vi.push(`chưa nộp ${missing.map((k) => KIND_NAMES[k].vi).join(", ")}`);
      en.push(`${missing.map((k) => KIND_NAMES[k].en).join(", ")} not handed in`);
    }
    a.columns.forEach((k, i) => {
      const c = r.cells[i];
      if (!c || c.state !== "score" || c.level === undefined) return;
      const f = foldVi(c.level).trim();
      if (k === "k12" && f === "chua dat") {
        vi.push("K12 Chưa đạt");
        en.push("K12 not yet passed");
      } else if (k === "notebook" && f !== "day du" && f !== "rat tot") {
        vi.push(`vở ghi: ${c.level}`);
        en.push(`notebook: ${c.level}`);
      }
    });
    if (vi.length > 0) out.push({ name: r.name, what: { vi: vi.join("; "), en: en.join("; ") } });
  }
  return out;
}

const lineOf = (a: Pick<StatsArgs, "columns">, r: Row, i: number, lang: "vi" | "en", forGv: boolean): string => {
  const parts = a.columns.flatMap((k, j) => {
    const c = r.cells[j];
    if (!c || c.state === "none") return [];
    return [`${KIND_NAMES[k][lang]} ${cellText(k, c, lang, forGv)}`];
  });
  return `${i + 1}. ${r.name}: ${parts.join(" · ") || "–"}`;
};

/** The post as the class group reads it (`forGv`: with Vinh's proposals marked), in both languages. */
export function renderPost(templates: Pick<TemplatesPort, "both">, a: StatsArgs, forGv = false): Bi {
  const monday = mondayOfIsoWeek(a.isoWeek);
  const praise = praiseOf(a);
  const remind = remindOf(a);
  const join = (list: { name: string; what: Bi }[], lang: "vi" | "en"): string => list.map((p) => `${p.name} (${p.what[lang]})`).join(", ");
  return templates.both("post", {
    classId: a.classId,
    from: ddmmOf(monday),
    to: ddmmOf(addDays(monday, 6)),
    table: { vi: a.rows.map((r, i) => lineOf(a, r, i, "vi", forGv)).join("\n"), en: a.rows.map((r, i) => lineOf(a, r, i, "en", forGv)).join("\n") },
    hasPraise: praise.length > 0,
    praise: { vi: join(praise, "vi"), en: join(praise, "en") },
    hasRemind: remind.length > 0,
    remind: { vi: join(remind, "vi"), en: join(remind, "en") },
  });
}

/** The students who get a praise message in their family's group: K12 "Rất tốt" (Điều 16.1). */
export function praisedStudents(a: StatsArgs): { studentId: string; name: string; cell: Cell }[] {
  const k = a.columns.indexOf("k12");
  if (k < 0) return [];
  return a.rows.flatMap((r) => {
    const c = r.cells[k];
    return c && isK12Excellent(c) ? [{ studentId: r.studentId, name: r.name, cell: c }] : [];
  });
}

/** What the GV approves: the post as it will read (proposals marked), what was corrected, the lines for the GV, how to correct. */
export function approvalText(templates: Pick<TemplatesPort, "both">, a: StatsArgs, set: WeeklyStatsSettings): Bi {
  const monday = mondayOfIsoWeek(a.isoWeek);
  const post = renderPost(templates, a, true);
  const notes = a.notes.map((n) => ({ vi: `- ${n.vi}`, en: `- ${n.en}` }));
  return templates.both("approval", {
    classId: a.classId,
    from: ddmmOf(monday),
    to: ddmmOf(addDays(monday, 6)),
    corrected: a.changes.length > 0,
    round: a.nonce,
    changes: { vi: a.changes.map((c) => c.vi).join("; "), en: a.changes.map((c) => c.en).join("; ") },
    praiseCount: set.praise ? praisedStudents(a).length : 0,
    post,
    hasNotes: notes.length > 0,
    notes: { vi: notes.map((n) => n.vi).join("\n"), en: notes.map((n) => n.en).join("\n") },
    deadline: set.deadline,
    monday: ddmmOf(statsDay(a.isoWeek)),
  });
}

/** What BQL is asked at 11:45 when the GV has not approved. */
export function bqlText(templates: Pick<TemplatesPort, "both">, a: StatsArgs, set: WeeklyStatsSettings): Bi {
  const monday = mondayOfIsoWeek(a.isoWeek);
  return templates.both("bql-decision", {
    classId: a.classId,
    from: ddmmOf(monday),
    to: ddmmOf(addDays(monday, 6)),
    praiseCount: set.praise ? praisedStudents(a).length : 0,
    post: renderPost(templates, a),
    deadline: set.deadline,
  });
}

// --- the sheet ------------------------------------------------------------------------------------------------------------

const SHEET_TAB = "THỐNG KÊ";

/** The week's number in the class: the week of its start date is week 1 (the ISO week number when the class has no start date). */
export function weekNumberOf(cls: Pick<ClassRecord, "startDate">, isoWeek: string): number {
  const monday = mondayOfIsoWeek(isoWeek);
  if (cls.startDate === undefined) return Number(isoWeek.slice(6));
  const first = addDays(cls.startDate, 1 - weekdayOf(cls.startDate));
  const days = Math.round((Date.parse(`${monday}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY);
  return Math.max(1, Math.floor(days / 7) + 1);
}

/** A cell as the sheet keeps it: scores as numbers (never text Sheets could read as a date), levels and states as words. */
function sheetCell(kind: StatKind, c: Cell | undefined): string | number {
  if (!c || c.state === "none") return "";
  if (c.state === "excused") return "–";
  if (c.state === "handed") return "Đã nộp";
  if (c.state === "missing") return "Chưa nộp";
  if (kind === "k12") return c.level ?? (c.correct !== undefined && c.assigned !== undefined ? `${c.correct}/${c.assigned}` : "");
  if (c.value !== undefined) return c.value;
  return c.level ?? "";
}

/** The THỐNG KÊ BÀI TẬP block of the week (TA-8): a header, the column names (all five, in the sheet's order), one row per student. */
export function statsBlock(cls: Pick<ClassRecord, "id" | "startDate">, a: StatsArgs): SheetBlock {
  const monday = mondayOfIsoWeek(a.isoWeek);
  return {
    tab: SHEET_TAB,
    header: `THỐNG KÊ BÀI TẬP TUẦN ${weekNumberOf(cls, a.isoWeek)} LỚP ${cls.id} (${ddmmOf(monday)}–${ddmmOf(addDays(monday, 6))})`,
    rows: [
      ["STT", "Họ tên", ...STAT_KINDS.map((k) => KIND_NAMES[k].vi)],
      ...a.rows.map((r, i) => [
        i + 1,
        r.name,
        ...STAT_KINDS.map((k) => {
          const j = a.columns.indexOf(k);
          return j < 0 ? "" : sheetCell(k, r.cells[j]);
        }),
      ]),
    ],
  };
}

// --- rounds ---------------------------------------------------------------------------------------------------------------

export type RoundStatus = "drafting" | "posted" | "skipped";
export type Round = { round: number; nonce: string; askId?: string; askCode?: string; askedAt?: Date; args: StatsArgs; status: RoundStatus; approvedBy?: string; postedAt?: Date };

type RoundRow = { round: number; nonce: string; ask_id: string | null; ask_code: string | null; asked_at: string | null; args_json: string; status: string; approved_by: string | null; posted_at: string | null };

function toRound(r: RoundRow): Round {
  return {
    round: r.round,
    nonce: r.nonce,
    ...(r.ask_id === null ? {} : { askId: r.ask_id }),
    ...(r.ask_code === null ? {} : { askCode: r.ask_code }),
    ...(r.asked_at === null ? {} : { askedAt: new Date(r.asked_at) }),
    args: statsArgs.parse(JSON.parse(r.args_json)),
    status: r.status as RoundStatus,
    ...(r.approved_by === null ? {} : { approvedBy: r.approved_by }),
    ...(r.posted_at === null ? {} : { postedAt: new Date(r.posted_at) }),
  };
}

export function roundOf(ctx: Pick<Ctx, "db">, classId: string, week: string): Round | undefined {
  const r = ctx.db.prepare("SELECT * FROM f_weekly_stats_rounds WHERE class_id = ? AND iso_week = ?").get(classId, week) as RoundRow | undefined;
  return r ? toRound(r) : undefined;
}

/** Records the approval the round is waiting for, and the first time the GV was really asked about the class's week. */
export function markAsked(ctx: Pick<Ctx, "db">, classId: string, week: string, nonce: string, ask: { askId?: string; askCode?: string }, at: Date): void {
  if (ask.askId === undefined) return;
  ctx.db
    .prepare("UPDATE f_weekly_stats_rounds SET ask_id = ?, ask_code = ?, asked_at = COALESCE(asked_at, ?) WHERE class_id = ? AND iso_week = ? AND nonce = ?")
    .run(ask.askId, ask.askCode ?? null, at.toISOString(), classId, week, nonce);
}

/** A staff member of the class posted the week's stats in the main group themselves: who, else undefined. */
export function byPersonOf(ctx: Pick<Ctx, "db">, classId: string, week: string): string | undefined {
  const r = ctx.db.prepare('SELECT "by" FROM f_weekly_stats_by_person WHERE class_id = ? AND iso_week = ?').get(classId, week) as { by: string } | undefined;
  return r?.by;
}

/** Records that a person posted the stats: the draft step never runs, and a round waiting for approval posts nothing. */
export function markByPerson(ctx: Ctx, classId: string, week: string, by: string, at: Date): void {
  ledgerOf(ctx).markByPerson(draftKey(classId, week), by, at);
  ctx.db.prepare('INSERT INTO f_weekly_stats_by_person (class_id, iso_week, "by", at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING').run(classId, week, by, at.toISOString());
}

// --- the post -------------------------------------------------------------------------------------------------------------

/** A praise message in each K12 "Rất tốt" student's confirmed family group (setting `praise`). */
function sendPraise(ctx: Ctx, a: StatsArgs): void {
  if (!ctx.settings.get<WeeklyStatsSettings>(a.classId).praise) return;
  const monday = mondayOfIsoWeek(a.isoWeek);
  for (const p of praisedStudents(a)) {
    const family = ctx.pack.families.familyOf(p.studentId);
    if (!family) continue;
    const counts = p.cell.correct !== undefined && p.cell.assigned !== undefined;
    const b = ctx.templates.both("praise", {
      name: givenName(p.name),
      from: ddmmOf(monday),
      to: ddmmOf(addDays(monday, 6)),
      counts,
      correct: p.cell.correct ?? 0,
      assigned: p.cell.assigned ?? 0,
    });
    ctx.send({ threadId: family.threadId, threadKind: "group", ...biText(b) }, { priority: 2, idempotencyKey: `${FEATURE_ID}:praise:${a.classId}:${a.isoWeek}:${p.studentId}` });
  }
}

/**
 * The outbox confirmed a part of a round's table was sent (`send.done`). Once every part of it is sent, and only once per
 * round, the families get their praise and `stats.posted` records the week as posted: families are told only what the class
 * really saw. A table dropped by `send.late` (quiet hours, "dừng gửi", an outage past 12:00) is never sent, so nothing
 * follows it. Returns true when this call did it.
 */
export function onPostSent(ctx: Ctx, outboxId: string): boolean {
  const row = ctx.db.prepare("SELECT feature, part_group AS grp, state FROM outbox WHERE id = ?").get(outboxId) as { feature: string; grp: string | null; state: string } | undefined;
  if (row?.feature !== FEATURE_ID || row.grp === null || !row.grp.startsWith(POST_KEY_PREFIX)) return false;
  const pending = ctx.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE part_group = ? AND feature = ? AND state NOT IN ('sent', 'sent_unrecorded', 'draft')").get(row.grp, FEATURE_ID) as { n: number };
  if (pending.n > 0) return false;
  const [classId, week] = row.grp.slice(POST_KEY_PREFIX.length).split(":") as [string, string];
  const round = roundOf(ctx, classId, week);
  if (round?.status !== "posted") return false;
  const now = ctx.clock.now();
  // Marked first: a failure later never praises twice (loss over a duplicate).
  const changed = ctx.db.prepare("UPDATE f_weekly_stats_rounds SET sent_at = ? WHERE class_id = ? AND iso_week = ? AND status = 'posted' AND sent_at IS NULL").run(now.toISOString(), classId, week).changes;
  if (changed === 0) return false;
  sendPraise(ctx, round.args);
  ctx.pack.emit("stats.posted", { classId, isoWeek: week, by: round.approvedBy ?? "bql", at: now });
  return true;
}

/**
 * Posts an approved round (its row already claimed as `posted`): the table in the main group (due before the deadline,
 * dropped by `send.late` when still queued after it), the corrected cells kept as the GV's scores, and the THỐNG KÊ block.
 * The praise in the families' groups and `stats.posted` wait for the outbox to confirm the table went out (`onPostSent`);
 * in shadow the praise is drafted at once with the table. False (nothing sent) when the class has no single main group.
 */
export async function postRound(ctx: Ctx, a: StatsArgs, by: string, deadline: Date, mode: Mode): Promise<{ ok: true } | { ok: false; reason: Bi }> {
  const main = ctx.pack.classes.mainGroupOf(a.classId);
  if (!main.ok) return { ok: false, reason: main.reason };
  const shadow = mode === "shadow";
  ctx.send({ threadId: main.groupId, threadKind: "group", ...biText(renderPost(ctx.templates, a)) }, { priority: 0, idempotencyKey: postSendKey(a.classId, a.isoWeek), deadline, cleared: "monday-table" });
  if (shadow) sendPraise(ctx, a);
  if (!shadow) {
    a.columns.forEach((k, j) => {
      for (const r of a.rows) {
        const c = r.cells[j];
        if (!c || c.corrected !== true || c.state !== "score") continue;
        ctx.pack.scores.record({
          classId: a.classId,
          isoWeek: a.isoWeek,
          studentId: r.studentId,
          kind: k,
          ...(c.value !== undefined ? { value: c.value } : {}),
          ...(c.level !== undefined ? { level: c.level } : {}),
          ...(c.correct !== undefined ? { correct: c.correct } : {}),
          ...(c.assigned !== undefined ? { assigned: c.assigned } : {}),
          source: "gv",
          reviewedBy: by,
        });
      }
    });
  }
  const cls = ctx.pack.classes.get(a.classId);
  if (cls) {
    try {
      const out = await ctx.pack.sheets.writeBlock(a.classId, statsBlock(cls, a), { feature: FEATURE_ID, mode });
      if (out.state === "skipped") ctx.log.warn({ classId: a.classId, week: a.isoWeek, reason: out.reasonEn }, "the THỐNG KÊ block was not written");
    } catch (err) {
      ctx.log.warn({ classId: a.classId, week: a.isoWeek, err: msgOf(err) }, "the THỐNG KÊ block was not written");
    }
  }
  return { ok: true };
}

/** The given name of a full Vietnamese name: the last word ("Lê An" → "An"). */
export const givenName = (full: string): string => full.trim().split(/\s+/u).at(-1) ?? full;

// --- the tick -------------------------------------------------------------------------------------------------------------

type Outcome = Awaited<ReturnType<Ctx["pack"]["run"]>>;
const started = (out: Outcome): boolean => out.status === "awaiting_confirmation" || out.status === "done" || out.status === "duplicate";

function alertNotPosted(ctx: Ctx, classId: string, week: string, why: Bi): void {
  const monday = ddmmOf(mondayOfIsoWeek(week));
  ctx.pack.alert({
    level: "warn",
    key: `stats-not-posted:${classId}:${week}`,
    titleVi: `Thống kê bài tập tuần ${monday} của lớp ${classId} chưa được đăng`,
    detailVi: `${why.vi} Nhờ trợ giảng hoặc ban quản lý đăng thống kê lên nhóm chính của lớp ${classId} bằng tay nếu cần.`,
    titleEn: `The homework stats for the week of ${monday} of class ${classId} were not posted`,
    detailEn: `${why.en} Ask the TA or the management to post the stats in the main group of class ${classId} by hand if needed.`,
  });
}

/** Sunday `weekClosesAt`: the class's week closes (`week.closed`); work received from then on counts in a later week. */
function closeStep(ctx: Ctx, cls: ClassRecord, set: WeeklyStatsSettings, now: Date): void {
  const ledger = ledgerOf(ctx);
  for (const week of new Set([isoWeekVn(now), statsWeekAt(now)])) {
    const dueAt = closesAt(set, week);
    const until = atLeast(statsTimes(set, week).draftAt, dueAt);
    if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime() + SKIP_LOOKBACK_MS) continue;
    const row = ctx.pack.weeks.get(cls.id, week);
    if (!row) continue;
    const key = closeKey(cls.id, week);
    if (ledger.claim(key, { dueAt, until, now }) !== "run") continue;
    try {
      if (row.status === "posted") ctx.pack.weeks.upsert(cls.id, week, { status: "closed" }, FEATURE_ID);
      ctx.pack.emit("week.closed", { classId: cls.id, isoWeek: week, at: now });
      ledger.finish(key, "done");
    } catch (err) {
      ledger.finish(key, "failed", msgOf(err));
      throw err;
    }
  }
}

/** Monday 08:00: the table is drafted from the data and the GV is asked (in shadow: everything is a draft). */
async function draftStep(ctx: Ctx, cls: ClassRecord, week: string, set: WeeklyStatsSettings, now: Date, mode: Mode): Promise<void> {
  const t = statsTimes(set, week);
  const table = tableOf(ctx, cls.id, week);
  if (!table) return;
  const ledger = ledgerOf(ctx);
  const key = draftKey(cls.id, week);
  if (ledger.claim(key, { dueAt: t.draftAt, until: t.deadline, now }) !== "run") return;
  try {
    const main = ctx.pack.classes.mainGroupOf(cls.id);
    if (!main.ok) {
      ledger.finish(key, "failed", main.reason.en);
      if (mode !== "shadow") alertNotPosted(ctx, cls.id, week, main.reason);
      return;
    }
    const gvId = ctx.pack.people.gvOf(cls.id);
    const args: StatsArgs = { classId: cls.id, isoWeek: week, nonce: "1", ...(gvId !== undefined ? { gvId } : {}), columns: table.columns, rows: table.rows, notes: table.notes, changes: [] };
    ctx.db
      .prepare("INSERT INTO f_weekly_stats_rounds (class_id, iso_week, round, nonce, args_json, at) VALUES (?, ?, 1, '1', ?, ?) ON CONFLICT DO NOTHING")
      .run(cls.id, week, JSON.stringify(args), now.toISOString());
    const out = await ctx.pack.run({ action: POST_ACTION, args, requester: { kind: "scheduler" }, reason: `weekly stats ${cls.id} ${week}` });
    if (out.status === "awaiting_confirmation") markAsked(ctx, cls.id, week, "1", { ...(out.askId !== undefined ? { askId: out.askId } : {}), ...(out.askCode !== undefined ? { askCode: out.askCode } : {}) }, now);
    if (started(out)) ledger.finish(key, "done", out.status);
    else {
      ledger.finish(key, "failed", out.messageEn ?? out.status);
      ctx.log.warn({ key, status: out.status, message: out.messageEn }, "weekly stats: the approval did not start");
    }
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** A round drafted while the feature was in shadow, now that it is live and before BQL's turn: the GV is asked for real. */
async function lateAskStep(ctx: Ctx, cls: ClassRecord, week: string, set: WeeklyStatsSettings, now: Date): Promise<void> {
  const t = statsTimes(set, week);
  const round = roundOf(ctx, cls.id, week);
  if (!round || round.askedAt !== undefined || round.status !== "drafting" || byPersonOf(ctx, cls.id, week) !== undefined) return;
  const ledger = ledgerOf(ctx);
  const key = lateAskKey(cls.id, week);
  if (ledger.claim(key, { dueAt: t.draftAt, until: atLeast(t.bqlAt, t.draftAt), now }) !== "run") return;
  try {
    const out = await ctx.pack.run({ action: POST_ACTION, args: round.args, requester: { kind: "scheduler" }, reason: `weekly stats ${cls.id} ${week}: drafted in shadow, asked for real` });
    if (out.status === "awaiting_confirmation") markAsked(ctx, cls.id, week, round.nonce, { ...(out.askId !== undefined ? { askId: out.askId } : {}), ...(out.askCode !== undefined ? { askCode: out.askCode } : {}) }, now);
    ledger.finish(key, started(out) ? "done" : "failed", out.status);
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** 11:00: the GV is reminded, with the approval's code, when the draft still waits. */
function reminderStep(ctx: Ctx, cls: ClassRecord, week: string, set: WeeklyStatsSettings, now: Date): void {
  const t = statsTimes(set, week);
  if (now.getTime() >= t.deadline.getTime()) return;
  const ledger = ledgerOf(ctx);
  const key = reminderKey(cls.id, week);
  if (ledger.claim(key, { dueAt: t.reminderAt, until: atLeast(t.deadline, t.reminderAt), now }) !== "run") return;
  const round = roundOf(ctx, cls.id, week);
  const gv = round?.args.gvId;
  if (!round || round.status !== "drafting" || round.askedAt === undefined || round.askedAt.getTime() >= t.reminderAt.getTime() || gv === undefined || byPersonOf(ctx, cls.id, week) !== undefined) {
    ledger.finish(key, "done", "no reminder needed: posted, done by a person, never asked or no GV");
    return;
  }
  try {
    const monday = mondayOfIsoWeek(week);
    const b = ctx.templates.both("reminder", { classId: cls.id, from: ddmmOf(monday), to: ddmmOf(addDays(monday, 6)), code: round.askCode ?? "#A", bqlAt: set.bqlAt, deadline: set.deadline });
    ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 1, deadline: t.deadline });
    ledger.finish(key, "done");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** 11:45: BQL decides whether the current round is posted as it is (no answer: nothing is posted). */
async function bqlStep(ctx: Ctx, cls: ClassRecord, week: string, set: WeeklyStatsSettings, now: Date): Promise<void> {
  const t = statsTimes(set, week);
  if (now.getTime() >= t.deadline.getTime()) return;
  const ledger = ledgerOf(ctx);
  const key = bqlKey(cls.id, week);
  if (ledger.claim(key, { dueAt: t.bqlAt, until: atLeast(t.deadline, t.bqlAt), now }) !== "run") return;
  const round = roundOf(ctx, cls.id, week);
  // A class with no GV on record: the management was the approver from the start, so it is not asked twice.
  if (!round || round.status !== "drafting" || round.askedAt === undefined || round.askedAt.getTime() >= t.bqlAt.getTime() || round.args.gvId === undefined || byPersonOf(ctx, cls.id, week) !== undefined) {
    ledger.finish(key, "done", "no decision needed: posted, done by a person, never asked, or the management already approves");
    return;
  }
  try {
    const out = await ctx.pack.run({ action: BQL_ACTION, args: { stats: round.args }, requester: { kind: "scheduler" }, reason: `weekly stats ${cls.id} ${week}: the GV did not approve` });
    if (started(out)) ledger.finish(key, "done", out.status);
    else {
      ledger.finish(key, "failed", out.messageEn ?? out.status);
      ctx.log.warn({ key, status: out.status, message: out.messageEn }, "weekly stats: BQL was not asked");
    }
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** 12:00: stats still not posted are skipped for good, BQL is told and, when the GV was asked in time, a fact is recorded. */
function deadlineStep(ctx: Ctx, cls: ClassRecord, week: string, set: WeeklyStatsSettings, now: Date): void {
  const t = statsTimes(set, week);
  const ledger = ledgerOf(ctx);
  const key = deadlineKey(cls.id, week);
  if (ledger.claim(key, { dueAt: t.deadline, until: new Date(t.deadline.getTime() + 12 * HOUR), now }) !== "run") return;
  const round = roundOf(ctx, cls.id, week);
  if (!round || round.status !== "drafting" || byPersonOf(ctx, cls.id, week) !== undefined) {
    ledger.finish(key, "done", round?.status === "posted" ? "posted" : "nothing waiting");
    return;
  }
  ctx.db.prepare("UPDATE f_weekly_stats_rounds SET status = 'skipped' WHERE class_id = ? AND iso_week = ? AND status = 'drafting'").run(cls.id, week);
  const gv = round.args.gvId;
  // A GV first asked after the reminder (the feature was switched on late) had no fair chance: no fact.
  const askedInTime = round.askedAt !== undefined && round.askedAt.getTime() <= t.reminderAt.getTime();
  if (round.askedAt === undefined) {
    alertNotPosted(ctx, cls.id, week, {
      vi: "Thống kê tuần này được soạn khi tính năng còn ở chế độ thử, nên giáo viên chưa được hỏi duyệt và không có lỗi gì.",
      en: "This week's stats were drafted while the feature was in trial mode, so the GV was never asked to approve them and is not at fault.",
    });
  } else {
    alertNotPosted(ctx, cls.id, week, { vi: "Giáo viên chưa duyệt và ban quản lý chưa quyết định trước 12:00, nên Linglot không đăng.", en: "The GV did not approve them and the management did not decide before 12:00, so Linglot did not post them." });
    if (gv !== undefined && askedInTime) {
      const monday = ddmmOf(mondayOfIsoWeek(week));
      ctx.pack.lapses.observe({
        personId: gv,
        classId: cls.id,
        rule: STATS_RULE,
        subjectKey: `stats:${cls.id}:${week}`,
        evidence: `Thống kê bài tập tuần ${monday} không được duyệt và đăng trước ${set.deadline} thứ 2 / The homework stats for the week of ${monday} were not approved and posted by Monday ${set.deadline}`,
        coveredByBot: false,
        shadow: false,
      });
    }
  }
  ledger.finish(key, "done", round.askedAt === undefined ? "drafted in shadow, never asked" : "not approved");
}

/**
 * Once a minute, for each active class: the Sunday close of this week, then the Monday steps of last week's stats (the
 * draft, a late ask, the 11:00 reminder, BQL's decision and the 12:00 check). The step ledger runs each once and skips one
 * whose window closed, so a short catch-up is enough.
 */
export async function tick(ctx: Ctx): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  const week = statsWeekAt(now);
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    const set = ctx.settings.get<WeeklyStatsSettings>(cls.id);
    const t = statsTimes(set, week);
    const steps: [string, () => unknown][] = [["close", () => closeStep(ctx, cls, set, now)]];
    if (now.getTime() >= t.draftAt.getTime() && now.getTime() < t.deadline.getTime() + SKIP_LOOKBACK_MS) {
      steps.push(["draft", () => draftStep(ctx, cls, week, set, now, mode)]);
      if (mode !== "shadow") {
        steps.push(
          ["late-ask", () => lateAskStep(ctx, cls, week, set, now)],
          ["reminder", () => reminderStep(ctx, cls, week, set, now)],
          ["bql", () => bqlStep(ctx, cls, week, set, now)],
          ["deadline", () => deadlineStep(ctx, cls, week, set, now)],
        );
      }
    }
    for (const [name, run] of steps) {
      try {
        await run();
      } catch (err) {
        ctx.log.error({ classId: cls.id, week, step: name, err: msgOf(err) }, "weekly-stats step failed");
      }
    }
  }
}

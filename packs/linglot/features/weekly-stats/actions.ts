import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, biText, foldVi, type ActionCtx, type ActionResult, type ActionView, type AnyActionDef, type Bi, defineAction } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { addDays } from "../../src/domain/calendar.js";
import { k12Level } from "../../src/domain/scores.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { DEFAULT_THRESHOLDS, matchStudent } from "../../src/matching.js";
import {
  approvalText,
  BQL_ACTION,
  bqlText,
  byPersonOf,
  cellText,
  ddmmOf,
  FEATURE_ID,
  givenName,
  hhmm,
  KIND_NAMES,
  markAsked,
  MAX_ROUNDS,
  POST_ACTION,
  postRound,
  roundOf,
  statsArgs,
  statsTimes,
  statsWeekAt,
  zStatKind,
  type Cell,
  type Ctx,
  type StatKind,
  type StatsArgs,
} from "./engine.js";
import type { WeeklyStatsSettings } from "./settings.js";

const nonce = z.string().min(1).default(() => randomUUID());
const TRIAL: Bi = { vi: "(Chế độ thử: chưa sửa và chưa gửi gì.) ", en: "(Trial mode: nothing was changed or sent.) " };

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("weekly-stats actions need their feature context");
  return ctx;
}

const viewSettings = (view: ActionView, classId: string): WeeklyStatsSettings => view.settings.effective<WeeklyStatsSettings>(FEATURE_ID, classId);
const weekSpan = (week: string): string => `${ddmmOf(mondayOfIsoWeek(week))}–${ddmmOf(addDays(mondayOfIsoWeek(week), 6))}`;

const TOO_LATE: Bi = {
  vi: "Đã quá hạn đăng thống kê bài tập (12:00 thứ 2) nên {{me}} không đăng nữa. Nhờ trợ giảng hoặc ban quản lý đăng bằng tay nếu cần.",
  en: "The deadline for the homework stats (Monday 12:00) has passed, so I am not posting them. Ask the TA or the management to post them by hand if needed.",
};
const BY_PERSON: Bi = {
  vi: "Một người trong ban của lớp đã tự đăng thống kê trong nhóm chính nên {{me}} không đăng nữa.",
  en: "A staff member of the class already posted the stats in the main group, so I am not posting them.",
};
const SUPERSEDED: Bi = {
  vi: "Bản thống kê này đã được thay bằng bản sửa mới hơn nên lời duyệt này không có tác dụng. {{You}} duyệt bản mới nhất (ghi mã #A… của bản đó).",
  en: "These stats were replaced by a newer corrected version, so this approval has no effect. Please approve the latest version (write its #A… code).",
};
const KEPT: Bi = { vi: "Thống kê tuần này đã được đăng hoặc đã đóng, nên {{me}} không thay đổi gì.", en: "This week's stats were already posted or closed, so I changed nothing." };
const DONE: Bi = { vi: "Đã duyệt: {{me}} đã đăng thống kê bài tập vào nhóm chính của lớp.", en: "Approved: I posted the homework stats in the class's main group." };
const DRAFTED: Bi = { vi: "(Chế độ thử) Thống kê, lời khen và bảng tính chỉ được lưu nháp.", en: "(Trial mode) The stats, the praise and the sheet were only kept as drafts." };

type Claim = { ok: true } | { ok: false; why: Bi };

/** Marks the round `posted` if it is still the one waiting with this nonce; why not otherwise. */
function claim(ctx: Ctx, a: StatsArgs, by: string): Claim {
  const round = roundOf(ctx, a.classId, a.isoWeek);
  if (!round) return { ok: false, why: KEPT };
  if (round.nonce !== a.nonce) return { ok: false, why: SUPERSEDED };
  const now = ctx.clock.now().toISOString();
  const changed = ctx.db
    .prepare("UPDATE f_weekly_stats_rounds SET status = 'posted', approved_by = ?, posted_at = ? WHERE class_id = ? AND iso_week = ? AND nonce = ? AND status = 'drafting'")
    .run(by, now, a.classId, a.isoWeek, a.nonce).changes;
  return changed > 0 ? { ok: true } : { ok: false, why: KEPT };
}

/** Undoes a claim whose post could not go out (no single main group): the round waits again, and 12:00 reports it. */
const unclaim = (ctx: Ctx, a: StatsArgs): void => {
  ctx.db.prepare("UPDATE f_weekly_stats_rounds SET status = 'drafting', approved_by = NULL, posted_at = NULL WHERE class_id = ? AND iso_week = ? AND nonce = ? AND status = 'posted'").run(a.classId, a.isoWeek, a.nonce);
};

/** Posts the round after a person's approval (`by`), unless it is too late, a person posted first, or it was replaced or posted. */
async function approvedPost(ctx: Ctx, actx: ActionCtx, a: StatsArgs, by: string): Promise<Bi> {
  const set = ctx.settings.get<WeeklyStatsSettings>(a.classId);
  const { deadline } = statsTimes(set, a.isoWeek);
  if (ctx.clock.now().getTime() >= deadline.getTime()) return TOO_LATE;
  if (byPersonOf(ctx, a.classId, a.isoWeek) !== undefined) return BY_PERSON;
  const c = claim(ctx, a, by);
  if (!c.ok) return c.why;
  const out = await postRound(ctx, a, by, deadline, actx.mode);
  if (!out.ok) {
    unclaim(ctx, a);
    return out.reason;
  }
  return DONE;
}

// --- stats.post (started by the tick and by corrections) -------------------------------------------------------------------

/**
 * `stats.post`: the Monday stats of one round. In shadow everything is a draft (the post, the praise, the sheet block). After
 * the GV's approval (BQL's when the class has no GV) the round is posted, unless 12:00 has passed ("ok" at 12:00:30 posts
 * nothing), a staff member posted the stats first, or a correction replaced this round (its approval counts for nothing).
 * The outcome goes to the approver by direct message: nobody reads an approval's reply.
 */
async function postRun(actx: ActionCtx, a: StatsArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  if (actx.mode === "shadow") {
    const { deadline } = statsTimes(ctx.settings.get<WeeklyStatsSettings>(a.classId), a.isoWeek);
    const out = await postRound(ctx, a, "shadow", deadline, "shadow");
    return biMessage(out.ok ? DRAFTED : out.reason);
  }
  const by = actx.approvedBy ?? a.gvId ?? "bql";
  const b = await approvedPost(ctx, actx, a, by);
  if (actx.approvedBy !== undefined) {
    ctx.send({ threadId: actx.approvedBy, threadKind: "user", ...biText(b) }, { priority: 1, idempotencyKey: `${FEATURE_ID}:approved:${a.classId}:${a.isoWeek}:${a.nonce}:${actx.approvedBy}` });
  }
  return biMessage(b);
}

export const postAction = defineAction({
  id: POST_ACTION,
  feature: FEATURE_ID,
  args: statsArgs,
  permission: ["scheduler"],
  internal: true,
  scope: (a) => a.classId,
  // The GV by direct message; a class with no GV on record is decided by the management in the control room.
  approver: (a) => (a.gvId !== undefined ? { zaloIds: [a.gvId] } : { role: "bql" }),
  idempotencyKey: (a) => `${a.classId}:${a.isoWeek}:${a.nonce}`,
  describeVi: (a, view) => approvalText(view.templates, a, viewSettings(view, a.classId)).vi,
  describeEn: (a, view) => approvalText(view.templates, a, viewSettings(view, a.classId)).en,
  run: postRun,
});

// --- stats.postByBql (11:45) ------------------------------------------------------------------------------------------------

const bqlArgs = z.object({ stats: statsArgs });
type BqlArgs = z.infer<typeof bqlArgs>;

const BQL_DONE: Bi = { vi: "Đã duyệt: {{me}} đã đăng thống kê bài tập vào nhóm chính của lớp.", en: "Approved: I posted the homework stats in the class's main group." };
const BQL_CHANGED: Bi = {
  vi: "Giáo viên đã sửa thống kê sau khi {{me}} hỏi, nên lời duyệt này không dùng cho bản mới. {{Me}} gửi bản mới để ban quản lý duyệt lại.",
  en: "The GV corrected the stats after I asked, so this approval does not cover the new version. I am sending the new version for the management to approve again.",
};

/**
 * `stats.postByBql`: BQL's decision at 11:45 when the GV has not approved. BQL's approval posts the round BQL was shown, at
 * once; a round corrected since is asked about again; nothing happens after 12:00 or when the GV approved meanwhile.
 */
export const postByBqlAction = defineAction({
  id: BQL_ACTION,
  feature: FEATURE_ID,
  args: bqlArgs,
  permission: ["scheduler"],
  internal: true,
  idempotencyKey: (a) => `${a.stats.classId}:${a.stats.isoWeek}:${a.stats.nonce}`,
  requiresApproval: { role: "bql" },
  describeVi: (a, view) => bqlText(view.templates, a.stats, viewSettings(view, a.stats.classId)).vi,
  describeEn: (a, view) => bqlText(view.templates, a.stats, viewSettings(view, a.stats.classId)).en,
  run: async (actx, a: BqlArgs) => {
    const ctx = needCtx(actx);
    if (actx.mode === "shadow") return biMessage(KEPT);
    const s = a.stats;
    const round = roundOf(ctx, s.classId, s.isoWeek);
    const { deadline } = statsTimes(ctx.settings.get<WeeklyStatsSettings>(s.classId), s.isoWeek);
    if (round?.status === "drafting" && round.nonce !== s.nonce && ctx.clock.now().getTime() < deadline.getTime()) {
      await ctx.pack.run({ action: BQL_ACTION, args: { stats: round.args }, requester: { kind: "scheduler" }, reason: `weekly stats ${s.classId} ${s.isoWeek}: corrected after BQL was asked` });
      return biMessage(BQL_CHANGED);
    }
    const b = await approvedPost(ctx, actx, s, actx.approvedBy ?? "bql");
    return biMessage(b === DONE ? BQL_DONE : b);
  },
});

// --- stats.correct --------------------------------------------------------------------------------------------------------

const correctArgs = z.object({
  classId: zClassId,
  /** The student's name, word for word. */
  student: z.string().min(1).max(100),
  kind: zStatKind,
  /** The new value, word for word: a score ("9.5"), a level ("Hoàn thành"), K12 as "18/20", a notebook remark, or "chưa nộp". */
  value: z.string().min(1).max(60),
  nonce,
});
type CorrectArgs = z.infer<typeof correctArgs>;

const LEVELS: Record<string, string> = {
  "rat tot": "Rất tốt",
  excellent: "Rất tốt",
  "hoan thanh": "Hoàn thành",
  complete: "Hoàn thành",
  dat: "Đạt",
  pass: "Đạt",
  "chua dat": "Chưa đạt",
  "not yet passed": "Chưa đạt",
};
const NOTEBOOK: Record<string, string> = { "day du": "Đầy đủ", complete: "Đầy đủ", "rat tot": "Rất tốt", excellent: "Rất tốt" };
/** The highest score each kind accepts: Workbook /10; the apps' shadowing and summary scores up to 100. */
const MAX_SCORE: Record<StatKind, number> = { workbook: 10, k12: 0, shadowing: 100, summary: 100, notebook: 10 };

/** The cell a correction sets, read from the person's words for that kind; undefined when it cannot be read. */
export function parseCorrection(kind: StatKind, text: string): Cell | undefined {
  const raw = text.normalize("NFC").trim().replace(/[.!]+$/u, "").trim();
  const f = foldVi(raw).replace(/\s+/gu, " ");
  if (/^(?:chua nop|not handed in|missing)$/u.test(f)) return { state: "missing" };
  if (/^(?:da nop|handed in)$/u.test(f)) return { state: "handed" };
  if (kind === "k12") {
    const m = /^(\d{1,3})\s*\/\s*(\d{1,3})$/u.exec(f);
    if (m) {
      const correct = Number(m[1]);
      const assigned = Number(m[2]);
      if (assigned < 1) return undefined;
      return { state: "score", correct, assigned, level: k12Level(correct, assigned) };
    }
    const level = LEVELS[f];
    return level === undefined ? undefined : { state: "score", level };
  }
  if (kind === "notebook") {
    const level = NOTEBOOK[f];
    if (level !== undefined) return { state: "score", level };
    // A remark of the GV's own (Điều 16.3: Cẩu thả, Ghi chép sơ sài…): kept as written.
    return raw.length > 0 && raw.length <= 40 && !/^\d/u.test(raw) ? { state: "score", level: raw } : undefined;
  }
  if (!/^\d{1,3}(?:[.,]\d{1,2})?$/u.test(f)) return undefined;
  const value = Number(f.replace(",", "."));
  return value >= 0 && value <= MAX_SCORE[kind] ? { state: "score", value } : undefined;
}

/** The round of the class waiting for approval now (the latest week's), if any. */
function waitingRound(ctx: Ctx, classId: string, now: Date): ReturnType<typeof roundOf> {
  const rows = ctx.db.prepare("SELECT iso_week FROM f_weekly_stats_rounds WHERE class_id = ? AND status = 'drafting' ORDER BY iso_week DESC").all(classId) as { iso_week: string }[];
  for (const r of rows) {
    const { deadline } = statsTimes(ctx.settings.get<WeeklyStatsSettings>(classId), r.iso_week);
    if (now.getTime() < deadline.getTime()) return roundOf(ctx, classId, r.iso_week);
  }
  return undefined;
}

/**
 * Applies a correction to the class's stats waiting for approval (`stats.correct`, or the GV's words in a direct message):
 * a new round with the cell changed, asked for at once; an approval of the old round counts for nothing. At most three
 * corrections, then BQL is told. In shadow nothing changes. Returns what to tell the person.
 */
export async function correct(ctx: Ctx, a: Pick<CorrectArgs, "classId" | "student" | "kind" | "value">, shadow: boolean): Promise<Bi> {
  if (!ctx.pack.classes.get(a.classId)) return ({ vi: `{{Me}} không thấy lớp ${a.classId}. {{You}} kiểm tra lại mã lớp giúp {{me}} nhé.`, en: `I cannot find class ${a.classId}. Please check the class code.` });
  const now = ctx.clock.now();
  const round = waitingRound(ctx, a.classId, now);
  if (!round) {
    return ({
      vi: `Lớp ${a.classId} không có bản thống kê nào đang chờ duyệt nên {{me}} chưa sửa gì. Thống kê đã đăng thì {{you}} sửa trực tiếp trong bảng tính.`,
      en: `${a.classId} has no stats waiting for approval, so nothing was changed. For stats already posted, correct the sheet directly.`,
    });
  }
  const week = round.args.isoWeek;
  if (byPersonOf(ctx, a.classId, week) !== undefined) return BY_PERSON;
  const col = round.args.columns.indexOf(a.kind);
  const kind = KIND_NAMES[a.kind];
  if (col < 0) {
    const have = round.args.columns.map((k) => KIND_NAMES[k]);
    return ({
      vi: `Bảng thống kê tuần ${weekSpan(week)} của lớp ${a.classId} không có cột ${kind.vi} (chỉ có ${have.map((h) => h.vi).join(", ")}); {{me}} chưa sửa gì.`,
      en: `The stats of ${a.classId} for ${weekSpan(week)} have no ${kind.en} column (only ${have.map((h) => h.en).join(", ")}); nothing was changed.`,
    });
  }
  // The name as written: a full name, or a given name only one student of the class has ("An"); else the roster match.
  const typed = foldVi(a.student).replace(/\s+/gu, " ").trim();
  const byName = round.args.rows.filter((r) => foldVi(r.name) === typed || foldVi(givenName(r.name)) === typed);
  const m = matchStudent(a.student, round.args.rows.map((r) => ({ id: r.studentId, name: r.name })));
  const row = byName.length === 1 ? byName[0] : m.id !== undefined && m.score >= DEFAULT_THRESHOLDS.apply ? round.args.rows.find((r) => r.studentId === m.id) : undefined;
  if (!row) {
    const close = [m.id, ...m.alternatives.map((x) => x.id)].flatMap((id) => round.args.rows.filter((r) => r.studentId === id).map((r) => r.name));
    return close.length > 0
      ? { vi: `“${a.student}” trong lớp ${a.classId} có thể là: ${close.join(", ")}. {{You}} ghi rõ họ tên rồi gõ lại nhé; {{me}} chưa sửa gì.`, en: `“${a.student}” in ${a.classId} could be: ${close.join(", ")}. Please type it again with the full name; nothing was changed.` }
      : { vi: `{{Me}} không thấy bạn nào tên “${a.student}” trong bảng thống kê lớp ${a.classId}; {{me}} chưa sửa gì.`, en: `I cannot find anyone called “${a.student}” in the stats of ${a.classId}; nothing was changed.` };
  }
  const cell = parseCorrection(a.kind, a.value);
  if (!cell) {
    const how: Bi =
      a.kind === "k12"
        ? { vi: "một mức (Rất tốt, Hoàn thành, Đạt, Chưa đạt) hoặc số câu đúng/số câu, ví dụ 18/20", en: "a level (Rất tốt, Hoàn thành, Đạt, Chưa đạt) or correct/assigned, e.g. 18/20" }
        : a.kind === "notebook"
          ? { vi: "Đầy đủ, Rất tốt hoặc một nhận xét ngắn (Cẩu thả, Ghi chép sơ sài…)", en: "Đầy đủ, Rất tốt or a short remark (Cẩu thả, Ghi chép sơ sài…)" }
          : { vi: `một điểm từ 0 đến ${MAX_SCORE[a.kind]}, ví dụ 9.5`, en: `a score from 0 to ${MAX_SCORE[a.kind]}, e.g. 9.5` };
    return ({ vi: `{{Me}} chưa hiểu “${a.value}” cho cột ${kind.vi}: {{you}} ghi ${how.vi}, hoặc “chưa nộp”. {{Me}} chưa sửa gì.`, en: `I could not read “${a.value}” for the ${kind.en} column: write ${how.en}, or “chưa nộp” (not handed in). Nothing was changed.` });
  }
  const before = row.cells[col] ?? { state: "none" as const };
  const change: Bi = {
    vi: `${kind.vi} của ${row.name}: ${cellText(a.kind, before, "vi") || "(trống)"} → ${cellText(a.kind, cell, "vi")}`,
    en: `${row.name}'s ${kind.en}: ${cellText(a.kind, before, "en") || "(empty)"} → ${cellText(a.kind, cell, "en")}`,
  };
  if (shadow) return ({ vi: `${TRIAL.vi}Sẽ sửa ${change.vi}.`, en: `${TRIAL.en}Would correct ${change.en}.` });
  if (round.round >= MAX_ROUNDS) {
    ctx.pack.alert({
      level: "warn",
      key: `stats-corrections:${a.classId}:${week}`,
      titleVi: `Thống kê bài tập lớp ${a.classId} đã sửa quá ${MAX_ROUNDS - 1} lần`,
      detailVi: `Thống kê tuần ${weekSpan(week)} của lớp ${a.classId} đã sửa ${MAX_ROUNDS - 1} lần mà vẫn còn cần sửa, nên Linglot không sửa nữa. Nhờ ban quản lý trao đổi với giáo viên; giáo viên vẫn có thể duyệt bản mới nhất bằng "ok".`,
      titleEn: `The homework stats of class ${a.classId} were corrected more than ${MAX_ROUNDS - 1} times`,
      detailEn: `The stats of class ${a.classId} for ${weekSpan(week)} were corrected ${MAX_ROUNDS - 1} times and still need changes, so Linglot stops correcting them. Please talk to the GV; the GV can still approve the latest version with "ok".`,
    });
    return ({
      vi: `Thống kê này đã sửa ${MAX_ROUNDS - 1} lần nên {{me}} không sửa thêm; {{me}} đã báo ban quản lý. {{You}} vẫn có thể duyệt bản mới nhất (${round.askCode ?? "#A"}).`,
      en: `These stats were corrected ${MAX_ROUNDS - 1} times, so I am not correcting them again; the management has been told. You can still approve the latest version (${round.askCode ?? "#A"}).`,
    });
  }
  const next = round.round + 1;
  const args: StatsArgs = structuredClone(round.args);
  const target = args.rows.find((r) => r.studentId === row.studentId);
  if (!target) return KEPT;
  target.cells[col] = { ...cell, corrected: true };
  args.nonce = String(next);
  args.changes = [...args.changes, change];
  const moved = ctx.db
    .prepare("UPDATE f_weekly_stats_rounds SET round = ?, nonce = ?, ask_id = NULL, ask_code = NULL, notes_read = 0, args_json = ?, at = ? WHERE class_id = ? AND iso_week = ? AND nonce = ? AND status = 'drafting'")
    .run(next, args.nonce, JSON.stringify(args), now.toISOString(), a.classId, week, round.nonce).changes;
  if (moved === 0) return ({ vi: `Thống kê lớp ${a.classId} vừa được duyệt hoặc đã đóng nên {{me}} giữ nguyên, chưa sửa gì.`, en: `The stats of ${a.classId} were just approved or closed, so I kept them as they are and changed nothing.` });
  const out = await ctx.pack.run({ action: POST_ACTION, args, requester: { kind: "scheduler" }, reason: `weekly stats ${a.classId} ${week} corrected (${next})` });
  if (out.status === "awaiting_confirmation") markAsked(ctx, a.classId, week, args.nonce, { ...(out.askId !== undefined ? { askId: out.askId } : {}), ...(out.askCode !== undefined ? { askCode: out.askCode } : {}) }, now);
  const code = out.askCode ?? "";
  return ({
    vi: `Đã sửa ${change.vi}. {{Me}} đã gửi bản mới (lần sửa ${next - 1}/${MAX_ROUNDS - 1}) để duyệt${code === "" ? "" : ` (${code})`}; lời duyệt bản cũ không còn tác dụng.`,
    en: `Corrected ${change.en}. I sent the new version (correction ${next - 1}/${MAX_ROUNDS - 1}) for approval${code === "" ? "" : ` (${code})`}; an approval of the old version no longer counts.`,
  });
}

async function correctRun(actx: ActionCtx, a: CorrectArgs): Promise<ActionResult> {
  return biMessage(await correct(needCtx(actx), a, actx.mode === "shadow"));
}

/** "sửa K12 của An lớp B2.2 thành Hoàn thành": a cell of the stats waiting for approval; a new round is asked for at once. */
export const correctAction = defineAction({
  id: "stats.correct",
  feature: FEATURE_ID,
  description: {
    vi: "Sửa một ô trong bảng thống kê bài tập tuần đang chờ duyệt (sáng thứ 2, trước 12:00): {{me}} làm bản mới và gửi duyệt lại, lời duyệt bản cũ không còn tác dụng; sửa tối đa 3 lần. Chỉ giáo viên của lớp và ban quản lý. classId: mã lớp như B2.2; student: tên học viên, nguyên văn; kind: workbook, k12, shadowing, summary hoặc notebook (vở ghi); value: giá trị mới, nguyên văn (điểm như 9.5, mức như Hoàn thành, K12 dạng 18/20, nhận xét vở ghi, hoặc “chưa nộp”).",
    en: "Corrects one cell of the weekly homework stats waiting for approval (Monday morning, before 12:00): I make a new version and ask for approval again; an approval of the old one no longer counts; three corrections at most. The class's GV and the management only. classId: a class code such as B2.2; student: the student's name, word for word; kind: workbook, k12, shadowing, summary or notebook; value: the new value, word for word (a score such as 9.5, a level such as Hoàn thành, K12 as 18/20, a notebook remark, or “chưa nộp”).",
  },
  examples: [
    { vi: "sửa K12 của An lớp B2.2 thành Hoàn thành", en: "change An's K12 in B2.2 to Hoàn thành" },
    { vi: "Workbook của Minh lớp B2.2 là 9.5 nhé", en: "Minh's workbook score in B2.2 is 9.5" },
  ],
  verbatim: ["student", "value"],
  grounded: ["classId"],
  reach: "class",
  args: correctArgs,
  permission: ["role:bql", "role:admin", "role:gv(own-class)"],
  scope: (a) => a.classId,
  // The correction only changes the draft; the new round's approval is the one question the GV answers.
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `sửa ${KIND_NAMES[a.kind].vi} của ${a.student} lớp ${a.classId} thành ${a.value}`,
  describeEn: (a) => `change ${a.student}'s ${KIND_NAMES[a.kind].en} in ${a.classId} to ${a.value}`,
  run: correctRun,
});

// --- stats.status ---------------------------------------------------------------------------------------------------------

const statusArgs = z.object({ classId: zClassId.optional(), nonce });
type StatusArgs = z.infer<typeof statusArgs>;

/** One line about a class's stats of `week`: posted (when, by whom), waiting (code, round), skipped, or not drafted. */
function statusLine(ctx: Ctx, classId: string, week: string, now: Date): Bi {
  const set = ctx.settings.get<WeeklyStatsSettings>(classId);
  const t = statsTimes(set, week);
  const round = roundOf(ctx, classId, week);
  if (byPersonOf(ctx, classId, week) !== undefined) return { vi: `${classId}: người trong ban của lớp đã tự đăng.`, en: `${classId}: a staff member of the class posted them.` };
  if (!round) {
    if (now.getTime() < t.draftAt.getTime()) return { vi: `${classId}: chưa đến giờ soạn (${set.draftAt} thứ 2).`, en: `${classId}: not drafted yet (Monday ${set.draftAt}).` };
    return { vi: `${classId}: không có thống kê (tuần này lớp chưa có bài hay điểm nào {{me}} theo dõi, hoặc chưa soạn được).`, en: `${classId}: no stats (no homework or scores I track that week, or the draft could not be made).` };
  }
  const who = (by: string | undefined): Bi => (by !== undefined && by === round.args.gvId ? { vi: "giáo viên duyệt", en: "approved by the GV" } : { vi: "ban quản lý duyệt", en: "approved by the management" });
  if (round.status === "posted") {
    const w = who(round.approvedBy);
    const at = round.postedAt ? hhmm(round.postedAt) : "";
    return { vi: `${classId}: đã đăng lúc ${at} (${w.vi}).`, en: `${classId}: posted at ${at} (${w.en}).` };
  }
  if (round.status === "skipped") return { vi: `${classId}: không đăng (quá ${set.deadline} mà chưa được duyệt).`, en: `${classId}: not posted (not approved by ${set.deadline}).` };
  if (round.askedAt === undefined) return { vi: `${classId}: bản nháp ở chế độ thử, chưa hỏi giáo viên.`, en: `${classId}: a trial-mode draft, the GV was not asked.` };
  const code = round.askCode ?? "#A";
  const bql = now.getTime() >= t.bqlAt.getTime() ? { vi: "; đã hỏi ban quản lý", en: "; the management was asked" } : { vi: "", en: "" };
  return {
    vi: `${classId}: đang chờ giáo viên duyệt (${code}${round.round > 1 ? `, bản sửa ${round.round - 1}` : ""})${bql.vi}.`,
    en: `${classId}: waiting for the GV's approval (${code}${round.round > 1 ? `, correction ${round.round - 1}` : ""})${bql.en}.`,
  };
}

export const statusAction = defineAction({
  id: "stats.status",
  feature: FEATURE_ID,
  description: {
    vi: "Thống kê bài tập tuần (đăng sáng thứ 2) của các lớp đã được duyệt và đăng chưa: đã đăng lúc nào và ai duyệt, đang chờ duyệt (mã #A), hay không đăng. Chỉ đọc. classId (không bắt buộc): mã lớp như B2.2; bỏ trống = mọi lớp (chỉ ban quản lý, chuyên môn).",
    en: "Whether each class's weekly homework stats (posted on Monday morning) were approved and posted: when and approved by whom, waiting (with the #A code), or not posted. Read-only. classId (optional): a class code such as B2.2; empty = every class (management and chuyên môn only).",
  },
  examples: [
    { vi: "Cô Lan tuần này duyệt thống kê chưa?", en: "has the B2.2 GV approved the stats this week?" },
    { vi: "thống kê B2.2 đăng chưa", en: "were the B2.2 stats posted?" },
  ],
  readOnly: true,
  grounded: ["classId"],
  reach: "read",
  args: statusArgs,
  permission: ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: StatusArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const now = ctx.clock.now();
    const week = statsWeekAt(now);
    const classes = a.classId !== undefined ? [ctx.pack.classes.get(a.classId)].filter((c) => c !== null && c !== undefined) : ctx.pack.classes.list({ status: "active" });
    if (classes.length === 0) {
      return Promise.resolve(biMessage(a.classId !== undefined ? { vi: `{{Me}} không thấy lớp ${a.classId}.`, en: `I cannot find class ${a.classId}.` } : { vi: "Chưa có lớp nào đang học.", en: "There is no active class." }));
    }
    const lines = classes.map((c) => statusLine(ctx, c.id, week, now));
    return Promise.resolve(
      biMessage({
        vi: [`Thống kê bài tập tuần ${weekSpan(week)}:`, ...lines.map((l) => `- ${l.vi}`)].join("\n"),
        en: [`Homework stats for ${weekSpan(week)}:`, ...lines.map((l) => `- ${l.en}`)].join("\n"),
      }),
    );
  },
});

export const weeklyStatsActions: AnyActionDef[] = [postAction, postByBqlAction, correctAction, statusAction];

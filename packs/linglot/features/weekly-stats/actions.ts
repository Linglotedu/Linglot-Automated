import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { STAT_KINDS } from "../../src/domain/stats-table.js";
import { spanOf } from "../../src/stats.js";
import { applyEdit } from "./edits.js";
import { byPersonOf, FEATURE_ID, hhmm, kindName, markByPerson, POST_ACTION, postRound, roundOf, settingsOf, statsTimes, statsWeekAt, type Ctx } from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());
const zWeek = z.string().regex(/^\d{4}-W\d{2}$/u);

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("weekly-stats actions need their feature context");
  return ctx;
}

// --- stats.post (started by the tick and by corrections) -------------------------------------------------------------------

const TOO_LATE: Bi = { vi: "Muộn quá rồi nên {{me}} không đăng bảng tuần trước nữa ạ. Nếu vẫn cần, {{you}} đăng lên nhóm chính giúp {{me}} nhé.", en: "It is too late to post last week's table. If it is still needed, please post it in the main group." };
const BY_PERSON: Bi = { vi: "Thống kê tuần này có người đăng trên nhóm chính rồi nên {{me}} không đăng nữa ạ.", en: "Somebody already posted this week's stats in the main group, so I am not posting them." };
const KEPT: Bi = { vi: "Thống kê tuần này đã đăng hoặc đã đóng rồi nên {{me}} không đổi gì ạ.", en: "This week's stats were already posted or closed, so I changed nothing." };
const DONE: Bi = { vi: "Dạ {{me}} đăng thống kê lên nhóm chính rồi ạ.", en: "I posted the stats in the main group." };

const postArgs = z.object({
  classId: zClassId,
  isoWeek: zWeek,
  nonce: z.string().min(1).max(10),
  /** The question the approvers read, with the words that go under the picture. */
  text: z.object({ vi: z.string(), en: z.string() }),
  threadIds: z.array(z.string()),
  zaloIds: z.array(z.string()),
});
type PostArgs = z.infer<typeof postArgs>;

/**
 * A yes to the class's table: it is for the version shown last. Before 11:00 the table waits for that time; after it, it is
 * posted at once, until 22:00. Nothing goes out when a person posted a table meanwhile.
 */
async function postRun(actx: ActionCtx, a: PostArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const round = roundOf(ctx, a.classId, a.isoWeek);
  if (!round) return biMessage(KEPT);
  if (actx.mode === "shadow") {
    const out = await postRound(ctx, round);
    return biMessage(out.ok ? { vi: "(Chế độ thử) Bảng và các tin nhắn chỉ lưu nháp.", en: "(Trial mode) The table and the messages were only kept as drafts." } : out.reason);
  }
  const set = settingsOf(ctx, a.classId);
  const t = statsTimes(set, a.isoWeek);
  const now = ctx.clock.now();
  if (now.getTime() >= t.until.getTime()) return biMessage(TOO_LATE);
  if (byPersonOf(ctx, a.classId, a.isoWeek) !== undefined) return biMessage(BY_PERSON);
  const by = actx.approvedBy ?? "bql";
  const changed = ctx.db.prepare("UPDATE f_weekly_stats_rounds SET status = 'approved', approved_by = ? WHERE class_id = ? AND iso_week = ? AND status = 'drafting'").run(by, a.classId, a.isoWeek).changes;
  if (changed === 0) return biMessage(KEPT);
  if (now.getTime() < t.postAt.getTime()) {
    return biMessage({ vi: `Dạ {{me}} nhận rồi ạ. ${set.postAt} {{me}} đăng thống kê lớp ${a.classId} lên nhóm chính.`, en: `Got it. I will post the stats of ${a.classId} in the main group at ${set.postAt}.` });
  }
  const out = await postRound(ctx, { ...round, status: "approved", approvedBy: by });
  return biMessage(out.ok ? DONE : out.reason);
}

/** One yes is enough, from the class's teachers, cô Hà or cô Hiền, in either group (BS-1 §10). It is asked for in auto too. */
export const postAction = defineAction({
  id: POST_ACTION,
  feature: FEATURE_ID,
  args: postArgs,
  permission: ["scheduler"],
  internal: true,
  scope: (a) => a.classId,
  requiresApproval: (a) => ({ ...(a.threadIds.length > 0 ? { threadIds: a.threadIds } : {}), ...(a.zaloIds.length > 0 ? { zaloIds: a.zaloIds } : {}), role: "bql" }),
  idempotencyKey: (a) => `${a.classId}:${a.isoWeek}:${a.nonce}`,
  describeVi: (a) => a.text.vi,
  describeEn: (a) => a.text.en,
  run: postRun,
});

// --- stats.correct --------------------------------------------------------------------------------------------------------

const correctArgs = z.object({
  classId: zClassId,
  /** The student's name, word for word. */
  student: z.string().min(1).max(100),
  kind: z.enum(STAT_KINDS),
  /** The new value, word for word: "8,6", "95", "18/20", "Tốt, thiếu 1 bài", "đã nộp", "chưa nộp". */
  value: z.string().min(1).max(60),
  nonce,
});
type CorrectArgs = z.infer<typeof correctArgs>;

/** "sửa Workbook của An lớp B2.2 thành 8,6": a cell of the table waiting for approval; the new version is shown at once. */
export const correctAction = defineAction({
  id: "stats.correct",
  feature: FEATURE_ID,
  description: {
    vi: "Sửa một ô trong bảng thống kê bài tập tuần đang chờ duyệt (thứ 2, trước 22:00): {{me}} làm bảng mới và gửi lại để duyệt. Chỉ giáo viên, trợ giảng của lớp và ban quản lý. classId: mã lớp như B2.2; student: tên học viên, nguyên văn; kind: workbook, summary (bài viết), shadowing, k12 (TAK12), notebook (vở ghi), workbook_fix (vở chữa Workbook) hoặc writing_fix (vở chữa bài viết); value: giá trị mới, nguyên văn (8,6; 95; 18/20; Tốt, thiếu 1 bài; đã nộp; chưa nộp).",
    en: "Corrects one cell of the weekly homework table waiting for approval (Monday, before 22:00): I make the new table and ask for approval again. The class's teachers and the management only. classId: a class code such as B2.2; student: the student's name, word for word; kind: workbook, summary (writing), shadowing, k12 (TAK12), notebook, workbook_fix (Workbook corrections) or writing_fix (writing corrections); value: the new value, word for word (8.6; 95; 18/20; Tốt, thiếu 1 bài; đã nộp; chưa nộp).",
  },
  examples: [
    { vi: "sửa TAK12 của An lớp B2.2 thành Tốt", en: "change An's TAK12 in B2.2 to Tốt" },
    { vi: "Workbook của Minh lớp B2.2 là 9,5 nhé", en: "Minh's workbook score in B2.2 is 9.5" },
  ],
  verbatim: ["student", "value"],
  grounded: ["classId"],
  reach: "class",
  args: correctArgs,
  permission: ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a) => a.classId,
  // The correction only changes the draft; the approval of the new version is the one question asked.
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `sửa ${kindName(a.kind).vi} của ${a.student} lớp ${a.classId} thành ${a.value}`,
  describeEn: (a) => `change ${a.student}'s ${kindName(a.kind).en} in ${a.classId} to ${a.value}`,
  run: async (actx, a: CorrectArgs) => {
    const ctx = needCtx(actx);
    if (!ctx.pack.classes.get(a.classId)) return biMessage({ vi: `{{Me}} không thấy lớp ${a.classId}. {{You}} kiểm tra lại mã lớp giúp {{me}} nhé.`, en: `I cannot find class ${a.classId}. Please check the class code.` });
    return biMessage((await applyEdit(ctx, a.classId, { what: "cell", kind: a.kind, student: a.student, value: a.value }, actx.mode === "shadow")).text);
  },
});

// --- stats.seen -----------------------------------------------------------------------------------------------------------

const seenArgs = z.object({ classId: zClassId, nonce });

/** "thống kê B1.9 đăng rồi": a person says the week's table is in the main group (a picture Vinh could not read): he stops asking. */
export const seenAction = defineAction({
  id: "stats.seen",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi nhận thống kê tuần trước của một lớp đã có người đăng trên nhóm chính: {{me}} thôi nhắc và không đăng bảng của mình nữa. classId: mã lớp như B2.2.",
    en: "Records that somebody already posted a class's stats of last week in the main group: I stop asking and do not post my own table. classId: a class code such as B2.2.",
  },
  examples: [{ vi: "thống kê B2.2 đăng rồi", en: "the B2.2 stats are posted" }],
  grounded: ["classId"],
  reach: "class",
  args: seenArgs,
  permission: ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `ghi nhận thống kê tuần trước của lớp ${a.classId} đã đăng rồi`,
  describeEn: (a) => `record that last week's stats of ${a.classId} are posted`,
  run: (actx, a: z.infer<typeof seenArgs>): Promise<ActionResult> => {
    const ctx = needCtx(actx);
    const now = ctx.clock.now();
    const week = statsWeekAt(now);
    if (ctx.pack.classes.get(a.classId)?.status !== "active") return Promise.resolve(biMessage({ vi: `{{Me}} không thấy lớp ${a.classId} đang học ạ.`, en: `I cannot find an active class ${a.classId}.` }));
    if (actx.mode === "shadow") return Promise.resolve(biMessage({ vi: "(Chế độ thử: chưa ghi gì.)", en: "(Trial mode: nothing was recorded.)" }));
    if (roundOf(ctx, a.classId, week)?.status === "posted") return Promise.resolve(biMessage({ vi: `Dạ thống kê lớp ${a.classId} {{me}} đăng rồi ạ.`, en: `I already posted the stats of ${a.classId}.` }));
    const by = actx.requester.kind === "person" ? actx.requester.zaloId : "bql";
    markByPerson(ctx, a.classId, week, by, now, ctx.pack.people.callOf(by));
    return Promise.resolve(biMessage({ vi: `Dạ {{me}} ghi nhận thống kê lớp ${a.classId} đăng rồi, {{me}} thôi nhắc ạ.`, en: `Noted: the stats of ${a.classId} are posted. I will not ask again.` }));
  },
});

// --- stats.status ---------------------------------------------------------------------------------------------------------

const statusArgs = z.object({ classId: zClassId.optional(), nonce });
type StatusArgs = z.infer<typeof statusArgs>;

/** One line about a class's table of `week`: posted (when), approved, waiting, not posted, or not made yet. */
function statusLine(ctx: Ctx, classId: string, week: string, now: Date): Bi {
  const set = settingsOf(ctx, classId);
  const round = roundOf(ctx, classId, week);
  const say = (vi: string, en: string): Bi => ({ vi: `${classId}: ${vi}.`, en: `${classId}: ${en}.` });
  if (byPersonOf(ctx, classId, week) !== undefined) return say("thầy cô đã đăng", "posted by the teachers");
  if (!round) {
    return now.getTime() < statsTimes(set, week).draftAt.getTime()
      ? say(`chưa đến giờ làm bảng (${set.draftAt} thứ 2)`, `not made yet (Monday ${set.draftAt})`)
      : say("chưa có bảng: còn thiếu điểm, hoặc tuần đó lớp không có bài", "no table yet: marks are missing, or there was no homework that week");
  }
  switch (round.status) {
    case "posted":
      return say(`đã đăng lúc ${round.postedAt ? hhmm(round.postedAt) : ""}`, `posted at ${round.postedAt ? hhmm(round.postedAt) : ""}`);
    case "approved":
      return say(`đã duyệt, ${set.postAt} đăng`, `approved, posted at ${set.postAt}`);
    case "skipped":
      return say(`không đăng (đến ${set.until} chưa ai duyệt)`, `not posted (nobody approved it by ${set.until})`);
    default:
      return round.askedAt === undefined ? say("bản nháp ở chế độ thử, chưa hỏi ai", "a trial-mode draft, nobody was asked") : say(`đang chờ duyệt (${round.askCode ?? "#A"})`, `waiting for approval (${round.askCode ?? "#A"})`);
  }
}

export const statusAction = defineAction({
  id: "stats.status",
  feature: FEATURE_ID,
  description: {
    vi: "Thống kê bài tập tuần (đăng sáng thứ 2) của các lớp đã duyệt, đã đăng chưa. Chỉ đọc. classId (không bắt buộc): mã lớp như B2.2; bỏ trống = mọi lớp (chỉ ban quản lý, chuyên môn).",
    en: "Whether each class's weekly homework stats (posted on Monday morning) were approved and posted. Read-only. classId (optional): a class code such as B2.2; empty = every class (management and chuyên môn only).",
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
    const { from, to } = spanOf(week);
    return Promise.resolve(
      biMessage({
        vi: [`Thống kê bài tập tuần ${from} - ${to}:`, ...lines.map((l) => `- ${l.vi}`)].join("\n"),
        en: [`Homework stats for ${from} - ${to}:`, ...lines.map((l) => `- ${l.en}`)].join("\n"),
      }),
    );
  },
});

export const weeklyStatsActions: AnyActionDef[] = [postAction, correctAction, seenAction, statusAction];

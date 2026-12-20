import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, biText, defineAction, isoWeekVn, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type Requester } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { LEVELS, levelOf } from "../../src/domain/classes.js";
import type { Grading } from "../../src/domain/gradings.js";
import { resolveName } from "../../src/matching.js";
import { APPLY_ACTION, applyArgs, applyOps, applyText, boundGrading, classesFor, correctRequest, mayAct, maySee, oneRequest, quietPlace, type ApplyArgs, type Who } from "./corrections.js";
import { FEATURE_ID, type Ctx } from "./engine.js";
import { audienceOf, mineAnswer, tellGvUnsent } from "./family.js";
import { accuracyLines, draftingReason, isSilent } from "./gate.js";
import { approveNow, BATCH_ACTION, nameOf, roundsOf, sendPages, waitingLine, weekSpan } from "./review.js";

const nonce = z.string().min(1).default(() => randomUUID());
const zBi = z.object({ vi: z.string().max(8000), en: z.string().max(8000) });
/** The class's GV or TA and the management; each action checks the class itself (a GV names no class in a direct message). */
const REVIEWERS = ["role:bql", "role:admin", "role:gv(any-class)", "role:ta(any-class)"] as const;

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("grading actions need their feature context");
  return ctx;
}

const whoOf = (r: Requester): Who => (r.kind === "person" ? { by: r.zaloId, threadId: r.threadId } : { by: r.kind, threadId: r.kind });
/** An empty reply: the pipeline says nothing (a review command written in a family group, or the read-back is already in the DM). */
const quiet = (b: Bi | undefined): ActionResult => (b === undefined ? {} : biMessage(b));

// --- grading.batch: the batch's approval (opened by the Sunday and late steps) ---------------------------------------------

const batchArgs = z.object({
  classId: zClassId,
  isoWeek: z.string().regex(/^\d{4}-W\d{2}$/u),
  batchId: z.string().min(1).max(80),
  round: z.number().int().min(1),
  gradingIds: z.array(z.string().min(1).max(80)).min(1).max(200),
  gvId: z.string().min(1).optional(),
  /** The summary the GV is shown: what the approval approves. */
  summary: zBi,
});
type BatchArgs = z.infer<typeof batchArgs>;

/**
 * `grading.batch`: one round of a class's batch. In trial mode the summary is a draft to the GV and nothing is approved.
 * After the GV's "ok" (BQL's when the class has no GV) the batch is approved as `approveNow` allows; the outcome goes to
 * the approver by direct message.
 */
export const batchAction = defineAction({
  id: BATCH_ACTION,
  feature: FEATURE_ID,
  args: batchArgs,
  permission: ["scheduler"],
  internal: true,
  scope: (a) => a.classId,
  approver: (a) => (a.gvId !== undefined ? { zaloIds: [a.gvId] } : { role: "bql" }),
  idempotencyKey: (a) => `${a.batchId}:${a.round}`,
  describeVi: (a) => a.summary.vi,
  describeEn: (a) => a.summary.en,
  async run(actx, a: BatchArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (actx.mode === "shadow") {
      if (a.gvId !== undefined) actx.send({ threadId: a.gvId, threadKind: "user", ...biText(a.summary) }, { idempotencyKey: `${FEATURE_ID}:batch:${a.classId}:${a.isoWeek}:${a.round}` });
      return biMessage({ vi: "(Chế độ thử) Lượt bài chỉ là bản nháp; chưa duyệt gì.", en: "(Trial mode) The batch is only a draft; nothing was approved." });
    }
    const by = actx.approvedBy ?? a.gvId ?? "bql";
    const b = await approveNow(ctx, a.batchId, by, { acceptUnsure: false, round: a.round, reopen: true });
    if (actx.approvedBy !== undefined) ctx.send({ threadId: actx.approvedBy, threadKind: "user", ...biText(b) }, { priority: 1, idempotencyKey: `${FEATURE_ID}:approved:${a.batchId}:${a.round}` });
    return biMessage(b);
  },
});

// --- grading.apply: step two of every change ---------------------------------------------------------------------------------

/** Step two, reached only through the review commands: the read-back goes to the person who asked; their "ok" applies it. */
export const applyAction = defineAction({
  id: APPLY_ACTION,
  feature: FEATURE_ID,
  args: applyArgs,
  permission: [...REVIEWERS],
  scope: (a) => a.classId,
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: (a) => ({ zaloIds: [a.by] }),
  describeVi: (a) => applyText(a).vi,
  describeEn: (a) => applyText(a).en,
  async run(actx, a: ApplyArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (actx.mode === "shadow") return biMessage({ vi: `(Chế độ thử: chưa sửa gì.) ${a.readBack.vi}`, en: `(Trial mode: nothing was changed.) ${a.readBack.en}` });
    if (!mayAct(ctx, a.by, a.classId)) return biMessage({ vi: "{{Me}} chưa làm theo lời {{you}} được ạ.", en: "I cannot do this for you." });
    const b = await applyOps(ctx, a, a.by);
    ctx.send({ threadId: a.by, threadKind: "user", ...biText(b) }, { priority: 1, idempotencyKey: `${FEATURE_ID}:applied:${a.nonce}` });
    return biMessage(b);
  },
});

// --- grading.approve ----------------------------------------------------------------------------------------------------------

const approveArgs = z.object({ classId: zClassId.optional(), all: z.boolean().default(false), nonce });
type ApproveArgs = z.infer<typeof approveArgs>;

/** "ok hết", "duyệt bài chấm lớp B2.2 hết": the class's batch waiting for approval, approved by the GV or BQL. */
async function approveRun(actx: ActionCtx, a: ApproveArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const who = whoOf(actx.requester);
  if (quietPlace(ctx, who)) return {};
  const waiting = (classId: string): string[] =>
    ctx.pack.gradings
      .openBatches(classId)
      .filter((b) => roundsOf(ctx, b.id).some((r) => r.askId !== undefined))
      .map((b) => b.id);
  const classes = a.classId !== undefined ? [a.classId] : classesFor(ctx, who.by).filter((c) => waiting(c).length > 0);
  if (a.classId !== undefined && !mayAct(ctx, who.by, a.classId)) return biMessage({ vi: `{{Me}} chỉ duyệt bài chấm của lớp {{you}} dạy hoặc quản lý.`, en: "I only approve graded work of classes you teach or manage." });
  if (classes.length === 0) return biMessage({ vi: "Không có lượt bài chấm nào đang chờ {{you}} duyệt.", en: "No graded batch is waiting for your approval." });
  if (classes.length > 1) {
    return biMessage({ vi: `Đang có lượt bài chờ duyệt của ${classes.join(", ")}. {{You}} ghi rõ lớp, ví dụ “duyệt bài chấm lớp ${classes[0] ?? ""}”.`, en: `Batches of ${classes.join(", ")} are waiting. Name the class, e.g. “duyệt bài chấm lớp ${classes[0] ?? ""}”.` });
  }
  const classId = classes[0] as string;
  const ids = waiting(classId);
  if (ids.length === 0) return biMessage({ vi: `Lớp ${classId} không có lượt bài chấm nào đang chờ duyệt.`, en: `${classId} has no graded batch waiting for approval.` });
  if (actx.mode === "shadow") return biMessage({ vi: "(Chế độ thử: chưa duyệt gì.)", en: "(Trial mode: nothing was approved.)" });
  const out: Bi[] = [];
  for (const id of ids) out.push(await approveNow(ctx, id, who.by, { acceptUnsure: a.all }));
  return biMessage({ vi: out.map((b) => b.vi).join("\n"), en: out.map((b) => b.en).join("\n") });
}

export const approveAction = defineAction({
  id: "grading.approve",
  feature: FEATURE_ID,
  description: {
    vi: "Duyệt lượt bài workbook {{me}} đã chấm của một lớp (đang chờ duyệt) để gửi lại cho học sinh. Giáo viên của lớp hoặc ban quản lý. classId (không bắt buộc): mã lớp như B2.2; all: true khi người nói “hết” (tính cả các câu chưa chắc theo cách {{me}} đọc).",
    en: "Approves a class's workbook batch I graded (waiting for approval) so it can go back to the students. The class's GV or the management. classId (optional): a class code such as B2.2; all: true when the person says “hết” / all (count the unsure answers as I read them).",
  },
  examples: [
    { vi: "ok hết", en: "approve all" },
    { vi: "duyệt bài chấm lớp B2.2", en: "approve the graded work of B2.2" },
  ],
  grounded: ["classId"],
  reach: "thread",
  quietInThread: true,
  args: approveArgs,
  permission: ["role:bql", "role:admin", "role:gv(any-class)"],
  scope: (a) => a.classId,
  // The person's own words are the approval; a natural-language guess is read back first.
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: approveRun,
});

// --- grading.correct, grading.comment, grading.hold, grading.regrade ---------------------------------------------------------

const correctArgs = z.object({ classId: zClassId.optional(), text: z.string().min(1).max(600), nonce });
type CorrectArgs = z.infer<typeof correctArgs>;

export const correctAction = defineAction({
  id: "grading.correct",
  feature: FEATURE_ID,
  description: {
    vi: "Giáo viên sửa bài {{me}} đã chấm: câu đúng hay sai (có thể kèm đáp án), hoặc điểm của giáo viên; nhiều bạn trong một tin. {{Me}} đọc lại với điểm mới, chờ “ok” rồi mới sửa. text: nguyên văn tin, ví dụ “Minh câu 3 đúng, câu 5 sai; An 8,5”; classId (không bắt buộc): mã lớp.",
    en: "The GV corrects work I graded: an item right or wrong (optionally with the answer), or a score of their own; several students in one message. I read it back with the new scores and change it after “ok”. text: the message word for word, e.g. “Minh câu 3 đúng, câu 5 sai; An 8,5”; classId (optional): a class code.",
  },
  examples: [
    { vi: "Minh câu 3 đúng, câu 5 sai; An 8,5", en: "Minh item 3 right, item 5 wrong; An 8.5" },
    { vi: "An câu 5 sai, đáp án là went", en: "An item 5 wrong, answer went" },
    { vi: "cho An 8,5", en: "give An 8.5" },
  ],
  verbatim: ["text"],
  grounded: ["classId"],
  reach: "thread",
  quietInThread: true,
  args: correctArgs,
  permission: [...REVIEWERS],
  scope: (a) => a.classId,
  // The first step only reads; the read-back of step two is the one question asked.
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a: CorrectArgs): Promise<ActionResult> {
    return quiet(await correctRequest(needCtx(actx), whoOf(actx.requester), a, actx.mode));
  },
});

const commentArgs = z.object({ classId: zClassId.optional(), student: z.string().max(100).default(""), text: z.string().min(1).max(600), nonce });
type CommentArgs = z.infer<typeof commentArgs>;

export const commentAction = defineAction({
  id: "grading.comment",
  feature: FEATURE_ID,
  description: {
    vi: "Giáo viên thay nhận xét trên bài {{me}} chấm của một bạn bằng lời của mình (đọc lại rồi chờ “ok”). student: tên học viên, nguyên văn; text: lời nhận xét, nguyên văn; classId (không bắt buộc).",
    en: "The GV replaces the comment on a student's graded work with their own words (read back, then “ok”). student: the student's name, word for word; text: the comment, word for word; classId (optional).",
  },
  examples: [{ vi: "Nhận xét của Minh: chữ đẹp hơn rồi, cố lên", en: "Comment for Minh: neater writing, keep it up" }],
  verbatim: ["student", "text"],
  grounded: ["classId"],
  reach: "thread",
  quietInThread: true,
  args: commentArgs,
  permission: [...REVIEWERS],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a: CommentArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    return quiet(await oneRequest(ctx, whoOf(actx.requester), "comment", { student: a.student, comment: a.text, ...(a.classId !== undefined ? { classId: a.classId } : {}), nonce: a.nonce }, actx.mode));
  },
});

const studentArgs = z.object({ classId: zClassId.optional(), student: z.string().max(100).default(""), nonce });
type StudentArgs = z.infer<typeof studentArgs>;

function studentAction(id: "grading.hold" | "grading.regrade", kind: "hold" | "regrade", description: Bi, examples: Bi[]): AnyActionDef {
  return defineAction({
    id,
    feature: FEATURE_ID,
    description,
    examples,
    verbatim: ["student"],
    grounded: ["classId"],
    reach: "thread",
    quietInThread: true,
    args: studentArgs,
    permission: [...REVIEWERS],
    scope: (a) => a.classId,
    noConfirm: true,
    idempotencyKey: (a) => a.nonce,
    async run(actx, a: StudentArgs): Promise<ActionResult> {
      return quiet(await oneRequest(needCtx(actx), whoOf(actx.requester), kind, { student: a.student, ...(a.classId !== undefined ? { classId: a.classId } : {}), nonce: a.nonce }, actx.mode));
    },
  });
}

export const holdAction = studentAction(
  "grading.hold",
  "hold",
  {
    vi: "Giáo viên tự chấm tay bài của một bạn: {{me}} bỏ bài đó khỏi lượt duyệt và không gửi lại bài {{me}} chấm; điểm giáo viên nhập sau. Đọc lại rồi chờ “ok”. student: tên học viên, nguyên văn; classId (không bắt buộc).",
    en: "The GV grades a student's work by hand: I take it out of the batch and never return my grading; the GV enters the score later. Read back, then “ok”. student: the student's name, word for word; classId (optional).",
  },
  [{ vi: "Bài Minh để chị chấm tay", en: "I will grade Minh's work by hand" }],
);

export const regradeAction = studentAction(
  "grading.regrade",
  "regrade",
  {
    vi: "Chấm lại từ đầu bài của một bạn đang chờ duyệt ({{me}} đọc lại ảnh). Đọc lại rồi chờ “ok”. student: tên học viên, nguyên văn; classId (không bắt buộc).",
    en: "Grades a student's work waiting for approval again from the start (I read the photos again). Read back, then “ok”. student: the student's name, word for word; classId (optional).",
  },
  [{ vi: "chấm lại bài của Hà", en: "grade Ha's work again" }],
);

// --- grading.show --------------------------------------------------------------------------------------------------------------

const SHOW_NOT_YOURS: Bi = { vi: "{{Me}} chỉ gửi bài của lớp {{you}} dạy hoặc quản lý.", en: "I only send work of classes you teach or manage." };

/** "Cho chị xem bài của Hà": the student's latest graded work (the GV's copy, with "?" marks), by direct message. */
async function showRun(actx: ActionCtx, a: StudentArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const who = whoOf(actx.requester);
  if (quietPlace(ctx, who)) return {};
  const bound = a.student.trim() === "" ? boundGrading(ctx, who) : undefined;
  let g: Grading | undefined = bound;
  if (!g) {
    if (a.student.trim() === "") return biMessage({ vi: "{{You}} muốn xem bài của bạn nào ạ?", en: "Whose work would you like to see?" });
    // Only classes the person may see are searched, so no answer names or confirms a student of another class.
    if (a.classId !== undefined && !maySee(ctx, who.by, a.classId)) return biMessage(SHOW_NOT_YOURS);
    const classes = (a.classId !== undefined ? [a.classId] : classesFor(ctx, who.by, true)).filter((c) => maySee(ctx, who.by, c));
    const hits = classes.flatMap((c) => {
      const r = resolveName(a.student, ctx.pack.students.list(c));
      return r.ok ? [{ classId: c, student: r.student }] : r.options.map((s) => ({ classId: c, student: s, unsure: true }));
    });
    const sure = hits.filter((h) => !("unsure" in h));
    if (sure.length !== 1) {
      const names = hits.map((h) => `${h.student.name} (${h.classId})`).join(", ");
      return biMessage(
        hits.length > 0
          ? { vi: `“${a.student}” là bạn nào: ${names}? {{You}} ghi rõ họ tên (và lớp) giúp {{me}}.`, en: `Which “${a.student}”: ${names}? Please write the full name (and the class).` }
          : { vi: `{{Me}} không thấy bạn “${a.student}” trong lớp {{you}} dạy.`, en: `I cannot find “${a.student}” in your classes.` },
      );
    }
    const hit = sure[0] as { classId: string; student: { id: string } };
    g = ctx.pack.gradings.ofStudent(hit.classId, hit.student.id)[0];
  } else if (!maySee(ctx, who.by, g.classId)) return biMessage(SHOW_NOT_YOURS);
  if (!g) return biMessage({ vi: "Bạn này chưa có bài nào {{me}} chấm.", en: "This student has no work I graded." });
  if (who.by === "admin-page" || who.by === "scheduler") return {};
  await sendPages(ctx, g, who.by, `${FEATURE_ID}:show:${g.id}:${a.nonce}`);
  if (who.threadId === who.by) return {};
  return biMessage({ vi: `{{Me}} đã gửi bài của ${nameOf(ctx, g.studentId)} qua tin nhắn riêng.`, en: `I sent ${nameOf(ctx, g.studentId)}'s work by direct message.` });
}

export const showAction = defineAction({
  id: "grading.show",
  feature: FEATURE_ID,
  description: {
    vi: "Gửi giáo viên (tin nhắn riêng) ảnh bài {{me}} đã chấm gần nhất của một bạn, có dấu đỏ. student: tên học viên, nguyên văn; classId (không bắt buộc).",
    en: "Sends the GV (by direct message) a student's latest work I graded, with the red marks. student: the student's name, word for word; classId (optional).",
  },
  examples: [{ vi: "Cho chị xem bài của Hà", en: "show me Ha's graded work" }],
  verbatim: ["student"],
  grounded: ["classId"],
  reach: "thread",
  quietInThread: true,
  args: studentArgs,
  permission: ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: showRun,
});

// --- grading.status ------------------------------------------------------------------------------------------------------------

const statusArgs = z.object({ classId: zClassId.optional(), nonce });
type StatusArgs = z.infer<typeof statusArgs>;

/** One class's grading of a week: graded, waiting for review (with the code), approved, returned, by hand, waiting. */
function statusLine(ctx: Ctx, classId: string, week: string): Bi {
  const batches = ctx.pack.gradings.batchesOf(classId, week);
  const all = batches.flatMap((b) => b.gradings);
  const rounds = batches.flatMap((b) => roundsOf(ctx, b.id));
  const sent = new Set(rounds.flatMap((r) => r.gradingIds));
  const drafts = all.filter((g) => g.state === "draft");
  const n = (s: Grading["state"]): number => all.filter((g) => g.state === s).length;
  const codes = batches
    .filter((b) => b.state === "open")
    .flatMap((b) => roundsOf(ctx, b.id).filter((r) => r.askId !== undefined).slice(-1))
    .map((r) => r.askCode ?? "#A");
  const span = weekSpan(week);
  const waiting = waitingLine(ctx, classId);
  const review = drafts.filter((g) => sent.has(g.id)).length;
  const silent = drafts.filter((g) => !sent.has(g.id) && isSilent(ctx, g.batchId)).length;
  const notSent = drafts.length - review - silent;
  const vi = [`${classId} (tuần ${span.from}–${span.to}): ${all.length} bài đã chấm`];
  const en = [`${classId} (${span.from}–${span.to}): ${all.length} graded`];
  if (review > 0) {
    vi.push(`${review} chờ giáo viên duyệt${codes.length > 0 ? ` (${codes.join(", ")})` : ""}`);
    en.push(`${review} waiting for the GV${codes.length > 0 ? ` (${codes.join(", ")})` : ""}`);
  }
  if (notSent > 0) {
    vi.push(`${notSent} chưa gửi giáo viên (gửi lúc chấm xong lượt)`);
    en.push(`${notSent} not sent to the GV yet`);
  }
  if (silent > 0) {
    vi.push(`${silent} chấm thử lúc trình độ chưa đạt bộ chấm thử, không gửi giáo viên`);
    en.push(`${silent} graded silently while the level was drafting, not sent to the GV`);
  }
  vi.push(`${n("approved")} đã duyệt`, `${n("returned")} đã gửi lại học sinh`);
  en.push(`${n("approved")} approved`, `${n("returned")} returned`);
  if (n("held") > 0) {
    vi.push(`${n("held")} giáo viên chấm tay`);
    en.push(`${n("held")} graded by hand`);
  }
  return { vi: `${vi.join(", ")}.${waiting ? ` ${waiting.vi}` : ""}`, en: `${en.join(", ")}.${waiting ? ` ${waiting.en}` : ""}` };
}

function statusRun(actx: ActionCtx, a: StatusArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const who = whoOf(actx.requester);
  const page = actx.requester.kind === "admin-page";
  if (a.classId !== undefined && !page && !maySee(ctx, who.by, a.classId)) {
    return Promise.resolve(biMessage({ vi: `{{Me}} chỉ báo bài chấm của lớp {{you}} dạy hoặc quản lý.`, en: "I only report on classes you teach or manage." }));
  }
  const classes = a.classId !== undefined ? [a.classId] : page ? ctx.pack.classes.list({ status: "active" }).filter((c) => c.ta === "bot").map((c) => c.id) : classesFor(ctx, who.by, true);
  if (classes.length === 0) return Promise.resolve(biMessage({ vi: "Không có lớp nào {{me}} chấm bài mà {{you}} theo dõi.", en: "No class I grade is one you follow." }));
  const now = ctx.clock.now();
  const thisWeek = isoWeekVn(now);
  const lines = classes.flatMap((c) => {
    const weeks = [...new Set([...ctx.pack.gradings.openBatches(c).map((b) => b.isoWeek), thisWeek])].sort();
    const why = draftingReason(ctx, c);
    return [...weeks.map((w) => statusLine(ctx, c, w)), ...(why === undefined ? [] : [why])];
  });
  return Promise.resolve(biMessage({ vi: ["Chấm bài workbook:", ...lines.map((l) => `- ${l.vi}`)].join("\n"), en: ["Workbook grading:", ...lines.map((l) => `- ${l.en}`)].join("\n") }));
}

export const statusAction = defineAction({
  id: "grading.status",
  feature: FEATURE_ID,
  description: {
    vi: "Chấm bài workbook đến đâu: mỗi lớp bao nhiêu bài đã chấm, đang chờ giáo viên duyệt (mã #A), đã duyệt, đã gửi lại học sinh, bạn nào chờ đáp án hay chờ ngân sách. Chỉ đọc. classId (không bắt buộc): mã lớp như B2.2.",
    en: "Where workbook grading stands: per class, how many graded, waiting for the GV's approval (with the #A code), approved, returned, and who waits for a key or the budget. Read-only. classId (optional): a class code such as B2.2.",
  },
  examples: [
    { vi: "B2.2 chấm xong chưa?", en: "is B2.2 graded yet?" },
    { vi: "tuần này chấm bài đến đâu rồi?", en: "how far is this week's grading?" },
  ],
  readOnly: true,
  grounded: ["classId"],
  reach: "read",
  args: statusArgs,
  permission: ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: statusRun,
});

// --- grading.accuracy -------------------------------------------------------------------------------------------------------------

const accuracyArgs = z.object({ level: z.enum(["A2", "B1", "B2", "C1", "IELTS"]).optional(), nonce });
type AccuracyArgs = z.infer<typeof accuracyArgs>;

/**
 * The levels a person may read the accuracy of: every level for the admin page, BQL, admin or an unscoped chuyên môn; for a
 * chuyên môn scoped to a level or a class, that level only.
 */
function accuracyLevels(ctx: Ctx, r: Requester): Set<string> | undefined | "none" {
  if (r.kind === "admin-page") return undefined;
  if (r.kind !== "person") return "none";
  const roles = ctx.directory.rolesOf(r.zaloId).filter((x) => ["admin", "bql", "chuyen_mon"].includes(x.role));
  if (roles.some((x) => x.classId === undefined)) return undefined;
  const levels = new Set(roles.map((x) => (x.classId === undefined ? undefined : (levelOf(x.classId) ?? (LEVELS as readonly string[]).find((l) => l === x.classId)))).filter((l): l is string => l !== undefined));
  return levels.size === 0 ? "none" : levels;
}

function accuracyRun(actx: ActionCtx, a: AccuracyArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const may = accuracyLevels(ctx, actx.requester);
  if (may === "none" || (a.level !== undefined && may !== undefined && !may.has(a.level))) {
    return Promise.resolve(biMessage({ vi: "{{Me}} chỉ báo độ chính xác chấm bài của trình độ {{you}} phụ trách.", en: "I only report grading accuracy for the levels you look after." }));
  }
  const only = a.level !== undefined ? new Set([a.level]) : may;
  const lines = accuracyLines(ctx, only);
  if (lines.length === 0) return Promise.resolve(biMessage({ vi: "Chưa có trình độ nào {{me}} chấm bài.", en: "I grade no level yet." }));
  return Promise.resolve(
    biMessage({ vi: ["Độ chính xác chấm bài (giáo viên vẫn duyệt mọi lượt):", ...lines.map((l) => `- ${l.vi}`)].join("\n"), en: ["Grading accuracy (the GV still approves every batch):", ...lines.map((l) => `- ${l.en}`)].join("\n") }),
  );
}

export const accuracyAction = defineAction({
  id: "grading.accuracy",
  feature: FEATURE_ID,
  description: {
    vi: "Chấm bài có chính xác không: theo từng trình độ, 4 tuần qua giáo viên giữ nguyên bao nhiêu phần trăm số câu {{me}} chấm và bao nhiêu phần trăm số bài điểm lệch không quá 0,25; bộ chấm thử đã đạt chưa (chưa đạt thì trình độ đó chỉ chấm thử, không gửi giáo viên); đã đạt ngưỡng §5.1 chưa. Chỉ đọc; ban quản lý và chuyên môn. level (không bắt buộc): A2, B1, B2, C1 hoặc IELTS.",
    en: "Is grading accurate: per level, the share of my item verdicts the GV kept in the last four weeks and the share of scores within 0.25; whether the eval set passed (until it does the level is graded silently, nothing to the GV); whether the §5.1 gate is reached. Read-only; the management and chuyên môn. level (optional): A2, B1, B2, C1 or IELTS.",
  },
  examples: [
    { vi: "Chấm bài có chính xác không?", en: "Is the grading accurate?" },
    { vi: "độ chính xác chấm bài B2", en: "grading accuracy B2" },
  ],
  readOnly: true,
  reach: "read",
  args: accuracyArgs,
  permission: ["role:bql", "role:admin", "role:chuyen_mon(any-class)"],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: accuracyRun,
});

// --- grading.mine ----------------------------------------------------------------------------------------------------------------

const mineArgs = z.object({
  /** The person's question, as context for the wording and to read an item or a week from (never a source of facts). */
  question: z.string().max(500).optional(),
  /** The item asked about ("5", "bài 2 câu 3"), when the person names one. */
  item: z.string().max(20).optional(),
  /** "this" or "last" week when the person names one; else the latest work. */
  week: z.enum(["this", "last"]).optional(),
  nonce,
});
type MineArgs = z.infer<typeof mineArgs>;

const STAFF_ROLES = new Set(["admin", "bql", "chuyen_mon", "gv", "ta", "staff"]);

/**
 * `grading.mine`: a student or parent asks, in the family's own group, about the child's graded work. The child comes from
 * the group a person confirmed (`families.childOf`), never from the words, so one family never reads another child's work.
 * The reply is written from the grading's facts by the composer (checked against them; the template otherwise).
 */
async function mineRun(actx: ActionCtx, a: MineArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const child = ctx.pack.families.childOf(r.threadId);
  if (!child) {
    const staff = ctx.directory.rolesOf(r.zaloId).some((x) => STAFF_ROLES.has(x.role));
    return staff ? biMessage({ vi: "Thầy cô xem bài đã chấm của một bạn bằng “cho xem bài của <tên>”; {{me}} gửi qua tin nhắn riêng.", en: "To see a student's graded work, send “cho xem bài của <name>”; I send it by direct message." }) : {};
  }
  const answer = mineAnswer(ctx, child, { ...(a.question !== undefined ? { question: a.question } : {}), ...(a.item !== undefined ? { item: a.item } : {}), ...(a.week !== undefined ? { week: a.week } : {}) });
  if (answer.unsent) tellGvUnsent(ctx, answer.unsent);
  const template = ctx.templates.both(answer.template, answer.data);
  const b = await ctx.pack.conversation.compose({
    facts: answer.facts,
    audience: audienceOf(ctx, r.threadId, r.zaloId),
    template,
    feature: FEATURE_ID,
    zaloId: r.zaloId,
    ...(a.question !== undefined ? { question: a.question } : {}),
  });
  return biMessage(b);
}

export const mineAction = defineAction({
  id: "grading.mine",
  feature: FEATURE_ID,
  family: "read",
  readOnly: true,
  noConfirm: true,
  reach: "read",
  permission: ["everyone"],
  description: {
    vi: "Bài workbook {{me}} đã chấm và gửi về của con: điểm, nhận xét, câu chưa đúng; hỏi một câu (“sao câu 3 em sai”) thì đáp án con ghi và, chỉ khi câu đó sai, đáp án đúng. Bài chưa gửi về thì nói cô đang chấm. Chỉ dùng khi học sinh hoặc phụ huynh hỏi trong nhóm riêng của gia đình; con được lấy từ nhóm, không từ câu hỏi. Không bao giờ cho đáp án bài chưa chấm xong. question: câu hỏi, nguyên văn (không bắt buộc); item: câu được hỏi như “5” hay “bài 2 câu 3” (không bắt buộc); week: this hoặc last khi người hỏi nói tuần này hay tuần trước (không bắt buộc).",
    en: "The child's workbook I graded and sent back: score, comment, items not right yet; asked about one item (“why is item 3 wrong”), the child's answer and, only when that item is wrong, the right answer. Work not sent back yet: the teacher is still grading it. Only for a student or parent asking in the family's own group; the child comes from the group, never from the words. Never gives answers to work not returned. question: the question, word for word (optional); item: the item asked about such as “5” or “bài 2 câu 3” (optional); week: this or last when the person says this week or last week (optional).",
  },
  examples: [
    { vi: "Bài workbook tuần này em được mấy điểm?", en: "What did I get for this week's workbook?" },
    { vi: "Sao câu 3 em sai ạ?", en: "Why is item 3 wrong?" },
  ],
  args: mineArgs,
  idempotencyKey: (a) => a.nonce,
  run: mineRun,
});

export const gradingActions: AnyActionDef[] = [batchAction, applyAction, approveAction, correctAction, commentAction, holdAction, regradeAction, showAction, statusAction, accuracyAction, mineAction];

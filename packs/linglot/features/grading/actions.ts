import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, isoWeekVn, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type Requester } from "@linglot/core";
import { zSaidClass } from "../../src/class-id.js";
import { noClasses, notDone, staffTool } from "../../src/coping.js";
import { LEVELS, levelOf } from "../../src/domain/classes.js";
import type { Grading } from "../../src/domain/gradings.js";
import { studentAmong } from "../../src/student-person.js";
import { boundGrading, classesFor, correctRequest, maySee, oneRequest, quietPlace, type Said, type Who } from "./corrections.js";
import { drawGrading, FEATURE_ID, msgOf, waitingOf, type Ctx } from "./engine.js";
import { mineAnswer } from "./family.js";
import { markedData, rememberPages, sendMarked } from "./flow.js";
import { accuracyLines, draftingReason } from "./gate.js";
import { hereAction } from "./here.js";
import { waitsUntil } from "./questions.js";
import { nameOf, weekWords } from "./work.js";

const nonce = z.string().min(1).default(() => randomUUID());
/** The class's GV or TA and the management; each action checks the class itself (a GV names no class in a direct message). */
const REVIEWERS = ["role:bql", "role:admin", "role:gv(any-class)", "role:ta(any-class)"] as const;

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("grading actions need their feature context");
  return ctx;
}

const whoOf = (r: Requester): Who => (r.kind === "person" ? { by: r.zaloId, threadId: r.threadId } : { by: r.kind, threadId: r.kind });
/** An empty reply: the pipeline says nothing (written in a family group, or the new picture in the teacher group says it). */
const quiet = (b: Said | undefined): ActionResult => (b === undefined ? {} : b.not === undefined ? biMessage(b) : notDone({ vi: b.vi, en: b.en }, b.not));

// --- grading.correct, grading.comment, grading.hold, grading.regrade ---------------------------------------------------------

const correctArgs = z.object({ classId: zSaidClass.optional(), text: z.string().min(1).max(600), nonce });
type CorrectArgs = z.infer<typeof correctArgs>;

export const correctAction = staffTool(defineAction({
  id: "grading.correct",
  feature: FEATURE_ID,
  description: {
    vi: "Giáo viên sửa bài {{me}} đã chấm: câu đúng hay sai (có thể kèm đáp án), bài có giao hay không, hoặc điểm của giáo viên; nhiều bạn trong một tin. {{Me}} sửa ngay và gửi lại ảnh mới vào nhóm giáo viên. text: nguyên văn tin, ví dụ “Minh câu 3 đúng, câu 5 sai; An 8,5”; classId (không bắt buộc): mã lớp.",
    en: "The teacher corrects work I marked: an item right or wrong (optionally with the answer), an exercise that was or was not set, or a score of their own; several students in one message. I change it at once and send the new picture to the teacher group. text: the message word for word, e.g. “Minh câu 3 đúng, câu 5 sai; An 8,5”; classId (optional): a class code.",
  },
  examples: [
    { vi: "Minh câu 3 đúng, câu 5 sai; An 8,5", en: "Minh item 3 right, item 5 wrong; An 8.5" },
    { vi: "An câu 5 sai, đáp án là went", en: "An item 5 wrong, answer went" },
    { vi: "cho An 8,5", en: "give An 8.5" },
    { vi: "Minh bài 3 không giao", en: "Minh exercise 3 not set" },
  ],
  verbatim: ["text"],
  grounded: ["classId"],
  reach: "thread",
  quietInThread: true,
  args: correctArgs,
  permission: [...REVIEWERS],
  scope: (a) => a.classId,
  // The teacher's own words are the decision, and the opposite words undo it; free talk is read back by the conversation first.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a: CorrectArgs): Promise<ActionResult> {
    return quiet(await correctRequest(needCtx(actx), whoOf(actx.requester), a, actx.mode));
  },
}));

const commentArgs = z.object({ classId: zSaidClass.optional(), student: z.string().max(100).default(""), text: z.string().min(1).max(600), nonce });
type CommentArgs = z.infer<typeof commentArgs>;

export const commentAction = staffTool(defineAction({
  id: "grading.comment",
  feature: FEATURE_ID,
  description: {
    vi: "Giáo viên thay nhận xét trên bài {{me}} chấm của một bạn bằng lời của mình. student: tên học viên, nguyên văn; text: lời nhận xét, nguyên văn; classId (không bắt buộc).",
    en: "The GV replaces the comment on a student's graded work with their own words. student: the student's name, word for word; text: the comment, word for word; classId (optional).",
  },
  examples: [{ vi: "Nhận xét của Minh: chữ đẹp hơn rồi, cố lên", en: "Comment for Minh: neater writing, keep it up" }, { vi: "ghi vào bài An là nhớ chia động từ nhé", en: "write on An's work: mind the verb forms" }],
  verbatim: ["text"],
  grounded: ["classId"],
  reach: "thread",
  quietInThread: true,
  args: commentArgs,
  permission: [...REVIEWERS],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a: CommentArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    return quiet(await oneRequest(ctx, whoOf(actx.requester), "comment", { student: a.student, comment: a.text, ...(a.classId !== undefined ? { classId: a.classId } : {}), nonce: a.nonce }, actx.mode));
  },
}));

const studentArgs = z.object({ classId: zSaidClass.optional(), student: z.string().max(100).default(""), nonce });
type StudentArgs = z.infer<typeof studentArgs>;

function studentAction(id: "grading.hold" | "grading.regrade", kind: "hold" | "regrade", description: Bi, examples: Bi[]): AnyActionDef {
  return staffTool(defineAction({
    id,
    feature: FEATURE_ID,
    description,
    examples,
    grounded: ["classId"],
    reach: "thread",
    quietInThread: true,
    args: studentArgs,
    permission: [...REVIEWERS],
    scope: (a) => a.classId,
    noConfirm: true,
    bookkeeping: true,
    idempotencyKey: (a) => a.nonce,
    async run(actx, a: StudentArgs): Promise<ActionResult> {
      return quiet(await oneRequest(needCtx(actx), whoOf(actx.requester), kind, { student: a.student, ...(a.classId !== undefined ? { classId: a.classId } : {}), nonce: a.nonce }, actx.mode));
    },
  }));
}

export const holdAction = studentAction(
  "grading.hold",
  "hold",
  {
    vi: "Giáo viên tự chấm tay bài của một bạn: {{me}} bỏ bài {{me}} chấm; điểm giáo viên nhập sau. student: tên học viên, nguyên văn; classId (không bắt buộc).",
    en: "The teacher marks a student's work by hand: I drop my marking and they enter the score later. student: the student's name, word for word; classId (optional).",
  },
  [{ vi: "Bài Minh để chị chấm tay", en: "I will grade Minh's work by hand" }, { vi: "bài của An cô tự chấm nhé", en: "leave An's work to me" }],
);

export const regradeAction = studentAction(
  "grading.regrade",
  "regrade",
  {
    vi: "Chấm lại từ đầu bài của một bạn, chưa chuyển cho bạn ấy ({{me}} đọc lại ảnh). student: tên học viên, nguyên văn; classId (không bắt buộc).",
    en: "Marks a student's work again from the start, when it was not passed on yet (I read the photos again). student: the student's name, word for word; classId (optional).",
  },
  [{ vi: "chấm lại bài của Hà", en: "grade Ha's work again" }, { vi: "em đọc lại ảnh bài Minh đi, sai nhiều quá", en: "read Minh's photos again, there are many mistakes" }],
);

// --- grading.show --------------------------------------------------------------------------------------------------------------

const SHOW_NOT_YOURS: Bi = { vi: "{{Me}} chỉ gửi bài của lớp {{you}} dạy hoặc quản lý.", en: "I only send work of classes you teach or manage." };

/** "Cho chị xem bài của Hà": the student's latest marked work, in the class's teacher group when asked there, else by direct message. */
async function showRun(actx: ActionCtx, a: StudentArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const who = whoOf(actx.requester);
  if (quietPlace(ctx, who)) return {};
  const bound = a.student.trim() === "" ? boundGrading(ctx, who) : undefined;
  let g: Grading | undefined = bound;
  if (!g) {
    if (a.student.trim() === "") return notDone({ vi: "{{You}} muốn xem bài của bạn nào ạ?", en: "Whose work would you like to see?" }, { why: "chưa rõ bạn nào", need: "tên học viên", keep: false });
    // Only classes the person may see are searched, so no answer names or confirms a student of another class.
    if (a.classId !== undefined && !maySee(ctx, who.by, a.classId)) return notDone(SHOW_NOT_YOURS, { why: "không phải lớp của người hỏi", keep: false });
    const classes = (a.classId !== undefined ? [a.classId] : classesFor(ctx, who.by, true)).filter((c) => maySee(ctx, who.by, c));
    const hits = classes.flatMap((c) => {
      const r = studentAmong(ctx, ctx.pack.students.list(c), a.student);
      return r.ok ? [{ classId: c, student: r.student }] : r.options.map((s) => ({ classId: c, student: s, unsure: true }));
    });
    const sure = hits.filter((h) => !("unsure" in h));
    if (sure.length !== 1) {
      const names = hits.map((h) => `${h.student.name} (${h.classId})`).join(", ");
      return hits.length > 0
        ? notDone({ vi: `“${a.student}” là bạn nào ạ: ${names}?`, en: `Which “${a.student}”: ${names}?` }, { why: "có nhiều bạn hợp với tên này", need: "họ tên hoặc lớp", keep: false, facts: { candidates: names } })
        : notDone({ vi: `{{Me}} chưa thấy bạn nào tên “${a.student}” trong danh sách lớp ạ.`, en: `I see nobody called “${a.student}” on the class lists.` }, { why: "không có tên này trong danh sách các lớp người hỏi được xem", need: "họ tên hoặc lớp", keep: false });
    }
    const hit = sure[0] as { classId: string; student: { id: string } };
    g = ctx.pack.gradings.ofStudent(hit.classId, hit.student.id)[0];
  } else if (!maySee(ctx, who.by, g.classId)) return notDone(SHOW_NOT_YOURS, { why: "không phải lớp của người hỏi", keep: false });
  if (!g) return notDone({ vi: "Bạn này chưa có bài nào {{me}} chấm ạ.", en: "This student has no work I graded." }, { why: "chưa có bài nào em chấm", keep: false });
  if (who.by === "admin-page" || who.by === "scheduler") return {};
  const key = `${FEATURE_ID}:show:${g.id}:${a.nonce}`;
  const text = ctx.templates.both("shown", markedData(ctx, g));
  const to = ctx.pack.classes.teacherGroupOf(g.classId);
  try {
    if (to.ok && to.groupId === who.threadId) {
      await sendMarked(ctx, g, key, text);
      return {};
    }
    ctx.send({ threadId: who.by, threadKind: "user", text: text.vi, textEn: text.en, images: await drawGrading(ctx, g) }, { priority: 1, idempotencyKey: key });
    rememberPages(ctx, key, g.id);
  } catch (err) {
    ctx.log.warn({ grading: g.id, err: msgOf(err) }, "marked pages not shown");
    return notDone({ vi: `{{Me}} chưa vẽ được ảnh bài của ${nameOf(ctx, g.studentId)} ạ, ít phút nữa {{you}} bảo {{me}} gửi lại nhé.`, en: `I could not draw ${nameOf(ctx, g.studentId)}'s pages. Please ask again in a few minutes.` }, { why: "vẽ ảnh bài chấm bị lỗi", keep: false });
  }
  if (who.threadId === who.by) return {};
  return biMessage({ vi: `{{Me}} gửi bài của ${nameOf(ctx, g.studentId)} qua tin nhắn riêng rồi ạ.`, en: `I sent ${nameOf(ctx, g.studentId)}'s work by direct message.` });
}

export const showAction = staffTool(defineAction({
  id: "grading.show",
  feature: FEATURE_ID,
  description: {
    vi: "Cho giáo viên xem ảnh bài {{me}} đã chấm gần nhất của một bạn, có dấu đỏ (trong nhóm giáo viên nếu hỏi ở đó, không thì tin nhắn riêng). student: tên học viên, nguyên văn; classId (không bắt buộc).",
    en: "Shows the teacher a student's latest work I marked, with the red marks (in the teacher group when asked there, else by direct message). student: the student's name, word for word; classId (optional).",
  },
  examples: [{ vi: "Cho chị xem bài của Hà", en: "show me Ha's graded work" }, { vi: "gửi lại ảnh bài Minh em chấm hôm qua", en: "send me Minh's marked pages again" }],
  grounded: ["classId"],
  reach: "thread",
  quietInThread: true,
  args: studentArgs,
  permission: ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run: showRun,
}));

// --- grading.status ------------------------------------------------------------------------------------------------------------

const statusArgs = z.object({ classId: zSaidClass.optional(), nonce });
type StatusArgs = z.infer<typeof statusArgs>;

/** One class's marking of a week: marked, with the teachers (and whose nobody passed on), returned, by hand; and who waits for what. */
function statusLine(ctx: Ctx, classId: string, week: string): Bi {
  const rows = ctx.db.prepare("SELECT id FROM p_linglot_gradings WHERE class_id = ? AND iso_week = ? AND state <> 'superseded'").all(classId, week) as { id: string }[];
  const all = rows.flatMap((r) => ctx.pack.gradings.get(r.id) ?? []);
  const of = (s: Grading["state"]): Grading[] => all.filter((g) => g.state === s);
  const names = (list: readonly { studentId: string }[]): string => [...new Set(list.map((g) => nameOf(ctx, g.studentId)))].join(", ");
  const kept = new Set((ctx.db.prepare("SELECT grading_id FROM f_grading_kept").all() as { grading_id: string }[]).map((r) => r.grading_id));
  const trial = of("draft").filter((g) => kept.has(g.id));
  const asking = of("draft").filter((g) => !kept.has(g.id) && (waitsUntil(ctx, g.submissionId, classId)?.getTime() ?? 0) > ctx.clock.now().getTime());
  const parts: Bi[] = [{ vi: `đã chấm ${all.length} bài`, en: `${all.length} marked` }];
  const add = (list: readonly { studentId: string }[], vi: string, en: string): void => {
    if (list.length > 0) parts.push({ vi: `${vi}: ${names(list)}`, en: `${en}: ${names(list)}` });
  };
  add(of("sent"), "thầy cô chưa chuyển cho", "not passed on yet");
  if (of("returned").length > 0) parts.push({ vi: `đã chuyển ${of("returned").length} bài`, en: `${of("returned").length} passed on` });
  add(of("held"), "thầy cô chấm tay", "marked by hand");
  add(asking, "đang hỏi lại", "asked about an unclear answer or photo");
  add(of("draft").filter((g) => !kept.has(g.id) && !asking.includes(g)), "sắp gửi thầy cô", "about to go to the teachers");
  if (trial.length > 0) parts.push({ vi: `${trial.length} bài chỉ chấm thử`, en: `${trial.length} only as a trial` });
  const waiting = waitingOf(ctx, classId);
  add(waiting.filter((w) => w.reason === "key"), "chờ đáp án", "waiting for a key");
  add(waiting.filter((w) => w.reason === "budget"), "chờ ngân sách AI tháng", "waiting for the month's AI budget");
  const when = weekWords(ctx, week);
  return { vi: `${classId} (${when.vi}): ${parts.map((p) => p.vi).join("; ")}.`, en: `${classId} (${when.en}): ${parts.map((p) => p.en).join("; ")}.` };
}

function statusRun(actx: ActionCtx, a: StatusArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const who = whoOf(actx.requester);
  const page = actx.requester.kind === "admin-page";
  if (a.classId !== undefined && !page && !maySee(ctx, who.by, a.classId)) {
    return Promise.resolve(notDone({ vi: `{{Me}} chỉ báo bài chấm của lớp {{you}} dạy hoặc quản lý ạ.`, en: "I only report on classes you teach or manage." }, { why: "không phải lớp của người hỏi" }));
  }
  const classes = a.classId !== undefined ? [a.classId] : page ? ctx.pack.classes.list({ status: "active" }).map((c) => c.id) : classesFor(ctx, who.by, true);
  if (classes.length === 0) return Promise.resolve(noClasses(ctx, actx.requester));
  const now = ctx.clock.now();
  const thisWeek = isoWeekVn(now);
  const lines = classes.flatMap((c) => {
    const weeks = [...new Set([...ctx.pack.gradings.waiting(c).map((g) => g.isoWeek), thisWeek])].sort();
    const why = draftingReason(ctx, c);
    return [...weeks.map((w) => statusLine(ctx, c, w)), ...(why === undefined ? [] : [why])];
  });
  return Promise.resolve(biMessage({ vi: ["Chấm bài workbook:", ...lines.map((l) => `- ${l.vi}`)].join("\n"), en: ["Workbook grading:", ...lines.map((l) => `- ${l.en}`)].join("\n") }));
}

export const statusAction = staffTool(defineAction({
  id: "grading.status",
  feature: FEATURE_ID,
  description: {
    vi: "Chấm bài workbook đến đâu: mỗi lớp bao nhiêu bài đã chấm, bài nào thầy cô chưa chuyển cho học sinh, bạn nào đang được hỏi lại, chờ đáp án hay chờ ngân sách. Chỉ đọc. classId (không bắt buộc): mã lớp như B2.2.",
    en: "Where workbook grading stands: per class, how many marked, whose work the teachers have not passed on, who was asked about an answer, and who waits for a key or the budget. Read-only. classId (optional): a class code such as B2.2.",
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
}));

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
  if (lines.length === 0) return Promise.resolve({ ...biMessage({ vi: "{{Me}} chưa chấm bài của trình độ nào nên chưa có số liệu ạ.", en: "I have marked no level yet, so there are no figures." }), data: { levels: [] } });
  return Promise.resolve(
    biMessage({ vi: ["Độ chính xác chấm bài:", ...lines.map((l) => `- ${l.vi}`)].join("\n"), en: ["Marking accuracy:", ...lines.map((l) => `- ${l.en}`)].join("\n") }),
  );
}

export const accuracyAction = staffTool(defineAction({
  id: "grading.accuracy",
  feature: FEATURE_ID,
  description: {
    vi: "Chấm bài có chính xác không: theo từng trình độ, 4 tuần qua thầy cô giữ nguyên bao nhiêu phần trăm số câu {{me}} chấm; bộ chấm thử đã đạt chưa (chưa đạt thì trình độ đó chỉ chấm thử, không gửi thầy cô). Chỉ đọc; ban quản lý và chuyên môn. level (không bắt buộc): A2, B1, B2, C1 hoặc IELTS.",
    en: "Is grading accurate: per level, the share of my item verdicts the teachers kept in the last four weeks; whether the eval set passed (until it does the level is marked silently, nothing goes to the teachers). Read-only; the management and chuyên môn. level (optional): A2, B1, B2, C1 or IELTS.",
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
}));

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
 * The facts go beside the plain answer: the conversation says it in its own words, checked against them.
 */
function mineRun(actx: ActionCtx, a: MineArgs): ActionResult {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const child = ctx.pack.families.childOf(r.threadId);
  if (!child) {
    const staff = ctx.directory.rolesOf(r.zaloId).some((x) => STAFF_ROLES.has(x.role));
    return staff ? biMessage({ vi: "Thầy cô muốn xem bài của bạn nào ạ?", en: "Whose work would you like to see?" }) : {};
  }
  const answer = mineAnswer(ctx, child, { ...(a.question !== undefined ? { question: a.question } : {}), ...(a.item !== undefined ? { item: a.item } : {}), ...(a.week !== undefined ? { week: a.week } : {}) });
  const template = ctx.templates.both(answer.template, answer.data);
  return { ...biMessage(template), data: answer.facts };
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
    vi: "Bài workbook của con đã chấm và thầy cô đã gửi về: điểm, nhận xét, câu chưa đúng; hỏi một câu (“sao câu 3 em sai”) thì đáp án con ghi và, chỉ khi câu đó sai, đáp án đúng. Bài chưa gửi về thì chỉ nói thầy cô đang xem, không nói điểm. Chỉ dùng khi học sinh hoặc phụ huynh hỏi trong nhóm riêng của gia đình; con được lấy từ nhóm, không từ câu hỏi. Không bao giờ cho đáp án bài chưa chấm xong. question: câu hỏi, nguyên văn (không bắt buộc); item: câu được hỏi như “5” hay “bài 2 câu 3” (không bắt buộc); week: this hoặc last khi người hỏi nói tuần này hay tuần trước (không bắt buộc).",
    en: "The child's marked workbook the teacher has sent back: score, comment, items not right yet; asked about one item (“why is item 3 wrong”), the child's answer and, only when that item is wrong, the right answer. Work not sent back yet: only that the teacher is checking it, never the mark. Only for a student or parent asking in the family's own group; the child comes from the group, never from the words. Never gives answers to work not returned. question: the question, word for word (optional); item: the item asked about such as “5” or “bài 2 câu 3” (optional); week: this or last when the person says this week or last week (optional).",
  },
  examples: [
    { vi: "Bài workbook tuần này em được mấy điểm?", en: "What did I get for this week's workbook?" },
    { vi: "Sao câu 3 em sai ạ?", en: "Why is item 3 wrong?" },
  ],
  args: mineArgs,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => Promise.resolve(mineRun(actx, a)),
});

export const gradingActions: AnyActionDef[] = [correctAction, commentAction, holdAction, regradeAction, showAction, hereAction, statusAction, accuracyAction, mineAction];

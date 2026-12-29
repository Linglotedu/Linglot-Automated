import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, isoWeekVn, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type Requester } from "@linglot/core";
import { msgOf, needCtx } from "../../src/common.js";
import { zSaidClass } from "../../src/class-id.js";
import { noClasses, notDone, staffTool, together } from "../../src/coping.js";
import { LEVELS, levelOf } from "../../src/domain/classes.js";
import type { Grading } from "../../src/domain/gradings.js";
import { STAFF_TYPE_ROLES } from "../../src/staff-person.js";
import { namesIn, studentAmong } from "../../src/student-person.js";
import { boundGrading, classesFor, correctRequest, maySee, oneRequest, quietPlace, type Said, type Who, type HoldWhy } from "./corrections.js";
import { drawGrading, FEATURE_ID, photosGone, waitingOf, VIEWERS, type Ctx } from "./engine.js";
import { mineAnswer } from "./family.js";
import { markedData, rememberPages, sendMarked } from "./flow.js";
import { accuracyLines } from "./accuracy.js";
import { hereAction, markAgainHere, MARKING, sendMarkedAction } from "./here.js";
import { waitsUntil } from "./questions.js";
import { BEGUN } from "./unmarked.js";
import { nameOf, weekWords } from "./work.js";

const nonce = z.string().min(1).default(() => randomUUID());
/** The class's GV or TA and the management; each action checks the class itself (a GV names no class in a direct message). */
const REVIEWERS = ["role:bql", "role:admin", "role:gv(any-class)", "role:ta(any-class)"] as const;

const whoOf = (r: Requester): Who => (r.kind === "person" ? { by: r.zaloId, threadId: r.threadId } : { by: r.kind, threadId: r.kind });
/** An empty reply: the pipeline says nothing (written in a family group, or the new picture in the teacher group says it). */
const quiet = (b: Said | undefined): ActionResult => (b === undefined ? {} : b.not === undefined ? biMessage(b) : notDone({ vi: b.vi, en: b.en }, b.not));

// --- grading.correct, grading.comment, grading.hold, grading.regrade ---------------------------------------------------------

const changeArgs = z.object({
  student: z.string().max(100).optional(),
  page: z.number().int().min(1).max(2000).optional(),
  exercise: z.string().max(40).optional(),
  items: z.array(z.string().max(20)).max(80).optional(),
  is: z.enum(["right", "wrong", "set", "not_set"]).optional(),
  key: z.string().max(300).optional(),
  score: z.number().min(0).max(10).optional(),
});
const correctArgs = z.object({ classId: zSaidClass.optional(), changes: z.array(changeArgs).min(1).max(40), nonce });
type CorrectArgs = z.infer<typeof correctArgs>;

export const correctAction = staffTool(defineAction({
  id: "grading.correct",
  feature: FEATURE_ID,
  description: {
    vi: "Giáo viên sửa bài {{me}} đã chấm: câu đúng hay sai, bài có giao hay không, hoặc điểm của giáo viên. {{Me}} sửa ngay và gửi ảnh mới vào nhóm giáo viên. changes: mỗi bạn, mỗi bài một phần: student (bỏ trống khi họ trả lời vào ảnh bài đó); page; exercise (“4”, “Listening 1”); items: số các câu, bỏ trống là cả bài; is: right, wrong, set (có giao), not_set (không giao, không tính); key: đáp án đúng họ nói; hoặc score: điểm họ cho cả bài làm. classId (không bắt buộc): mã lớp.",
    en: "The teacher corrects work I marked: items right or wrong, an exercise that was or was not set, or a score of their own. I change it at once and send the new picture to the teacher group. changes: one part for each student and exercise: student (left out when they reply to the picture of that work); page; exercise (“4”, “Listening 1”); items: the numbers, left out for the whole exercise; is: right, wrong, set, not_set (not counted); key: the right answer they give; or score: theirs for the whole work. classId (optional): a class code.",
  },
  examples: [
    { vi: "bài của Minh trang 24 bài 2 câu 3, 5 đúng nhé, còn An 8,5", en: "Minh page 24 exercise 2 items 3 and 5 are right, and An gets 8.5" },
    { vi: "An câu 5 sai, đáp án là went", en: "An item 5 wrong, answer went" },
    { vi: "cho An 8,5", en: "give An 8.5" },
    { vi: "Minh bài 3 không giao", en: "Minh exercise 3 not set" },
  ],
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

const commentAction = staffTool(defineAction({
  id: "grading.comment",
  feature: FEATURE_ID,
  description: {
    vi: "Giáo viên thay nhận xét trên bài {{me}} chấm của một bạn bằng lời của mình. student: tên học viên, nguyên văn; text: lời nhận xét, nguyên văn; classId (không bắt buộc).",
    en: "The GV replaces the comment on a student's graded work with their own words. student: the student's name, word for word; text: the comment, word for word; classId (optional).",
  },
  examples: [{ vi: "Nhận xét của Minh: chữ đẹp hơn rồi, cố lên", en: "Comment for Minh: neater writing, keep it up" }, { vi: "ghi vào bài An là nhớ chia động từ nhé", en: "write on An's work: mind the verb forms" }],
  verbatim: ["text"],
  reach: "thread",
  quietInThread: true,
  args: commentArgs,
  permission: [...REVIEWERS],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a: CommentArgs): Promise<ActionResult> {
    return quiet(await oneRequest(needCtx(actx), whoOf(actx.requester), "comment", { ...a, comment: a.text }, actx.mode));
  },
}));

const studentArgs = z.object({ classId: zSaidClass.optional(), student: z.string().max(100).default(""), nonce });
type StudentArgs = z.infer<typeof studentArgs>;
const holdArgs = studentArgs.extend({ why: z.enum(["passed-on", "by-hand", "not-this-work"]) });

function studentAction(id: "grading.hold" | "grading.regrade", kind: "hold" | "regrade", description: Bi, examples: Bi[]): AnyActionDef {
  return staffTool(defineAction({
    id,
    feature: FEATURE_ID,
    description,
    examples,
    reach: "thread",
    quietInThread: true,
    args: kind === "hold" ? holdArgs : studentArgs,
    permission: [...REVIEWERS],
    scope: (a) => a.classId,
    noConfirm: true,
    bookkeeping: true,
    // A new score comes of it: “chấm lại xong chưa em” is no order.
    ...(kind === "regrade" ? { onlyWhenTold: true, waitLine: MARKING } : {}),
    idempotencyKey: (a) => a.nonce,
    async run(actx, a: StudentArgs & { why?: HoldWhy }): Promise<ActionResult> {
      const one = async (student: string): Promise<ActionResult> => {
        const here = kind === "regrade" ? await markAgainHere(actx, { ...a, student }) : undefined;
        if (here !== undefined) return here;
        const said = await oneRequest(needCtx(actx), whoOf(actx.requester), kind, { ...a, student }, actx.mode);
        return said?.again === undefined ? quiet(said) : { ...quiet(said), anew: said.again, data: BEGUN };
      };
      const all: ActionResult[] = [];
      const names = namesIn(a.student);
      for (const student of names.length > 0 ? names : [""]) all.push(await one(student));
      return together(all);
    },
  }));
}

const holdAction = studentAction(
  "grading.hold",
  "hold",
  {
    vi: "Bài {{me}} đã chấm, thầy cô nói khỏi nhắc chuyển nữa. why: passed-on = đã chuyển cho bạn ấy rồi (“chuyển rồi nhé”; không nói tên ai thì bỏ trống student: mọi bài {{me}} đang nhờ chuyển); by-hand = giáo viên tự chấm tay, điểm nhập sau (bạn đến lượt chấm tay tuần này đã chấm xong thì dùng handmarked.done); not-this-work = bạn ấy không làm bài này, hay ảnh đó là bài cũ, bài khác: {{me}} không tính điểm, không tính là đã nộp. Nhiều bạn thì gọi mỗi bạn một lần. student: tên học viên, nguyên văn; classId (không bắt buộc).",
    en: "Work I marked that the teachers say need not be asked about any more. why: passed-on = the student has it from them already (“passed it on”; when they name nobody leave student empty: everything I asked them to pass on); by-hand = they mark it themselves and enter the score later (this week's student marked by hand, once that is done: handmarked.done); not-this-work = the student did not do this homework, or the photos are of older or other work: it gets no mark and does not count as handed in. Several students: one call each. student: the student's name, word for word; classId (optional).",
  },
  [{ vi: "Chị chuyển bài cho Minh rồi nhé", en: "I passed Minh's work on" }, { vi: "Bài Minh để chị chấm tay", en: "I will grade Minh's work by hand" }, { vi: "Minh không làm bài đâu, bài cũ đấy", en: "Minh did not do it, that is old work" }],
);

const regradeAction = studentAction(
  "grading.regrade",
  "regrade",
  {
    vi: "Đọc ảnh và chấm từ đầu bài tập về nhà một bạn đã nộp: chấm lại bài {{me}} đã chấm, kể cả bài bạn ấy đã nhận, hay chấm Workbook chưa ai chấm; ảnh và điểm vào nhóm giáo viên sau vài phút. Dùng khi họ bảo chấm bài của bạn nào, chấm lại, đọc lại, làm lại bài đó, hay bảo em tự chấm chỗ em chưa chắc; không dùng khi họ chỉ hỏi về điểm, về cách chấm, hay khi họ nói câu nào đúng, sai, cho điểm bao nhiêu (đó là grading.correct). student: tên học viên, nguyên văn; classId (không bắt buộc).",
    en: "Reads the photos and marks from the start the homework a student handed in: again what I had marked, also when they have it already, or a Workbook nobody marked; pages and score come to the teachers' group in a few minutes. When they tell me to mark somebody's work, to mark it, read it or do it again, or to decide by myself what I was not sure of; not when they only ask about the score or how I marked, nor when they say which items are right or wrong or give a score (that is grading.correct). student: the student's name, word for word; classId (optional).",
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
  const gone = photosGone(ctx, g);
  if (gone) return notDone(gone, { why: "ảnh của bài này không còn", keep: false });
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
  reach: "thread",
  quietInThread: true,
  args: studentArgs,
  permission: [...VIEWERS],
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

function statusRun(actx: ActionCtx, a: StatusArgs): ActionResult {
  const ctx = needCtx(actx);
  const who = whoOf(actx.requester);
  const page = actx.requester.kind === "admin-page";
  if (a.classId !== undefined && !page && !maySee(ctx, who.by, a.classId)) {
    return notDone({ vi: `{{Me}} chỉ báo bài chấm của lớp {{you}} dạy hoặc quản lý ạ.`, en: "I only report on classes you teach or manage." }, { why: "không phải lớp của người hỏi" });
  }
  const classes = a.classId !== undefined ? [a.classId] : page ? ctx.pack.classes.list({ status: "active" }).map((c) => c.id) : classesFor(ctx, who.by, true);
  if (classes.length === 0) return noClasses(ctx, actx.requester);
  const thisWeek = isoWeekVn(ctx.clock.now());
  const lines = classes.flatMap((c) => {
    const weeks = [...new Set([...ctx.pack.gradings.waiting(c).map((g) => g.isoWeek), thisWeek])].sort();
    return weeks.map((w) => statusLine(ctx, c, w));
  });
  return biMessage({ vi: ["Chấm bài workbook:", ...lines.map((l) => `- ${l.vi}`)].join("\n"), en: ["Workbook grading:", ...lines.map((l) => `- ${l.en}`)].join("\n") });
}

const statusAction = staffTool(defineAction({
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
  reach: "read",
  args: statusArgs,
  permission: [...VIEWERS],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => Promise.resolve(statusRun(actx, a)),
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
  const levels = new Set(roles.flatMap((x) => levelOf(x.classId ?? "") ?? (LEVELS as readonly string[]).find((l) => l === x.classId) ?? []));
  return levels.size === 0 ? "none" : levels;
}

function accuracyRun(actx: ActionCtx, a: AccuracyArgs): ActionResult {
  const ctx = needCtx(actx);
  const may = accuracyLevels(ctx, actx.requester);
  if (may === "none" || (a.level !== undefined && may !== undefined && !may.has(a.level))) {
    return biMessage({ vi: "{{Me}} chỉ báo độ chính xác chấm bài của trình độ {{you}} phụ trách.", en: "I only report grading accuracy for the levels you look after." });
  }
  const only = a.level !== undefined ? new Set([a.level]) : may;
  const lines = accuracyLines(ctx, only);
  if (lines.length === 0) return { ...biMessage({ vi: "{{Me}} chưa chấm bài của trình độ nào nên chưa có số liệu ạ.", en: "I have marked no level yet, so there are no figures." }), data: { levels: [] } };
  return biMessage({ vi: ["Độ chính xác chấm bài:", ...lines.map((l) => `- ${l.vi}`)].join("\n"), en: ["Marking accuracy:", ...lines.map((l) => `- ${l.en}`)].join("\n") });
}

const accuracyAction = staffTool(defineAction({
  id: "grading.accuracy",
  feature: FEATURE_ID,
  description: {
    vi: "Chấm bài có chính xác không: theo từng trình độ, 4 tuần qua thầy cô giữ nguyên bao nhiêu phần trăm số câu {{me}} chấm. Chỉ đọc; ban quản lý và chuyên môn. level (không bắt buộc): A2, B1, B2, C1 hay IELTS.",
    en: "Is grading accurate: per level, the share of my item verdicts the teachers kept in the last four weeks. Read-only; the management and chuyên môn. level (optional): A2, B1, B2, C1 or IELTS.",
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
  run: (actx, a) => Promise.resolve(accuracyRun(actx, a)),
}));

// --- grading.mine ----------------------------------------------------------------------------------------------------------------

const mineArgs = z.object({
  /** The person's question, as context for the wording and to read an item or a week from (never a source of facts). */
  question: z.string().max(500).optional(),
  /** The item asked about ("5", "bài 2 câu 3"), when the person names one. */
  item: z.string().max(20).optional(),
  /** "this" or "last" week when the person names one; else the recent work. */
  week: z.enum(["this", "last"]).optional(),
  nonce,
});
type MineArgs = z.infer<typeof mineArgs>;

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
    const staff = ctx.directory.rolesOf(r.zaloId).some((x) => STAFF_TYPE_ROLES.includes(x.role));
    return staff ? biMessage({ vi: "Thầy cô muốn xem bài của bạn nào ạ?", en: "Whose work would you like to see?" }) : {};
  }
  const answer = mineAnswer(ctx, child, a);
  const said = answer.parts.map((p) => ctx.templates.both(p.template, p.data));
  return { ...biMessage({ vi: said.map((b) => b.vi).join("\n"), en: said.map((b) => b.en).join("\n") }), data: answer.facts };
}

const mineAction = defineAction({
  id: "grading.mine",
  feature: FEATURE_ID,
  family: "read",
  readOnly: true,
  noConfirm: true,
  reach: "read",
  permission: ["everyone"],
  description: {
    vi: "Các bài workbook gần đây của con, mỗi bài đang ở đâu; bài thầy cô đã gửi về thì có điểm, nhận xét, câu chưa đúng; hỏi một câu (“sao câu 3 em sai”) thì đáp án con ghi và, chỉ khi câu đó sai, đáp án đúng. Bài chưa gửi về thì chỉ nói thầy cô đang xem, không nói điểm. Chỉ dùng khi học sinh hoặc phụ huynh hỏi trong nhóm riêng của gia đình; con được lấy từ nhóm, không từ câu hỏi. Không bao giờ cho đáp án bài chưa chấm xong. question: câu hỏi, nguyên văn (không bắt buộc); item: câu được hỏi như “5” hay “bài 2 câu 3” (không bắt buộc); week: this hoặc last khi người hỏi nói tuần này hay tuần trước (không bắt buộc).",
    en: "The child's recent workbook pieces and where each one is; for those the teacher has sent back the score, comment and items not right yet; asked about one item (“why is item 3 wrong”), the child's answer and, only when that item is wrong, the right answer. Work not sent back yet: only that the teacher is checking it, never the mark. Only for a student or parent asking in the family's own group; the child comes from the group, never from the words. Never gives answers to work not returned. question: the question, word for word (optional); item: the item asked about such as “5” or “bài 2 câu 3” (optional); week: this or last when the person says this week or last week (optional).",
  },
  examples: [
    { vi: "Bài workbook tuần này em được mấy điểm?", en: "What did I get for this week's workbook?" },
    { vi: "Sao câu 3 em sai ạ?", en: "Why is item 3 wrong?" },
  ],
  args: mineArgs,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => Promise.resolve(mineRun(actx, a)),
});

export const gradingActions: AnyActionDef[] = [correctAction, commentAction, holdAction, regradeAction, showAction, hereAction, sendMarkedAction, statusAction, accuracyAction, mineAction];

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, biText, defineAction, isoWeekVn, replyKindsOf, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type PermissionRule, type PipelineSettings, type ToneAudience } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { familyAnswerFromNotes } from "../../src/conversation/notes.js";
import { levelOf } from "../../src/domain/classes.js";
import { DEFAULT_THRESHOLDS, matchStudent } from "../../src/matching.js";
import type { StudentRecord } from "../../src/students.js";
import {
  FEATURE_ID,
  classOfPlace,
  homeworkStatus,
  howtoOf,
  placeOf,
  scheduleNext,
  scoresOf,
  weekPlan,
  type Answer,
  type Child,
  type Ctx,
  type Place,
} from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());
/** The person's question, as context for the wording only (never a source of facts). */
const question = z.string().max(500).optional();
const familyArgs = z.object({ question, nonce });
type FamilyArgs = z.infer<typeof familyArgs>;
/** The class's GV or TA, chuyên môn and the management. */
const STAFF = ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"] as const;

const QUESTION_ARG = {
  vi: "question: câu hỏi của người hỏi, nguyên văn (không bắt buộc).",
  en: "question: the person's question, word for word (optional).",
};
const FAMILY_ONLY = {
  vi: "Chỉ dùng khi phụ huynh, học viên hoặc người nhà hỏi trong nhóm của gia đình hay nhóm lớp; con được lấy từ nhóm, không từ câu hỏi, nên không có tham số lớp hay tên. Không bao giờ cho đáp án bài tập.",
  en: "Only for a parent, student or family member asking in their family's group or the class group; the child comes from the group, never from the words, so there is no class or name argument. Never gives answers to exercises.",
};

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("family-qa actions need their feature context");
  return ctx;
}

const UNKNOWN_CLASS = (classId: string): Bi => ({
  vi: `{{Me}} không thấy lớp ${classId}. {{You}} kiểm tra lại mã lớp giúp {{me}} nhé.`,
  en: `I cannot find class ${classId}. Please check the class code.`,
});

/** Said to a staff member who reaches a family form outside a family's group: the staff form takes the class and the name. */
const ASK_STAFF_FORM: Bi = {
  vi: "Thầy cô cho {{me}} biết lớp và tên học viên nhé, ví dụ “Minh lớp B2.2 còn thiếu bài gì”.",
  en: "Tell me the class and the student, for example “what is Minh in B2.2 missing”.",
};

/** The reply to a family member: written from the facts by the composer, checked against them; the template otherwise. */
async function composed(ctx: Ctx, answer: Answer, audience: ToneAudience, zaloId: string, q: string | undefined): Promise<Bi> {
  const template = ctx.templates.both(answer.template, answer.data);
  return ctx.pack.conversation.compose({ facts: answer.facts, audience, template, feature: FEATURE_ID, zaloId, ...(q === undefined ? {} : { question: q }) });
}

/** True when the account may speak in that family thread (`pipeline.replyKinds`, with the family switch). */
function voicedIn(ctx: Ctx, threadId: string): boolean {
  const kind = ctx.directory.group(threadId)?.kind;
  const kinds = replyKindsOf(ctx.pack.settings.effective<PipelineSettings>("pipeline")) as readonly string[];
  return kind !== undefined && kinds.includes(kind);
}

/**
 * A family read about one child. In the family's own thread: the answer there. In the class main group: the answer goes
 * to that child's family thread (never one child's facts in front of the class), and the main group hears only where it
 * went. Elsewhere a staff member is pointed to the staff form; anyone else gets nothing.
 */
async function aboutChild(actx: ActionCtx, a: FamilyArgs, tool: string, build: (ctx: Ctx, c: Child) => Answer): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const place = placeOf(ctx, r);
  if (place.kind === "family") {
    return biMessage(await composed(ctx, build(ctx, place.child), place.audience, r.zaloId, a.question));
  }
  if (place.kind === "main") {
    const child = place.child;
    if (child === undefined || !voicedIn(ctx, child.threadId)) return biMessage(ctx.templates.both("own-only", {}));
    const b = await composed(ctx, build(ctx, child), place.audience, r.zaloId, a.question);
    // In trial mode this is a draft; at night the outbox holds it until the morning.
    actx.send(
      { threadId: child.threadId, threadKind: "group", ...biText(b) },
      { priority: 1, idempotencyKey: `${FEATURE_ID}:${tool}:${child.classId}:${isoWeekVn(ctx.clock.now())}:${child.studentId}:${a.nonce}` },
    );
    return biMessage(ctx.templates.both("elsewhere", {}));
  }
  return isStaff(ctx, r.zaloId) ? biMessage(ASK_STAFF_FORM) : {};
}

/**
 * A family read about the class (class facts only), in the family's thread or the class main group. A tool's facts are
 * composed for the reader; a ready text (`Bi`, such as the management's own how-to) is passed on word for word.
 */
async function aboutClass(actx: ActionCtx, a: FamilyArgs, build: (ctx: Ctx, classId: string) => Answer | Bi): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const place: Place = placeOf(ctx, r);
  const classId = classOfPlace(place);
  if (classId === undefined || place.kind === "other") return isStaff(ctx, r.zaloId) ? biMessage(ASK_STAFF_FORM) : {};
  // A note the management saved for this class, its level or the centre ("lớp B2 nghỉ Tết từ 25/1 đến 5/2") answers first:
  // it is the centre's own word on the matter. Only family notes in scope and not expired; none matching: the tool's facts.
  if (a.question !== undefined && a.question.trim() !== "") {
    const fromNote = await familyAnswerFromNotes(ctx, { question: a.question, classId, audience: place.audience, zaloId: r.zaloId, feature: FEATURE_ID });
    if (fromNote) return biMessage(fromNote.reply);
  }
  const out = build(ctx, classId);
  if (!("template" in out)) return biMessage(out);
  return biMessage(await composed(ctx, out, place.audience, r.zaloId, a.question));
}

const STAFF_ROLES = new Set(["admin", "bql", "chuyen_mon", "gv", "ta", "staff"]);
const isStaff = (ctx: Ctx, zaloId: string): boolean => ctx.directory.rolesOf(zaloId).some((x) => STAFF_ROLES.has(x.role));

/** The student of the class a name means; a name that is unknown or fits several students is asked, never guessed. */
function studentIn(ctx: Ctx, classId: string, name: string): { ok: true; student: StudentRecord } | { ok: false; reply: Bi } {
  const roster = ctx.pack.students.list(classId);
  const m = matchStudent(name, roster.map((s) => ({ id: s.id, name: s.name })));
  const found = m.id === undefined ? undefined : roster.find((s) => s.id === m.id);
  if (found && m.score >= DEFAULT_THRESHOLDS.apply) return { ok: true, student: found };
  const close = [m.id, ...m.alternatives.map((x) => x.id)].flatMap((id) => roster.filter((s) => s.id === id).map((s) => s.name));
  if (close.length > 0) {
    const names = close.join(", ");
    return {
      ok: false,
      reply: { vi: `“${name}” trong lớp ${classId} có thể là: ${names}. {{You}} ghi rõ họ tên giúp {{me}} nhé.`, en: `“${name}” in class ${classId} could be: ${names}. Please write the full name.` },
    };
  }
  return { ok: false, reply: { vi: `{{Me}} không thấy bạn nào tên “${name}” trong danh sách lớp ${classId}.`, en: `I cannot find anyone called “${name}” on the class list of ${classId}.` } };
}

/** A staff form about one student: the template answer from the same facts (no composer: staff read plain facts). */
function staffAboutStudent(actx: ActionCtx, classId: string, student: string, build: (ctx: Ctx, studentId: string, classId: string) => Answer): Promise<ActionResult> {
  const ctx = needCtx(actx);
  if (!ctx.pack.classes.get(classId)) return Promise.resolve(biMessage(UNKNOWN_CLASS(classId)));
  const st = studentIn(ctx, classId, student);
  if (!st.ok) return Promise.resolve(biMessage(st.reply));
  const answer = build(ctx, st.student.id, classId);
  // Staff read the full name, so two students with the same given name are never confused.
  return Promise.resolve(biMessage(ctx.templates.both(answer.template, { ...answer.data, name: st.student.name })));
}

function staffAboutClass(actx: ActionCtx, classId: string, build: (ctx: Ctx, classId: string) => Answer | Bi): Promise<ActionResult> {
  const ctx = needCtx(actx);
  if (!ctx.pack.classes.get(classId)) return Promise.resolve(biMessage(UNKNOWN_CLASS(classId)));
  const out = build(ctx, classId);
  return Promise.resolve(biMessage("template" in out ? ctx.templates.both(out.template, out.data) : out));
}

const staffStudentArgs = z.object({ classId: zClassId, student: z.string().min(1).max(100), nonce });
const staffClassArgs = z.object({ classId: zClassId, nonce });

/** Shared flags of a family read: no read-back, no approval, read-only; the bus and the access table check them. */
const FAMILY_READ = { family: "read" as const, readOnly: true, noConfirm: true, reach: "read" as const, permission: ["everyone"] as PermissionRule[] };
/** Shared flags of a staff read. */
const STAFF_READ = { readOnly: true, noConfirm: true, reach: "read" as const, permission: [...STAFF] as PermissionRule[] };

const desc = (vi: string, en: string, family: boolean): Bi =>
  family ? { vi: `${vi} ${FAMILY_ONLY.vi} ${QUESTION_ARG.vi}`, en: `${en} ${FAMILY_ONLY.en} ${QUESTION_ARG.en}` } : { vi, en };

// --- homework.status -----------------------------------------------------------------------------------------------------------

export const homeworkStatusAction = defineAction({
  id: "homework.status",
  feature: FEATURE_ID,
  ...FAMILY_READ,
  classWide: true,
  description: desc(
    "Bài tập tuần này của con: đã nộp bài nào, còn thiếu bài nào, hạn nộp khi nào. Hỏi trong nhóm lớp thì {{me}} trả lời riêng trong nhóm của gia đình.",
    "This week's homework of the child: what was handed in, what is missing, when it is due. Asked in the class group, the answer goes to the family's own group.",
    true,
  ),
  examples: [
    { vi: "Con em tuần này còn thiếu bài gì không ạ?", en: "Is my child missing any homework this week?" },
    { vi: "Anh ơi hạn nộp workbook khi nào?", en: "When is the workbook due?" },
    { vi: "Em nộp bài rồi đó", en: "I already handed it in" },
  ],
  args: familyArgs,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a: FamilyArgs) => aboutChild(actx, a, "homework.status", (ctx, c) => homeworkStatus(ctx, c.studentId, c.classId)),
});

export const homeworkStatusStaffAction = defineAction({
  id: "homework.status.staff",
  feature: FEATURE_ID,
  ...STAFF_READ,
  description: desc(
    "Bài tập tuần này của một học viên: đã nộp, còn thiếu, hạn nộp. Chỉ đọc. classId: mã lớp như B2.2; student: tên học viên, nguyên văn.",
    "One student's homework this week: handed in, missing, due dates. Read-only. classId: a class code such as B2.2; student: the student's name, word for word.",
    false,
  ),
  examples: [{ vi: "Minh lớp B2.2 tuần này còn thiếu bài gì?", en: "what is Minh in B2.2 missing this week?" }],
  verbatim: ["student"],
  grounded: ["classId"],
  args: staffStudentArgs,
  scope: (a) => a.classId,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  run: (actx, a) => staffAboutStudent(actx, a.classId, a.student, homeworkStatus),
});

// --- schedule.next ---------------------------------------------------------------------------------------------------------

export const scheduleNextAction = defineAction({
  id: "schedule.next",
  feature: FEATURE_ID,
  ...FAMILY_READ,
  classWide: true,
  description: desc(
    "Lịch học sắp tới của lớp: các buổi trong 7 ngày tới, buổi nghỉ, đợt nghỉ lễ, link Zoom hôm nay cô đã gửi chưa.",
    "The class's coming lessons: those of the next 7 days, cancelled lessons, holidays, whether today's Zoom link was posted.",
    true,
  ),
  examples: [
    { vi: "Lịch học tuần này thế nào ạ? Lễ có nghỉ không?", en: "What's the timetable this week? Any holiday?" },
    { vi: "Link Zoom tối nay đâu ạ?", en: "Where's tonight's Zoom link?" },
  ],
  args: familyArgs,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a: FamilyArgs) => aboutClass(actx, a, scheduleNext),
});

export const scheduleNextStaffAction = defineAction({
  id: "schedule.next.staff",
  feature: FEATURE_ID,
  ...STAFF_READ,
  description: desc(
    "Các buổi học sắp tới của một lớp (7 ngày tới), buổi nghỉ và đợt nghỉ. Chỉ đọc. classId: mã lớp như B2.2.",
    "A class's coming lessons (next 7 days), cancelled lessons and breaks. Read-only. classId: a class code such as B2.2.",
    false,
  ),
  examples: [{ vi: "B2.2 tuần này học những buổi nào?", en: "which lessons does B2.2 have this week?" }],
  grounded: ["classId"],
  args: staffClassArgs,
  scope: (a) => a.classId,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  run: (actx, a) => staffAboutClass(actx, a.classId, scheduleNext),
});

// --- week.plan -------------------------------------------------------------------------------------------------------------

export const weekPlanAction = defineAction({
  id: "week.plan",
  feature: FEATURE_ID,
  ...FAMILY_READ,
  classWide: true,
  description: desc(
    "Tuần này lớp học gì: kế hoạch tuần đã đăng lên nhóm lớp (chưa đăng thì nói cô sẽ gửi).",
    "What the class does this week: the weekly plan posted in the class group (not posted yet: the teacher will send it).",
    true,
  ),
  examples: [{ vi: "Tuần này các con học gì ạ?", en: "What are the children learning this week?" }],
  args: familyArgs,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a: FamilyArgs) => aboutClass(actx, a, weekPlan),
});

export const weekPlanStaffAction = defineAction({
  id: "week.plan.staff",
  feature: FEATURE_ID,
  ...STAFF_READ,
  description: desc(
    "Kế hoạch tuần này của một lớp như đã đăng lên nhóm lớp. Chỉ đọc. classId: mã lớp như B2.2.",
    "A class's plan for this week as posted in its main group. Read-only. classId: a class code such as B2.2.",
    false,
  ),
  examples: [{ vi: "Kế hoạch tuần này của B2.2 đã đăng chưa?", en: "has B2.2's plan for this week been posted?" }],
  grounded: ["classId"],
  args: staffClassArgs,
  scope: (a) => a.classId,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  run: (actx, a) => staffAboutClass(actx, a.classId, weekPlan),
});

// --- howto -----------------------------------------------------------------------------------------------------------------

/** The text BQL set for the class's level, word for word; nothing set → a line to the family and one alert to BQL. */
function howtoAnswer(ctx: Ctx, classId: string): Bi {
  const text = howtoOf(ctx, classId);
  if (text !== undefined) return ctx.templates.both("howto", { text });
  const level = ctx.pack.classes.get(classId)?.level ?? levelOf(classId) ?? "?";
  ctx.pack.alert({
    level: "warn",
    key: `family-qa:howto-missing:${level}`,
    titleVi: `Chưa có hướng dẫn nộp bài cho trình độ ${level}`,
    detailVi: `Một gia đình lớp ${classId} hỏi cách nộp bài hoặc file sách, nhưng mục “Hướng dẫn cho gia đình” của trình độ ${level} còn trống. Nhờ ban quản lý trả lời gia đình và điền nội dung ở mục Cài đặt (family-qa.howto.${level}).`,
    titleEn: `No homework how-to for level ${level}`,
    detailEn: `A family of class ${classId} asked how to hand in homework or for the book files, but the family how-to of level ${level} is empty. Please answer the family and fill it in under Settings (family-qa.howto.${level}).`,
  });
  return ctx.templates.both("howto-missing", {});
}

export const howtoAction = defineAction({
  id: "howto",
  feature: FEATURE_ID,
  ...FAMILY_READ,
  classWide: true,
  description: desc(
    "Cách nộp bài, file sách và tài liệu của lớp, đúng nội dung ban quản lý đã soạn cho trình độ của lớp.",
    "How to hand in homework, the book files and materials, exactly as the management wrote them for the class's level.",
    true,
  ),
  examples: [{ vi: "Cho em xin file sách / hướng dẫn nộp bài", en: "Can I have the book files / how to hand in homework?" }],
  args: familyArgs,
  idempotencyKey: (a) => a.nonce,
  // The management's own text with its links, word for word: never rephrased.
  run: (actx, a: FamilyArgs) => aboutClass(actx, a, howtoAnswer),
});

export const howtoStaffAction = defineAction({
  id: "howto.staff",
  feature: FEATURE_ID,
  ...STAFF_READ,
  description: desc(
    "Nội dung hướng dẫn nộp bài, file sách đang gửi cho gia đình của một lớp (theo trình độ). Chỉ đọc. classId: mã lớp như B2.2.",
    "The how-to and book files text families of a class get (per level). Read-only. classId: a class code such as B2.2.",
    false,
  ),
  examples: [{ vi: "Hướng dẫn nộp bài của lớp B2.2 đang là gì?", en: "what is the homework how-to for B2.2?" }],
  grounded: ["classId"],
  args: staffClassArgs,
  scope: (a) => a.classId,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  run: (actx, a) =>
    staffAboutClass(actx, a.classId, (ctx, classId) => {
      const text = howtoOf(ctx, classId);
      return text !== undefined
        ? ctx.templates.both("howto", { text })
        : { vi: `Chưa có hướng dẫn cho trình độ của lớp ${classId}. Ban quản lý điền ở mục Cài đặt (family-qa.howto).`, en: `Nothing is set for the level of ${classId}. The management fills it in under Settings (family-qa.howto).` };
    }),
});

// --- scores.mine -----------------------------------------------------------------------------------------------------------

export const scoresMineAction = defineAction({
  id: "scores.mine",
  feature: FEATURE_ID,
  ...FAMILY_READ,
  classWide: true,
  description: desc(
    "Điểm bài tập của con trong các bảng thống kê tuần đã gửi lên nhóm lớp (chỉ điểm đã công bố; chưa có thì nói chưa có). Không nhận xét năng lực.",
    "The child's homework scores in the weekly stats already posted in the class group (posted scores only; none yet: says so). Never judges ability.",
    true,
  ),
  examples: [
    { vi: "Điểm workbook tuần trước của cháu bao nhiêu?", en: "What was my child's workbook score last week?" },
    { vi: "Con em học có tiến bộ không ạ?", en: "Is my child improving?" },
  ],
  args: familyArgs,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a: FamilyArgs) => aboutChild(actx, a, "scores.mine", (ctx, c) => scoresOf(ctx, c.studentId, c.classId)),
});

export const scoresMineStaffAction = defineAction({
  id: "scores.mine.staff",
  feature: FEATURE_ID,
  ...STAFF_READ,
  description: desc(
    "Điểm bài tập các tuần gần đây của một học viên (đã gửi nhóm lớp, và điểm tuần này, tuần trước chưa gửi). Chỉ đọc. classId: mã lớp như B2.2; student: tên học viên, nguyên văn.",
    "A student's homework scores of recent weeks (posted, and this or last week's not posted yet). Read-only. classId: a class code such as B2.2; student: the student's name, word for word.",
    false,
  ),
  examples: [{ vi: "Điểm của An lớp B2.2 mấy tuần nay thế nào?", en: "how are An's scores in B2.2 lately?" }],
  verbatim: ["student"],
  grounded: ["classId"],
  args: staffStudentArgs,
  scope: (a) => a.classId,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  run: (actx, a) => staffAboutStudent(actx, a.classId, a.student, (ctx, id, cls) => scoresOf(ctx, id, cls, { all: true })),
});

export const familyQaActions: AnyActionDef[] = [
  homeworkStatusAction,
  homeworkStatusStaffAction,
  scheduleNextAction,
  scheduleNextStaffAction,
  weekPlanAction,
  weekPlanStaffAction,
  howtoAction,
  howtoStaffAction,
  scoresMineAction,
  scoresMineStaffAction,
];

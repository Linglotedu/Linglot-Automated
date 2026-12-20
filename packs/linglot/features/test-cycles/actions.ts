import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { visibleClasses } from "../../src/visible-classes.js";
import { FEATURE_ID, statusText, type Ctx } from "./engine.js";
import { hearExam, teacherClassOf } from "./exams.js";
import { feesCollected, feesOpen } from "./fees.js";
import type { ExamSays } from "./parse.js";

const nonce = z.string().min(1).default(() => randomUUID());
/** Asked without a class: every staff role may ask; `run` keeps a GV or TA to their own classes. Never a family tool. */
const ANY_READERS = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"] as const;

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("test-cycles actions need their feature context");
  return ctx;
}

const statusArgs = z.object({ classId: zClassId.optional(), onlyMissing: z.boolean().optional(), nonce });
type StatusArgs = z.infer<typeof statusArgs>;

/** The classes asked about: the named one when the person may see it, else all they may see. A refusal says what next. */
function classesFor(ctx: Ctx, actx: ActionCtx, classId: string | undefined): { ok: true; classes: string[] } | { ok: false; reply: Bi } {
  const mine = visibleClasses(ctx, actx.requester);
  if (classId !== undefined) {
    if (mine.includes(classId)) return { ok: true, classes: [classId] };
    return ctx.pack.classes.get(classId)?.status === "active"
      ? { ok: false, reply: { vi: `Lớp ${classId} không phải lớp của {{you}}, nên {{me}} không xem được giúp {{you}}.`, en: `${classId} is not one of your classes, so I cannot show it.` } }
      : { ok: false, reply: { vi: `{{Me}} không thấy lớp ${classId} đang học. {{You}} kiểm tra lại mã lớp giúp {{me}} nhé.`, en: `I cannot find an active class ${classId}. Please check the class code.` } };
  }
  if (mine.length === 0) return { ok: false, reply: { vi: "{{Me}} không thấy lớp nào đang học của {{you}}.", en: "I cannot find an active class of yours." } };
  return { ok: true, classes: mine };
}

export const statusAction = defineAction({
  id: "tests.status",
  feature: FEATURE_ID,
  description: {
    vi: "Bài kiểm tra giữa kỳ và cuối kỳ của khóa đang học: buổi thứ mấy, ngày nào, và đã nhập điểm, nhận xét cho bao nhiêu học viên. Dùng cho “khi nào thi giữa kỳ?” và “lớp nào chưa nhập điểm thi?” (onlyMissing = true: chỉ lớp và học viên còn thiếu điểm). Chỉ đọc. Giáo viên, trợ giảng chỉ xem lớp mình. classId: mã lớp như B2.2 nếu người hỏi nói.",
    en: "The midterm and final tests of the class's current course: which session, which date, and for how many students the scores and comments are entered. For “when is the midterm?” and “which classes have not entered test scores?” (onlyMissing = true: only classes and students still missing a score). Read-only. A GV or TA sees their own classes. classId: a class code such as B2.2 when given.",
  },
  examples: [
    { vi: "B2.2 khi nào thi giữa kỳ?", en: "when is the midterm for B2.2?" },
    { vi: "Lớp nào chưa nhập điểm thi?", en: "which classes have not entered test scores?" },
  ],
  readOnly: true,
  grounded: ["classId"],
  reach: "read",
  args: statusArgs,
  permission: [...ANY_READERS],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: StatusArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const c = classesFor(ctx, actx, a.classId);
    if (!c.ok) return Promise.resolve(biMessage(c.reply));
    return Promise.resolve(biMessage(statusText(ctx, c.classes, a.onlyMissing === true)));
  },
});

// --- exam.schedule: what a teacher says about an exam ----------------------------------------------------------------------------

const TRIAL: Bi = { vi: "(Chế độ thử: {{me}} chưa ghi gì.) ", en: "(Trial mode: nothing was recorded.) " };

const scheduleArgs = z.object({
  classId: zClassId.optional(),
  kind: z.enum(["midterm", "final"]).optional(),
  when: z.enum(["as-asked", "session", "date", "this-week", "next-week", "week-after-next", "weeks-later", "unknown", "paper-ready"]),
  session: z.number().int().min(1).max(200).optional(),
  day: z.number().int().min(1).max(31).optional(),
  month: z.number().int().min(1).max(12).optional(),
  weeks: z.number().int().min(1).max(12).optional(),
  nonce,
});
type ScheduleArgs = z.infer<typeof scheduleArgs>;

function saysOf(a: ScheduleArgs): ExamSays {
  switch (a.when) {
    case "as-asked":
      return { what: "keep" };
    case "session":
      return a.session === undefined ? { what: "move" } : { what: "session", n: a.session };
    case "date":
      return a.day === undefined || a.month === undefined ? { what: "move" } : { what: "date", d: a.day, m: a.month };
    case "this-week":
      return { what: "week", ahead: 0, moved: false };
    case "next-week":
      return { what: "week", ahead: 1, moved: false };
    case "week-after-next":
      return { what: "week", ahead: 2, moved: false };
    case "weeks-later":
      return a.weeks === undefined ? { what: "move" } : { what: "later", weeks: a.weeks };
    case "unknown":
      return { what: "unknown" };
    case "paper-ready":
      return { what: "paper" };
  }
}

const threadOf = (actx: ActionCtx): string => (actx.requester.kind === "person" ? actx.requester.threadId : "");

export const scheduleAction = defineAction({
  id: "exam.schedule",
  feature: FEATURE_ID,
  description: {
    vi: "Giáo viên nói lớp thi giữa kỳ, cuối kỳ khi nào, hoặc đề thi đã xong: trả lời câu hỏi của Vinh hay tự báo. Ghi lại và nhắc theo lịch mới. when: as-asked = giữ đúng lịch Vinh vừa hỏi (“thi luôn”, “đúng rồi”); session = buổi thứ mấy (session); date = ngày (day, month); this-week, next-week, week-after-next = tuần này, tuần sau, tuần sau nữa, tính từ hôm nay; weeks-later = lùi thêm mấy tuần (weeks); unknown = chưa biết, thứ 2 sau hỏi lại; paper-ready = làm đề xong. Không rõ là khi nào thì hỏi lại, không đoán. kind: midterm hoặc final nếu người nói nêu; classId: mã lớp nếu nêu, trong nhóm giáo viên thì bỏ trống.",
    en: "A teacher says when the class sits its midterm or final, or that the paper is ready: an answer to Vinh's question, or unasked. It is noted and the reminders follow it. when: as-asked = the date Vinh just asked about (“as planned”); session = a session number (session); date = a date (day, month); this-week, next-week, week-after-next, counted from today; weeks-later = so many weeks later (weeks); unknown = not known yet, asked again next Monday; paper-ready = the paper is done. When it is not clear which, ask; never guess. kind: midterm or final when named; classId: the class code when named, empty in a teacher group.",
  },
  examples: [
    { vi: "B1.9 thi giữa kỳ buổi 14", en: "the B1.9 midterm is in session 14" },
    { vi: "Đề thi cuối kỳ B1.9 xong rồi", en: "the final paper of B1.9 is ready" },
  ],
  grounded: ["classId"],
  reach: "class",
  args: scheduleArgs,
  permission: [...ANY_READERS],
  scope: (a) => a.classId,
  // A note of what a teacher said, changed by saying it again: no read-back.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: ScheduleArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const c = classesFor(ctx, actx, a.classId ?? teacherClassOf(ctx, threadOf(actx)));
    if (!c.ok) return Promise.resolve(biMessage(c.reply));
    const classId = c.classes[0] as string;
    if (c.classes.length > 1) return Promise.resolve(biMessage({ vi: "{{You}} nói lớp nào giúp {{me}} với ạ?", en: "Which class is it, please?" }));
    if (actx.mode === "shadow") return Promise.resolve(biMessage({ vi: `${TRIAL.vi}Lớp ${classId}.`, en: `${TRIAL.en}Class ${classId}.` }));
    const by = actx.requester.kind === "person" ? actx.requester.zaloId : actx.requester.kind;
    const r = hearExam(ctx, { classId, says: saysOf(a), by, ...(a.kind !== undefined ? { kind: a.kind } : {}) });
    return Promise.resolve(biMessage(r?.text ?? { vi: `Lớp ${classId} sắp tới chưa có bài thi nào, {{you}} nói giúp {{me}} là giữa kỳ hay cuối kỳ ạ?`, en: `${classId} has no exam coming up. Do you mean the midterm or the final?` }));
  },
});

// --- fees.collected: the management says the next fees are in ---------------------------------------------------------------------

const feesArgs = z.object({ classId: zClassId.optional(), nonce });
type FeesArgs = z.infer<typeof feesArgs>;

export const feesAction = defineAction({
  id: "fees.collected",
  feature: FEATURE_ID,
  description: {
    vi: "Ban quản lý báo đã thu xong học phí đợt tiếp theo của một lớp: Vinh thôi nhắc. Chỉ dùng khi họ nói đã thu xong cả lớp, không dùng cho một gia đình. classId: mã lớp nếu nêu.",
    en: "The management says the next fees of a class are all in: Vinh stops reminding. Only when they say the whole class is done, never for one family. classId: the class code when named.",
  },
  examples: [{ vi: "B1.9 đã thu xong", en: "the fees of B1.9 are in" }],
  grounded: ["classId"],
  reach: "class",
  args: feesArgs,
  permission: ["role:bql"],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: FeesArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const open = feesOpen(ctx);
    const classId = a.classId ?? (open.length === 1 ? open[0] : undefined);
    if (classId === undefined) {
      return Promise.resolve(
        biMessage(
          open.length === 0
            ? { vi: "Dạ hiện {{me}} không còn nhắc thu học phí lớp nào ạ.", en: "I am not reminding about any class's fees now." }
            : { vi: `Dạ lớp nào thu xong rồi ạ: ${open.join(", ")}?`, en: `Which class is it: ${open.join(", ")}?` },
        ),
      );
    }
    if (ctx.pack.classes.get(classId)?.status !== "active") return Promise.resolve(biMessage({ vi: `{{Me}} không thấy lớp ${classId} đang học. {{You}} kiểm tra lại mã lớp giúp {{me}} nhé.`, en: `I cannot find an active class ${classId}. Please check the class code.` }));
    if (actx.mode === "shadow") return Promise.resolve(biMessage({ vi: `${TRIAL.vi}Lớp ${classId}.`, en: `${TRIAL.en}Class ${classId}.` }));
    return Promise.resolve(biMessage(feesCollected(ctx, classId, actx.requester.kind === "person" ? actx.requester.zaloId : actx.requester.kind)));
  },
});

export const testCyclesActions: AnyActionDef[] = [statusAction, scheduleAction, feesAction];

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { visibleClasses } from "../../src/visible-classes.js";
import { FEATURE_ID, statusText, type Ctx } from "./engine.js";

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

export const testCyclesActions: AnyActionDef[] = [statusAction];

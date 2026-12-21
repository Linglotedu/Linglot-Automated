import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { zSaidClass } from "../../src/class-id.js";
import { notDone, staffTool } from "../../src/coping.js";
import { maySeeClass, visibleClasses } from "../../src/visible-classes.js";
import { FEATURE_ID, findMakeUps, gave, leftOf, order, whoOf, type Ctx } from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());
/** Asked without a class: every staff role may, and `run` keeps a teacher to their own classes. Never a family tool. */
const ANY_STAFF = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"] as const;
const TRIAL: Bi = { vi: "(Chế độ thử) {{Me}} hiểu rồi, bật tính năng kèm bù lên thì {{me}} mới ghi và giao ạ.", en: "(Trial mode) Understood; I record and assign it once the make-up feature is switched on." };

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("make-up actions need their feature context");
  return ctx;
}
const byOf = (actx: ActionCtx): string => (actx.requester.kind === "person" ? actx.requester.zaloId : actx.requester.kind);

/** The classes meant: the one named, the one whose teacher group this is, else all the person may see. Empty when they may not see it. */
function classesOf(ctx: Ctx, actx: ActionCtx, classId: string | undefined): string[] {
  const mine = visibleClasses(ctx, actx.requester);
  const here = actx.requester.kind === "person" ? ctx.directory.group(actx.requester.threadId) : null;
  const one = classId ?? (here?.kind === "teachers" && here.confirmed ? here.classId : undefined);
  return one === undefined ? mine : maySeeClass(ctx, actx.requester, one) ? [one] : [];
}

const orderArgs = z.object({
  classId: zSaidClass.optional(),
  student: z.string().min(1).max(80).optional(),
  lessons: z.number().int().min(0).max(20),
  /** Only a number was said: an answer while one student waits for it, nothing otherwise. */
  bare: z.literal(true).optional(),
  nonce,
});
type OrderArgs = z.infer<typeof orderArgs>;

export const orderAction = staffTool(defineAction({
  id: "makeup.order",
  feature: FEATURE_ID,
  description: {
    vi: "Cô Hà hoặc cô Hiền chốt số buổi kèm bù cho một học viên nghỉ 2 buổi liền mà Vinh đã hỏi: Vinh giao ngay cho nhóm giáo viên của lớp. lessons: số buổi, 0 là không kèm. student: tên học viên nguyên văn; classId: mã lớp nếu nêu.",
    en: "The management decides how many make-up lessons a student who missed two lessons in a row gets, after Vinh asked: he then gives the task to the class's teacher group. lessons: how many, 0 for none. student: the name word for word; classId: the class code when named.",
  },
  examples: [{ vi: "Khôi kèm 1 buổi nhé", en: "Khôi gets 1 make-up lesson" }, { vi: "bạn An không cần kèm đâu em", en: "An needs no make-up" }],
  verbatim: ["student"],
  grounded: ["classId"],
  reach: "class",
  args: orderArgs,
  permission: ["role:bql"],
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => (a.lessons === 0 ? `Không kèm bù cho ${a.student ?? "học viên đang chờ"}` : `Giao giáo viên kèm bù ${a.lessons} buổi cho ${a.student ?? "học viên đang chờ"}`),
  describeEn: (a) => (a.lessons === 0 ? `No make-up lessons for ${a.student ?? "the student waiting"}` : `Ask the teachers for ${a.lessons} make-up lesson(s) for ${a.student ?? "the student waiting"}`),
  run(actx, a: OrderArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const classIds = classesOf(ctx, actx, a.classId);
    const waiting = findMakeUps(ctx, "asked", classIds, a.student);
    if (waiting.length === 0) {
      if (a.bare) return Promise.resolve({});
      const decided = a.student === undefined ? [] : findMakeUps(ctx, "ordered", classIds, a.student);
      const d = decided.length === 1 ? decided[0] : undefined;
      return Promise.resolve(
        d
          ? notDone({ vi: `Dạ ${whoOf(ctx, [d])} đã chốt ${d.ordered ?? 0} buổi và {{me}} giao giáo viên rồi ạ, còn ${leftOf(d)} buổi chưa kèm.`, en: `${whoOf(ctx, [d])} was settled before: ${d.ordered ?? 0}, with ${leftOf(d)} still to give.` }, { why: "đã chốt từ trước", facts: { ordered: d.ordered ?? 0, left: leftOf(d) } })
          : notDone({ vi: `Dạ {{me}} chưa thấy bạn nào${a.student !== undefined ? ` tên ${a.student}` : ""} nghỉ hai buổi liền đang chờ chốt kèm bù ạ. {{You}} muốn {{me}} nhắn giáo viên lớp kèm bạn không?`, en: `No student${a.student !== undefined ? ` called ${a.student}` : ""} who missed two lessons in a row is waiting for a decision. Shall I ask the class's teachers to give the lessons?` }, { why: "không có bạn nào đang chờ chốt kèm bù khớp với tin này", need: "tên bạn và lớp; muốn giao ngay thì nhắn giáo viên (notebook.ask)" }),
      );
    }
    const m = waiting[0];
    if (waiting.length > 1 || !m) return Promise.resolve(notDone({ vi: `{{You}} chốt cho bạn nào ạ: ${whoOf(ctx, waiting)}?`, en: `Which student is it for: ${whoOf(ctx, waiting)}?` }, { why: "nhiều bạn đang chờ chốt", need: "tên học viên", facts: { candidates: whoOf(ctx, waiting) } }));
    if (actx.mode === "shadow") return Promise.resolve(biMessage(TRIAL));
    return Promise.resolve(biMessage(order(ctx, m, a.lessons, byOf(actx)) ?? { vi: "Dạ việc này chốt trước đó rồi ạ.", en: "This was settled before." }));
  },
}));

const doneArgs = z.object({
  classId: zSaidClass.optional(),
  student: z.string().min(1).max(80).optional(),
  session: z.number().int().min(1).max(200).optional(),
  lessons: z.number().int().min(1).max(20).optional(),
  all: z.literal(true).optional(),
  nonce,
});
type DoneArgs = z.infer<typeof doneArgs>;

export const doneAction = staffTool(defineAction({
  id: "makeup.done",
  feature: FEATURE_ID,
  description: {
    vi: "Giáo viên báo đã kèm bù xong một buổi (hay mấy buổi) cho học viên: Vinh đánh dấu và thôi nhắc khi đủ. Chỉ dùng khi đã dạy rồi, không dùng khi mới hẹn. student: tên học viên nguyên văn; session: buổi học được bù nếu nêu (“kèm buổi 12”); lessons: số buổi vừa kèm nếu hơn một; all = true khi nói đã kèm đủ; classId: mã lớp nếu nêu.",
    en: "A teacher says a make-up lesson (or several) was given to a student: Vinh ticks it off and stops reminding once all are given. Only for lessons already given, not for planned ones. student: the name word for word; session: the lesson made up for, when named; lessons: how many were given, when more than one; all = true when they say all are done; classId: the class code when named.",
  },
  examples: [{ vi: "Cô kèm Khôi buổi 12 rồi", en: "I gave Khôi the make-up for session 12" }, { vi: "hôm qua chị dạy bù cho An xong rồi nhé", en: "I gave An the make-up lesson yesterday" }],
  verbatim: ["student"],
  grounded: ["classId"],
  reach: "class",
  args: doneArgs,
  permission: [...ANY_STAFF],
  scope: (a) => a.classId,
  // A note of what a teacher did: no read-back.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: DoneArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const classIds = classesOf(ctx, actx, a.classId);
    const open = findMakeUps(ctx, "ordered", classIds, a.student);
    const m = open[0];
    if (!m) {
      const was = a.student === undefined ? [] : findMakeUps(ctx, "done", classIds, a.student);
      return Promise.resolve(
        was.length > 0
          ? biMessage({ vi: `Dạ {{me}} ghi ${whoOf(ctx, was.slice(-1))} kèm đủ rồi ạ.`, en: `${whoOf(ctx, was.slice(-1))} is down as having had all the make-up lessons.` })
          : notDone({ vi: `Dạ {{me}} chưa thấy ${a.student !== undefined ? `“${a.student}”` : "bạn nào"} trong các bạn đang cần kèm bù ạ.${a.student === undefined ? " {{You}} kèm bạn nào ạ?" : ""}`, en: `I do not see ${a.student !== undefined ? `“${a.student}”` : "anyone"} among the students with make-up lessons to give.${a.student === undefined ? " Whom did you teach?" : ""}` }, { why: "không có buổi kèm nào đang chờ khớp với tin này", ...(a.student === undefined ? { need: "tên học viên" } : {}) }),
      );
    }
    if (open.length > 1) return Promise.resolve(notDone({ vi: `{{You}} kèm bạn nào rồi ạ: ${whoOf(ctx, open)}?`, en: `Which student was it: ${whoOf(ctx, open)}?` }, { why: "nhiều bạn đang cần kèm", need: "tên học viên", facts: { candidates: whoOf(ctx, open) } }));
    if (actx.mode === "shadow") return Promise.resolve(biMessage(TRIAL));
    return Promise.resolve(biMessage(gave(ctx, m, { ...(a.session !== undefined ? { n: a.session } : {}), ...(a.lessons !== undefined ? { count: a.lessons } : {}), ...(a.all ? { all: true } : {}) }, byOf(actx))));
  },
}));

const listArgs = z.object({ classId: zSaidClass.optional(), nonce });
type ListArgs = z.infer<typeof listArgs>;

export const listAction = staffTool(defineAction({
  id: "makeup.list",
  feature: FEATURE_ID,
  description: {
    vi: "Những học viên đang chờ chốt kèm bù và đang còn buổi kèm chưa dạy. Chỉ đọc. Giáo viên chỉ xem lớp mình. classId: mã lớp nếu nêu.",
    en: "The students waiting for a decision on make-up lessons, and those with lessons still to be given. Read-only. A teacher sees their own classes. classId: the class code when named.",
  },
  examples: [{ vi: "Còn bạn nào chưa kèm bù không?", en: "who still needs make-up lessons?" }, { vi: "lớp B2.2 ai đang phải học bù", en: "who in B2.2 has make-up lessons to come?" }],
  readOnly: true,
  grounded: ["classId"],
  reach: "read",
  args: listArgs,
  permission: [...ANY_STAFF],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: ListArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const classIds = classesOf(ctx, actx, a.classId);
    const lines: Bi[] = [
      ...findMakeUps(ctx, "asked", classIds, undefined).map((m) => ({ vi: `- ${whoOf(ctx, [m])}: nghỉ ${m.missed.length} buổi liền, chờ chốt số buổi kèm`, en: `- ${whoOf(ctx, [m])}: missed ${m.missed.length} lessons in a row, waiting for a decision` })),
      ...findMakeUps(ctx, "ordered", classIds, undefined).map((m) => ({ vi: `- ${whoOf(ctx, [m])}: còn ${leftOf(m)}/${m.ordered ?? 0} buổi chưa kèm`, en: `- ${whoOf(ctx, [m])}: ${leftOf(m)} of ${m.ordered ?? 0} still to give` })),
    ];
    if (lines.length === 0) return Promise.resolve(biMessage({ vi: "Dạ hiện không còn bạn nào cần kèm bù ạ.", en: "No student needs a make-up lesson now." }));
    return Promise.resolve(biMessage({ vi: ["Kèm bù đang có:", ...lines.map((l) => l.vi)].join("\n"), en: ["Make-up lessons:", ...lines.map((l) => l.en)].join("\n") }));
  },
}));

export const makeUpActions: AnyActionDef[] = [orderAction, doneAction, listAction];

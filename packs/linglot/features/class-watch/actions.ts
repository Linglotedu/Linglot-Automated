import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, isoWeekVn, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { resolveName } from "../../src/matching.js";
import { visibleClasses } from "../../src/visible-classes.js";
import { ddmmOfDate, FEATURE_ID, newStudentLine, newStudentsOf, type Ctx } from "./engine.js";
import type { ClassWatchSettings } from "./settings.js";

export const DONE_APPLY = "rotation.done.apply";

const nonce = z.string().min(1).default(() => randomUUID());
/** Asked without a class: every staff role may ask; `run` keeps a GV or TA to their own classes. Never a family tool. */
const ANY_READERS = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"] as const;
/** The turn is the GV's (a TA may not mark it done); the management may, for the record. */
const TURN_OWNERS = ["role:bql", "role:admin", "role:gv(own-class)"] as const;
const TRIAL: Bi = { vi: "(Chế độ thử: chưa có lượt chấm nào được lưu.) ", en: "(Trial mode: no turn is stored yet.) " };

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("class-watch actions need their feature context");
  return ctx;
}

const byOf = (actx: ActionCtx): string => (actx.requester.kind === "person" ? actx.requester.zaloId : actx.requester.kind);
const prefix = (actx: ActionCtx, b: Bi): Bi => (actx.mode === "shadow" ? { vi: `${TRIAL.vi}${b.vi}`, en: `${TRIAL.en}${b.en}` } : b);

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

const nameOf = (ctx: Ctx, id: string): string => ctx.pack.students.get(id)?.name ?? id;

// --- rotation.who -----------------------------------------------------------------------------------------------------------

const classArgs = z.object({ classId: zClassId.optional(), nonce });
type ClassArgs = z.infer<typeof classArgs>;

/** This week's turn of each class: the student, done or not; before Monday's message, who will likely be picked. */
export function whoText(ctx: Ctx, classes: string[], shadow: boolean): Bi {
  const week = isoWeekVn(ctx.clock.now());
  const monday = ddmmOfDate(mondayOfIsoWeek(week));
  const vi = [`Lượt chấm tay tuần ${monday} (Điều 7.4):`];
  const en = [`Hand-graded turn, week of ${monday} (Điều 7.4):`];
  for (const c of classes) {
    const turn = shadow ? undefined : ctx.pack.rotation.turnOf(c, week);
    if (turn) {
      const name = nameOf(ctx, turn.studentId);
      vi.push(`- ${c}: ${name}, ${turn.doneAt ? "đã chấm xong" : "chưa chấm xong"}`);
      en.push(`- ${c}: ${name}, ${turn.doneAt ? "done" : "not done yet"}`);
      continue;
    }
    const next = ctx.pack.rotation.next(c, week, { newDays: ctx.settings.get<ClassWatchSettings>(c).rotation.newDays });
    if (next === undefined) {
      vi.push(`- ${c}: chưa có học viên nào để chọn`);
      en.push(`- ${c}: no student to pick`);
    } else {
      vi.push(`- ${c}: chưa chọn; nếu chọn bây giờ sẽ là ${nameOf(ctx, next)}`);
      en.push(`- ${c}: not picked yet; it would be ${nameOf(ctx, next)}`);
    }
  }
  return { vi: vi.join("\n"), en: en.join("\n") };
}

export const whoAction = defineAction({
  id: "rotation.who",
  feature: FEATURE_ID,
  description: {
    vi: "Tuần này giáo viên chấm tay bài của học viên nào (Điều 7.4, luân phiên mỗi tuần một bạn) và đã chấm xong chưa. Chỉ đọc. Giáo viên, trợ giảng chỉ xem lớp mình. classId: mã lớp như B2.2 nếu người hỏi nói.",
    en: "Which student the GV grades by hand this week (Điều 7.4, one student a week in turn) and whether it is done. Read-only. A GV or TA sees their own classes. classId: a class code such as B2.2 when given.",
  },
  examples: [
    { vi: "Tuần này chị chấm bài bạn nào?", en: "whose work do I grade this week?" },
    { vi: "lượt chấm tay lớp B2.2", en: "hand-graded turn for B2.2" },
  ],
  readOnly: true,
  grounded: ["classId"],
  reach: "read",
  args: classArgs,
  permission: [...ANY_READERS],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: ClassArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const c = classesFor(ctx, actx, a.classId);
    if (!c.ok) return Promise.resolve(biMessage(c.reply));
    return Promise.resolve(biMessage(prefix(actx, whoText(ctx, c.classes, actx.mode === "shadow"))));
  },
});

// --- rotation.done (two steps) ------------------------------------------------------------------------------------------------

const applyArgs = z.object({ classId: zClassId, isoWeek: z.string().regex(/^\d{4}-W\d{2}$/u), studentId: z.string().min(1), name: z.string().min(1).max(120), by: z.string().min(1), nonce });
type ApplyArgs = z.infer<typeof applyArgs>;

export const doneApplyAction = defineAction({
  id: DONE_APPLY,
  feature: FEATURE_ID,
  args: applyArgs,
  permission: [...TURN_OWNERS],
  scope: (a) => a.classId,
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: (a) => ({ zaloIds: [a.by] }),
  describeVi: (a) => `{{Me}} ghi là {{you}} đã chấm tay xong bài của ${a.name} lớp ${a.classId} tuần ${ddmmOfDate(mondayOfIsoWeek(a.isoWeek))}. Đúng không ạ?`,
  describeEn: (a) => `I will note that you finished grading ${a.name}'s work by hand (${a.classId}, week of ${ddmmOfDate(mondayOfIsoWeek(a.isoWeek))}). Is that right?`,
  run(actx, a: ApplyArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const done = ctx.pack.rotation.done(a.classId, a.isoWeek, a.by);
    return Promise.resolve(
      biMessage(
        done
          ? { vi: `{{Me}} đã ghi: lượt chấm tay tuần này của lớp ${a.classId} (${a.name}) đã xong. Cảm ơn {{you}}.`, en: `Noted: this week's hand-graded turn for ${a.classId} (${a.name}) is done. Thank you.` }
          : { vi: `Lượt chấm tay tuần này của lớp ${a.classId} đã được ghi là xong từ trước.`, en: `This week's turn for ${a.classId} was already noted as done.` },
      ),
    );
  },
});

const doneArgs = z.object({ classId: zClassId.optional(), student: z.string().max(80).optional(), nonce });
type DoneArgs = z.infer<typeof doneArgs>;

async function doneRun(actx: ActionCtx, a: DoneArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  if (actx.requester.kind !== "person") return biMessage({ vi: "Việc này chỉ làm được qua Zalo.", en: "This can only be done on Zalo." });
  if (actx.mode === "shadow") return biMessage({ vi: `${TRIAL.vi}{{Me}} chưa ghi gì.`, en: `${TRIAL.en}Nothing was noted.` });
  const c = classesFor(ctx, actx, a.classId);
  if (!c.ok) return biMessage(c.reply);
  const week = isoWeekVn(ctx.clock.now());
  let open = c.classes.map((id) => ({ classId: id, turn: ctx.pack.rotation.turnOf(id, week) })).filter((x) => x.turn !== undefined && x.turn.doneAt === undefined);
  if (a.student !== undefined && a.student.trim() !== "") {
    const roster = open.map((x) => ({ id: (x.turn as { studentId: string }).studentId, name: nameOf(ctx, (x.turn as { studentId: string }).studentId), classId: x.classId }));
    const r = resolveName(a.student, roster);
    if (!r.ok) {
      const list = open.map((x) => `${nameOf(ctx, (x.turn as { studentId: string }).studentId)} (${x.classId})`).join(", ");
      return biMessage({
        vi: `“${a.student}” không phải học viên lượt chấm tay tuần này${list ? ` (tuần này là: ${list})` : ""}. {{Me}} chưa ghi gì.`,
        en: `“${a.student}” is not this week's hand-graded student${list ? ` (this week: ${list})` : ""}. Nothing was noted.`,
      });
    }
    open = open.filter((x) => x.classId === r.student.classId);
  }
  if (open.length === 0) return biMessage({ vi: "Tuần này không có lượt chấm tay nào đang chờ {{you}}.", en: "No hand-graded turn is waiting for you this week." });
  if (open.length > 1) {
    const list = open.map((x) => `${x.classId} (${nameOf(ctx, (x.turn as { studentId: string }).studentId)})`).join(", ");
    return biMessage({ vi: `{{You}} có ${open.length} lượt đang chờ: ${list}. {{You}} ghi tên học viên giúp {{me}}, ví dụ “đã chấm Minh”.`, en: `You have ${open.length} turns waiting: ${list}. Please name the student, e.g. “graded Minh”.` });
  }
  const x = open[0] as { classId: string; turn: { studentId: string } };
  const out = await ctx.pack.run({
    action: DONE_APPLY,
    args: { classId: x.classId, isoWeek: week, studentId: x.turn.studentId, name: nameOf(ctx, x.turn.studentId), by: byOf(actx), nonce: a.nonce },
    requester: actx.requester,
    reason: `rotation.done ${x.classId}`,
  });
  return out.messageVi !== undefined ? { messageVi: out.messageVi, ...(out.messageEn !== undefined ? { messageEn: out.messageEn } : {}) } : {};
}

export const doneAction = defineAction({
  id: "rotation.done",
  feature: FEATURE_ID,
  description: {
    vi: "Giáo viên báo đã chấm tay xong bài của học viên lượt tuần này (“chị chấm Minh rồi”): {{me}} đọc lại, chờ “đúng”, rồi ghi là xong. Nhập điểm cho bạn đó (“Workbook B2.2: Minh 8”) cũng tính là xong. student: tên học viên nguyên văn nếu có; classId: mã lớp nếu có.",
    en: "The GV says they finished grading this week's student by hand (“I graded Minh”): I read it back, wait for “ok”, then note it. Entering that student's score (“Workbook B2.2: Minh 8”) counts too. student: the name word for word when given; classId: the class code when given.",
  },
  examples: [
    { vi: "Chị chấm Minh rồi", en: "I graded Minh" },
    { vi: "đã chấm xong bài lượt tuần này", en: "done with this week's hand grading" },
  ],
  verbatim: ["student"],
  grounded: ["classId"],
  reach: "class",
  args: doneArgs,
  permission: [...ANY_READERS],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: () => "ghi là đã chấm tay xong lượt tuần này",
  describeEn: () => "note this week's hand-graded turn as done",
  run: doneRun,
});

// --- newstudents.list -------------------------------------------------------------------------------------------------------

export const newStudentsAction = defineAction({
  id: "newstudents.list",
  feature: FEATURE_ID,
  description: {
    vi: "Học viên mới trong 2 tuần đầu (Điều 7.5, 12.3) và việc của từng bạn từ khi vào lớp: đã nộp bài chưa, gia đình đã nhắn trong nhóm riêng chưa, buổi gần nhất có đi học không. Chỉ đọc. Giáo viên, trợ giảng chỉ xem lớp mình. classId: mã lớp nếu người hỏi nói.",
    en: "New students in their first two weeks (Điều 7.5, 12.3) and what each did since joining: work handed in, the family writing in the private group, the last lesson attended. Read-only. A GV or TA sees their own classes. classId: a class code when given.",
  },
  examples: [
    { vi: "Lớp chị có bạn mới nào không?", en: "any new students in my class?" },
    { vi: "học viên mới lớp B2.2", en: "new students in B2.2" },
  ],
  readOnly: true,
  grounded: ["classId"],
  reach: "read",
  args: classArgs,
  permission: [...ANY_READERS],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: ClassArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const c = classesFor(ctx, actx, a.classId);
    if (!c.ok) return Promise.resolve(biMessage(c.reply));
    const now = ctx.clock.now();
    const list = c.classes.flatMap((id) => newStudentsOf(ctx, id, now, ctx.settings.get<ClassWatchSettings>(id).newStudents.days));
    if (list.length === 0) {
      const where = a.classId !== undefined ? { vi: ` lớp ${a.classId}`, en: ` in ${a.classId}` } : { vi: "", en: "" };
      return Promise.resolve(biMessage({ vi: `Không có học viên mới nào${where.vi} trong 2 tuần qua.`, en: `No new student${where.en} in the last two weeks.` }));
    }
    const lines = list.map((n) => newStudentLine(n, c.classes.length > 1));
    return Promise.resolve(biMessage({ vi: [`Học viên mới (${list.length}):`, ...lines.map((l) => l.vi)].join("\n"), en: [`New students (${list.length}):`, ...lines.map((l) => l.en)].join("\n") }));
  },
});

export const classWatchActions: AnyActionDef[] = [whoAction, doneAction, doneApplyAction, newStudentsAction];

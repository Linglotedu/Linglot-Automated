import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, isoWeekVn, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { byOf, needCtx } from "../../src/common.js";
import { zSaidClass } from "../../src/class-id.js";
import { notDone, staffTool } from "../../src/coping.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { findStudent } from "../../src/student-person.js";
import { maySeeClass, visibleClasses } from "../../src/visible-classes.js";
import { ddmmOfDate, FEATURE_ID, joinNames, markDone, nameOf, type Ctx } from "./engine.js";
import type { HandMarkedSettings } from "./settings.js";

const nonce = z.string().min(1).default(() => randomUUID());
/** The management and a class's teacher (each action checks the class); a teacher in a direct message names no class. */
const OWNERS = ["role:bql", "role:admin", "role:gv(any-class)"] as const;
const READERS = [...OWNERS, "role:chuyen_mon(any-class)", "role:ta(any-class)"] as const;
const TRIAL: Bi = { vi: "(Chế độ thử: chưa lưu gì.) ", en: "(Trial mode: nothing is stored.) " };

const week = (ctx: Ctx): string => isoWeekVn(ctx.clock.now());

/** The one class a request is about: the class said, or the only one the person may see. Otherwise what to say. */
function classOf(ctx: Ctx, actx: ActionCtx, said: string | undefined): { ok: true; classId: string } | { ok: false; result: ActionResult } {
  if (said !== undefined) {
    return maySeeClass(ctx, actx.requester, said)
      ? { ok: true, classId: said }
      : { ok: false, result: notDone({ vi: `Lớp ${said} không phải lớp của {{you}} ạ, nên {{me}} chưa ghi được.`, en: `${said} is not one of your classes, so I cannot note it.` }, { why: "không phải lớp của người hỏi", keep: false }) };
  }
  const mine = visibleClasses(ctx, actx.requester);
  if (mine.length === 1) return { ok: true, classId: mine[0] as string };
  return {
    ok: false,
    result: notDone(
      mine.length === 0 ? { vi: "{{Me}} chưa thấy lớp nào của {{you}} ạ. Lớp nào ạ?", en: "I see no class of yours. Which class?" } : { vi: `Lớp nào ạ: ${mine.join(", ")}?`, en: `Which class: ${mine.join(", ")}?` },
      { why: mine.length === 0 ? "chưa rõ lớp nào" : "có nhiều lớp, chưa rõ lớp nào", need: "mã lớp", facts: { candidates: mine } },
    ),
  };
}

// --- handmarked.who ----------------------------------------------------------------------------------------------------------

const whoArgs = z.object({ classId: zSaidClass.optional(), nonce });
type WhoArgs = z.infer<typeof whoArgs>;

const whoAction = staffTool(defineAction({
  id: "handmarked.who",
  feature: FEATURE_ID,
  description: {
    vi: "Tuần này giáo viên chấm tay Workbook của học viên nào (mỗi tuần một hai bạn theo lượt, Điều 7.4, {{me}} không chấm bài của bạn đó) và đã chấm xong chưa. Chỉ đọc. Giáo viên, trợ giảng chỉ xem lớp mình. classId: mã lớp nếu người hỏi nói.",
    en: "Which students the teacher marks by hand this week (one or two a week in turn, Điều 7.4; I do not mark their Workbook) and whether it is done. Read-only. A teacher or assistant sees their own classes. classId: the class code when given.",
  },
  examples: [
    { vi: "Tuần này chị chấm tay bài bạn nào?", en: "whose work do I mark by hand this week?" },
    { vi: "lượt chấm tay lớp B1.9", en: "hand-marked student of B1.9" },
  ],
  readOnly: true,
  reach: "read",
  args: whoArgs,
  permission: [...READERS],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: WhoArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const classes = a.classId !== undefined ? [a.classId] : visibleClasses(ctx, actx.requester);
    if (a.classId !== undefined) {
      const c = classOf(ctx, actx, a.classId);
      if (!c.ok) return Promise.resolve(c.result);
    }
    if (classes.length === 0) return Promise.resolve(biMessage({ vi: "{{Me}} chưa thấy lớp nào của {{you}} ạ.", en: "I see no class of yours." }));
    const w = week(ctx);
    const monday = ddmmOfDate(mondayOfIsoWeek(w));
    const vi: string[] = [`Tuần ${monday}, giáo viên tự chấm tay Workbook của:`];
    const en: string[] = [`Week of ${monday}, the teacher marks by hand the Workbook of:`];
    const facts: { classId: string; students: { name: string; done: boolean }[] }[] = [];
    for (const c of classes) {
      const turns = ctx.pack.handMarked.turnsOf(c, w);
      if (turns.length > 0) {
        const parts = turns.map((t) => ({ name: nameOf(ctx, t.studentId), done: t.doneAt !== undefined }));
        facts.push({ classId: c, students: parts });
        vi.push(`- ${c}: ${parts.map((p) => `${p.name} (${p.done ? "đã chấm" : "chưa chấm"})`).join(", ")}`);
        en.push(`- ${c}: ${parts.map((p) => `${p.name} (${p.done ? "done" : "not done yet"})`).join(", ")}`);
        continue;
      }
      const set = ctx.settings.get<HandMarkedSettings>(c);
      const next = ctx.pack.handMarked.pick(c, w, set.perWeek, { newDays: set.newDays }).map((id) => nameOf(ctx, id));
      facts.push({ classId: c, students: [] });
      vi.push(next.length === 0 ? `- ${c}: chưa chọn, lớp chưa có học viên nào để chọn` : `- ${c}: chưa chọn; nếu chọn bây giờ sẽ là ${joinNames(next).vi}`);
      en.push(next.length === 0 ? `- ${c}: not picked yet, the class has no student to pick` : `- ${c}: not picked yet; it would be ${joinNames(next).en}`);
    }
    return Promise.resolve({ ...biMessage({ vi: vi.join("\n"), en: en.join("\n") }), data: { week: w, classes: facts } });
  },
}));

// --- handmarked.set ----------------------------------------------------------------------------------------------------------

const setArgs = z.object({ classId: zSaidClass.optional(), students: z.array(z.string().min(1).max(100)).min(1).max(2), nonce });
type SetArgs = z.infer<typeof setArgs>;

const setAction = staffTool(defineAction({
  id: "handmarked.set",
  feature: FEATURE_ID,
  description: {
    vi: "Đổi học viên mà giáo viên tự chấm tay Workbook tuần này (một hoặc hai bạn): người nói là giáo viên của lớp hoặc ban quản lý. {{Me}} ghi lại ngay và báo lại trong nhóm giáo viên của lớp; bài của bạn được chọn {{me}} không chấm. students: tên học viên nguyên văn; classId: mã lớp nếu có.",
    en: "Changes the students the teacher marks by hand this week (one or two): said by the class's teacher or the management. I note it at once and tell the class's teacher group; I do not mark the Workbook of the chosen students. students: the names word for word; classId: the class code when given.",
  },
  examples: [
    { vi: "Tuần này chị chấm tay bài bạn Minh nhé", en: "this week I will mark Minh's work by hand" },
    { vi: "đổi bạn chấm tay lớp B1.9 sang An và Bình", en: "change the hand-marked students of B1.9 to An and Binh" },
  ],
  verbatim: ["students"],
  reach: "class",
  args: setArgs,
  permission: [...OWNERS],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: SetArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const c = classOf(ctx, actx, a.classId);
    if (!c.ok) return Promise.resolve(c.result);
    const chosen: { id: string; name: string }[] = [];
    for (const typed of a.students) {
      const f = findStudent(ctx, c.classId, typed);
      if (!f.ok) return Promise.resolve(f.result);
      if (!chosen.some((x) => x.id === f.student.id)) chosen.push({ id: f.student.id, name: f.student.name });
    }
    const w = week(ctx);
    const names = joinNames(chosen.map((x) => x.name));
    if (actx.mode === "shadow") return Promise.resolve(biMessage({ vi: `${TRIAL.vi}Tuần này lớp ${c.classId} sẽ là ${names.vi}.`, en: `${TRIAL.en}This week ${c.classId} would be ${names.en}.` }));
    const { added, dropped } = ctx.pack.handMarked.replace(c.classId, w, chosen.map((x) => x.id), byOf(actx));
    const data = { classId: c.classId, week: w, students: chosen.map((x) => x.name) };
    if (added.length === 0 && dropped.length === 0) {
      return Promise.resolve({ ...biMessage({ vi: `Tuần này lớp ${c.classId} đã là ${names.vi} rồi ạ.`, en: `This week ${c.classId} is already ${names.en}.` }), data });
    }
    return Promise.resolve({
      ...biMessage({
        vi: `Dạ, tuần này lớp ${c.classId} giáo viên tự chấm tay Workbook của ${names.vi} ạ. {{Me}} không chấm bài của ${chosen.length > 1 ? "các bạn" : "bạn"} ấy và sẽ báo lại trong nhóm giáo viên.`,
        en: `Noted: this week the teacher of ${c.classId} marks ${names.en}'s Workbook by hand. I will not mark ${chosen.length > 1 ? "theirs" : "it"} and will tell the teacher group.`,
      }),
      data,
    });
  },
}));

// --- handmarked.done ---------------------------------------------------------------------------------------------------------

const doneArgs = z.object({ classId: zSaidClass.optional(), student: z.string().max(100).default(""), nonce });
type DoneArgs = z.infer<typeof doneArgs>;

export const doneAction = staffTool(defineAction({
  id: "handmarked.done",
  feature: FEATURE_ID,
  answersUs: true,
  description: {
    vi: "Giáo viên nói đã tự chấm tay xong bài Workbook của bạn được chọn tuần này (“chị chấm Minh rồi”): {{me}} ghi là xong. Gửi ảnh bài đã chấm vào nhóm riêng của bạn đó hoặc nhập điểm cũng tự tính là xong. Đã chuyển bài {{me}} chấm thì là grading.hold. student: tên học viên nguyên văn nếu có; classId: mã lớp nếu có.",
    en: "The teacher says they finished marking this week's chosen student's Workbook by hand (“I marked Minh's”): I note it. Sending the marked pages to that student's private group or entering the score counts by itself. That they passed on work I marked is grading.hold. student: the name word for word when given; classId: the class code when given.",
  },
  examples: [
    { vi: "Chị chấm tay bài Minh xong rồi", en: "I finished marking Minh's work by hand" },
    { vi: "đã chấm tay xong tuần này", en: "done with this week's hand marking" },
  ],
  verbatim: ["student"],
  reach: "class",
  args: doneArgs,
  permission: [...OWNERS],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: DoneArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const c = classOf(ctx, actx, a.classId);
    if (!c.ok) return Promise.resolve(c.result);
    const w = week(ctx);
    const turns = ctx.pack.handMarked.turnsOf(c.classId, w);
    if (turns.length === 0) return Promise.resolve(biMessage({ vi: `Tuần này lớp ${c.classId} {{me}} chưa chọn bạn nào để giáo viên chấm tay ạ.`, en: `No student is chosen for hand marking in ${c.classId} this week.` }));
    let open = turns.filter((t) => t.doneAt === undefined);
    if (a.student.trim() !== "") {
      const f = findStudent(ctx, c.classId, a.student);
      if (!f.ok) return Promise.resolve(f.result);
      const sid = f.student.id;
      if (!turns.some((t) => t.studentId === sid)) {
        const list = joinNames(turns.map((t) => nameOf(ctx, t.studentId)));
        return Promise.resolve(notDone({ vi: `${f.student.name} không phải bạn chấm tay tuần này ạ; tuần này là ${list.vi}.`, en: `${f.student.name} is not marked by hand this week; this week it is ${list.en}.` }, { why: "bạn này không nằm trong lượt chấm tay tuần này", need: "tên bạn được chọn", keep: false }));
      }
      open = open.filter((t) => t.studentId === sid);
    }
    if (open.length === 0) return Promise.resolve(biMessage({ vi: `Lớp ${c.classId} tuần này đã ghi là chấm tay xong từ trước rồi ạ.`, en: `${c.classId} was already noted as done this week.` }));
    if (open.length > 1) {
      const list = joinNames(open.map((t) => nameOf(ctx, t.studentId)));
      return Promise.resolve(notDone({ vi: `Lớp ${c.classId} còn ${list.vi} ạ. {{You}} chấm xong bạn nào ạ?`, en: `${c.classId} still has ${list.en}. Which one did you finish?` }, { why: "còn hai bạn chưa chấm, chưa rõ bạn nào xong", need: "tên bạn đã chấm xong", keep: false }));
    }
    const t = open[0] as { studentId: string };
    const name = nameOf(ctx, t.studentId);
    if (actx.mode === "shadow") return Promise.resolve(biMessage({ vi: `${TRIAL.vi}{{Me}} chưa ghi gì ạ.`, en: `${TRIAL.en}Nothing was noted.` }));
    markDone(ctx, c.classId, w, t.studentId, byOf(actx));
    // Their word counts; what he sees is said beside it, so a misunderstanding shows.
    const unseen = ctx.pack.submissions.workbookIn(c.classId, w, t.studentId, ctx.clock.now()) ? { vi: "", en: "" } : { vi: `, dù {{me}} chưa thấy bạn ấy nộp Workbook tuần này`, en: ", though I have not seen this week's Workbook handed in" };
    return Promise.resolve({ ...biMessage({ vi: `Dạ {{me}} ghi là ${name} lớp ${c.classId} đã được chấm tay xong ạ${unseen.vi}.`, en: `Noted: ${name}'s work in ${c.classId} is marked by hand${unseen.en}.` }), data: { classId: c.classId, student: name }, ...(unseen.vi === "" ? { quiet: true as const } : {}) });
  },
}));

export const handMarkedActions: AnyActionDef[] = [whoAction, setAction, doneAction];

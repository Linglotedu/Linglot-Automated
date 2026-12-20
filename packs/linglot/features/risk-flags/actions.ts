import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { LEVELS } from "../../src/domain/classes.js";
import { resolveName } from "../../src/matching.js";
import { visibleClasses } from "../../src/visible-classes.js";
import { FEATURE_ID, flagLine, overviewText, TYPE_TEXT, type Ctx } from "./engine.js";

export const REMIND_APPLY = "flag.reminded.apply";
export const CLOSE_APPLY = "flag.close.apply";

const nonce = z.string().min(1).default(() => randomUUID());
/**
 * Asked without a class (a GV in their own direct message, "lớp chị có bạn nào đáng lo không?"): every staff role may ask,
 * and `run` keeps a GV or TA to their own classes. Flags are never a family tool: in a family's place the access table keeps
 * them silent for families and answers the management by direct message.
 */
const ANY_READERS = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"] as const;
/** A change to one class's flags: its GV or TA, chuyên môn, the management. */
const CLASS_STAFF = ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"] as const;
const TRIAL: Bi = { vi: "(Chế độ thử: cờ theo dõi chỉ là bản nháp, chưa báo ai.) ", en: "(Trial mode: flags are drafts, nobody was told.) " };

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("risk-flags actions need their feature context");
  return ctx;
}

const byOf = (actx: ActionCtx): string => (actx.requester.kind === "person" ? actx.requester.zaloId : actx.requester.kind);

const visible = (actx: ActionCtx, ctx: Ctx): string[] => visibleClasses(ctx, actx.requester);

const NOT_YOURS = (classId: string): Bi => ({
  vi: `Lớp ${classId} không phải lớp của {{you}}, nên {{me}} không xem được giúp {{you}}. Lớp của {{you}} thì {{you}} hỏi “lớp <mã lớp> có bạn nào đáng lo không” nhé.`,
  en: `${classId} is not one of your classes, so I cannot show it. For your own class, ask “any students to watch in <class>”.`,
});
const NO_CLASS: Bi = { vi: "{{Me}} không thấy lớp nào đang học của {{you}}.", en: "I cannot find an active class of yours." };

const prefix = (actx: ActionCtx, b: Bi): Bi => (actx.mode === "shadow" ? { vi: `${TRIAL.vi}${b.vi}`, en: `${TRIAL.en}${b.en}` } : b);

// --- flags.list -----------------------------------------------------------------------------------------------------------

const listArgs = z.object({ classId: zClassId.optional(), level: z.enum(LEVELS as [string, ...string[]]).optional(), nonce });
type ListArgs = z.infer<typeof listArgs>;

/** The open flags of the classes the person may see (a class, a level, or all), grouped by class. */
export function listText(ctx: Ctx, actx: ActionCtx, a: { classId?: string | undefined; level?: string | undefined }): Bi {
  const mine = visible(actx, ctx);
  if (a.classId !== undefined && !mine.includes(a.classId)) {
    return ctx.pack.classes.get(a.classId)?.status === "active" ? NOT_YOURS(a.classId) : { vi: `{{Me}} không thấy lớp ${a.classId} đang học.`, en: `I cannot find an active class ${a.classId}.` };
  }
  const classes = mine.filter((c) => (a.classId === undefined || c === a.classId) && (a.level === undefined || ctx.pack.classes.get(c)?.level === a.level));
  if (classes.length === 0) return a.level !== undefined ? { vi: `Không có lớp ${a.level} nào đang học.`, en: `There is no active ${a.level} class.` } : NO_CLASS;
  const flags = ctx.pack.flags.open({ shadow: actx.mode === "shadow" }).filter((f) => classes.includes(f.classId));
  const where: Bi = a.classId !== undefined ? { vi: ` lớp ${a.classId}`, en: ` in ${a.classId}` } : a.level !== undefined ? { vi: ` khối ${a.level}`, en: ` in ${a.level}` } : { vi: "", en: "" };
  if (flags.length === 0) return { vi: `Hiện không có bạn nào${where.vi} đang được theo dõi.`, en: `No student${where.en} has an open flag.` };
  const students = new Set(flags.map((f) => f.studentId)).size;
  const vi = [`Đang theo dõi ${students} bạn${where.vi}:`];
  const en = [`${students} student${students === 1 ? "" : "s"}${where.en} with open flags:`];
  const many = classes.length > 1;
  for (const f of flags) {
    const l = flagLine(ctx, f, { withClass: many });
    vi.push(l.vi);
    en.push(l.en);
  }
  vi.push("Chỉ là sự việc để {{you}} xem; nhắc rồi thì nhắn “đã nhắc <tên> rồi”, ổn rồi thì “<tên> ổn rồi, bỏ theo dõi”.");
  en.push("These are facts to look at; once reminded say “I reminded <name>”, once fine say “stop watching <name>”.");
  return { vi: vi.join("\n"), en: en.join("\n") };
}

export const listAction = defineAction({
  id: "flags.list",
  feature: FEATURE_ID,
  description: {
    vi: "Những học viên đang có cờ theo dõi (vắng nhiều, thiếu bài nhiều tuần, điểm đi xuống, không nộp bài, bài cần xem có tự làm không), kèm sự việc có ngày và điều quy chế; không bao giờ là lời nhận xét. Chỉ đọc. Giáo viên, trợ giảng chỉ xem lớp của mình; chuyên môn và ban quản lý xem mọi lớp. classId: mã lớp như B2.2; level: A2, B1, B2, C1 hoặc IELTS; bỏ trống cả hai thì mọi lớp người hỏi được xem.",
    en: "Students with open flags (many absences, work missing several weeks, falling results, nothing handed in, work to check was their own), with dated facts and the article; never a judgement. Read-only. A GV or TA sees their own classes; chuyên môn and the management see every class. classId: a class code such as B2.2; level: A2, B1, B2, C1 or IELTS; both empty for every class the person may see.",
  },
  examples: [
    { vi: "Lớp chị có bạn nào đáng lo không?", en: "any students I should worry about?" },
    { vi: "Bạn nào đuối nhất khối B2?", en: "which B2 students are flagged?" },
  ],
  readOnly: true,
  grounded: ["classId"],
  reach: "read",
  args: listArgs,
  permission: [...ANY_READERS],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: ListArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    return Promise.resolve(biMessage(prefix(actx, listText(ctx, actx, a))));
  },
});

// --- finding a student ------------------------------------------------------------------------------------------------------

type Found = { ok: true; studentId: string; classId: string; name: string } | { ok: false; reply: Bi };

/** The student a typed name means, among the classes the person may see (or the named class); two possible students are asked. */
function findStudent(ctx: Ctx, actx: ActionCtx, name: string, classId: string | undefined): Found {
  const mine = visible(actx, ctx);
  if (classId !== undefined && !mine.includes(classId)) return { ok: false, reply: NOT_YOURS(classId) };
  const classes = classId !== undefined ? [classId] : mine;
  if (classes.length === 0) return { ok: false, reply: NO_CLASS };
  const roster = classes.flatMap((c) => ctx.pack.students.list(c).map((s) => ({ id: s.id, name: s.name, classId: c })));
  const r = resolveName(name, roster);
  if (r.ok) return { ok: true, studentId: r.student.id, classId: r.student.classId, name: r.student.name };
  if (r.options.length > 0) {
    const opts = r.options.map((o) => `${o.name} (${o.classId})`).join(", ");
    return { ok: false, reply: { vi: `“${name}” là bạn nào: ${opts}? {{You}} ghi họ tên đầy đủ giúp {{me}} nhé.`, en: `Which “${name}”: ${opts}? Please write the full name.` } };
  }
  return { ok: false, reply: { vi: `{{Me}} không thấy bạn “${name}” trong lớp của {{you}}. {{You}} ghi họ tên đầy đủ giúp {{me}} nhé.`, en: `I cannot find “${name}” in your classes. Please write the full name.` } };
}

// --- student.overview -----------------------------------------------------------------------------------------------------

const studentArgs = z.object({ classId: zClassId.optional(), student: z.string().min(1).max(80), nonce });
type StudentArgs = z.infer<typeof studentArgs>;

export const overviewAction = defineAction({
  id: "student.overview",
  feature: FEATURE_ID,
  description: {
    vi: "Bốn tuần gần nhất của một học viên: nộp bài từng tuần, điểm Workbook và K12, buổi vắng, những gì gia đình đã báo, cờ theo dõi đang mở. Chỉ đọc. Giáo viên, trợ giảng chỉ xem học viên lớp mình. student: tên học viên nguyên văn như người hỏi gõ; classId: mã lớp nếu người hỏi nói.",
    en: "A student's last four weeks: work handed in each week, Workbook and K12 marks, sessions missed, what the family told us, open flags. Read-only. A GV or TA sees students of their own classes. student: the student's name word for word as typed; classId: the class code when given.",
  },
  examples: [
    { vi: "Minh dạo này thế nào?", en: "how is Minh doing?" },
    { vi: "Bạn Lê An lớp B2.2 dạo này ra sao?", en: "how is Le An from B2.2 doing lately?" },
  ],
  readOnly: true,
  verbatim: ["student"],
  grounded: ["classId"],
  reach: "read",
  args: studentArgs,
  permission: [...ANY_READERS],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a: StudentArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const s = findStudent(ctx, actx, a.student, a.classId);
    if (!s.ok) return Promise.resolve(biMessage(s.reply));
    return Promise.resolve(biMessage(prefix(actx, overviewText(ctx, s.classId, s.studentId, ctx.clock.now(), actx.mode === "shadow"))));
  },
});

// --- flag.reminded and flag.close (two steps: find, then read back) --------------------------------------------------------

const applyArgs = z.object({
  classId: zClassId,
  studentId: z.string().min(1),
  name: z.string().min(1).max(120),
  flagIds: z.array(z.string().min(1)).min(1).max(10),
  what: z.object({ vi: z.string().max(400), en: z.string().max(400) }),
  reason: z.string().max(300).optional(),
  by: z.string().min(1),
  nonce,
});
type ApplyArgs = z.infer<typeof applyArgs>;

export const remindApplyAction = defineAction({
  id: REMIND_APPLY,
  feature: FEATURE_ID,
  args: applyArgs,
  permission: [...CLASS_STAFF],
  scope: (a) => a.classId,
  internal: true,
  idempotencyKey: (a) => a.nonce,
  // The read-back: the person who said it answers 'đúng' before the flag changes.
  requiresApproval: (a) => ({ zaloIds: [a.by] }),
  describeVi: (a) => `{{Me}} ghi là {{you}} đã nhắc ${a.name} (${a.classId}) về: ${a.what.vi}. Đúng không ạ?`,
  describeEn: (a) => `I will note that you reminded ${a.name} (${a.classId}) about: ${a.what.en}. Is that right?`,
  run(actx, a: ApplyArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    let n = 0;
    for (const id of a.flagIds) {
      const f = ctx.pack.flags.get(id);
      if (f?.closedAt !== undefined || f === undefined) continue;
      ctx.pack.flags.remind(id, a.by);
      n++;
    }
    if (n === 0) return Promise.resolve(biMessage({ vi: `${a.name} không còn cờ theo dõi nào đang mở.`, en: `${a.name} has no open flag any more.` }));
    return Promise.resolve(
      biMessage(prefix(actx, { vi: `{{Me}} đã ghi: {{you}} đã nhắc ${a.name}. {{Me}} sẽ không nhắc thêm trong nhóm riêng của bạn ấy; cờ vẫn mở để theo dõi tiếp.`, en: `Noted: you reminded ${a.name}. I will not remind them in their private group; the flag stays open to follow.` })),
    );
  },
});

export const closeApplyAction = defineAction({
  id: CLOSE_APPLY,
  feature: FEATURE_ID,
  args: applyArgs,
  permission: [...CLASS_STAFF],
  scope: (a) => a.classId,
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: (a) => ({ zaloIds: [a.by] }),
  describeVi: (a) => `{{Me}} bỏ theo dõi ${a.name} (${a.classId}): ${a.what.vi}${a.reason ? `; lý do: ${a.reason}` : ""}. Đúng không ạ?`,
  describeEn: (a) => `I will stop watching ${a.name} (${a.classId}): ${a.what.en}${a.reason ? `; reason: ${a.reason}` : ""}. Is that right?`,
  run(actx, a: ApplyArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    let n = 0;
    for (const id of a.flagIds) {
      const f = ctx.pack.flags.get(id);
      if (f === undefined || f.closedAt !== undefined) continue;
      ctx.pack.flags.close(id, a.by, a.reason !== undefined && a.reason.trim() !== "" ? a.reason.trim() : "người trong ban của lớp bỏ theo dõi");
      n++;
    }
    if (n === 0) return Promise.resolve(biMessage({ vi: `${a.name} không còn cờ theo dõi nào đang mở.`, en: `${a.name} has no open flag any more.` }));
    return Promise.resolve(
      biMessage(prefix(actx, { vi: `{{Me}} đã bỏ theo dõi ${a.name}. Nếu sau này bạn ấy lại vắng hay thiếu bài, {{me}} sẽ báo lại từ đầu.`, en: `I stopped watching ${a.name}. If they miss sessions or work again, I will tell you afresh.` })),
    );
  },
});

const stepArgs = z.object({ classId: zClassId.optional(), student: z.string().min(1).max(80), reason: z.string().max(300).optional(), nonce });
type StepArgs = z.infer<typeof stepArgs>;

/** Step one of `flag.reminded` / `flag.close`: finds the student and their open flags, then reads back (step two). */
async function stepRun(actx: ActionCtx, a: StepArgs, apply: string): Promise<ActionResult> {
  const ctx = needCtx(actx);
  if (actx.requester.kind !== "person") return biMessage({ vi: "Việc này chỉ làm được qua Zalo.", en: "This can only be done on Zalo." });
  const s = findStudent(ctx, actx, a.student, a.classId);
  if (!s.ok) return biMessage(s.reply);
  const flags = ctx.pack.flags.open({ studentId: s.studentId, shadow: actx.mode === "shadow" });
  if (flags.length === 0) return biMessage({ vi: `${s.name} (${s.classId}) không có cờ theo dõi nào đang mở.`, en: `${s.name} (${s.classId}) has no open flag.` });
  const what: Bi = { vi: flags.map((f) => TYPE_TEXT[f.type].vi).join(", "), en: flags.map((f) => TYPE_TEXT[f.type].en).join(", ") };
  const out = await ctx.pack.run({
    action: apply,
    args: { classId: s.classId, studentId: s.studentId, name: s.name, flagIds: flags.map((f) => f.id), what, ...(a.reason !== undefined ? { reason: a.reason } : {}), by: byOf(actx), nonce: a.nonce },
    requester: actx.requester,
    reason: `${apply} ${s.classId}`,
  });
  return out.messageVi !== undefined ? { messageVi: out.messageVi, ...(out.messageEn !== undefined ? { messageEn: out.messageEn } : {}) } : {};
}

export const remindedAction = defineAction({
  id: "flag.reminded",
  feature: FEATURE_ID,
  description: {
    vi: "Giáo viên, trợ giảng báo đã nhắc một học viên đang có cờ theo dõi (“chị nhắc Minh rồi”): {{me}} đọc lại, chờ “đúng”, rồi ghi là đã nhắc và không nhắc thêm trong nhóm riêng. student: tên học viên nguyên văn; classId: mã lớp nếu có.",
    en: "A GV or TA says they reminded a flagged student (“I reminded Minh”): I read it back, wait for “ok”, then note it and do not remind the student in their private group. student: the name word for word; classId: the class code when given.",
  },
  examples: [
    { vi: "Chị nhắc Minh rồi", en: "I reminded Minh" },
    { vi: "đã nhắc bạn An rồi", en: "I've reminded An" },
  ],
  verbatim: ["student"],
  grounded: ["classId"],
  reach: "class",
  args: stepArgs,
  permission: [...ANY_READERS],
  scope: (a) => a.classId,
  // The first step only finds the flags; the read-back of step two is the one question the person answers.
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `ghi là đã nhắc ${a.student}`,
  describeEn: (a) => `note that ${a.student} was reminded`,
  run: (actx, a: StepArgs) => stepRun(actx, a, REMIND_APPLY),
});

export const closeAction = defineAction({
  id: "flag.close",
  feature: FEATURE_ID,
  description: {
    vi: "Bỏ theo dõi một học viên (“Minh ổn rồi, bỏ theo dõi”): {{me}} đọc lại các cờ đang mở, chờ “đúng”, rồi đóng chúng kèm lý do. Giáo viên, trợ giảng lớp đó, chuyên môn, ban quản lý. student: tên học viên nguyên văn; reason: lý do nguyên văn nếu có; classId: mã lớp nếu có.",
    en: "Stops watching a student (“Minh is fine now, stop watching”): I read back the open flags, wait for “ok”, then close them with the reason. The class's GV or TA, chuyên môn, the management. student: the name word for word; reason: the reason word for word when given; classId: the class code when given.",
  },
  examples: [
    { vi: "Minh ổn rồi, bỏ theo dõi", en: "stop watching Minh" },
    { vi: "bỏ theo dõi bạn Lê An", en: "unflag Le An" },
  ],
  verbatim: ["student", "reason"],
  grounded: ["classId"],
  reach: "class",
  args: stepArgs,
  permission: [...ANY_READERS],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `bỏ theo dõi ${a.student}`,
  describeEn: (a) => `stop watching ${a.student}`,
  run: (actx, a: StepArgs) => stepRun(actx, a, CLOSE_APPLY),
});

export const riskFlagsActions: AnyActionDef[] = [listAction, overviewAction, remindedAction, remindApplyAction, closeAction, closeApplyAction];

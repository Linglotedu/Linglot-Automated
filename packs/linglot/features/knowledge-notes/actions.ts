import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { zClassId, zSaidClass } from "../../src/class-id.js";
import { hearClass, notDone, saidBy, staffTool } from "../../src/coping.js";
import { LEVELS } from "../../src/domain/classes.js";
import { matchNote } from "../../src/conversation/notes.js";
import { maySeeClass } from "../../src/visible-classes.js";
import { contentWords } from "../../src/words.js";
import { audienceOf, audienceText, endAfterDays, endOf, FEATURE_ID, noteLine, notesFor, scopeOf, scopeText, teachingOnly, untilText, type Ctx } from "./engine.js";

export const REMEMBER_APPLY = "knowledge.remember.apply";
export const FORGET_APPLY = "knowledge.forget.apply";
export const KEEP = "knowledge.keep";

const nonce = z.string().min(1).default(() => randomUUID());
/** Saving a note: the management, and chuyên môn for teaching notes (kept for the staff). Global roles only. */
const WRITERS = ["role:bql", "role:admin", "role:chuyen_mon"] as const;
/** Dropping a note: the management. */
const MANAGEMENT = ["role:bql", "role:admin"] as const;
/** Reading notes: every staff role; `run` keeps a GV or TA to the notes of their classes. Never a family tool. */
const READERS = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"] as const;
/** Keeping an answer someone gave a family of the class: that class's staff and the management. */
const CLASS_STAFF = ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"] as const;
const TRIAL: Bi = { vi: "(Chế độ thử: {{me}} chưa lưu hay bỏ ghi nhớ nào.) ", en: "(Trial mode: no note was saved or dropped.) " };

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("knowledge-notes actions need their feature context");
  return ctx;
}

const byOf = (actx: ActionCtx): string => (actx.requester.kind === "person" ? actx.requester.zaloId : actx.requester.kind);
const trial = (b: Bi): Bi => ({ vi: `${TRIAL.vi}${b.vi}`, en: `${TRIAL.en}${b.en}` });
/** A note whose last day is over would never be used. */
const PAST = (): ActionResult => notDone({ vi: "Ngày cuối trong điều này đã qua rồi ạ. {{You}} nói năm nào ạ?", en: "The last day in this is already past. Which year do you mean?" }, { why: "ngày cuối đã qua nên lưu cũng không dùng được", need: "ngày cuối đúng" });

const scopeArgs = z.object({ classId: zSaidClass.optional(), level: z.string().max(10).optional() });
const zScope = z.object({ classId: zClassId.optional(), level: z.enum(LEVELS as [string, ...string[]]).optional() });

// --- knowledge.remember (two steps: read the words, then read back) -----------------------------------------------------------

const applyArgs = z.object({
  text: z.string().min(1).max(1000),
  scope: zScope,
  audience: z.enum(["family", "staff"]),
  forced: z.boolean(),
  /** ISO instant the note stops being used; absent: until forgotten. */
  expiresAt: z.string().min(1).max(40).optional(),
  by: z.string().min(1),
  nonce,
});
type ApplyArgs = z.infer<typeof applyArgs>;

const describeNote = (a: { text: string; scope: { classId?: string | undefined; level?: string | undefined }; audience: "family" | "staff"; forced: boolean; expiresAt?: string | undefined }): Bi => {
  const scope = { ...(a.scope.classId !== undefined ? { classId: a.scope.classId } : {}), ...(a.scope.level !== undefined ? { level: a.scope.level } : {}) };
  const s = scopeText(scope);
  const au = audienceText(a.audience, a.forced);
  const u = untilText(a.expiresAt === undefined ? undefined : new Date(a.expiresAt));
  return { vi: `“${a.text}”\nPhạm vi: ${s.vi}. Ai được nghe: ${au.vi}. Thời hạn: ${u.vi}.`, en: `“${a.text}”\nScope: ${s.en}. Who may hear it: ${au.en}. Time: ${u.en}.` };
};

export const rememberApplyAction = defineAction({
  id: REMEMBER_APPLY,
  feature: FEATURE_ID,
  args: applyArgs,
  permission: [...WRITERS],
  internal: true,
  reach: "multi",
  idempotencyKey: (a) => a.nonce,
  // The management's own word: kept at once, and the answer says what was kept, for whom and how to drop it. In a
  // conversation he has already asked once whether he understood; nobody is asked twice.
  noConfirm: true,
  describeVi: (a) => `{{Me}} ghi nhớ điều này nhé:\n${describeNote(a).vi}\nĐúng không ạ?`,
  describeEn: (a) => `I will remember this:\n${describeNote(a).en}\nIs that right?`,
  run(actx, a: ApplyArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (actx.mode === "shadow") return Promise.resolve(biMessage(trial(describeNote(a))));
    const scope = { ...(a.scope.classId !== undefined ? { classId: a.scope.classId } : {}), ...(a.scope.level !== undefined ? { level: a.scope.level } : {}) };
    const expiresAt = a.expiresAt === undefined ? undefined : new Date(a.expiresAt);
    if (expiresAt !== undefined && (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= ctx.clock.now().getTime())) {
      return Promise.resolve(PAST());
    }
    const n = ctx.pack.notes.add({ text: a.text, scope, audience: a.audience, ...(expiresAt !== undefined ? { expiresAt } : {}), by: a.by });
    return Promise.resolve(
      biMessage(ctx.templates.both("saved", { id: n.id, text: n.text, scope: scopeText(n.scope), audience: audienceText(n.audience, a.forced), until: untilText(n.expiresAt) })),
    );
  },
});

const rememberArgs = scopeArgs.extend({ text: z.string().min(1).max(1000), nonce });
type RememberArgs = z.infer<typeof rememberArgs>;

async function rememberRun(actx: ActionCtx, a: RememberArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  if (actx.requester.kind !== "person") return biMessage({ vi: "Việc này chỉ làm được qua Zalo.", en: "This can only be done on Zalo." });
  const text = a.text.trim();
  if (text === "") return notDone({ vi: "{{You}} muốn {{me}} nhớ điều gì ạ?", en: "What would you like me to remember?" }, { why: "chưa có nội dung", need: "điều cần nhớ", keep: false });
  const level = a.level !== undefined && (LEVELS as readonly string[]).includes(a.level.toUpperCase()) ? a.level.toUpperCase() : undefined;
  const scope = scopeOf(text, { classId: a.classId, level });
  if (scope.classId !== undefined) hearClass(ctx, actx, scope.classId);
  const end = endOf(text, ctx.clock.now());
  if (end.past) return PAST();
  const who = audienceOf(text, { teachingOnly: teachingOnly(ctx, actx.requester) });
  const out = await ctx.pack.run({
    action: REMEMBER_APPLY,
    args: { text, scope, audience: who.audience, forced: who.forced, ...(end.at !== undefined ? { expiresAt: end.at.toISOString() } : {}), by: byOf(actx), nonce: a.nonce },
    requester: actx.requester,
    reason: "knowledge.remember",
  });
  return saidBy(out);
}

export const rememberAction = staffTool(defineAction({
  id: "knowledge.remember",
  feature: FEATURE_ID,
  description: {
    vi: "Nhớ một điều về trung tâm, một khối hay một lớp để trả lời khi có người hỏi: ngày nghỉ của trung tâm, quy định, tài liệu, thông tin khoá mới. Mặc định dùng công cụ này khi quản lý nói một điều cần nhớ mà không thuộc: lịch, số buổi, người dạy của một lớp (class.request); cách {{me}} làm việc (notebook.adjust); cách gọi, tên ở nhà của một người (notebook.remember). Phạm vi lấy từ câu: một lớp, một khối hoặc mọi lớp; ngày cuối trong câu là thời hạn; điều về học phí, hoàn tiền, nhân sự, khiếu nại thì chỉ nội bộ, không bao giờ nói với gia đình. Lưu ngay và nói đã lưu gì. Chuyên môn ghi được điều chuyên môn (chỉ nội bộ). text: điều cần nhớ, nguyên văn; classId, level: chỉ khi câu nói rõ.",
    en: "Remembers something about the centre, a level or a class to answer when somebody asks: the centre's holidays, a rule, materials, news of a course. The default when the management says something to remember that is not: a class's timetable, number of sessions or teachers (class.request); how I work (notebook.adjust); how to call a person, a nickname (notebook.remember). The scope comes from the words: one class, one level or every class; the last date in it is the end; anything about fees, refunds, staff or complaints is staff only and never told to families. Saved at once, and I say what was saved. Chuyên môn may save teaching notes (staff only). text: what to remember, word for word; classId, level: only when the words name them.",
  },
  examples: [
    { vi: "Ghi nhớ: lớp B2 nghỉ Tết từ 25/1 đến 5/2", en: "Remember: B2 classes are off for Tết from 25/1 to 5/2" },
    { vi: "Vinh nhớ giúp chị: thứ 7 này trung tâm nghỉ", en: "remember that the centre is closed this Saturday" },
  ],
  verbatim: ["text"],
  grounded: ["classId", "level"],
  reach: "multi",
  args: rememberArgs,
  permission: [...WRITERS],
  // Told to remember, he remembers and says what he kept, in the person's own words (`bookkeeping`); dropping it is one line.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `ghi nhớ: ${a.text}`,
  describeEn: (a) => `remember: ${a.text}`,
  run: rememberRun,
}));

// --- knowledge.list ------------------------------------------------------------------------------------------------------------

const listArgs = z.object({ nonce });

export const listAction = staffTool(defineAction({
  id: "knowledge.list",
  feature: FEATURE_ID,
  description: {
    vi: "Những điều {{me}} đang ghi nhớ: số, phạm vi (lớp, khối, mọi lớp), ai được nghe (gia đình hay chỉ nội bộ), thời hạn và nội dung. Chỉ đọc. Giáo viên, trợ giảng xem điều của lớp mình và điều chung.",
    en: "What I currently remember: number, scope (class, level, every class), who may hear it (families or staff only), the end date and the words. Read-only. A GV or TA sees the notes of their classes and the general ones.",
  },
  examples: [
    { vi: "Vinh đang ghi nhớ những gì?", en: "what do you remember?" },
    { vi: "danh sách ghi nhớ", en: "list notes" },
  ],
  readOnly: true,
  reach: "read",
  args: listArgs,
  permission: [...READERS],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const notes = notesFor(ctx, actx.requester, ctx.clock.now());
    if (notes.length === 0) {
      return Promise.resolve({ ...biMessage({ vi: "Chưa ai dặn {{me}} điều nào để nhớ ạ.", en: "Nobody has asked me to remember anything yet." }), data: { notes: [] } });
    }
    return Promise.resolve(biMessage(ctx.templates.both("list", { count: notes.length, lines: notes.slice(0, 40).map(noteLine) })));
  },
}));

// --- knowledge.forget (two steps: find, then read back) --------------------------------------------------------------------------

const forgetApplyArgs = z.object({ id: z.number().int().min(1), text: z.string().max(1000), by: z.string().min(1), nonce });
type ForgetApplyArgs = z.infer<typeof forgetApplyArgs>;

export const forgetApplyAction = defineAction({
  id: FORGET_APPLY,
  feature: FEATURE_ID,
  args: forgetApplyArgs,
  permission: [...MANAGEMENT],
  internal: true,
  reach: "multi",
  idempotencyKey: (a) => a.nonce,
  requiresApproval: (a) => ({ zaloIds: [a.by] }),
  describeVi: (a) => `{{Me}} bỏ ghi nhớ số ${a.id}: “${a.text}”. Từ giờ {{me}} không dùng điều này để trả lời nữa. Đúng không ạ?`,
  describeEn: (a) => `I will forget note no. ${a.id}: “${a.text}”. I will no longer answer from it. Is that right?`,
  run(actx, a: ForgetApplyArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (actx.mode === "shadow") return Promise.resolve(biMessage(trial({ vi: `Số ${a.id}: “${a.text}”.`, en: `No. ${a.id}: “${a.text}”.` })));
    const done = ctx.pack.notes.forget(a.id, a.by);
    if (!done) return Promise.resolve(biMessage({ vi: `Ghi nhớ số ${a.id} đã được bỏ từ trước.`, en: `Note no. ${a.id} was already dropped.` }));
    return Promise.resolve(biMessage(ctx.templates.both("forgotten", { id: a.id, text: a.text })));
  },
});

const forgetArgs = z.object({ id: z.coerce.number().int().min(1).optional(), about: z.string().max(300).optional(), nonce });
type ForgetArgs = z.infer<typeof forgetArgs>;
/** Words of "quên cái nghỉ Tết đi" that say nothing of which note is meant. */
const FORGET_WORDS = new Set(["quen", "bo", "xoa", "ghi", "nho", "dieu", "so", "forget", "drop", "delete", "note", "remember", "about"]);

async function forgetRun(actx: ActionCtx, a: ForgetArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  if (actx.requester.kind !== "person") return biMessage({ vi: "Việc này chỉ làm được qua Zalo.", en: "This can only be done on Zalo." });
  const active = ctx.pack.notes.active(ctx.clock.now());
  const words = contentWords(a.about ?? "").filter((w) => !FORGET_WORDS.has(w));
  // By its number, else the notes that share the most words with how the person described it.
  const shared = active.map((n) => ({ n, score: words.filter((w) => contentWords(n.text).includes(w)).length }));
  const best = Math.max(0, ...shared.map((x) => x.score));
  const hits = a.id !== undefined ? active.filter((x) => x.id === a.id) : best > 0 ? shared.filter((x) => x.score === best).map((x) => x.n) : [];
  const n = hits[0];
  if (!n || hits.length > 1) {
    const list = (hits.length > 1 ? hits : active).slice(0, 5).map((x) => `số ${x.id}: “${x.text}”`);
    return notDone(
      list.length === 0
        ? { vi: "{{Me}} đang không ghi nhớ điều nào nên không có gì để bỏ ạ.", en: "I have no notes in use, so there is nothing to drop." }
        : { vi: `{{You}} muốn {{me}} bỏ điều nào ạ?\n${list.join("\n")}`, en: `Which one shall I drop?\n${list.join("\n")}` },
      { why: list.length === 0 ? "không có ghi nhớ nào" : "chưa rõ điều nào", need: "điều cần bỏ", keep: false, facts: { notes: list } },
    );
  }
  const out = await ctx.pack.run({ action: FORGET_APPLY, args: { id: n.id, text: n.text, by: byOf(actx), nonce: a.nonce }, requester: actx.requester, agreed: true, reason: "knowledge.forget" });
  return saidBy(out);
}

export const forgetAction = staffTool(defineAction({
  id: "knowledge.forget",
  feature: FEATURE_ID,
  description: {
    vi: "Bỏ một điều về trung tâm hay lớp mà {{me}} đang ghi nhớ (đã lưu bằng knowledge.remember). Chỉ ban quản lý. id: số của điều đó nếu biết; không thì about: lời người đó tả nó.",
    en: "Drops something about the centre or a class that I was told to remember (saved with knowledge.remember). Management only. id: its number when known; otherwise about: the person's words for it.",
  },
  examples: [
    { vi: "bỏ ghi nhớ số 3", en: "forget note 3" },
    { vi: "quên chuyện nghỉ Tết đi em, đổi rồi", en: "forget the Tết holiday, it changed" },
  ],
  reach: "multi",
  args: forgetArgs,
  permission: [...MANAGEMENT],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => (a.id !== undefined ? `bỏ ghi nhớ số ${a.id}` : `bỏ ghi nhớ: ${a.about ?? ""}`),
  describeEn: (a) => (a.id !== undefined ? `forget note ${a.id}` : `forget the note: ${a.about ?? ""}`),
  run: forgetRun,
}));

// --- knowledge.ask (staff) -----------------------------------------------------------------------------------------------------

const askArgs = z.object({ question: z.string().min(1).max(500), classId: zSaidClass.optional(), nonce });
type AskArgs = z.infer<typeof askArgs>;

export const askAction = staffTool(defineAction({
  id: "knowledge.ask",
  feature: FEATURE_ID,
  description: {
    vi: "Thầy cô hỏi một điều ban quản lý đã dặn {{me}} (“lớp B2 nghỉ Tết khi nào?”, “thứ 7 này trung tâm có nghỉ không?”): {{me}} trả lời đúng nguyên văn điều đã ghi nhớ, có số của nó; không có thì nói chưa có. Chỉ đọc. question: câu hỏi, nguyên văn; classId: mã lớp nếu người hỏi nói.",
    en: "A staff member asks something the management told me (“when are B2 classes off for Tết?”, “is the centre closed this Saturday?”): I answer with the stored note word for word and its number; none: I say so. Read-only. question: the question, word for word; classId: the class code when given.",
  },
  examples: [
    { vi: "Lớp B2 nghỉ Tết khi nào?", en: "when are B2 classes off for Tết?" },
    { vi: "Ban quản lý có dặn gì về buổi học bù không?", en: "did the management say anything about make-up lessons?" },
  ],
  readOnly: true,
  verbatim: ["question"],
  grounded: ["classId"],
  reach: "read",
  args: askArgs,
  permission: [...READERS],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a: AskArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const now = ctx.clock.now();
    let notes = notesFor(ctx, actx.requester, now);
    if (a.classId !== undefined) {
      if (!maySeeClass(ctx, actx.requester, a.classId)) return notDone({ vi: `Lớp ${a.classId} không phải lớp của {{you}} nên {{me}} không xem giúp được ạ.`, en: `${a.classId} is not one of your classes, so I cannot look at it for you.` }, { why: "không phải lớp của người hỏi" });
      const inScope = new Set(ctx.pack.notes.inScope({ classId: a.classId, audience: "staff", at: now }).map((n) => n.id));
      notes = notes.filter((n) => inScope.has(n.id));
    }
    const note = await matchNote(ctx.ai, a.question, notes, FEATURE_ID, ctx.log);
    if (!note) {
      return { ...biMessage({ vi: "Chuyện này chưa ai dặn {{me}} ạ.", en: "Nobody has told me about this." }), data: { noteFound: false } };
    }
    return biMessage(ctx.templates.both("answer", { id: note.id, text: note.text, scope: scopeText(note.scope), audience: audienceText(note.audience) }));
  },
}));

// --- knowledge.keep (offered after a relayed answer) -------------------------------------------------------------------------------

const keepArgs = z.object({
  classId: zClassId,
  question: z.string().min(1).max(500),
  answer: z.string().min(1).max(1500),
  /** The handed-off case the answer came from (#H3): one offer per case. */
  code: z.string().min(1).max(20),
  /** How long the note is used (`knowledge-notes.keepDays` of the class, read by the one who offers). */
  days: z.number().int().min(1).max(365),
  by: z.string().min(1),
  nonce,
});
type KeepArgs = z.infer<typeof keepArgs>;

/** The note kept from a question and the answer a person gave it: both, in their own words. */
export const keptText = (question: string, answer: string): string => `${question.trim()} → ${answer.trim()}`;

export const keepAction = defineAction({
  id: KEEP,
  feature: FEATURE_ID,
  args: keepArgs,
  permission: [...CLASS_STAFF],
  scope: (a) => a.classId,
  internal: true,
  reach: "class",
  // One offer per case, whatever happens after it.
  idempotencyKey: (a) => `${a.classId}:${a.code}`,
  // The offer: only the person who answered is asked, and nothing is stored before their "ok".
  requiresApproval: (a) => ({ zaloIds: [a.by] }),
  describeVi: (a) =>
    `{{Me}} lưu câu này để lần sau tự trả lời gia đình lớp ${a.classId} nhé?\n“${a.question}” → “${a.answer}”\n(Dùng ${String(a.days)} ngày, chỉ cho lớp ${a.classId}. Đồng ý thì trả lời “ok”, không thì “không”.)`,
  describeEn: (a) =>
    `Shall I keep this to answer families of ${a.classId} myself next time?\n“${a.question}” → “${a.answer}”\n(Used for ${String(a.days)} days, for ${a.classId} only. Reply “ok” to keep it, “no” otherwise.)`,
  run(actx, a: KeepArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const text = keptText(a.question, a.answer);
    if (actx.mode === "shadow") return Promise.resolve(biMessage(trial({ vi: `“${text}”`, en: `“${text}”` })));
    const n = ctx.pack.notes.add({ text, scope: { classId: a.classId }, audience: "family", expiresAt: endAfterDays(ctx.clock.now(), a.days), by: a.by });
    return Promise.resolve(
      biMessage(ctx.templates.both("saved", { id: n.id, text: n.text, scope: scopeText(n.scope), audience: audienceText(n.audience, n.audience === "staff"), until: untilText(n.expiresAt) })),
    );
  },
});

export const knowledgeNotesActions: AnyActionDef[] = [rememberAction, rememberApplyAction, listAction, forgetAction, forgetApplyAction, askAction, keepAction];

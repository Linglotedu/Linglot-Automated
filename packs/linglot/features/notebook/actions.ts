import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, foldVi, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type FeatureCtx, type PermissionRule } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import type { LinglotServices } from "../../src/services.js";
import { pickStaff, staffCandidates } from "../../src/staff-person.js";
import { ADJUSTABLE, ADJUSTABLE_IDS, PAUSE_STUDENT } from "./adjustable.js";
import { dayMonth, FACETS, FEATURE_ID, NOTE_KINDS, NOTE_NAMES, type AskTo, type Outcome } from "./engine.js";

export type Ctx = FeatureCtx<LinglotServices>;

const nonce = z.string().min(1).default(() => randomUUID());
const STAFF: PermissionRule[] = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)", "role:staff(any-class)"];
const MANAGEMENT: PermissionRule[] = ["role:bql", "role:admin"];

function ctxOf(actx: ActionCtx): Ctx {
  if (!actx.feature) throw new Error("notebook actions need their feature context");
  return actx.feature as Ctx;
}
const trial = (): ActionResult => biMessage({ vi: "(Chế độ thử: {{me}} chưa đổi hay ghi nhớ gì.)", en: "(Trial mode: nothing was changed or remembered.)" });
const result = (o: Outcome): ActionResult => ({ ...(o.silent ? {} : biMessage(o.reply)), data: { ok: o.ok, ...(o.id !== undefined ? { id: o.id } : {}), ...(o.silent ? { silent: true } : {}), ...(o.noted ? { noted: true } : {}) } });
const done = <T>(v: T): Promise<T> => Promise.resolve(v);

// --- asking and answering ------------------------------------------------------------------------------------------------------

const askArgs = z.object({
  /** "cô Mai", "giáo viên lớp B1.9", "ban quản lý". */
  who: z.string().min(1).max(80),
  text: z.string().min(1).max(600),
  why: z.string().max(300).optional(),
  classId: zClassId.optional(),
  options: z.array(z.string().min(1).max(60)).max(5).optional(),
  nonce,
});

const CLASS_IN = /(?<![\p{L}\p{N}])(?:[ABC][12]\.\d+|IE\d+)(?!\p{N})/iu;

export const askAction = defineAction({
  id: "notebook.ask",
  feature: FEATURE_ID,
  description: {
    vi: "Hỏi giúp một người hoặc một nhóm của trung tâm, đợi và nhắc lại đến khi có câu trả lời, rồi báo lại người nhờ. Dùng khi đoán sai sẽ có hại, hoặc khi được nhờ hỏi. who: tên một nhân viên (“cô Mai”), “giáo viên lớp B1.9” hoặc “ban quản lý”; text: câu hỏi trọn ý, đọc riêng vẫn hiểu; why: cần biết để làm gì; options: các lựa chọn nếu có.",
    en: "Asks a staff member or a staff group, waits and follows up until there is an answer, then tells whoever wanted to know. For when a wrong guess matters, or when told to ask. who: a staff member's name (“cô Mai”), “giáo viên lớp B1.9” or “ban quản lý”; text: the question, complete and clear on its own; why: what it is for; options: the choices, if any.",
  },
  examples: [
    { vi: "Vinh hỏi cô Lan giúp chị tuần sau lớp B1.9 có thi không", en: "ask Ms Lan whether B1.9 has the test next week" },
    { vi: "hỏi lại ban quản lý giúp em vụ này", en: "please check this with the management" },
  ],
  reach: "class",
  args: askArgs,
  permission: STAFF,
  // Vinh's own notebook: runs at once, and what he says afterwards tells what was done.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `Hỏi ${a.who}: ${a.text}`,
  describeEn: (a) => `Ask ${a.who}: ${a.text}`,
  async run(actx, a): Promise<ActionResult> {
    const ctx = ctxOf(actx);
    const book = ctx.pack.notebook;
    const r = actx.requester;
    const named = CLASS_IN.exec(a.who)?.[0].toUpperCase() ?? a.classId;
    const who = foldVi(a.who);
    let to: AskTo;
    if (/\b(?:ban quan ly|quan ly|van hanh|bql|management|managers?|operations)\b/u.test(who)) to = "operations";
    else if (CLASS_IN.test(a.who) || /^(?:cac )?(?:giao vien|thay co|teachers?|the teachers?)\b/u.test(who)) {
      const classId = book.classFor(r, named);
      if (classId === undefined || !ctx.pack.classes.get(classId)) return biMessage({ vi: "{{You}} cho {{me}} mã lớp cần hỏi nhé.", en: "Which class should I ask?" });
      to = { class: classId };
    } else {
      const found = pickStaff(await staffCandidates(ctx, named), a.who, { vi: "các nhóm nhân viên", en: "the staff groups" });
      if (!found.ok) return biMessage(found.reply);
      if (!book.isStaff(found.id)) return biMessage({ vi: `{{Me}} chỉ hỏi người của trung tâm, mà “${found.name}” chưa có vai trò nào ạ.`, en: `I only ask the centre's staff, and “${found.name}” has no role yet.` });
      to = { person: found.id, ...(named !== undefined ? { classId: named } : {}) };
    }
    const asked = book.ask({
      key: `chat:${a.nonce}`, to, question: a.text, ...(a.why ? { why: a.why } : {}), ...(a.options ? { options: a.options } : {}), ...(named !== undefined ? { classId: named } : {}),
      ...(r.kind === "person" ? { reportTo: { threadId: r.threadId, threadKind: r.threadId === r.zaloId ? ("user" as const) : ("group" as const), personId: r.zaloId } } : {}),
    });
    if (asked.state === "off") return { ...biMessage({ vi: "{{Me}} chưa biết hỏi ai việc này ạ.", en: "I do not know whom to ask about this." }), data: asked };
    if (actx.mode === "shadow") return { ...biMessage({ vi: "(Chế độ thử: câu hỏi chỉ là bản nháp, chưa ai nhận được.)", en: "(Trial mode: the question is only a draft; nobody received it.)" }), data: asked };
    return { ...biMessage({ vi: "{{Me}} hỏi nhé, có câu trả lời {{me}} báo lại {{you}}.", en: "I will ask and tell you when there is an answer." }), data: asked };
  },
});

const answerArgs = z.object({ questionId: z.number().int().positive(), answer: z.string().min(1).max(1000), nonce });

export const answerAction = defineAction({
  id: "notebook.answer",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi lại câu trả lời cho một câu {{me}} đã hỏi và đang chờ trong cuộc trò chuyện này (danh sách câu đang chờ có kèm số). Dùng ngay khi tin của người đó trả lời một câu trong danh sách, dù không có mã hay trích dẫn. questionId: số của câu hỏi; answer: lời trả lời, nguyên văn.",
    en: "Records the answer to a question I asked and am waiting on in this conversation (the waiting list gives the numbers). Use it as soon as the person's message answers one of them, even without a code or a quote. questionId: its number; answer: their words.",
  },
  verbatim: ["answer"],
  reach: "thread",
  args: answerArgs,
  permission: STAFF,
  // Vinh's own notebook: runs at once, and what he says afterwards tells what was done.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => `${a.questionId}:${a.nonce}`,
  async run(actx, a): Promise<ActionResult> {
    const ctx = ctxOf(actx);
    const got = await ctx.pack.notebook.answer(a.questionId, actx.requester, a.answer);
    if (!got) return { ...biMessage({ vi: "Câu này {{me}} có câu trả lời rồi ạ.", en: "That one is already answered." }), data: { ok: false } };
    passOn(ctx, got.question, a.answer, actx.requester.kind === "person" ? actx.requester.zaloId : "");
    return { ...biMessage(got.reply ?? { vi: "Vâng, cảm ơn {{you}}.", en: "Got it, thank you." }), data: { ok: true, questionId: a.questionId } };
  },
});

/** Tells whoever had Vinh ask, once, unless they read the answer themselves in the same thread. */
export function passOn(ctx: Ctx, q: { id: number; text: { question: Bi }; threadId: string; reportTo?: { threadId: string; threadKind: "user" | "group"; personId: string } }, answer: string, by: string): void {
  const to = q.reportTo;
  if (!to || to.personId === by || to.threadId === q.threadId) return;
  const who = ctx.pack.notebook.called(by, "gv");
  const b = ctx.templates.both("answer-back", { question: q.text.question, who, answer });
  ctx.send({ threadId: to.threadId, threadKind: to.threadKind, text: b.vi.trim(), textEn: b.en.trim(), ...(to.threadKind === "group" ? { mentionIds: [to.personId] } : {}) }, { idempotencyKey: `notebook:answer-back:${q.id}` });
}

// --- how to work, people, corrections --------------------------------------------------------------------------------------------

const adjustArgs = z.object({
  text: z.string().min(1).max(500),
  classId: zClassId.optional(),
  aboutMe: z.boolean().optional(),
  setting: z.enum([...ADJUSTABLE_IDS, PAUSE_STUDENT] as [string, ...string[]]).optional(),
  value: z.string().max(40).optional(),
  student: z.string().min(1).max(100).optional(),
  until: z.string().max(20).optional(),
  replaces: z.number().int().positive().optional(),
  forFamilies: z.boolean().optional(),
  nonce,
});
const settingsList = (l: "vi" | "en"): string => Object.entries(ADJUSTABLE).map(([id, s]) => `${id} (${s.label[l]}; ${s.takes[l]})`).join("; ");

export const adjustAction = defineAction({
  id: "notebook.adjust",
  feature: FEATURE_ID,
  description: {
    vi: `Nhận lời dặn về cách làm việc và làm theo từ đó (“lớp B1.9 nhắc bài lúc 20h thôi nhé”, “buổi sau thầy Nam dạy thay”). text: lời dặn viết gọn thành một câu; classId: khi nói về một lớp; aboutMe: khi chỉ là cách làm với chính người nói; setting kèm value: chỉ khi lời dặn đúng là một trong: ${settingsList("vi")}; ${PAUSE_STUDENT} (tạm thôi nhắc bài một bạn, tên ở student); còn lại thì bỏ trống setting, {{me}} giữ làm lời dặn; until: ngày cuối (27/12), today, this-week hoặc next-lesson; replaces: số của lời dặn cũ được thay; forFamilies: chỉ khi được nói rõ là nói với phụ huynh được.`,
    en: `Takes an instruction about how I work and follows it from then on. text: the instruction as one short sentence; classId: when it is about one class; aboutMe: only about how I deal with the speaker; setting with value: only when the instruction is exactly one of these: ${settingsList("en")}; ${PAUSE_STUDENT} (no homework reminders for one student, name in student). Anything else: leave setting out, it is kept as a rule I read. until: the last day (27/12), today, this-week or next-lesson; replaces: number of the older rule it changes; forFamilies: only when told that families may hear it.`,
  },
  examples: [
    { vi: "lớp B1.9 nhắc bài lúc 20h thôi nhé", en: "for B1.9 send the homework reminders at 8 pm" },
    { vi: "đừng nhắc bạn An tuần này", en: "don't remind An this week" },
    { vi: "từ giờ nhắc link sớm hơn 10 phút", en: "from now on ask for the link 10 minutes earlier" },
  ],
  grounded: ["classId"],
  reach: "class",
  args: adjustArgs,
  permission: STAFF,
  // Vinh's own notebook: runs at once, and what he says afterwards tells what was done.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `Đổi cách làm việc${a.classId ? ` ở lớp ${a.classId}` : ""}: ${a.text}`,
  describeEn: (a) => `Change how I work${a.classId ? ` in ${a.classId}` : ""}: ${a.text}`,
  async run(actx, a) {
    return actx.mode === "shadow" ? trial() : result(await ctxOf(actx).pack.notebook.adjust(actx.requester, a));
  },
});

const rememberArgs = z.object({ facet: z.enum(FACETS), value: z.string().min(1).max(200), student: z.string().min(1).max(100).optional(), classId: zClassId.optional(), until: z.string().max(20).optional(), nonce });

export const rememberAction = defineAction({
  id: "notebook.remember",
  feature: FEATURE_ID,
  description: {
    vi: "Nhớ một điều giúp nhận ra hoặc nói chuyện với một người, chỉ khi người ta nói rõ. facet: nickname (tên ở nhà của học viên), address (người đang nói muốn được gọi thế nào, value như “chị Hoa”), parent (ai là phụ huynh), answers (ai hay trả lời), dialect (từ địa phương người đó dùng), away (học viên nghỉ đến ngày until, không ghi lý do), other. value: nội dung ngắn; student, classId: khi nói về một học viên; bỏ trống khi nói về chính người nói. Không ghi chuyện tiền, sức khỏe, gia đình hay nhận xét về học viên, và không chép lại tên, lớp, giáo viên, điểm. Điều để trả lời phụ huynh (lịch nghỉ…) thì dùng ghi nhớ của trung tâm.",
    en: "Remembers something that helps recognise or talk to a person, only from a clear statement. facet: nickname (a student's), address (how the speaker wants to be called, value such as “chị Hoa”), parent (who the parent is), answers (who usually replies), dialect (words they use), away (a student is away until the day in until, never why), other. value: short; student, classId: when it is about a student; leave them out when it is about the speaker. Never money, health, family matters or opinions of a student; never names, classes, teachers or scores the centre already keeps. Something to answer parents with (a holiday) belongs to the centre's notes instead.",
  },
  examples: [
    { vi: "gọi chị là chị Hoa nhé", en: "call me chị Hoa" },
    { vi: "Bin là Nguyễn Gia Bảo lớp B1.9 đấy", en: "Bin is Nguyễn Gia Bảo in B1.9" },
  ],
  reach: "thread",
  args: rememberArgs,
  permission: STAFF,
  // Vinh's own notebook: runs at once, and what he says afterwards tells what was done.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a) {
    return done(actx.mode === "shadow" ? trial() : result(ctxOf(actx).pack.notebook.remember(actx.requester, a)));
  },
});

/**
 * The same for a parent or student in their own group (a family tool is offered to families only, a staff tool to staff
 * only): how to address them, whose parent they are, their child's nickname. The engine allows nothing else.
 */
export const familyRememberAction = defineAction({
  id: "notebook.familyRemember",
  feature: FEATURE_ID,
  description: {
    vi: "Nhớ điều phụ huynh, học viên nói rõ về mình. facet: address (muốn được gọi thế nào, value như “chị Hoa”), parent (là gì của bạn, value như “mẹ”), nickname (tên ở nhà của bạn).",
    en: "Remembers what a parent or student clearly says about themselves. facet: address (how to call them, value such as “chị Hoa”), parent (who they are to the student, value such as “mẹ”), nickname (the student's name at home).",
  },
  family: "notice",
  reach: "thread",
  args: z.object({ facet: z.enum(["address", "parent", "nickname"]), value: z.string().min(1).max(60), nonce }),
  permission: ["everyone"],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a) {
    return done(actx.mode === "shadow" ? {} : result(ctxOf(actx).pack.notebook.remember(actx.requester, a)));
  },
});

const learnArgs = z.object({ misunderstood: z.string().min(1).max(200), meant: z.string().min(1).max(200), scope: z.enum(["me", "class", "centre"]).default("me"), classId: zClassId.optional(), nonce });

export const learnAction = defineAction({
  id: "notebook.learn",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi lại khi nhân viên sửa {{me}} (“không phải, ý chị là…”, “đừng trả lời kiểu đó”). misunderstood: đã hiểu hoặc làm sai thế nào; meant: ý đúng, hay sẽ làm khác đi thế nào, một câu; scope: me (chỉ với người này, mặc định), class (cả lớp classId), centre (chỉ khi ban quản lý nói là áp dụng chung). Góp ý không tự sửa được thì dùng notebook.note. Phụ huynh, học viên góp ý thì luôn dùng notebook.note.",
    en: "Records a staff member's correction of me (“no, I meant…”, “don't answer like that”). misunderstood: what I took it for or did; meant: what was meant, or what I do differently, one line; scope: me (only with this person, the default), class (everyone in classId), centre (only when the management says it holds everywhere). Criticism I cannot act on goes to notebook.note. From parents and students always notebook.note.",
  },
  grounded: ["classId"],
  reach: "class",
  args: learnArgs,
  permission: STAFF,
  // Vinh's own notebook: runs at once, and what he says afterwards tells what was done.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a) {
    return done(actx.mode === "shadow" ? trial() : result(ctxOf(actx).pack.notebook.learn(actx.requester, a)));
  },
});

const recallArgs = z.object({ about: z.enum(["me", "class", "all"]).default("all"), classId: zClassId.optional(), nonce });

export const recallAction = defineAction({
  id: "notebook.recall",
  feature: FEATURE_ID,
  description: {
    vi: "Đọc lại những gì {{me}} đang nhớ và đang làm theo, có kèm số: về người đang hỏi (about: me), về một lớp (about: class, classId), hay mọi lời dặn người hỏi được xem (all). Chỉ xem.",
    en: "Reads back what I remember and follow, with numbers: about the person asking (about: me), about a class (about: class, classId), or every instruction this person may see (all). Read-only.",
  },
  examples: [
    { vi: "Vinh nhớ gì về lớp B1.9?", en: "what do you remember about B1.9?" },
    { vi: "em nhớ gì về chị?", en: "what do you remember about me?" },
  ],
  grounded: ["classId"],
  readOnly: true,
  noConfirm: true,
  args: recallArgs,
  permission: STAFF,
  idempotencyKey: (a) => a.nonce,
  run(actx, a) {
    const ctx = ctxOf(actx);
    const book = ctx.pack.notebook;
    const r = actx.requester;
    const classId = a.about === "class" || a.classId !== undefined ? book.classFor(r, a.classId) : undefined;
    // In a group that is not the management's, only what is about its class or the person asking is read out.
    const group = r.kind === "person" ? ctx.directory.group(r.threadId) : null;
    const pin = ctx.pack.pinned();
    const only = group && r.kind === "person" && ![pin.controlGroupId, pin.testGroupId].includes(r.threadId) ? (group.classId ?? "") : undefined;
    const me = r.kind === "person" ? r.zaloId : "";
    const list = book.memories().filter((m) =>
      m.kind !== "thread" && book.concerns(r, m) && (only === undefined || m.classId === only || m.personId === me) &&
      (a.about === "me" ? m.personId === me : classId === undefined || m.classId === classId));
    if (list.length === 0) return done({ ...biMessage({ vi: "Phần này {{me}} chưa ghi nhớ gì ạ.", en: "I have nothing kept about this." }), data: { memories: [] } });
    const shown = list.slice(0, 15).map((m) => `${m.id}. ${book.line(m)}`);
    const more = list.length - shown.length;
    return done({
      ...biMessage({
        vi: `{{Me}} đang nhớ:\n${shown.join("\n")}${more > 0 ? `\n… và ${more} điều nữa trên Bảng điều khiển.` : ""}`,
        en: `I remember:\n${shown.join("\n")}${more > 0 ? `\n… and ${more} more on the dashboard.` : ""}`,
      }),
      data: { memories: shown },
    });
  },
});

const forgetArgs = z.object({ id: z.number().int().positive().optional(), about: z.string().max(200).optional(), nonce });

export const forgetAction = defineAction({
  id: "notebook.forget",
  feature: FEATURE_ID,
  description: {
    vi: "Bỏ một lời dặn hay một điều đang nhớ; cài đặt đã đổi theo lời dặn đó về như trước (“bỏ cái dặn hôm qua đi”, “quên cái đó đi”). id: số của nó nếu biết; không thì about: lời người đó tả nó.",
    en: "Drops an instruction or something I remember; a setting changed by it goes back (“drop what I told you yesterday”, “forget that”). id: its number when known; otherwise about: the person's words for it.",
  },
  examples: [{ vi: "bỏ cái dặn hôm qua đi", en: "drop what I told you yesterday" }],
  reach: "class",
  args: forgetArgs,
  permission: STAFF,
  // Vinh's own notebook: runs at once, and what he says afterwards tells what was done.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `Bỏ lời dặn${a.id ? ` số ${a.id}` : `: ${a.about ?? "vừa rồi"}`}`,
  describeEn: (a) => `Drop the instruction${a.id ? ` no. ${a.id}` : `: ${a.about ?? "just given"}`}`,
  run(actx, a) {
    return done(actx.mode === "shadow" ? trial() : result(ctxOf(actx).pack.notebook.forget(actx.requester, a)));
  },
});

// --- writing down, and what is written down ---------------------------------------------------------------------------------------

const noteArgs = z.object({ kind: z.enum(NOTE_KINDS).default("cannot-do"), text: z.string().min(1).max(600), instead: z.string().max(300).optional(), classId: zClassId.optional(), nonce });

function noteRun(actx: ActionCtx, a: z.infer<typeof noteArgs>): Promise<ActionResult> {
  const r = actx.requester;
  const book = ctxOf(actx).pack.notebook;
  // Written down in trial mode too: it is the trial's most useful result, and nobody but the management reads it.
  const kept = book.note({ kind: a.kind, what: a.text, ...(a.instead ? { instead: a.instead } : {}), ...(a.classId ? { classId: a.classId } : {}), ...(r.kind === "person" ? { by: r.zaloId, threadId: r.threadId } : {}) });
  if (!kept) return done({ data: { ok: false } });
  const family = r.kind === "person" && book.isFamilyThread(r.threadId);
  const said: Bi = family ? { vi: "{{Me}} ghi nhận ạ, cảm ơn {{you}}.", en: "I have noted it, thank you." } : { vi: "Cái này {{me}} chưa làm được, {{me}} ghi lại cho Trí rồi ạ.", en: "I cannot do this yet; I have written it down for Tri." };
  return done({ ...biMessage(said), data: { ok: true, ...kept } });
}

export const noteAction = defineAction({
  id: "notebook.note",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi lại để Trí xem và sửa: việc {{me}} chưa làm được, chưa hiểu sau khi đã hỏi lại, trả lời sai, thiếu dữ liệu, góp ý hay phàn nàn về cách {{me}} làm. Luôn nói thật với người đó là chưa làm được và đã ghi lại. kind: cannot-do, wrong-answer, missing-data, idea, problem; text: chuyện gì, bằng lời thường, không nêu tên học viên hay phụ huynh; instead: {{me}} đã làm gì thay vào đó.",
    en: "Writes down for Tri to look at: what I cannot do, did not understand after asking, answered wrongly, data that is missing, an idea or a complaint about how I work. Always tell the person honestly that I cannot do it yet and have written it down. kind: cannot-do, wrong-answer, missing-data, idea, problem; text: in plain words, without the names of students or parents; instead: what I did in its place.",
  },
  reach: "thread",
  args: noteArgs,
  permission: STAFF,
  // Vinh's own notebook: runs at once, and what he says afterwards tells what was done.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run: noteRun,
});

/** A family's remark about how Vinh works: it changes nothing, staff read it, without names. */
export const familyNoteAction = defineAction({
  id: "notebook.familyNote",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi lại góp ý của phụ huynh, học viên về cách {{me}} nhắn tin, trả lời, để trung tâm xem. Góp ý này không tự đổi cách làm. text: góp ý, bằng lời thường, không nêu tên ai. Khiếu nại về lớp, giáo viên, học phí không thuộc công cụ này.",
    en: "Writes down a parent's or student's remark about how I write or answer, for the centre to read. It changes nothing by itself. text: the remark in plain words, without names. Complaints about a class, a teacher or fees do not belong here.",
  },
  family: "notice",
  reach: "thread",
  args: z.object({ text: z.string().min(1).max(600), nonce }),
  permission: ["everyone"],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => noteRun(actx, { ...a, kind: "idea" }),
});

const listArgs = z.object({ about: z.enum(["all", "questions", "problems", "ideas"]).default("all"), nonce });

export const listAction = defineAction({
  id: "notebook.list",
  feature: FEATURE_ID,
  description: {
    vi: "Cho ban quản lý biết {{me}} đang vướng gì: câu hỏi chưa ai trả lời (questions), việc chưa làm được hay làm sai (problems), góp ý của mọi người (ideas), hoặc tất cả (all). Chỉ xem.",
    en: "Tells the management what I am stuck on: questions nobody answered (questions), what I could not do or got wrong (problems), what people suggested (ideas), or all of it. Read-only.",
  },
  examples: [
    { vi: "Vinh ơi em đang vướng những gì?", en: "what are you stuck on?" },
    { vi: "có ai góp ý gì không?", en: "any feedback about you?" },
  ],
  readOnly: true,
  noConfirm: true,
  args: listArgs,
  permission: MANAGEMENT,
  idempotencyKey: (a) => a.nonce,
  run(actx, a) {
    const ctx = ctxOf(actx);
    const book = ctx.pack.notebook;
    const r = actx.requester;
    const pin = ctx.pack.pinned();
    // Other people's complaints are for the management's ears: in a teachers' group only the counts are given.
    const open = r.kind !== "person" || r.threadId === r.zaloId || r.threadId === pin.controlGroupId || r.threadId === pin.testGroupId;
    const waiting = a.about === "all" || a.about === "questions" ? book.questions("open") : [];
    const notes = a.about === "questions" ? [] : book.openNotes().filter((n) => a.about === "all" || (n.kind === "idea") === (a.about === "ideas"));
    if (waiting.length === 0 && notes.length === 0) return done(biMessage({ vi: "Hiện không vướng gì ạ.", en: "Nothing at the moment." }));
    if (!open) return done(biMessage({ vi: `Có ${waiting.length} câu hỏi đang chờ và ${notes.length} việc ghi lại, {{you}} nhắn riêng {{me}} kể chi tiết nhé.`, en: `${waiting.length} question(s) waiting and ${notes.length} thing(s) written down; message me directly for the details.` }));
    const lines = (lang: "vi" | "en"): string => {
      const q = waiting.slice(0, 8).map((x) => `- ${x.text.question[lang]}${x.classId !== undefined ? ` (${x.classId})` : ""}, ${lang === "vi" ? "hỏi từ" : "asked on"} ${dayMonth(x.askedAt ?? x.createdAt)}`);
      const n = notes.slice(0, 10).map((x) => `- ${x.what} (${NOTE_NAMES[x.kind][lang]}${x.times > 1 ? `, ${x.times} ${lang === "vi" ? "lần" : "times"}` : ""})`);
      return [...(q.length > 0 ? [lang === "vi" ? "Đang chờ trả lời:" : "Waiting for an answer:", ...q] : []), ...(n.length > 0 ? [lang === "vi" ? "Đã ghi lại để sửa:" : "Written down to fix:", ...n] : [])].join("\n");
    };
    return done(biMessage({ vi: lines("vi"), en: lines("en") }));
  },
});

// --- the dashboard's buttons ------------------------------------------------------------------------------------------------------

/** The dashboard reaches these through the command bus (audited); nobody can ask for them in chat. */
const decideAction = defineAction({
  id: "notebook.decide",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ id: z.number().int().positive(), status: z.enum(["new", "doing", "done"]), comment: z.string().max(1000), tell: z.boolean(), nonce }),
  permission: MANAGEMENT,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => done({ data: { ok: ctxOf(actx).pack.notebook.decide(a.id, a) } }),
});

const rewordAction = defineAction({
  id: "notebook.reword",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ id: z.number().int().positive(), text: z.string().min(1).max(500), nonce }),
  permission: MANAGEMENT,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => done({ data: { ok: ctxOf(actx).pack.notebook.reword(a.id, a.text) } }),
});

const dropAction = defineAction({
  id: "notebook.drop",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ id: z.number().int().positive(), nonce }),
  permission: MANAGEMENT,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => done(result(ctxOf(actx).pack.notebook.forget(actx.requester, { id: a.id }))),
});

const copyAction = defineAction({
  id: "notebook.copy",
  feature: FEATURE_ID,
  internal: true,
  readOnly: true,
  args: z.object({ nonce }),
  permission: MANAGEMENT,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx) => done({ data: { text: ctxOf(actx).pack.notebook.copyText() } }),
});

export const notebookActions: AnyActionDef[] = [askAction, answerAction, adjustAction, rememberAction, familyRememberAction, learnAction, recallAction, forgetAction, noteAction, familyNoteAction, listAction, decideAction, rewordAction, dropAction, copyAction];

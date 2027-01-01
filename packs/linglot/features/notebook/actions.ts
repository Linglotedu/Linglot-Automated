import { z } from "zod";
import { biMessage, biText, defineAction, foldVi, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type PermissionRule } from "@linglot/core";
import { normalClassId, zSaidClass } from "../../src/class-id.js";
import { notDone, staffTool, unknownClass } from "../../src/coping.js";
import { tellTeachers } from "../../src/teachers.js";
import { peopleOfGroup, pickStaff, staffCandidates } from "../../src/staff-person.js";
import { memoryActions, result } from "./memory.js";
import { reminderActions } from "./reminders.js";
import { ctxOf, dayMonth, FEATURE_ID, nonce, NOTE_NAMES, render, STAFF, type AskTo, type Ctx } from "./model.js";

const MANAGEMENT: PermissionRule[] = ["role:bql", "role:admin"];
/** Vinh's own notebook: a staff tool runs at once, and what he says afterwards tells what was done. */
const OWN = { permission: STAFF, noConfirm: true, bookkeeping: true, idempotencyKey: (a: { nonce: string }) => a.nonce };

const bookOf = (actx: ActionCtx) => ctxOf(actx).pack.notebook;
const done = <T>(v: T): Promise<T> => Promise.resolve(v);

// --- asking and answering ------------------------------------------------------------------------------------------------------

const askArgs = z.object({
  /** "cô Mai", "giáo viên lớp B1.9", "ban quản lý". */
  who: z.string().min(1).max(80),
  text: z.string().min(1).max(600),
  why: z.string().max(300).optional(),
  classId: zSaidClass.optional(),
  options: z.array(z.string().min(1).max(60)).max(5).optional(),
  nonce,
});

const CLASS_IN = /(?<![\p{L}\p{N}])(?:[ABC][12][.,]\s?\d+|IE\s?\d+)(?!\p{N})/iu;

export const askAction = staffTool(defineAction({
  id: "notebook.ask",
  feature: FEATURE_ID,
  description: {
    vi: "HỎI giúp một người hoặc một nhóm của trung tâm (một câu cần họ trả lời, không phải báo tin hay thông báo), đợi và nhắc lại đến khi có câu trả lời, rồi báo lại người nhờ. Dùng khi đoán sai sẽ có hại, hoặc khi được nhờ hỏi. Chỉ báo một tin, không chờ ai trả lời thì notebook.tell. who: tên một nhân viên (“cô Mai”), “giáo viên lớp B1.9” hoặc “ban quản lý”; text: câu hỏi trọn ý, đọc riêng vẫn hiểu; why: cần biết để làm gì; options: các lựa chọn nếu có.",
    en: "ASKS a staff member or a staff group a question they must answer (never news or an announcement), waits and follows up until there is an answer, then tells whoever wanted to know. For when a wrong guess matters, or when told to ask. Only passing something on, with no answer to wait for: notebook.tell. who: a staff member's name (“cô Mai”), “giáo viên lớp B1.9” or “ban quản lý”; text: the question, complete and clear on its own; why: what it is for; options: the choices, if any.",
  },
  examples: [
    { vi: "Vinh hỏi cô Lan giúp chị tuần sau lớp B1.9 có thi không", en: "ask Ms Lan whether B1.9 has the test next week" },
    { vi: "hỏi lại ban quản lý giúp em vụ này", en: "please check this with the management" },
  ],
  reach: "class",
  args: askArgs,
  ...OWN,
  describeVi: (a) => `Hỏi ${a.who}: ${a.text}`,
  describeEn: (a) => `Ask ${a.who}: ${a.text}`,
  async run(actx, a): Promise<ActionResult> {
    const ctx = ctxOf(actx);
    const book = ctx.pack.notebook;
    const r = actx.requester;
    const inWho = CLASS_IN.exec(a.who)?.[0];
    const named = inWho !== undefined ? normalClassId(inWho) : (a.classId ?? ctx.pack.classes.oneToOnesIn(a.who)[0]);
    const who = foldVi(a.who);
    let to: AskTo;
    if (/\b(?:ban quan ly|quan ly|van hanh|bql|management|managers?|operations)\b/u.test(who)) to = "operations";
    else if (CLASS_IN.test(a.who) || /^(?:cac )?(?:giao vien|thay co|teachers?|the teachers?)\b/u.test(who)) {
      const classId = book.classFor(r, named);
      if (classId === undefined) return notDone({ vi: "{{You}} muốn {{me}} hỏi giáo viên lớp nào ạ?", en: "The teachers of which class should I ask?" }, { why: "chưa rõ lớp nào", need: "lớp cần hỏi" });
      if (!ctx.pack.classes.possible(classId)) return unknownClass(ctx, classId);
      to = { class: classId };
    } else {
      const found = pickStaff(await staffCandidates(ctx, named), a.who, { vi: "các nhóm nhân viên", en: "the staff groups" });
      if (!found.ok) return notDone(found.reply, { why: found.options.length > 0 ? "chưa chắc là ai" : "không thấy ai tên này trong các nhóm nhân viên", need: "đúng tên người cần hỏi", facts: { candidates: found.options.map((o) => o.name) } });
      if (!ctx.pack.people.isStaff(found.id)) return notDone({ vi: `{{Me}} chỉ nhắn hỏi người của trung tâm, mà “${found.name}” chưa có vai trò nào ạ. Người này làm gì ở trung tâm ạ?`, en: `I only write to the centre's staff, and “${found.name}” has no role yet. What is their job here?` }, { why: "người này chưa có vai trò ở trung tâm", need: "vai trò của người đó" });
      to = { person: found.id, ...(named !== undefined ? { classId: named } : {}) };
    }
    const asked = book.ask({
      key: `chat:${a.nonce}`, to, question: a.text, ...(a.why ? { why: a.why } : {}), ...(a.options ? { options: a.options } : {}), ...(named !== undefined ? { classId: named } : {}),
      ...(r.kind === "person" ? { reportTo: { threadId: r.threadId, threadKind: r.threadId === r.zaloId ? ("user" as const) : ("group" as const), personId: r.zaloId } } : {}),
    });
    if (asked.state === "off") return notDone({ vi: "{{Me}} chưa có nơi nào để hỏi việc này ạ: chưa chọn nhóm vận hành, lớp cũng chưa có nhóm giáo viên.", en: "I have nowhere to ask this: no operations group is chosen, and the class has no teacher group." }, { why: "chưa có nhóm vận hành hay nhóm giáo viên", need: "nhóm vận hành hoặc nhóm giáo viên của lớp" });
    if (ctx.pack.modeOf(FEATURE_ID) === "shadow") return { ...biMessage({ vi: "(Chế độ thử: câu hỏi chỉ là bản nháp, chưa ai nhận được.)", en: "(Trial mode: the question is only a draft; nobody received it.)" }), data: asked };
    return { ...biMessage({ vi: "{{Me}} hỏi nhé, có câu trả lời {{me}} báo lại {{you}}.", en: "I will ask and tell you when there is an answer." }), data: asked };
  },
}));

const tellArgs = z.object({
  classId: zSaidClass.optional(),
  text: z.string().min(1).max(1500),
  /** Who is tagged: a name, "trợ giảng", "giáo viên chính". */
  tag: z.array(z.string().min(1).max(60)).max(5).optional(),
  nonce,
});

const TEAM = { ta: /^(?:(?:tro giang|(?:the )?(?:teaching )?assistant)\b|ta$)/u, gv: /^(?:giao vien chinh|gv chinh|(?:the )?main teacher)\b/u };

/** The people a message in a class's teacher group is to tag: whoever is in that very group, for a tag reaches nobody else. */
async function tagsOf(ctx: Ctx, classId: string, typed: string[]): Promise<{ ok: true; ids: string[] } | { ok: false; reply: Bi; names: string[]; who: string }> {
  const to = ctx.pack.classes.teacherGroupOf(classId);
  if (typed.length === 0 || !to.ok || to.threadKind === "user") return { ok: true, ids: [] };
  const all = await peopleOfGroup(ctx, to.groupId);
  const cls = ctx.pack.classes.get(classId);
  const ids: string[] = [];
  for (const who of typed) {
    const role = foldVi(who).trim();
    const id = TEAM.ta.test(role) ? cls?.ta : TEAM.gv.test(role) ? cls?.gvId : undefined;
    const found = id !== undefined && all.has(id) ? { ok: true as const, id } : pickStaff(all, who, { vi: `nhóm giáo viên lớp ${classId}`, en: `the teacher group of ${classId}` });
    if (!found.ok) return { ok: false, reply: found.reply, names: (found.options.length > 0 ? found.options : [...all.values()]).map((p) => p.name), who };
    ids.push(found.id);
  }
  return { ok: true, ids };
}

/** Told so by the management: it goes out also to a class he has not started with, for they know whom they have him write to. */
const ordered = (ctx: Ctx, r: ActionCtx["requester"]): boolean => r.kind === "person" && (ctx.directory.hasRole(r.zaloId, "bql") || ctx.directory.hasRole(r.zaloId, "admin"));

const tellAction = staffTool(defineAction({
  id: "notebook.tell",
  feature: FEATURE_ID,
  description: {
    vi: "Nhắn một tin vào nhóm giáo viên của một lớp theo lời nhân viên: báo tin, thông báo, dặn việc, không chờ ai trả lời; tag được người trong nhóm đó. text: đúng tin sẽ hiện trong nhóm, viết trọn câu như em tự nhắn thầy cô, đủ thông tin và nói ai dặn nếu cần; classId: lớp nào; tag: những người cần tag, theo tên (“cô Lan”) hoặc “trợ giảng”, “giáo viên chính”, không viết @ trong text.",
    en: "Writes a message in a class's teacher group because a colleague said so: news, an announcement, an instruction; no answer is waited for; I can tag people of that group. text: exactly what appears in the group, whole sentences as I write to the teachers myself, saying who asked for it if that matters; classId: which class; tag: who is tagged, by name (“cô Lan”) or “trợ giảng”, “giáo viên chính”, with no @ in the text.",
  },
  examples: [
    { vi: "em nhắn vào nhóm giáo viên B1.9 là mai họp lúc 19h nhé", en: "tell the B1.9 teachers we meet at 19:00 tomorrow" },
    { vi: "báo các cô lớp B2.2 từ giờ em sẽ nhắc bài học sinh, tag cô Mai vào", en: "let the B2.2 teachers know you remind the students from now on, and tag Ms Mai" },
  ],
  reach: "class",
  args: tellArgs,
  ...OWN,
  describeVi: (a) => `Nhắn nhóm giáo viên${a.classId ? ` lớp ${a.classId}` : ""}: ${a.text}`,
  describeEn: (a) => `Write to the teachers${a.classId ? ` of ${a.classId}` : ""}: ${a.text}`,
  async run(actx, a): Promise<ActionResult> {
    const ctx = ctxOf(actx);
    const classId = ctx.pack.notebook.classFor(actx.requester, a.classId);
    if (classId === undefined) return notDone({ vi: "{{Me}} nhắn nhóm giáo viên lớp nào ạ?", en: "The teachers of which class?" }, { why: "chưa rõ lớp nào", need: "lớp cần nhắn" });
    if (!ctx.pack.classes.possible(classId)) return unknownClass(ctx, classId);
    const tags = await tagsOf(ctx, classId, a.tag ?? []);
    if (!tags.ok) return notDone(tags.reply, { why: `chưa rõ “${tags.who}” là ai trong nhóm giáo viên lớp ${classId}, nên chưa nhắn gì`, need: "đúng tên người cần tag", facts: { candidates: tags.names } });
    // Not started with this class, though he works elsewhere: only the management's own order goes out.
    const waiting = ctx.pack.modeOf(FEATURE_ID, classId) === "shadow";
    const goes = !waiting || (ctx.pack.modeOf(FEATURE_ID) !== "shadow" && ordered(ctx, actx.requester));
    const told = tellTeachers(ctx, { key: `${FEATURE_ID}:tell:${classId}:${a.nonce}`, classId, text: { vi: a.text, en: a.text }, tag: false, people: tags.ids, ...(waiting && goes ? { ordered: true } : {}) });
    if (!told.ok) return notDone({ vi: `Lớp ${classId} chưa có nhóm giáo viên nào {{me}} nhắn được ạ.`, en: `${classId} has no teacher group I can write to.` }, { why: "lớp chưa có nhóm giáo viên", need: "nhóm giáo viên của lớp" });
    return {
      ...biMessage(goes ? { vi: `Dạ {{me}} nhắn nhóm giáo viên lớp ${classId} ngay đây ạ.`, en: `I am writing to the teachers of ${classId} now.` } : { vi: "(Chế độ thử: tin chỉ là bản nháp.)", en: "(Trial mode: only a draft.)" }),
      data: {
        ok: true, classId, state: goes ? "đang gửi, vài phút nữa mới hiện trong nhóm (đừng nói là đã gửi rồi)" : "chỉ là bản nháp, chưa ai nhận được", text: a.text,
        ...(waiting ? { notStarted: `em chưa bắt đầu làm việc ở lớp ${classId}, các việc hằng ngày ở đó vẫn chưa gửi` } : {}),
      },
    };
  },
}));

const answerArgs = z.object({ questionId: z.number().int().positive(), answer: z.string().min(1).max(1000), nonce });

const answerAction = staffTool(defineAction({
  id: "notebook.answer",
  feature: FEATURE_ID,
  answersUs: true,
  description: {
    vi: "Ghi lại câu trả lời cho một câu {{me}} đã hỏi và đang chờ trong cuộc trò chuyện này (danh sách câu đang chờ có kèm số). Dùng ngay khi tin của người đó trả lời một câu trong danh sách, dù không có mã hay trích dẫn. questionId: số của câu hỏi; answer: lời trả lời, nguyên văn.",
    en: "Records the answer to a question I asked and am waiting on in this conversation (the waiting list gives the numbers). Use it as soon as the person's message answers one of them, even without a code or a quote. questionId: its number; answer: their words.",
  },
  examples: [
    { vi: "ừ, tuần sau thi nhé", en: "yes, the test is next week" },
    { vi: "buổi đó là buổi 12", en: "that was session 12" },
  ],
  verbatim: ["answer"],
  reach: "thread",
  args: answerArgs,
  ...OWN,
  idempotencyKey: (a) => `${a.questionId}:${a.nonce}`,
  async run(actx, a): Promise<ActionResult> {
    const ctx = ctxOf(actx);
    const got = await ctx.pack.notebook.answer(a.questionId, actx.requester, a.answer);
    if (!got) return { ...biMessage({ vi: "Câu này {{me}} có câu trả lời rồi ạ.", en: "That one is already answered." }), data: { ok: false, why: "câu này đã có người trả lời, hoặc không hỏi người này" } };
    passOn(ctx, got.question, a.answer, actx.requester.kind === "person" ? actx.requester.zaloId : "");
    return { ...biMessage(got.reply ?? { vi: "Vâng, cảm ơn {{you}}.", en: "Got it, thank you." }), data: { ok: true, questionId: a.questionId } };
  },
}));

/** Tells whoever had Vinh ask, once, unless they read the answer themselves in the same thread. */
export function passOn(ctx: Ctx, q: { id: number; text: { question: Bi }; threadId: string; reportTo?: { threadId: string; threadKind: "user" | "group"; personId: string } }, answer: string, by: string): void {
  const to = q.reportTo;
  if (!to || to.personId === by || to.threadId === q.threadId) return;
  const who = ctx.pack.notebook.called(by, "gv");
  const text = biText(render(ctx, "answer-back", { question: q.text.question, who, answer }));
  ctx.send({ threadId: to.threadId, threadKind: to.threadKind, ...text, ...(to.threadKind === "group" ? { mentionIds: [to.personId] } : {}) }, { idempotencyKey: `notebook:answer-back:${q.id}` });
}

// --- writing down, and what is written down ---------------------------------------------------------------------------------------

const noteAction = staffTool(defineAction({
  id: "notebook.note",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi lại cho Trí một việc người ta nhờ mà {{me}} chưa làm được: không có công cụ nào hợp, hay thiếu dữ liệu. Luôn nói thật với người đó là chưa làm được và đã ghi lại. text: việc gì, vướng gì, bằng lời thường, không nêu tên học viên hay phụ huynh.",
    en: "Writes down for Tri something I was asked to do and cannot do yet: no tool fits, or data is missing. Always tell the person honestly that I cannot do it yet and have written it down. text: what, and what is in the way, in plain words, without the names of students or parents.",
  },
  examples: [
    { vi: "em tự làm được slide không?", en: "can you make slides yourself?" },
    { vi: "tuần nào thi thì làm bảng điểm excel gửi cô nhé", en: "send me an Excel score sheet in test weeks" },
  ],
  reach: "thread",
  args: z.object({ text: z.string().min(1).max(600), nonce }),
  ...OWN,
  cannot: (a) => a.text,
  // Written down in trial mode too: it is the trial's most useful result, and nobody but the management reads it.
  run(actx, a): Promise<ActionResult> {
    const r = actx.requester;
    const kept = bookOf(actx).note({ kind: "cannot-do", what: a.text, ...(r.kind === "person" ? { by: r.zaloId, threadId: r.threadId } : {}) });
    if (!kept) return done({ data: { ok: false } });
    return done({ ...biMessage({ vi: "Cái này {{me}} chưa làm được, {{me}} ghi lại cho Trí rồi ạ.", en: "I cannot do this yet; I have written it down for Tri." }), data: { ok: true, ...kept } });
  },
}));

const listArgs = z.object({ about: z.enum(["all", "questions", "problems", "ideas"]).default("all"), nonce });

export const listAction = staffTool(defineAction({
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
    const notes = a.about === "questions" ? [] : book.openNotes().filter((n) => n.kind !== "tool" && (a.about === "all" || (n.kind === "idea" || n.kind === "rule") === (a.about === "ideas")));
    if (waiting.length === 0 && notes.length === 0) return done(biMessage({ vi: "Hiện không vướng gì ạ.", en: "Nothing at the moment." }));
    if (!open) return done(biMessage({ vi: `Có ${waiting.length} câu hỏi đang chờ và ${notes.length} việc ghi lại, {{you}} nhắn riêng {{me}} kể chi tiết nhé.`, en: `${waiting.length} question(s) waiting and ${notes.length} thing(s) written down; message me directly for the details.` }));
    const lines = (lang: "vi" | "en"): string => {
      const q = waiting.slice(0, 8).map((x) => `- ${x.text.question[lang]}${x.classId !== undefined ? ` (${x.classId})` : ""}, ${lang === "vi" ? "hỏi từ" : "asked on"} ${dayMonth(x.askedAt ?? x.createdAt)}`);
      const n = notes.slice(0, 10).map((x) => `- ${x.what} (${NOTE_NAMES[x.kind][lang]}${x.times > 1 ? `, ${x.times} ${lang === "vi" ? "lần" : "times"}` : ""})`);
      return [...(q.length > 0 ? [lang === "vi" ? "Đang chờ trả lời:" : "Waiting for an answer:", ...q] : []), ...(n.length > 0 ? [lang === "vi" ? "Đã ghi lại để sửa:" : "Written down to fix:", ...n] : [])].join("\n");
    };
    return done(biMessage({ vi: lines("vi"), en: lines("en") }));
  },
}));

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
  run: (actx, a) => done({ data: { ok: bookOf(actx).decide(a.id, a) } }),
});

/** The one way an instruction becomes a rule he follows: somebody presses it on the notebook page. */
const applyAction = defineAction({
  id: "notebook.apply",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ id: z.number().int().positive(), text: z.string().min(1).max(500), nonce }),
  permission: MANAGEMENT,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => done({ data: { ok: bookOf(actx).apply(actx.requester, a.id, a.text) } }),
});

/** `fact`: something he was told about the centre or a class, kept beside the memories. */
const rewordAction = defineAction({
  id: "notebook.reword",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ id: z.number().int().positive(), text: z.string().min(1).max(1000), fact: z.enum(["family", "staff"]).optional(), nonce }),
  permission: MANAGEMENT,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => done({ data: { ok: a.fact === undefined ? bookOf(actx).reword(a.id, a.text) : ctxOf(actx).pack.notes.reword(a.id, a.text.trim(), a.fact) } }),
});

const dropAction = defineAction({
  id: "notebook.drop",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ id: z.number().int().positive(), fact: z.boolean().default(false), nonce }),
  permission: MANAGEMENT,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => done(result(bookOf(actx).drop(actx.requester, [`${a.fact ? "F" : "M"}${a.id}`]))),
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
  run: (actx) => done({ data: { text: bookOf(actx).copyText() } }),
});

export const notebookActions: AnyActionDef[] = [...memoryActions, askAction, tellAction, answerAction, noteAction, listAction, ...reminderActions, decideAction, applyAction, rewordAction, dropAction, copyAction];

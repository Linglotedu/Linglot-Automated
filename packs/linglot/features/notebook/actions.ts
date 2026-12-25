import { z } from "zod";
import { biMessage, biText, defineAction, foldVi, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type PermissionRule } from "@linglot/core";
import { normalClassId, zSaidClass } from "../../src/class-id.js";
import { notDone, staffTool, unknownClass } from "../../src/coping.js";
import { tellTeachers } from "../../src/teachers.js";
import { isPossibleClass } from "../../src/domain/classes.js";
import { pickStaff, staffCandidates } from "../../src/staff-person.js";
import { reminderActions } from "./reminders.js";
import { ADJUSTABLE, ADJUSTABLE_IDS, PAUSE_STUDENT } from "./adjustable.js";
import { ctxOf, dayMonth, FACETS, FEATURE_ID, no, nonce, NOTE_KINDS, NOTE_NAMES, render, STAFF, type AskTo, type Ctx, type Outcome } from "./model.js";

const MANAGEMENT: PermissionRule[] = ["role:bql", "role:admin"];
/** Vinh's own notebook: a staff tool runs at once, and what he says afterwards tells what was done. */
const OWN = { permission: STAFF, noConfirm: true, bookkeeping: true, idempotencyKey: (a: { nonce: string }) => a.nonce };

const bookOf = (actx: ActionCtx) => ctxOf(actx).pack.notebook;
const result = (o: Outcome): ActionResult => ({
  ...(o.silent ? {} : biMessage(o.reply)),
  data: {
    ok: o.ok, ...(o.why !== undefined ? { why: o.why } : {}), ...(o.need !== undefined ? { need: o.need } : {}), ...o.facts, ...(o.keep === false ? { keep: false } : {}), ...(o.id !== undefined ? { id: o.id } : {}), ...(o.silent ? { silent: true } : {}), ...(o.noted ? { noted: true } : {}),
  },
});
const done = <T>(v: T): Promise<T> => Promise.resolve(v);
const said = (o: Outcome): Promise<ActionResult> => done(result(o));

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
    const named = inWho !== undefined ? normalClassId(inWho) : a.classId;
    const who = foldVi(a.who);
    let to: AskTo;
    if (/\b(?:ban quan ly|quan ly|van hanh|bql|management|managers?|operations)\b/u.test(who)) to = "operations";
    else if (CLASS_IN.test(a.who) || /^(?:cac )?(?:giao vien|thay co|teachers?|the teachers?)\b/u.test(who)) {
      const classId = book.classFor(r, named);
      if (classId === undefined) return notDone({ vi: "{{You}} muốn {{me}} hỏi giáo viên lớp nào ạ?", en: "The teachers of which class should I ask?" }, { why: "chưa rõ lớp nào", need: "lớp cần hỏi" });
      if (!isPossibleClass(classId)) return unknownClass(ctx, classId);
      to = { class: classId };
    } else {
      const found = pickStaff(await staffCandidates(ctx, named), a.who, { vi: "các nhóm nhân viên", en: "the staff groups" });
      if (!found.ok) return notDone(found.reply, { why: found.options.length > 0 ? "chưa chắc là ai" : "không thấy ai tên này trong các nhóm nhân viên", need: "đúng tên người cần hỏi", facts: { candidates: found.options.map((o) => o.name) } });
      if (!book.isStaff(found.id)) return notDone({ vi: `{{Me}} chỉ nhắn hỏi người của trung tâm, mà “${found.name}” chưa có vai trò nào ạ. Người này làm gì ở trung tâm ạ?`, en: `I only write to the centre's staff, and “${found.name}” has no role yet. What is their job here?` }, { why: "người này chưa có vai trò ở trung tâm", need: "vai trò của người đó" });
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

const tellArgs = z.object({ classId: zSaidClass.optional(), text: z.string().min(1).max(1500), nonce });

const tellAction = staffTool(defineAction({
  id: "notebook.tell",
  feature: FEATURE_ID,
  description: {
    vi: "Nhắn một tin vào nhóm giáo viên của một lớp theo lời nhân viên: báo tin, thông báo, dặn việc, không chờ ai trả lời. text: đúng tin sẽ hiện trong nhóm, viết trọn câu như em tự nhắn thầy cô, đủ thông tin và nói ai dặn nếu cần; classId: lớp nào.",
    en: "Writes a message in a class's teacher group because a colleague said so: news, an announcement, an instruction; no answer is waited for. text: exactly what appears in the group, whole sentences as I write to the teachers myself, saying who asked for it if that matters; classId: which class.",
  },
  examples: [
    { vi: "em nhắn vào nhóm giáo viên B1.9 là mai họp lúc 19h nhé", en: "tell the B1.9 teachers we meet at 19:00 tomorrow" },
    { vi: "báo các cô lớp B2.2 từ giờ em sẽ nhắc bài học sinh", en: "let the B2.2 teachers know you remind the students from now on" },
  ],
  reach: "class",
  args: tellArgs,
  ...OWN,
  describeVi: (a) => `Nhắn nhóm giáo viên${a.classId ? ` lớp ${a.classId}` : ""}: ${a.text}`,
  describeEn: (a) => `Write to the teachers${a.classId ? ` of ${a.classId}` : ""}: ${a.text}`,
  run(actx, a): Promise<ActionResult> {
    const ctx = ctxOf(actx);
    const classId = ctx.pack.notebook.classFor(actx.requester, a.classId);
    if (classId === undefined) return done(notDone({ vi: "{{Me}} nhắn nhóm giáo viên lớp nào ạ?", en: "The teachers of which class?" }, { why: "chưa rõ lớp nào", need: "lớp cần nhắn" }));
    if (!isPossibleClass(classId)) return done(unknownClass(ctx, classId));
    const told = tellTeachers(ctx, { key: `${FEATURE_ID}:tell:${classId}:${a.nonce}`, classId, text: { vi: a.text, en: a.text }, tag: false });
    if (!told.ok) return done(notDone({ vi: `Lớp ${classId} chưa có nhóm giáo viên nào {{me}} nhắn được ạ.`, en: `${classId} has no teacher group I can write to.` }, { why: "lớp chưa có nhóm giáo viên", need: "nhóm giáo viên của lớp" }));
    const draft = ctx.pack.modeOf(FEATURE_ID, classId) === "shadow";
    return done({
      ...biMessage(draft ? { vi: "(Chế độ thử: tin chỉ là bản nháp.)", en: "(Trial mode: only a draft.)" } : { vi: `Dạ {{me}} nhắn nhóm giáo viên lớp ${classId} ngay đây ạ.`, en: `I am writing to the teachers of ${classId} now.` }),
      data: { ok: true, classId, state: draft ? "chỉ là bản nháp, chưa ai nhận được" : "đang gửi, vài phút nữa mới hiện trong nhóm (đừng nói là đã gửi rồi)", text: a.text },
    });
  },
}));

const answerArgs = z.object({ questionId: z.number().int().positive(), answer: z.string().min(1).max(1000), nonce });

const answerAction = staffTool(defineAction({
  id: "notebook.answer",
  feature: FEATURE_ID,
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

// --- how to work, people, corrections --------------------------------------------------------------------------------------------

const adjustArgs = z.object({
  text: z.string().min(1).max(500),
  classId: zSaidClass.optional(),
  /** Named from the speaker's side: called `aboutMe`, the model read it as “about how I work” and set it every time. */
  speakerOnly: z.boolean().optional(),
  setting: z.enum([...ADJUSTABLE_IDS, PAUSE_STUDENT] as [string, ...string[]]).optional(),
  value: z.string().max(40).optional(),
  student: z.string().min(1).max(100).optional(),
  until: z.string().max(20).optional(),
  replaces: z.number().int().positive().optional(),
  nonce,
});
const SETTINGS_LIST = Object.entries(ADJUSTABLE).map(([id, s]) => `${id} (${s.label.en}; ${s.takes})`).join("; ");

/** Whether a setting is what they said, and what they said that it does not do. Unread, it is taken as said. */
async function compared(ctx: Ctx, told: string, setting: string): Promise<{ fits: boolean; left: string }> {
  try {
    const text = `TOLD: ${told}\nSETTING: ${setting.replace(/\{\{me\}\}/giu, "em")}`;
    return await ctx.ai.extract(z.object({ fits: z.boolean(), left: z.string() }), { text }, { tier: "fast", feature: FEATURE_ID, prompt: "setting-fit", effort: "none", maxTokens: 192, timeoutMs: 8_000 });
  } catch (err) {
    ctx.log.warn({ err: err instanceof Error ? err.name : "Error" }, "notebook: a setting was changed without comparing it with what was said");
    return { fits: true, left: "" };
  }
}

/**
 * The management tells him to start or to stop working, as a whole or in a class: that is done at once by a tool of its own, never written down for a
 * person to approve. Undefined: something else, or it could not be read.
 */
async function sentToRun(actx: ActionCtx, told: string, classId: string | undefined): Promise<Outcome | undefined> {
  const ctx = ctxOf(actx);
  if (bookOf(actx).authority(actx.requester, classId) !== "management") return undefined;
  try {
    const { choice } = await ctx.ai.classify(["start", "pause", "other"], { text: `TOLD: ${told}` }, { tier: "fast", feature: FEATURE_ID, prompt: "start-or-pause", effort: "none", maxTokens: 64, timeoutMs: 8_000 });
    return choice === "other" ? undefined : no("Cái này {{me}} làm được ngay, không cần ghi lại ạ.", "This I can do at once; it needs no note.", { why: "CHƯA làm gì: đây là việc làm được ngay, không phải lời dặn để ghi", need: `gọi luôn vinh.${choice}`, keep: false });
  } catch (err) {
    ctx.log.warn({ err: err instanceof Error ? err.name : "Error" }, "notebook: a wish was written down without asking whether it starts or pauses him");
    return undefined;
  }
}

const adjustAction = staffTool(defineAction({
  id: "notebook.adjust",
  feature: FEATURE_ID,
  description: {
    vi: "Khi nhân viên dặn {{me}} đổi cách làm việc: nhắc giờ nào, nhắc ai, viết thế nào, có làm hay không. Chỉ những cài đặt trong args là đổi được ngay; lời dặn khác được ghi vào danh sách cho Trí duyệt và CHƯA có hiệu lực, nói thật như vậy, đừng hứa “từ giờ”. Chỉ dùng khi lời dặn nói về việc của {{me}}; điều về lớp (lịch, số buổi, người dạy) thì class.request, điều cần nhớ để trả lời người khác thì knowledge.remember. text: lời dặn viết gọn thành một câu; classId: khi nói về một lớp; speakerOnly: chỉ khi lời dặn là cách {{me}} gọi, nhắn riêng người nói, không bao giờ đi cùng setting; setting kèm value: chỉ khi lời dặn đúng là một cài đặt trong args: tên có -time thì value là giờ HH:mm; có -minutes, -days thì là số, hoặc +10, -10 so với hiện tại; remind-…, homework-second-ask, answer-families (đang off: ở nhóm riêng {{me}} chỉ gửi và thả like, không trả lời ai) thì on hoặc off; pause-student-reminders thì tên bạn ở student; còn lại thì bỏ trống setting; until: ngày cuối, bằng lời của họ (27/12, chủ nhật, tuần này) hoặc next-lesson; replaces: số của lời dặn cũ được thay.",
    en: `When a colleague wants me to work differently: when I remind, whom, how I write, whether I do something. Only the settings below change at once; anything else is written down for Tri to approve and is NOT in force yet: say so, never promise “from now on”. Only for instructions about my own work; something about a class (timetable, sessions, teachers) is class.request, something to remember for answering others is knowledge.remember. text: the instruction as one short sentence; classId: when it is about one class; speakerOnly: only when it is how I address or write to the speaker alone, never together with setting; setting with value: only when the instruction is exactly one of these: ${SETTINGS_LIST}; ${PAUSE_STUDENT} (no homework reminders for one student, name in student). Anything else: leave setting out. until: the last day in their words (27/12, chủ nhật, tuần này) or next-lesson; replaces: number of the older rule it changes.`,
  },
  examples: [
    { vi: "lớp B1.9 nhắc bài lúc 20h thôi nhé", en: "for B1.9 send the homework reminders at 8 pm" },
    { vi: "đừng nhắc bạn An tuần này", en: "don't remind An this week" },
    { vi: "từ giờ nhắc link sớm hơn 10 phút", en: "from now on ask for the link 10 minutes earlier" },
  ],
  reach: "class",
  args: adjustArgs,
  ...OWN,
  describeVi: (a) => `Đổi cách làm việc${a.classId ? ` ở lớp ${a.classId}` : ""}: ${a.text}`,
  describeEn: (a) => `Change how I work${a.classId ? ` in ${a.classId}` : ""}: ${a.text}`,
  async run(actx, a) {
    const sent = a.speakerOnly === true ? undefined : await sentToRun(actx, a.text, a.classId);
    return result(sent ?? (await bookOf(actx).adjust(actx.requester, a, (told, setting) => compared(ctxOf(actx), told, setting))));
  },
}));

const rememberArgs = z.object({ facet: z.enum(FACETS), value: z.string().min(1).max(200), person: z.string().min(1).max(100).optional(), student: z.string().min(1).max(100).optional(), classId: zSaidClass.optional(), until: z.string().max(20).optional(), nonce });

export const rememberAction = staffTool(defineAction({
  id: "notebook.remember",
  feature: FEATURE_ID,
  description: {
    vi: "Nhớ một điều về một người: gọi họ thế nào, tên ở nhà của học viên, ai là phụ huynh, bạn nào đang nghỉ. Chỉ khi người ta nói rõ. facet: nickname (tên ở nhà của học viên), address (gọi nhân viên thế nào, value như “chị Hoa”, “thầy Nam”; person: tên đồng nghiệp khi nói về người khác, như “Nam là thầy nhé”; bỏ trống là chính người nói), parent (ai là phụ huynh), answers (ai hay trả lời), dialect (từ địa phương người đó dùng), away (học viên nghỉ đến ngày until, không ghi lý do), other. value: nội dung ngắn; student, classId: khi nói về một học viên; bỏ trống khi nói về chính người nói. Không ghi chuyện tiền, sức khỏe, gia đình hay nhận xét về học viên, và không chép lại tên, lớp, giáo viên, điểm. Điều về trung tâm hay lớp thì knowledge.remember.",
    en: "Remembers something about one person: how to call them, a student's name at home, who the parent is, who is away. Only from a clear statement. facet: nickname (a student's), address (how a staff member is called, value such as “chị Hoa”, “thầy Nam”; person: the colleague's name when it is about somebody else, empty for the speaker), parent (who the parent is), answers (who usually replies), dialect (words they use), away (a student is away until the day in until, never why), other. value: short; student, classId: when it is about a student; leave them out when it is about the speaker. Never money, health, family matters or opinions of a student; never names, classes, teachers or scores the centre already keeps. Something about the centre or a class is knowledge.remember.",
  },
  examples: [
    { vi: "gọi chị là chị Hoa nhé", en: "call me chị Hoa" },
    { vi: "Nam dạy B2.2 là thầy chứ không phải cô", en: "Nam who teaches B2.2 is thầy, not cô" },
    { vi: "Bin là Nguyễn Gia Bảo lớp B1.9 đấy", en: "Bin is Nguyễn Gia Bảo in B1.9" },
  ],
  reach: "thread",
  args: rememberArgs,
  ...OWN,
  async run(actx, { person, ...a }) {
    // A colleague named means how they are called, whatever facet came with it: nothing else is kept about colleagues.
    if (person === undefined || a.student !== undefined) return said(bookOf(actx).remember(actx.requester, a));
    const ctx = ctxOf(actx);
    const who = pickStaff(await staffCandidates(ctx, a.classId), person, { vi: "các nhóm nhân viên", en: "the staff groups" });
    return who.ok ? said(bookOf(actx).remember(actx.requester, { ...a, facet: "address", about: who.id })) : { ...biMessage(who.reply), data: { ok: false, why: "chưa rõ là đồng nghiệp nào" } };
  },
}));

/**
 * The same for a parent or student in their own group (a family tool is offered to families only, a staff tool to staff
 * only): how to address them, whose parent they are, their child's nickname. The engine allows nothing else.
 */
const familyRememberAction = defineAction({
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
  run: (actx, a) => said(bookOf(actx).remember(actx.requester, a)),
});

const learnArgs = z.object({ misunderstood: z.string().min(1).max(200), meant: z.string().min(1).max(200), classId: zSaidClass.optional(), nonce });

const learnAction = staffTool(defineAction({
  id: "notebook.learn",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi vào danh sách cho Trí sửa khi nhân viên sửa {{me}} (“không phải, ý chị là…”, “đừng trả lời kiểu đó”). Nói {{me}} hiểu rồi và đã ghi lại, đừng hứa là từ giờ sẽ khác. misunderstood: đã hiểu hoặc làm sai thế nào; meant: ý đúng, hay sẽ làm khác đi thế nào, một câu; classId: khi nói về một lớp. Chỉ hỏi lại hay nói rõ thêm việc đang nhờ thì không phải là sửa: cứ làm việc đó.",
    en: "Writes a staff member's correction of me (“no, I meant…”, “don't answer like that”) on Tri's list. Say that I understood and have written it down, never that I will be different from now on. misunderstood: what I took it for or did; meant: what was meant, or what I do differently, one line; classId: when it is about a class. Someone adding detail to a request is not correcting me: just do it.",
  },
  examples: [
    { vi: "không phải, ý chị là bài của tuần trước cơ", en: "no, I meant last week's homework" },
    { vi: "lần sau đừng trả lời dài thế", en: "don't answer at such length next time" },
  ],
  reach: "class",
  args: learnArgs,
  ...OWN,
  // “Em vào làm việc ở lớp IE8 đi nhé” came here as a correction, and nothing began.
  run: async (actx, a) => result((await sentToRun(actx, a.meant, a.classId)) ?? bookOf(actx).learn(actx.requester, a)),
}));

const recallArgs = z.object({ about: z.enum(["me", "class", "all"]).default("all"), classId: zSaidClass.optional(), nonce });

const recallAction = staffTool(defineAction({
  id: "notebook.recall",
  feature: FEATURE_ID,
  description: {
    vi: "Đọc lại lời dặn về cách làm việc, điều đang nhớ về người và lớp, và lời đã nói mà {{me}} chưa làm được, có kèm số: về người đang hỏi (about: me), về một lớp (about: class, classId), hay mọi lời dặn người hỏi được xem (all). Chỉ xem.",
    en: "Reads back the instructions about how I work, what I remember about people and classes, and what was said that I could not act on yet, with numbers: about the person asking (about: me), about a class (about: class, classId), or every instruction this person may see (all). Read-only.",
  },
  examples: [
    { vi: "Vinh nhớ gì về lớp B1.9?", en: "what do you remember about B1.9?" },
    { vi: "em nhớ gì về chị?", en: "what do you remember about me?" },
  ],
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
      book.concerns(r, m) && (only === undefined || m.classId === only || m.personId === me) &&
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
}));

const forgetArgs = z.object({ id: z.number().int().positive().optional(), about: z.string().max(200).optional(), nonce });

export const forgetAction = staffTool(defineAction({
  id: "notebook.forget",
  feature: FEATURE_ID,
  description: {
    vi: "Bỏ một lời dặn về cách làm việc hay một điều đang nhớ về một người (điều về trung tâm, về lớp đã lưu bằng knowledge.remember thì knowledge.forget); cài đặt đã đổi theo lời dặn đó về như trước (“bỏ cái dặn hôm qua đi”, “quên cái đó đi”). id: số của nó nếu biết; không thì about: lời người đó tả nó.",
    en: "Drops an instruction about how I work or something I remember about a person (a fact about the centre or a class saved with knowledge.remember: knowledge.forget); a setting changed by it goes back (“drop what I told you yesterday”, “forget that”). id: its number when known; otherwise about: the person's words for it.",
  },
  examples: [{ vi: "bỏ cái dặn hôm qua đi", en: "drop what I told you yesterday" }, { vi: "thôi, đừng gọi chị là chị Hoa nữa", en: "stop calling me chị Hoa" }],
  reach: "class",
  args: forgetArgs,
  ...OWN,
  describeVi: (a) => `Bỏ lời dặn${a.id ? ` số ${a.id}` : `: ${a.about ?? "vừa rồi"}`}`,
  describeEn: (a) => `Drop the instruction${a.id ? ` no. ${a.id}` : `: ${a.about ?? "just given"}`}`,
  run: (actx, a) => said(bookOf(actx).forget(actx.requester, a)),
}));

// --- writing down, and what is written down ---------------------------------------------------------------------------------------

const noteArgs = z.object({ kind: z.enum(NOTE_KINDS).default("cannot-do"), text: z.string().min(1).max(600), instead: z.string().max(300).optional(), classId: zSaidClass.optional(), nonce });

function noteRun(actx: ActionCtx, a: z.infer<typeof noteArgs>): Promise<ActionResult> {
  const r = actx.requester;
  const book = bookOf(actx);
  // Written down in trial mode too: it is the trial's most useful result, and nobody but the management reads it.
  const kept = book.note({ kind: a.kind, what: a.text, ...(a.instead ? { instead: a.instead } : {}), ...(a.classId ? { classId: a.classId } : {}), ...(r.kind === "person" ? { by: r.zaloId, threadId: r.threadId } : {}) });
  if (!kept) return done({ data: { ok: false } });
  const family = r.kind === "person" && book.isFamilyThread(r.threadId);
  const reply: Bi = family ? { vi: "{{Me}} ghi nhận ạ, cảm ơn {{you}}.", en: "I have noted it, thank you." } : { vi: "Cái này {{me}} chưa làm được, {{me}} ghi lại cho Trí rồi ạ.", en: "I cannot do this yet; I have written it down for Tri." };
  return done({ ...biMessage(reply), data: { ok: true, ...kept } });
}

const noteAction = staffTool(defineAction({
  id: "notebook.note",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi lại để Trí xem và sửa: việc {{me}} chưa làm được, chưa hiểu sau khi đã hỏi lại, trả lời sai, thiếu dữ liệu, góp ý hay phàn nàn về cách {{me}} làm. Luôn nói thật với người đó là chưa làm được và đã ghi lại. kind: cannot-do, wrong-answer, missing-data, idea, problem; text: chuyện gì, bằng lời thường, không nêu tên học viên hay phụ huynh; instead: {{me}} đã làm gì thay vào đó.",
    en: "Writes down for Tri to look at: what I cannot do, did not understand after asking, answered wrongly, data that is missing, an idea or a complaint about how I work. Always tell the person honestly that I cannot do it yet and have written it down. kind: cannot-do, wrong-answer, missing-data, idea, problem; text: in plain words, without the names of students or parents; instead: what I did in its place.",
  },
  examples: [
    { vi: "em trả lời sai rồi, ghi lại cho Trí sửa đi", en: "that answer was wrong, note it for Tri" },
    { vi: "giá mà em tự làm được slide thì hay", en: "it would be nice if you could make slides" },
  ],
  reach: "thread",
  args: noteArgs,
  ...OWN,
  cannot: (a) => (a.kind === "cannot-do" ? a.text : undefined),
  run: noteRun,
}));

/** A family's remark about how Vinh works: it changes nothing, staff read it, without names. */
const familyNoteAction = defineAction({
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

const rewordAction = defineAction({
  id: "notebook.reword",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ id: z.number().int().positive(), text: z.string().min(1).max(500), nonce }),
  permission: MANAGEMENT,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => done({ data: { ok: bookOf(actx).reword(a.id, a.text) } }),
});

const dropAction = defineAction({
  id: "notebook.drop",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ id: z.number().int().positive(), nonce }),
  permission: MANAGEMENT,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => said(bookOf(actx).forget(actx.requester, { id: a.id })),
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

export const notebookActions: AnyActionDef[] = [askAction, tellAction, answerAction, adjustAction, rememberAction, familyRememberAction, learnAction, recallAction, forgetAction, noteAction, familyNoteAction, listAction, ...reminderActions, decideAction, applyAction, rewordAction, dropAction, copyAction];

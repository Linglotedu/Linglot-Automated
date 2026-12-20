import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, isoWeekVn, type ActionCtx, type ActionResult, type AnyActionDef } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { answerCase, codeOf, handOff, lastMessagesOf, relay, tellPeople, whenOf, whereOf } from "../../src/conversation/handoff.js";
import { familyAnswerFromNotes } from "../../src/conversation/notes.js";
import { levelOf } from "../../src/domain/classes.js";
import { audienceFor } from "../../src/domain/notes.js";
import { saysSick } from "../../src/domain/notices.js";
import { DEFAULT_THRESHOLDS, matchStudent } from "../../src/matching.js";
import { FEATURE_ID, WHAT, unansweredLines, type Ctx } from "./engine.js";
import type { HandoffSettings } from "./settings.js";

const nonce = z.string().min(1).default(() => randomUUID());

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("handoff actions need their feature context");
  return ctx;
}

const STAFF_ROLES = new Set(["admin", "bql", "chuyen_mon", "gv", "ta", "staff"]);
const MANAGEMENT_ROLES = new Set(["admin", "bql", "chuyen_mon"]);

// --- family.notice ---------------------------------------------------------------------------------------------------------

const NOTICE_KINDS = ["absence", "excuse", "extension", "dispute", "question"] as const;
type NoticeKindArg = (typeof NOTICE_KINDS)[number];
const TOPICS = ["homework", "grades", "teaching", "progress", "other"] as const;

const noticeArgs = z.object({
  kind: z.enum(NOTICE_KINDS),
  /** The family member's own words, unchanged. */
  text: z.string().min(1).max(1000),
  /** The child is ill (absence, excuse): left out, the words themselves are read. */
  sick: z.boolean().optional(),
  /** For a question: what it is about, so the right person is asked (default: teaching, the class's GV). */
  topic: z.enum(TOPICS).optional(),
  nonce,
});
type NoticeArgs = z.infer<typeof noticeArgs>;

/** The reply to the family for each kind; a question gets the holding line (handoff's `holding`). */
const REPLY: Record<Exclude<NoticeKindArg, "question">, string> = {
  absence: "noticed-absence",
  excuse: "noticed-excuse",
  extension: "noticed-extension",
  dispute: "noticed-dispute",
};

/**
 * What a family tells Vinh in its own group: recorded, the class's teachers told in their group. A child who is ill
 * is wished well and no longer reminded of homework until a teacher says they are back (BS-1 §14; not in trial mode: a
 * draft never changes what another feature does). An
 * extension request, a dispute or a question is handed to a person with a code, and their answer is relayed. Nothing is
 * granted or decided here.
 */
async function familyNotice(actx: ActionCtx, a: NoticeArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const child = ctx.pack.families.childOf(r.threadId);
  // Only in the family's own confirmed group: the child comes from the group, never from the words.
  if (!child) return {};
  const now = ctx.clock.now();
  const s = ctx.settings.get<HandoffSettings>(child.classId);
  const notice = ctx.pack.notices.add({ kind: a.kind, threadId: r.threadId, studentId: child.studentId, classId: child.classId, senderId: r.zaloId, text: a.text, at: now });
  if (a.kind === "absence" || a.kind === "excuse") {
    const sick = a.sick ?? saysSick(a.text);
    const paused = sick && actx.mode !== "shadow";
    if (paused) ctx.pack.families.pauseUntilBack(child.studentId, "handoff", "sick");
    const name = ctx.pack.students.get(child.studentId)?.name ?? "";
    const told = ctx.templates.both("notice", {
      what: WHAT[a.kind],
      where: whereOf(ctx, r.threadId, child.classId, child.studentId),
      at: whenOf(now),
      text: a.text,
      paused,
      name,
      classId: child.classId,
    });
    const routed = ctx.pack.people.route("homework", child.classId);
    // No GV or TA for the class: the management hears of it, as handOff does; the reply never names anyone not told.
    const recipients = routed.length > 0 ? routed : ctx.pack.people.route("other", child.classId);
    const reached = recipients.length > 0 || ctx.pack.pinned().controlGroupId !== undefined;
    if (routed.length === 0) {
      ctx.pack.alert({
        level: "warn",
        key: `handoff:nobody:${child.classId}`,
        titleVi: `Lớp ${child.classId} chưa có GV hay TA để nhận tin báo của gia đình`,
        detailVi: `Một gia đình lớp ${child.classId} gửi tin (${WHAT[a.kind].vi}), nhưng lớp chưa có GV hay TA trong danh sách vai trò${reached ? ", nên Vinh đã báo ban quản lý" : " và cũng chưa có ban quản lý, nên chưa ai được báo"}. Nhờ thêm người ở mục Cài đặt, "Người và vai trò".`,
        titleEn: `Class ${child.classId} has no GV or TA to receive a family's notice`,
        detailEn: `A family in ${child.classId} sent a notice (${WHAT[a.kind].en}), but the class has no GV or TA in the role list${reached ? ", so Vinh told the management" : " and there is no management either, so nobody has been told"}. Please add people under Settings, "People and roles".`,
      });
    }
    if (reached) tellPeople(ctx, { key: `handoff:notice:${child.classId}:${notice.id}`, classId: child.classId, to: recipients, text: told, place: routed.length > 0 ? "teachers" : "operations" });
    if (sick) return biMessage(ctx.templates.both("noticed-sick", { name: name.trim().split(/\s+/u).at(-1) ?? "", teachers: routed.length > 0, centre: reached && routed.length === 0 }));
    if (!reached) return biMessage(ctx.templates.both("noticed-recorded", {}));
    return biMessage(ctx.templates.both(routed.length > 0 ? REPLY[a.kind] : "noticed-centre", {}));
  }
  if (a.kind === "question") {
    // A note the management saved for this class, its level or the centre answers first; no note: a person, as before.
    const fromNote = await familyAnswerFromNotes(ctx, { question: a.text, classId: child.classId, feature: FEATURE_ID });
    if (fromNote) return { ...biMessage(fromNote.reply), data: { classId: child.classId, centreNote: fromNote.note.text } };
  }
  const h = handOff(ctx, {
    threadId: r.threadId,
    topic: a.kind === "question" ? (a.topic ?? "teaching") : "homework",
    classId: child.classId,
    text: a.text,
    lastMessages: lastMessagesOf(ctx, r.threadId, s.contextMessages, now),
    studentId: child.studentId,
    what: WHAT[a.kind],
    sourceKey: `notice:${notice.id}`,
  });
  if (a.kind === "question") return h.holding ? biMessage(h.holding) : {};
  // Nobody at all to pass it to (no GV, TA or management): handOff raised the alert; the reply claims no one was told.
  return biMessage(ctx.templates.both(h.asked.length > 0 ? REPLY[a.kind] : "noticed-recorded", {}));
}

export const familyNoticeAction = defineAction({
  id: "family.notice",
  feature: FEATURE_ID,
  family: "notice",
  noConfirm: true,
  reach: "thread",
  permission: ["everyone"],
  description: {
    vi: "Gia đình báo một việc cho thầy cô, trong nhóm của gia đình: kind = absence (con nghỉ buổi học), excuse (lý do nộp muộn hay vắng), extension (xin gia hạn nộp bài), dispute (nói con đã nộp mà vẫn bị ghi thiếu, hoặc bài đã chấm gửi về có câu chấm sai: “cô chấm sai câu 5”), question (câu hỏi mà công cụ khác không trả lời được: dạy bù, đổi lịch, nhận xét…). text: lời của người nói, nguyên văn. sick (chỉ cho absence, excuse): true khi con bị ốm. topic (chỉ cho question): homework, grades, teaching, progress hoặc other. Vinh ghi lại, báo GV/TA và trả lời một câu; không bao giờ tự cho phép, gia hạn hay hứa. Không dùng cho học phí, khiếu nại.",
    en: "A family tells the teachers something, in the family's own group: kind = absence (the child misses a lesson), excuse (a reason for late work or an absence), extension (asks for more time), dispute (says the work was handed in but is marked missing, or that returned graded work has an item graded wrong: “cô chấm sai câu 5”), question (anything no other tool answers: a make-up lesson, a schedule change, feedback…). text: the person's words, word for word. sick (absence, excuse only): true when the child is ill. topic (question only): homework, grades, teaching, progress or other. Vinh records it, tells the GV/TA and replies one line; never grants, extends or promises anything. Not for fees or complaints.",
  },
  examples: [
    { vi: "Tối nay cháu ốm, xin nghỉ buổi học ạ.", en: "My child is ill tonight and will miss the lesson." },
    { vi: "Cháu đi thi nên tuần này nộp muộn được không ạ?", en: "She has exams; can she hand in late this week?" },
    { vi: "Cháu nộp bài rồi mà sao vẫn báo thiếu?", en: "He did hand it in, why is it still missing?" },
    { vi: "Cô chấm nhầm câu 5 của cháu rồi ạ", en: "The teacher marked item 5 wrong by mistake" },
    { vi: "Thứ 6 này cô có dạy bù buổi nghỉ không ạ?", en: "Will the teacher make up the missed lesson this Friday?" },
  ],
  verbatim: ["text"],
  args: noticeArgs,
  idempotencyKey: (a: NoticeArgs) => a.nonce,
  run: (actx: ActionCtx, a: NoticeArgs) => familyNotice(actx, a),
});

// --- handoff.answer --------------------------------------------------------------------------------------------------------

const answerArgs = z.object({
  /** The number of the case (#H3 → 3). */
  code: z.coerce.number().int().min(1),
  /** The answer, word for word: it goes to the family unchanged. */
  text: z.string().min(1).max(1500),
  nonce,
});
type AnswerArgs = z.infer<typeof answerArgs>;

function answer(actx: ActionCtx, a: AnswerArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return Promise.resolve({});
  const code = codeOf(a.code);
  const out = answerCase(ctx, a.code, r.zaloId, a.text);
  switch (out.kind) {
    case "unknown":
      return Promise.resolve(biMessage({ vi: `{{Me}} không thấy câu hỏi ${code}. {{You}} xem lại mã trong tin {{me}} gửi nhé.`, en: `I cannot find question ${code}. Please check the code in my message.` }));
    case "not-asked":
      return Promise.resolve(biMessage({ vi: `Câu hỏi ${code} {{me}} gửi cho người khác; chỉ người được hỏi hoặc ban quản lý trả lời được.`, en: `Question ${code} was sent to someone else; only the people asked or the management can answer it.` }));
    case "already":
      return Promise.resolve(
        biMessage({
          vi: `${code} đã được trả lời lúc ${whenOf(out.at)}. Muốn nhắn thêm cho gia đình, {{you}} gõ “nhắn gia đình <tên học viên> lớp <lớp>: <lời nhắn>”.`,
          en: `${code} was already answered at ${whenOf(out.at)}. To tell the family more, type “tell the family of <student> in <class>: <message>”.`,
        }),
      );
    case "answered-there":
      return Promise.resolve(
        biMessage({
          vi: `${code} đã có người trả lời trực tiếp trong ${out.where.vi} lúc ${whenOf(out.at)}, nên {{me}} không gửi thêm lời này cho gia đình. Muốn nhắn thêm, {{you}} gõ “nhắn gia đình <tên học viên> lớp <lớp>: <lời nhắn>”.`,
          en: `${code} was already answered directly in ${out.where.en} at ${whenOf(out.at)}, so I did not send these words to the family. To tell the family more, type “tell the family of <student> in <class>: <message>”.`,
        }),
      );
    case "voiceless":
      return Promise.resolve(biMessage(ctx.templates.both("relay-voiceless", { where: out.where })));
    case "relayed":
      return offerToKeep(ctx, actx, a.code, a.text).then(() =>
        biMessage(ctx.templates.both("relayed", { where: out.where, later: out.at !== undefined, at: out.at === undefined ? "" : whenOf(out.at) })),
      );
  }
}

/** The knowledge-notes action that keeps a relayed answer as a note for the class, after the person's "ok". */
const KEEP_ACTION = "knowledge.keep";

/**
 * After a person's answer to a family's question went out, Vinh asks that person once whether to keep it as a note for the
 * class (knowledge-notes; Phase 4 plan, Task 6). Only for a question or a watched message whose words were kept, never in
 * trial mode, never when the words are about fees, refunds, staff or complaints, and not while knowledge-notes is off or
 * its setting `offerAfterRelay` is off. The offer is an approval to that person only; nothing is stored before their "ok".
 */
async function offerToKeep(ctx: Ctx, actx: ActionCtx, n: number, answerText: string): Promise<void> {
  const who = actx.requester;
  if (actx.mode === "shadow" || who.kind !== "person") return;
  const row = ctx.db.prepare("SELECT class_id, text, what_json FROM f_handoff_cases WHERE n = ?").get(n) as { class_id: string; text: string | null; what_json: string } | undefined;
  if (!row || row.text === null || row.text.trim() === "") return;
  const what = (JSON.parse(row.what_json) as { vi?: string }).vi;
  if (what !== WHAT.question.vi && what !== WHAT.watch.vi) return;
  if (audienceFor(`${row.text} ${answerText}`) === "staff") return;
  let days = 90;
  try {
    if (ctx.pack.modeOf("knowledge-notes") === "off") return;
    const s = ctx.pack.settings.effective<{ offerAfterRelay: boolean; keepDays: number }>("knowledge-notes", row.class_id);
    if (!s.offerAfterRelay) return;
    days = s.keepDays;
  } catch {
    // knowledge-notes is not loaded: nothing to offer.
    return;
  }
  await ctx.pack.run({
    action: KEEP_ACTION,
    args: { classId: row.class_id, question: row.text.trim().slice(0, 500), answer: answerText.trim().slice(0, 1500), code: codeOf(n), days, by: who.zaloId, nonce: `keep:${codeOf(n)}` },
    requester: who,
    reason: `knowledge.keep ${codeOf(n)}`,
  });
}

export const handoffAnswerAction = defineAction({
  id: "handoff.answer",
  feature: FEATURE_ID,
  // The answer goes only to the thread of a question Vinh routed to this very person, and the run refuses anyone who was
  // not asked (or the management). So it is answered where the question arrived, the person's direct messages, like the
  // answer to an ask: the typed code is the person's confirmation. Free words are still read back (not read-only), and a
  // GV's role is held per class while the code names no class, so the permission is checked in the run.
  reach: "read",
  permission: ["everyone"],
  noConfirm: true,
  addressedOnly: true,
  description: {
    vi: "Trả lời câu hỏi của gia đình mà {{me}} đã chuyển (mã #H…): lời trả lời được gửi nguyên văn vào nhóm của gia đình. code: số của mã (#H3 → 3); text: câu trả lời, nguyên văn.",
    en: "Answer a family's question I passed on (code #H…): the answer goes to the family's group word for word. code: the number of the code (#H3 → 3); text: the answer, word for word.",
  },
  examples: [{ vi: "#H3 Có, thứ 6 lớp học bù lúc 20h", en: "#H3 Yes, the make-up lesson is on Friday at 20:00" }],
  verbatim: ["text"],
  args: answerArgs,
  idempotencyKey: (a: AnswerArgs) => `${a.code}:${a.nonce}`,
  run: (actx: ActionCtx, a: AnswerArgs) => answer(actx, a),
});

// --- family.relay ----------------------------------------------------------------------------------------------------------

const relayArgs = z.object({ classId: zClassId, student: z.string().min(1).max(100), text: z.string().min(1).max(1500), nonce });
type RelayArgs = z.infer<typeof relayArgs>;

function familyRelay(actx: ActionCtx, a: RelayArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return Promise.resolve({});
  if (!ctx.pack.classes.get(a.classId)) {
    return Promise.resolve(biMessage({ vi: `{{Me}} không thấy lớp ${a.classId}. {{You}} kiểm tra lại mã lớp giúp {{me}} nhé.`, en: `I cannot find class ${a.classId}. Please check the class code.` }));
  }
  const roster = ctx.pack.students.list(a.classId);
  const m = matchStudent(a.student, roster.map((s) => ({ id: s.id, name: s.name })));
  const student = m.id !== undefined && m.score >= DEFAULT_THRESHOLDS.apply ? roster.find((s) => s.id === m.id) : undefined;
  if (!student) {
    const close = [m.id, ...m.alternatives.map((x) => x.id)].flatMap((id) => roster.filter((s) => s.id === id).map((s) => s.name));
    return Promise.resolve(
      biMessage(
        close.length > 0
          ? { vi: `“${a.student}” trong lớp ${a.classId} có thể là: ${close.join(", ")}. {{You}} ghi rõ họ tên rồi gõ lại nhé; chưa có gì được gửi.`, en: `“${a.student}” in ${a.classId} could be: ${close.join(", ")}. Please type it again with the full name; nothing was sent.` }
          : { vi: `{{Me}} không thấy bạn nào tên “${a.student}” trong danh sách lớp ${a.classId}; chưa có gì được gửi.`, en: `I cannot find anyone called “${a.student}” on the class list of ${a.classId}; nothing was sent.` },
      ),
    );
  }
  const family = ctx.pack.families.familyOf(student.id);
  if (!family) {
    return Promise.resolve(
      biMessage({
        vi: `${student.name} chưa có nhóm riêng nào được xác nhận (hoặc có nhiều hơn một), nên {{me}} chưa gửi gì. Nhờ ban quản lý xác nhận nhóm của gia đình ở sổ nhóm Zalo, hoặc {{you}} nhắn trực tiếp giúp {{me}}.`,
        en: `${student.name} has no confirmed private group (or more than one), so I sent nothing. Ask the management to confirm the family's group in the group registry, or message the family directly.`,
      }),
    );
  }
  const where = whereOf(ctx, family.threadId, a.classId, student.id);
  const sent = relay(ctx, { threadId: family.threadId, classId: a.classId, by: r.zaloId, text: a.text, key: `${FEATURE_ID}:relay:${a.classId}:${isoWeekVn(ctx.clock.now())}:${student.id}:${a.nonce}` });
  if (!sent.ok) return Promise.resolve(biMessage(ctx.templates.both("relay-voiceless", { where })));
  return Promise.resolve(biMessage(ctx.templates.both("relayed", { where, later: sent.at !== undefined, at: sent.at === undefined ? "" : whenOf(sent.at) })));
}

export const familyRelayAction = defineAction({
  id: "family.relay",
  feature: FEATURE_ID,
  reach: "class",
  permission: ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"],
  description: {
    vi: "Nhắn lời của thầy cô (nguyên văn) vào nhóm riêng đã được xác nhận của gia đình một học viên; Vinh chỉ thêm câu mở đầu. classId: mã lớp như B2.2; student: tên học viên, nguyên văn; text: lời nhắn, nguyên văn.",
    en: "Send a teacher's words (word for word) to the confirmed private group of one student's family; Vinh only adds the opening. classId: a class code such as B2.2; student: the student's name, word for word; text: the message, word for word.",
  },
  examples: [
    { vi: "nhắn gia đình Minh lớp B2.2: tuần này con làm bài tốt lắm", en: "tell the family of Minh in B2.2: great work this week" },
  ],
  verbatim: ["student", "text"],
  grounded: ["classId"],
  args: relayArgs,
  scope: (a: RelayArgs) => a.classId,
  idempotencyKey: (a: RelayArgs) => `${a.classId}:${a.nonce}`,
  describeVi: (a: RelayArgs) => `Nhắn gia đình ${a.student} (lớp ${a.classId}): “${a.text}”`,
  describeEn: (a: RelayArgs) => `Message the family of ${a.student} (${a.classId}): “${a.text}”`,
  run: (actx: ActionCtx, a: RelayArgs) => familyRelay(actx, a),
});

// --- watch.unanswered ------------------------------------------------------------------------------------------------------

const unansweredArgs = z.object({ classId: zClassId.optional(), nonce });
type UnansweredArgs = z.infer<typeof unansweredArgs>;

function unanswered(actx: ActionCtx, a: UnansweredArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return Promise.resolve({});
  const roles = ctx.directory.rolesOf(r.zaloId);
  if (!roles.some((x) => STAFF_ROLES.has(x.role))) return Promise.resolve({});
  // Only an unscoped grant covers every class; a grant scoped to a level or class covers just that level or class.
  const everyClass = roles.some((x) => MANAGEMENT_ROLES.has(x.role) && x.classId === undefined);
  const scoped = roles.filter((x) => MANAGEMENT_ROLES.has(x.role) && x.classId !== undefined).map((x) => x.classId);
  const covers = (id: string): boolean => scoped.includes(id) || scoped.includes(levelOf(id));
  const mine = new Set(ctx.pack.classes.list().map((c) => c.id).filter((id) => everyClass || covers(id) || ctx.pack.people.isStaffOf(r.zaloId, id)));
  const classes = a.classId === undefined ? (everyClass ? undefined : mine) : new Set(mine.has(a.classId) ? [a.classId] : []);
  const lines = unansweredLines(ctx, classes);
  if (lines.length === 0) return Promise.resolve(biMessage(ctx.templates.both("unanswered-none", {})));
  return Promise.resolve(biMessage(ctx.templates.both("unanswered", { count: lines.length, lines: lines.slice(0, 20) })));
}

const UNANSWERED = {
  feature: FEATURE_ID,
  readOnly: true,
  noConfirm: true,
  reach: "read" as const,
  description: {
    vi: "Những tin của phụ huynh, học viên chưa có ai trả lời và câu hỏi đã chuyển cho thầy cô mà chưa có câu trả lời. Chỉ đọc. classId (không bắt buộc): mã lớp như B2.2.",
    en: "Families' messages nobody has answered yet, and questions passed to the teachers still without an answer. Read-only. classId (optional): a class code such as B2.2.",
  },
  examples: [
    { vi: "tin phụ huynh nào chưa được trả lời?", en: "which parent messages are unanswered?" },
    { vi: "B2.2 có tin nào chưa trả lời không", en: "unanswered messages B2.2" },
  ],
  grounded: ["classId"],
  args: unansweredArgs,
  idempotencyKey: (a: UnansweredArgs) => a.nonce,
  run: (actx: ActionCtx, a: UnansweredArgs) => unanswered(actx, a),
};

/** For the guide and free words: the management for every class, a GV or TA for their own class (named). */
export const watchUnansweredAction = defineAction({
  ...UNANSWERED,
  id: "watch.unanswered",
  permission: ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a: UnansweredArgs) => a.classId,
});

/**
 * The typed command ("tin phụ huynh nào chưa được trả lời"): a GV's or TA's role is held per class and the command may name
 * none, so the run itself lets only staff read, and only their own classes; anyone else gets nothing.
 */
export const watchUnansweredTypedAction = defineAction({ ...UNANSWERED, id: "watch.unanswered.typed", permission: ["everyone"], hiddenFromHelp: true });

export const handoffActions: AnyActionDef[] = [familyNoticeAction, handoffAnswerAction, familyRelayAction, watchUnansweredAction, watchUnansweredTypedAction];



import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, foldVi, isoWeekVn, vnDate, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { needCtx, talksWithFamilies } from "../../src/common.js";
import { zSaidClass } from "../../src/class-id.js";
import { notDone, staffTool } from "../../src/coping.js";
import { answerCase, codeOf, handOff, lastMessagesOf, openCases, relay, tellPeople, whenOf, whereOf, wroteAt } from "../../src/conversation/handoff.js";
import { familyAnswerFromNotes } from "../../src/conversation/notes.js";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import { levelOf } from "../../src/domain/classes.js";
import { audienceFor, KEEP_ACTION } from "../../src/domain/notes.js";
import { saysSick } from "../../src/domain/notices.js";
import { readDate } from "../../src/domain/when.js";
import { findStudent } from "../../src/student-person.js";
import { FEATURE_ID, STAFF_ROLES, WHAT, unansweredLines, type Ctx } from "./engine.js";
import type { HandoffSettings } from "./settings.js";

const nonce = z.string().min(1).default(() => randomUUID());

const MANAGEMENT_ROLES = new Set(["admin", "bql", "chuyen_mon"]);
/** A longer absence than this was never said: an end in another year came out of the model. */
const LONGEST_AWAY_DAYS = 60;

// --- family.notice ---------------------------------------------------------------------------------------------------------

const NOTICE_KINDS = ["absence", "excuse", "extension", "dispute", "question"] as const;
type NoticeKindArg = (typeof NOTICE_KINDS)[number];
/** "I will hand it in": no request, so nobody is told and nothing is written down. */
const PROMISE = "promise";
const TOPICS = ["homework", "grades", "teaching", "progress", "other"] as const;

const noticeArgs = z.object({
  kind: z.enum([...NOTICE_KINDS, PROMISE]),
  /** The family member's own words, unchanged. */
  text: z.string().min(1).max(1000),
  /** The child is ill (absence, excuse): left out, the words themselves are read. */
  sick: z.boolean().optional(),
  /** Extension, excuse: homework will be late for a good reason. The management allows those beforehand. */
  goodReason: z.boolean().optional(),
  /** Absence, excuse: the days it is for, when they name them; a day that cannot be read is as if none was named. */
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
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

/** The class's list may not be in yet: the class of the family's own confirmed group is enough to know which teacher to tell. */
function ownClassOf(ctx: Ctx, r: { threadId: string; zaloId: string }): { classId: string } | undefined {
  const g = ctx.directory.group(r.threadId);
  if (g?.confirmed !== true || (g.kind !== "private" && g.kind !== "one_to_one") || g.classId === undefined) return undefined;
  if (ctx.directory.rolesOf(r.zaloId).some((x) => STAFF_ROLES.has(x.role))) return undefined;
  return { classId: g.classId };
}

/** Whether the class surely has no lesson on these days: its lessons are known, and none is then. */
function noLesson(ctx: Ctx, classId: string, from: string, to: string): boolean {
  const { calendar } = ctx.pack;
  return calendar.usual(classId).length > 0 && calendar.lessonsIn(classId, new Date(`${from}T00:00:00+07:00`), new Date(`${to}T23:59:59+07:00`)).length === 0;
}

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
  // "I have exams, you will have it at the weekend" asks for more time, whatever it was called.
  const kind = a.kind === PROMISE && a.goodReason === true ? "extension" : a.kind;
  if (kind === PROMISE) return { ...biMessage(ctx.templates.both("noticed-recorded", {})), data: { ok: true, luu_y: "chỉ là lời hứa nộp bài, không báo ai: just_like là đủ" } };
  // Only in the family's own confirmed group: the child comes from the group, never from the words.
  const child: { classId: string; studentId?: string } | undefined = ctx.pack.families.childOf(r.threadId) ?? ownClassOf(ctx, r);
  if (!child) {
    const place = ctx.directory.group(r.threadId)?.kind;
    if (place !== "private" && place !== "one_to_one") return {}; // never in a class's main group
    return notDone(
      { vi: "{{Me}} chưa biết nhóm này của bạn nào nên chưa chuyển lời được ạ. Con tên gì, học lớp nào ạ?", en: "I do not know whose group this is yet, so I could not pass it on. What is the child's name and class?" },
      { why: "chưa biết nhóm này của học viên nào, chưa báo được cho ai", need: "tên và lớp của con" },
    );
  }
  const now = ctx.clock.now();
  const s = ctx.settings.get<HandoffSettings>(child.classId);
  // A reason for late homework is on record as such: it says nothing about a lesson.
  const recorded = kind === "excuse" && a.goodReason === true ? "extension" : kind;
  // The same words again (sent twice, or read again with the next message): it was passed on already, and nobody hears it twice.
  const before = ctx.pack.notices.since(new Date(now.getTime() - 3 * 86_400_000)).find((x) => x.threadId === r.threadId && x.kind === recorded && foldVi(x.text).trim() === foldVi(a.text).trim());
  const notice = before ?? ctx.pack.notices.add({ kind: recorded, threadId: r.threadId, ...(child.studentId !== undefined ? { studentId: child.studentId } : {}), classId: child.classId, senderId: r.zaloId, text: a.text, at: now, ...(a.from !== undefined ? { days: { from: a.from, to: a.to !== undefined && a.to >= a.from && a.to <= addDays(a.from, LONGEST_AWAY_DAYS) ? a.to : a.from } } : {}) });
  if ((kind === "extension" || kind === "excuse") && a.sick !== true && child.studentId !== undefined && (a.goodReason === true || ctx.pack.families.isExcused(child.studentId))) {
    const until = ctx.pack.families.excusedUntil(now);
    if (until !== undefined) return excuseLateWork(ctx, { ...child, studentId: child.studentId }, { threadId: r.threadId, noticeId: notice.id, text: a.text, until, shadow: actx.mode === "shadow" });
  }
  if (kind === "absence" || kind === "excuse") {
    const sick = a.sick ?? saysSick(a.text);
    const paused = sick && child.studentId !== undefined && actx.mode !== "shadow";
    if (paused && child.studentId !== undefined) ctx.pack.families.pauseUntilBack(child.studentId, "handoff", "sick");
    const name = child.studentId === undefined ? "" : (ctx.pack.students.get(child.studentId)?.name ?? "");
    const told = ctx.templates.both("notice", {
      what: WHAT[kind],
      noLesson: kind === "absence" && noLesson(ctx, child.classId, a.from ?? vnDay(now), a.to ?? a.from ?? vnDay(now)),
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
        detailVi: `Một gia đình lớp ${child.classId} gửi tin (${WHAT[kind].vi}), nhưng lớp chưa có GV hay TA trong danh sách vai trò${reached ? ", nên Vinh đã báo ban quản lý" : " và cũng chưa có ban quản lý, nên chưa ai được báo"}. Nhờ thêm người ở mục Cài đặt, "Người và vai trò".`,
        titleEn: `Class ${child.classId} has no GV or TA to receive a family's notice`,
        detailEn: `A family in ${child.classId} sent a notice (${WHAT[kind].en}), but the class has no GV or TA in the role list${reached ? ", so Vinh told the management" : " and there is no management either, so nobody has been told"}. Please add people under Settings, "People and roles".`,
      });
    }
    if (reached && before === undefined) tellPeople(ctx, { key: `handoff:notice:${child.classId}:${notice.id}`, classId: child.classId, to: recipients, text: told, place: routed.length > 0 ? "teachers" : "operations" });
    if (sick) return biMessage(ctx.templates.both("noticed-sick", { name: name.trim().split(/\s+/u).at(-1) ?? "", unnamed: name.trim() === "", teachers: routed.length > 0, centre: reached && routed.length === 0 }));
    if (!reached) return biMessage(ctx.templates.both("noticed-recorded", {}));
    return biMessage(ctx.templates.both(routed.length > 0 ? REPLY[kind] : "noticed-centre", {}));
  }
  if (kind === "question" && talksWithFamilies(ctx.pack, child.classId)) {
    // A note the management saved for this class, its level or the centre answers first; no note: a person, as before.
    const fromNote = await familyAnswerFromNotes(ctx, { question: a.text, classId: child.classId, feature: FEATURE_ID });
    if (fromNote) return { ...biMessage(fromNote.reply), data: { classId: child.classId, centreNote: fromNote.note.text } };
  }
  const at = wroteAt(ctx, r.threadId, r.zaloId, now);
  const h = handOff(ctx, {
    threadId: r.threadId,
    ...(at === undefined ? {} : { at }),
    topic: kind === "question" ? (a.topic ?? "teaching") : "homework",
    classId: child.classId,
    text: a.text,
    lastMessages: lastMessagesOf(ctx, r.threadId, s.contextMessages, now),
    ...(child.studentId !== undefined ? { studentId: child.studentId } : {}),
    what: WHAT[kind],
    sourceKey: `notice:${notice.id}`,
  });
  if (kind === "question") return h.holding ? biMessage(h.holding) : {};
  // Nobody at all to pass it to (no GV, TA or management): handOff raised the alert; the reply claims no one was told.
  return biMessage(ctx.templates.both(h.asked.length > 0 ? REPLY[kind] : "noticed-recorded", {}));
}

/**
 * Exams, a family matter: the management allows these beforehand (24/12), so nobody is asked. The child is left alone until
 * Saturday evening, when the reminders name what is still missing; the class's teachers hear of it once.
 */
function excuseLateWork(ctx: Ctx, child: { classId: string; studentId: string }, o: { threadId: string; noticeId: string; text: string; until: Date; shadow: boolean }): ActionResult {
  const already = ctx.pack.families.pausedUntil(child.studentId) !== undefined;
  if (!o.shadow) ctx.pack.families.excuse(child.studentId, o.until, FEATURE_ID);
  if (!already) {
    const text = ctx.templates.both("notice", { what: WHAT.excused, where: whereOf(ctx, o.threadId, child.classId, child.studentId), at: whenOf(ctx.clock.now()), text: o.text, noLesson: false, paused: false, name: "", classId: child.classId });
    const to = ctx.pack.people.route("homework", child.classId);
    tellPeople(ctx, { key: `${FEATURE_ID}:excused:${child.classId}:${o.noticeId}`, classId: child.classId, to, text, place: to.length > 0 ? "teachers" : "operations" });
  }
  return { ...biMessage(ctx.templates.both("noticed-recorded", {})), data: { ok: true, xin_nop_muon: "đã ghi, cho nộp muộn, tối thứ 7 mới nhắc bài. Họ hỏi có được không thì trả lời đúng một câu ngắn là được; chỉ báo thôi thì just_like là đủ" } };
}

const familyNoticeAction = defineAction({
  id: "family.notice",
  feature: FEATURE_ID,
  family: "notice",
  noConfirm: true,
  reach: "thread",
  permission: ["everyone"],
  description: {
    vi: "Gia đình báo một việc cho thầy cô, trong nhóm của gia đình: kind = absence (con nghỉ buổi học), excuse (lý do nộp muộn hay vắng), extension (xin nộp bài muộn), promise (chỉ báo sẽ nộp bài: “cuối tuần em nộp đủ ạ”, “tối em nộp”), dispute (bài đã chấm gửi về có câu chấm sai: “cô chấm sai câu 5”; hoặc Vinh đã nói chưa thấy ảnh mà họ vẫn bảo nộp rồi; mới báo đã nộp, đã gửi thì là homework.claim), question (câu hỏi mà hồ sơ không có: bài viết về gì, dạy bù, đổi lịch, nhận xét…). text: lời của người nói, nguyên văn. sick (chỉ cho absence, excuse): true khi con bị ốm. goodReason (extension, excuse): true khi bài nộp muộn vì lý do chính đáng (“tuần này trường em thi nên chưa làm được”, ôn thi, việc gia đình…): trung tâm cho phép sẵn, không cần hỏi ai, nhưng phải ghi để không đòi bài em nữa. from, to (absence, excuse): ngày nghỉ họ nói, dạng yyyy-mm-dd (“thứ 7 cháu nghỉ” thì from là ngày thứ 7 đó; một ngày thì bỏ to). topic (chỉ cho question): homework, grades, teaching, progress hoặc other. Vinh ghi lại và báo GV/TA; ngoài goodReason thì không tự cho phép, gia hạn hay hứa. Không dùng cho học phí, khiếu nại.",
    en: "A family tells the teachers something, in the family's own group: kind = absence (the child misses a lesson), excuse (a reason for late work or an absence), extension (asks to hand in late), promise (only says the work will come: “I will hand it all in at the weekend”), dispute (returned graded work has an item graded wrong: “cô chấm sai câu 5”; or they insist that it was handed in after Vinh said he has seen no photo; who only says that it was handed in or sent: homework.claim), question (what the record does not have: what to write about, a make-up lesson, a schedule change, feedback…). text: the person's words, word for word. sick (absence, excuse only): true when the child is ill. goodReason (extension, excuse): true when homework is late for a good reason (exams, revision, a family matter): the centre allows it beforehand. from, to (absence, excuse): the days they name, as yyyy-mm-dd (one day: leave out to). topic (question only): homework, grades, teaching, progress or other. Vinh records it and tells the GV/TA; apart from goodReason it never grants, extends or promises anything. Not for fees or complaints.",
  },
  examples: [
    { vi: "Tối nay cháu ốm, xin nghỉ buổi học ạ.", en: "My child is ill tonight and will miss the lesson." },
    { vi: "Cháu đi thi nên tuần này nộp muộn được không ạ?", en: "She has exams; can she hand in late this week?" },
    { vi: "Cô chấm nhầm câu 5 của cháu rồi ạ", en: "The teacher marked item 5 wrong by mistake" },
    { vi: "Thứ 6 này cô có dạy bù buổi nghỉ không ạ?", en: "Will the teacher make up the missed lesson this Friday?" },
  ],
  verbatim: ["text"],
  args: noticeArgs,
  idempotencyKey: (a: NoticeArgs) => a.nonce,
  run: familyNotice,
});

// --- handoff.answer --------------------------------------------------------------------------------------------------------

const answerArgs = z.object({
  /** The number of the case (#H3 → 3), when they give one. */
  code: z.coerce.number().int().min(1).optional(),
  /** Whose question it was: the name in the message they reply to. */
  student: z.string().min(1).max(100).optional(),
  /** The answer, word for word: it goes to the family unchanged. */
  text: z.string().min(1).max(1500),
  nonce,
});
type AnswerArgs = z.infer<typeof answerArgs>;

/** Which question the words are about, or what is said when that cannot be told: the number they give, the child they name, or the only one still open here. */
function questionMeant(ctx: Ctx, r: { zaloId: string; threadId: string }, a: { code?: number | undefined; student?: string | undefined }, text: string): number | ActionResult {
  let n = a.code;
  if (n === undefined) {
    // People answer by replying to the question, with no number: the name in it, or the only one still open here, says which it is.
    const place = ctx.directory.group(r.threadId);
    const open = openCases(ctx, r.zaloId, place?.kind === "teachers" ? place.classId : undefined);
    const words = (name: string): string[] => foldVi(name).split(/\s+/u).filter((w) => w !== "");
    const said = words(a.student ?? "");
    // Whole words from the end ("Minh Hiền", "Hiền"): "An" is never "Lan", and a question of nobody known is nobody's.
    const same = (name: string[]): boolean => {
      const k = Math.min(name.length, said.length);
      return k > 0 && name.slice(-k).join(" ") === said.slice(-k).join(" ");
    };
    const fit = said.length === 0 ? open : open.filter((c) => same(words(c.name)));
    const one = new Set(fit.map((c) => c.threadId)).size === 1 ? fit.at(-1) : undefined;
    if (one === undefined) {
      return notDone(
        fit.length > 0 ? { vi: "{{You}} trả lời bạn nào ạ?", en: "Which of them is this answer for?" } : { vi: "{{Me}} không có câu hỏi nào đang chờ của bạn này ạ. {{You}} muốn {{me}} nhắn gia đình bạn nào ạ?", en: "I have no open question from this student. Which family shall I write to?" },
        { why: fit.length > 0 ? "đang có nhiều câu chờ trả lời" : "không có câu nào đang chờ (nhắn gia đình thì family.relay)", need: "câu trả lời này cho bạn nào", facts: { text, open: open.map((c) => `${c.name || c.threadId}: ${c.text}`) } },
      );
    }
    n = one.n;
  }
  return n;
}

async function answer(actx: ActionCtx, a: AnswerArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const n = questionMeant(ctx, r, a, a.text);
  if (typeof n !== "number") return n;
  const code = codeOf(n);
  const out = answerCase(ctx, n, r.zaloId, a.text);
  switch (out.kind) {
    case "unknown":
      return notDone({ vi: `{{Me}} không có câu hỏi nào mang số ${code} ạ. {{You}} trả lời gia đình bạn nào ạ?`, en: `I have no question ${code}. Which family is the answer for?` }, { why: "không có câu hỏi mang số này", need: "câu trả lời này cho gia đình bạn nào", facts: { text: a.text } });
    case "not-asked":
      return notDone({ vi: `Câu hỏi ${code} {{me}} gửi cho người khác; chỉ người được hỏi hoặc ban quản lý trả lời được ạ.`, en: `Question ${code} was sent to someone else; only the people asked or the management can answer it.` }, { why: "câu này hỏi người khác", keep: false });
    case "already":
      return notDone(
        { vi: `Câu ${code} đã được trả lời lúc ${whenOf(out.at)} rồi ạ. {{You}} có muốn {{me}} nhắn thêm lời này cho gia đình không?`, en: `${code} was already answered at ${whenOf(out.at)}. Shall I send these words to the family as well?` },
        { why: "câu này đã được trả lời", need: "có nhắn thêm cho gia đình không (family.relay)", facts: { text: a.text } },
      );
    case "answered-there":
      return notDone(
        { vi: `Câu ${code} đã có người trả lời trực tiếp trong ${out.where.vi} lúc ${whenOf(out.at)} nên {{me}} không gửi trùng ạ. {{You}} có muốn {{me}} nhắn thêm lời này không?`, en: `${code} was already answered directly in ${out.where.en} at ${whenOf(out.at)}, so I did not send it twice. Shall I send these words as well?` },
        { why: "đã có người trả lời gia đình", need: "có nhắn thêm cho gia đình không (family.relay)", facts: { text: a.text } },
      );
    case "voiceless":
      return notDone(ctx.templates.both("relay-voiceless", { where: out.where }), { why: "chưa được nhắn vào nhóm của gia đình này", need: "ban quản lý cho phép nhắn nhóm này" });
    case "settled": // only without a text (`settled`)
      return {};
    case "relayed":
      await offerToKeep(ctx, actx, n, a.text);
      return relayedReply(ctx, out);
  }
}

/** The line to the person whose words went to a family: where, and when if they wait for quiet hours to end. */
const relayedReply = (ctx: Ctx, out: { where: Bi; at?: Date | undefined }): ActionResult =>
  biMessage(ctx.templates.both("relayed", { where: out.where, later: out.at !== undefined, at: out.at === undefined ? "" : whenOf(out.at) }));

/**
 * After a person's answer to a family's question went out, Vinh asks that person once whether to keep it for the class (`KEEP_ACTION`, notebook). Only in
 * a class where he answers families, since a kept answer serves nothing else; only for a question or a watched message whose words were kept, never in
 * trial mode, never when the words are about fees, refunds, staff or complaints, and not while the notebook or its setting `offerAfterRelay` is off. The
 * offer is an approval to that person only; nothing is stored before their "ok".
 */
async function offerToKeep(ctx: Ctx, actx: ActionCtx, n: number, answerText: string): Promise<void> {
  const who = actx.requester;
  if (actx.mode === "shadow" || who.kind !== "person") return;
  const row = ctx.db.prepare("SELECT class_id, text, what_json FROM f_handoff_cases WHERE n = ?").get(n) as { class_id: string; text: string | null; what_json: string } | undefined;
  if (!row || row.text === null || row.text.trim() === "" || !talksWithFamilies(ctx.pack, row.class_id)) return;
  const what = (JSON.parse(row.what_json) as { vi?: string }).vi;
  if (what !== WHAT.question.vi && what !== WHAT.watch.vi) return;
  if (audienceFor(`${row.text} ${answerText}`) === "staff") return;
  let days: number;
  try {
    if (ctx.pack.modeOf("notebook") === "off") return;
    const s = ctx.pack.settings.effective<{ offerAfterRelay: boolean; keepDays: number }>("notebook", row.class_id);
    if (!s.offerAfterRelay) return;
    days = s.keepDays;
  } catch {
    // The notebook is not loaded: nothing to offer.
    return;
  }
  await ctx.pack.run({
    action: KEEP_ACTION,
    // Whether to keep the answer for other families is asked on its own: the yes that sent the answer is not it.
    ownQuestion: true,
    args: { classId: row.class_id, question: row.text.trim().slice(0, 500), answer: answerText.trim().slice(0, 1500), code: codeOf(n), days, by: who.zaloId, nonce: `keep:${codeOf(n)}` },
    requester: who,
    reason: `${KEEP_ACTION} ${codeOf(n)}`,
  });
}

const handoffAnswerAction = staffTool(defineAction({
  id: "handoff.answer",
  feature: FEATURE_ID,
  answersUs: true,
  // The answer goes only to the thread of a question Vinh routed to this very person, and the run refuses anyone who was
  // not asked (or the management). So it is answered where the question arrived, the person's direct messages, like the
  // answer to an ask: the typed code is the person's confirmation. Free words are still read back (not read-only), and a
  // GV's role is held per class while the code names no class, so the permission is checked in the run.
  reach: "read",
  permission: ["everyone"],
  noConfirm: true,
  addressedOnly: true,
  description: {
    vi: "Trả lời câu hỏi của gia đình mà {{me}} đã chuyển và đang chờ (nhắn gia đình một chuyện khác thì family.relay): lời trả lời được gửi nguyên văn vào nhóm của gia đình. Thường họ trả lời ngay dưới tin {{me}} chuyển, không ghi mã: student là tên học viên trong tin đó; code chỉ khi họ gõ mã (#H3 → 3); text: câu trả lời, nguyên văn.",
    en: "Answer a family's question I passed on and am waiting on (anything else for a family is family.relay): the answer goes to the family's group word for word. They usually just reply to my message, with no code: student is the name in that message; code only when they type one (#H3 → 3); text: the answer, word for word.",
  },
  examples: [{ vi: "ok em nhé, cuối tuần nộp cũng được", en: "fine, the weekend is ok" }, { vi: "trả lời mẹ An là thứ 7 học bù nhé", en: "answer An's mother: the make-up is on Saturday" }],
  verbatim: ["text"],
  args: answerArgs,
  idempotencyKey: (a: AnswerArgs) => `${a.code ?? a.student ?? ""}:${a.nonce}`,
  run: answer,
}));

// --- handoff.settled -------------------------------------------------------------------------------------------------------

const settledArgs = answerArgs.omit({ text: true });

/** "HS đã nộp rồi": nothing is left to answer. Nothing goes to the family, and nobody is reminded of the question any more. */
function settled(actx: ActionCtx, a: z.infer<typeof settledArgs>): ActionResult {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const n = questionMeant(ctx, r, a, "");
  if (typeof n !== "number") return n;
  const out = answerCase(ctx, n, r.zaloId, undefined);
  if (out.kind === "unknown" || out.kind === "not-asked") return notDone({ vi: "{{Me}} không có câu hỏi nào như vậy đang chờ {{you}} ạ.", en: "I have no such question waiting for you." }, { why: "không có câu này, hoặc câu này hỏi người khác" });
  return { ...biMessage({ vi: "Dạ câu hỏi đó xong rồi, {{me}} không nhắc nữa ạ.", en: "That question is settled; I will not ask about it again." }), quiet: true };
}

const handoffSettledAction = staffTool(defineAction({
  id: "handoff.settled",
  feature: FEATURE_ID,
  answersUs: true,
  reach: "read",
  permission: ["everyone"],
  noConfirm: true,
  bookkeeping: true,
  addressedOnly: true,
  description: {
    vi: "Họ báo câu hỏi của gia đình mà {{me}} đã chuyển và đang chờ là xong rồi, khỏi trả lời (“chị gọi cho mẹ rồi”): {{me}} thôi chờ, thôi nhắc, không gửi gì cho gia đình. Cái này không ghi bài: họ báo bạn ấy đã nộp thì gọi submission.mark. student: tên học viên trong tin {{me}} chuyển; code chỉ khi họ gõ mã.",
    en: "They say that a family's question I passed on is settled and needs no answer (“I called his mother”): I stop waiting and reminding, and send the family nothing. It records no work: when they say that the student has handed in, call submission.mark. student: the name in my message; code only when they type one.",
  },
  examples: [{ vi: "cô gọi cho mẹ An rồi, khỏi trả lời nữa", en: "I called An's mother, no need to answer" }, { vi: "chị trả lời nhà bạn ấy rồi em nhé", en: "I have answered them myself" }],
  args: settledArgs,
  idempotencyKey: (a) => `${a.code ?? a.student ?? ""}:${a.nonce}`,
  run: (actx, a) => Promise.resolve(settled(actx, a)),
}));

// --- family.relay ----------------------------------------------------------------------------------------------------------

const relayArgs = z.object({ classId: zSaidClass, student: z.string().min(1).max(100), text: z.string().trim().min(1).max(1500), nonce });
type RelayArgs = z.infer<typeof relayArgs>;

function familyRelay(actx: ActionCtx, a: RelayArgs): ActionResult {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const st = findStudent(ctx, a.classId, a.student);
  if (!st.ok) return st.result;
  const student = st.student;
  const family = ctx.pack.families.familyOf(student.id);
  if (!family) {
    return notDone(
      { vi: `Nhà ${student.name} chưa có nhóm riêng nào được xác nhận (hoặc có hơn một nhóm) nên {{me}} chưa nhắn được ạ. Nhóm riêng của nhà bạn tên là gì ạ?`, en: `The family of ${student.name} has no confirmed private group (or more than one), so I could not write to them. What is their group called?` },
      { why: "gia đình chưa có nhóm riêng được xác nhận", need: "tên nhóm riêng của gia đình", facts: { student: student.name } },
    );
  }
  const where = whereOf(ctx, family.threadId, a.classId, student.id);
  const sent = relay(ctx, { threadId: family.threadId, by: r.zaloId, text: a.text, key: `${FEATURE_ID}:relay:${a.classId}:${isoWeekVn(ctx.clock.now())}:${student.id}:${a.nonce}` });
  if (!sent.ok) return notDone(ctx.templates.both("relay-voiceless", { where }), { why: "chưa được nhắn vào nhóm của gia đình này", need: "ban quản lý cho phép nhắn nhóm này", facts: { student: student.name } });
  return relayedReply(ctx, { where, at: sent.at });
}

const familyRelayAction = staffTool(defineAction({
  id: "family.relay",
  feature: FEATURE_ID,
  reach: "class",
  permission: ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"],
  description: {
    vi: "Nhắn vào nhóm riêng của một học viên điều thầy cô bảo nhắn. Chỉ gửi được chữ: họ nhờ gửi ảnh, tệp hay bài đã chấm thì nói thật và nhờ họ chuyển tiếp. text: tin sẽ hiện trong nhóm, y như vậy: viết trọn câu cho người trong nhóm đọc, ở đó {{me}} là thầy, học viên là em; đúng ý thầy cô, không thêm ý; thầy cô dặn nguyên văn thì giữ nguyên văn. classId: mã lớp như B2.2; student: tên học viên, nguyên văn.",
    en: "Send what a teacher asks for to one student's private group. Words only: for a picture, a file or marked work, say so and ask them to forward it. text: the message exactly as it will stand there, in full sentences for those who read it (there I am the teacher and the student is em): what the teacher means and nothing more; when they want their own words, those. classId: a class code such as B2.2; student: the student's name, word for word.",
  },
  examples: [
    { vi: "nhắn gia đình Minh lớp B2.2: tuần này con làm bài tốt lắm", en: "tell the family of Minh in B2.2: great work this week" },
    { vi: "báo mẹ An mai cô dạy bù nhé", en: "tell An's mother I give the make-up lesson tomorrow" },
  ],
  verbatim: ["student", "text"],
  args: relayArgs,
  scope: (a: RelayArgs) => a.classId,
  idempotencyKey: (a: RelayArgs) => `${a.classId}:${a.nonce}`,
  describeVi: (a: RelayArgs) => `Nhắn gia đình ${a.student} (lớp ${a.classId}): “${a.text}”`,
  describeEn: (a: RelayArgs) => `Message the family of ${a.student} (${a.classId}): “${a.text}”`,
  run: (actx, a) => Promise.resolve(familyRelay(actx, a)),
}));

// --- student.absent --------------------------------------------------------------------------------------------------------

const absentArgs = z.object({
  classId: zSaidClass,
  student: z.string().min(1).max(100),
  date: z.string().min(1).max(60).optional(),
  sick: z.boolean().optional(),
  text: z.string().min(1).max(500),
  nonce,
});
type AbsentArgs = z.infer<typeof absentArgs>;

/** A colleague says a child misses a lesson: excused, and an ill child is not reminded of homework until somebody says they are back. */
function absent(actx: ActionCtx, a: AbsentArgs): ActionResult {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const st = findStudent(ctx, a.classId, a.student);
  if (!st.ok) return st.result;
  const today = vnDay(ctx.clock.now());
  const date = a.date === undefined ? (readDate(a.text, today) ?? today) : readDate(a.date, today);
  if (date === undefined) return notDone({ vi: `${st.student.name} nghỉ hôm nào ạ?`, en: `Which day is ${st.student.name} away?` }, { why: `chưa rõ ngày “${a.date ?? ""}”`, need: "ngày nghỉ" });
  const day = `${date.slice(8, 10)}/${date.slice(5, 7)}`;
  const sick = a.sick ?? saysSick(a.text);
  if (actx.mode !== "shadow") {
    const [y, m, d] = date.split("-").map(Number) as [number, number, number];
    const lessons = ctx.pack.calendar.list(a.classId, vnDate(y, m, d), vnDate(y, m, d + 1)).filter((s) => s.status !== "cancelled");
    for (const s of lessons) ctx.pack.attendance.record({ sessionId: s.id, studentId: st.student.id, classId: a.classId, present: false, excused: true, by: r.zaloId });
    // No lesson is known on that day yet: the notice makes the absence excused once there is one.
    if (lessons.length === 0) ctx.pack.notices.add({ kind: "absence", threadId: r.threadId, studentId: st.student.id, classId: a.classId, senderId: r.zaloId, text: a.text, at: date <= today ? ctx.clock.now() : vnDate(y, m, d) });
    if (sick) ctx.pack.families.pauseUntilBack(st.student.id, r.zaloId, "sick");
  }
  const trial: Bi = actx.mode === "shadow" ? { vi: "(Chế độ thử) ", en: "(Trial mode) " } : { vi: "", en: "" };
  return {
    ...biMessage({
      vi: `${trial.vi}Dạ {{me}} ghi ${st.student.name} lớp ${a.classId} nghỉ có phép ngày ${day}${sick ? ", và thôi nhắc bài đến khi bạn đi học lại" : ""}. Cần đổi lại thì {{you}} bảo {{me}} ạ.`,
      en: `${trial.en}Noted: ${st.student.name} of ${a.classId} is away on ${day}, excused${sick ? ", and is not reminded of homework until they are back" : ""}. Tell me to change it back.`,
    }),
    data: { student: st.student.name, date, sick },
    ...(sick ? {} : { quiet: true as const }),
  };
}

const studentAbsentAction = staffTool(defineAction({
  id: "student.absent",
  feature: FEATURE_ID,
  reach: "class",
  permission: ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"],
  description: {
    vi: "Nhân viên báo một học viên nghỉ một buổi (ốm, bận, đi xa): ghi nghỉ có phép; bạn ốm thì thôi nhắc bài đến khi đi học lại. Nghỉ hẳn, nghỉ từ nay về sau thì registry.changeStudents; cả lớp nghỉ thì class.request; chỉ thôi nhắc bài một bạn thì student.pause. date: ngày nghỉ bằng lời của họ (tối nay, mai, thứ 5), bỏ trống là hôm nay; sick: true khi bạn ốm; text: câu của họ, nguyên văn.",
    en: "A colleague says a student misses a lesson (ill, busy, away): recorded as excused; an ill child is not reminded of homework until they are back. Gone for good, or away from now on: registry.changeStudents; the whole class off: class.request; only stop the reminders: student.pause. date: their words, empty for today.",
  },
  examples: [
    { vi: "bạn An lớp chị ốm nghỉ tối nay", en: "An in my class is ill and away tonight" },
    { vi: "mai Minh B2.2 đi thi nên nghỉ nhé", en: "Minh in B2.2 has an exam and misses tomorrow" },
  ],
  verbatim: ["text"],
  args: absentArgs,
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => Promise.resolve(absent(actx, a)),
}));

// --- watch.unanswered ------------------------------------------------------------------------------------------------------

const unansweredArgs = z.object({ classId: zSaidClass.optional(), nonce });
type UnansweredArgs = z.infer<typeof unansweredArgs>;

function unanswered(actx: ActionCtx, a: UnansweredArgs): ActionResult {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const roles = ctx.directory.rolesOf(r.zaloId);
  if (!roles.some((x) => STAFF_ROLES.has(x.role))) return {};
  // Only an unscoped grant covers every class; a grant scoped to a level or class covers just that level or class.
  const everyClass = roles.some((x) => MANAGEMENT_ROLES.has(x.role) && x.classId === undefined);
  const scoped = roles.filter((x) => MANAGEMENT_ROLES.has(x.role) && x.classId !== undefined).map((x) => x.classId);
  const covers = (id: string): boolean => scoped.includes(id) || scoped.includes(levelOf(id));
  const mine = new Set([...ctx.pack.classes.list().map((c) => c.id), ...(a.classId !== undefined ? [a.classId] : [])].filter((id) => everyClass || covers(id) || ctx.pack.people.isStaffOf(r.zaloId, id)));
  const classes = a.classId === undefined ? (everyClass ? undefined : mine) : new Set(mine.has(a.classId) ? [a.classId] : []);
  const lines = unansweredLines(ctx, classes);
  if (lines.length === 0) return biMessage(ctx.templates.both("unanswered-none", {}));
  return biMessage(ctx.templates.both("unanswered", { count: lines.length, lines: lines.slice(0, 20) }));
}

/** For the guide and free words: the management for every class, a GV or TA for their own class (named). */
const watchUnansweredAction = staffTool(defineAction({
  id: "watch.unanswered",
  feature: FEATURE_ID,
  readOnly: true,
  noConfirm: true,
  reach: "read",
  description: {
    vi: "Những tin của phụ huynh, học viên chưa có ai trả lời và câu hỏi đã chuyển cho thầy cô mà chưa có câu trả lời. Chỉ đọc. classId (không bắt buộc): mã lớp như B2.2.",
    en: "Families' messages nobody has answered yet, and questions passed to the teachers still without an answer. Read-only. classId (optional): a class code such as B2.2.",
  },
  examples: [
    { vi: "tin phụ huynh nào chưa được trả lời?", en: "which parent messages are unanswered?" },
    { vi: "B2.2 có tin nào chưa trả lời không", en: "unanswered messages B2.2" },
  ],
  args: unansweredArgs,
  idempotencyKey: (a: UnansweredArgs) => a.nonce,
  run: (actx, a) => Promise.resolve(unanswered(actx, a)),
  permission: ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a: UnansweredArgs) => a.classId,
}));

export const handoffActions: AnyActionDef[] = [familyNoticeAction, handoffAnswerAction, handoffSettledAction, familyRelayAction, studentAbsentAction, watchUnansweredAction];



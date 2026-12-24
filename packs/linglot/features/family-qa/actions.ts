import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type PermissionRule } from "@linglot/core";
import { needCtx } from "../../src/common.js";
import { zSaidClass } from "../../src/class-id.js";
import { staffTool } from "../../src/coping.js";
import { familyAnswerFromNotes, familyNotes } from "../../src/conversation/notes.js";
import { levelOf } from "../../src/domain/classes.js";
import { classFactsForAll, studentRecord } from "../../src/records.js";
import { FEATURE_ID, howtoOf, placeOf, type Ctx, type Place } from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());
/** The person's question, as context for the wording only (never a source of facts). */
const question = z.string().max(500).optional();
const familyArgs = z.object({ question, nonce });
type FamilyArgs = z.infer<typeof familyArgs>;
/** The class's GV or TA, chuyên môn and the management. */
const STAFF = ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"] as const;

const QUESTION_ARG = {
  vi: "question: câu hỏi của người hỏi, nguyên văn (không bắt buộc).",
  en: "question: the person's question, word for word (optional).",
};
const FAMILY_ONLY = {
  vi: "Chỉ dùng khi phụ huynh, học viên hoặc người nhà hỏi trong nhóm của gia đình hay nhóm lớp; con được lấy từ nhóm, không từ câu hỏi, nên không có tham số lớp hay tên. Không bao giờ cho đáp án bài tập.",
  en: "Only for a parent, student or family member asking in their family's group or the class group; the child comes from the group, never from the words, so there is no class or name argument. Never gives answers to exercises.",
};

/** Said to a staff member who reaches a family form outside a family's group: the staff form takes the class and the name. */
const ASK_STAFF_FORM: Bi = {
  vi: "Bạn nào, lớp nào ạ?",
  en: "Which student, in which class?",
};

/**
 * A family read about the class (class facts only), in the family's thread; a ready text (`Bi`, such as the management's own how-to) is passed on word for word.
 */
async function aboutClass(actx: ActionCtx, a: FamilyArgs, build: (ctx: Ctx, classId: string) => Bi): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  const place: Place = placeOf(ctx, r);
  // Which child it is may not be known yet (the class's list is not in): the class of their own group is enough for class facts.
  const g = ctx.directory.group(r.threadId);
  const classId = place.kind === "family" ? place.child.classId : !isStaff(ctx, r.zaloId) && g?.confirmed === true && (g.kind === "private" || g.kind === "one_to_one") ? g.classId : undefined;
  if (classId === undefined) return isStaff(ctx, r.zaloId) ? biMessage(ASK_STAFF_FORM) : {};
  // A note the management saved for this class, its level or the centre ("lớp B2 nghỉ Tết từ 25/1 đến 5/2") answers first:
  // it is the centre's own word on the matter. Only family notes in scope and not expired; none matching: the tool's facts.
  if (a.question !== undefined && a.question.trim() !== "") {
    const fromNote = await familyAnswerFromNotes(ctx, { question: a.question, classId, feature: FEATURE_ID });
    if (fromNote) return { ...biMessage(fromNote.reply), data: { classId, centreNote: fromNote.note.text } };
  }
  return biMessage(build(ctx, classId));
}

const STAFF_ROLES = new Set(["admin", "bql", "chuyen_mon", "gv", "ta", "staff"]);
const isStaff = (ctx: Ctx, zaloId: string): boolean => ctx.directory.rolesOf(zaloId).some((x) => STAFF_ROLES.has(x.role));

function staffAboutClass(actx: ActionCtx, classId: string, build: (ctx: Ctx, classId: string) => Bi): Promise<ActionResult> {
  const ctx = needCtx(actx);
  return Promise.resolve(biMessage(build(ctx, classId)));
}

const staffClassArgs = z.object({ classId: zSaidClass, nonce });

/** Shared flags of a family read: no read-back, no approval, read-only; the bus and the access table check them. */
const FAMILY_READ = { family: "read" as const, readOnly: true, noConfirm: true, reach: "read" as const, permission: ["everyone"] as PermissionRule[] };
/** Shared flags of a staff read. */
const STAFF_READ = { readOnly: true, noConfirm: true, reach: "read" as const, permission: [...STAFF] as PermissionRule[] };

const desc = (vi: string, en: string, family: boolean): Bi =>
  family ? { vi: `${vi} ${FAMILY_ONLY.vi} ${QUESTION_ARG.vi}`, en: `${en} ${FAMILY_ONLY.en} ${QUESTION_ARG.en}` } : { vi, en };

/** How every class hands in, until the management writes its own text for the level (`howto`). */
const HAND_IN: Bi = {
  vi: "Chụp bài gửi thẳng vào nhóm này; bài làm trên web (TAK12, Shadowing) thì làm xong nhắn một câu vào nhóm này.",
  en: "Send a photo of the work in this group; for web work (TAK12, Shadowing), write a line in this group once it is done.",
};

// --- child.open -----------------------------------------------------------------------------------------------------------------

/** The family's connector: their own child's record and what the whole class may know. Open before he reads their message. */
const childOpenAction = defineAction({
  id: "child.open",
  feature: FEATURE_ID,
  ...FAMILY_READ,
  description: {
    vi: "Hồ sơ của đúng bạn trong nhóm này: lịch học và link phòng, kế hoạch và bài tập các tuần, đã nộp gì lúc nào, còn thiếu gì, điểm đã trả hoặc đã công bố, buổi vắng. Đã mở sẵn ở HỒ SƠ ĐANG MỞ; chỉ gọi lại khi cần số liệu mới.",
    en: "The record of this group's own student: lessons and the room link, plans and homework by week, what was handed in and when, what is missing, marks given back or posted, absences. Already open; call it again only for fresh data.",
  },
  examples: [{ vi: "Tối nay con có học không ạ, tuần này phải nộp bài gì?", en: "Is there a lesson tonight, and what is due this week?" }],
  args: z.object({ nonce }),
  idempotencyKey: (a) => a.nonce,
  opens: () => [{}],
  run(actx): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const r = actx.requester;
    if (r.kind !== "person") return Promise.resolve({});
    const place = placeOf(ctx, r);
    const g = ctx.directory.group(r.threadId);
    const own = g?.confirmed === true && (g.kind === "private" || g.kind === "one_to_one") ? g.classId : undefined;
    const classId = place.kind === "family" ? place.child.classId : own;
    if (classId === undefined) return Promise.resolve({});
    const child = place.kind === "family" ? studentRecord(ctx, classId, place.child.studentId, { forFamily: true }) : { student: "chưa rõ là bạn nào trong lớp: chuyện chung của lớp thì trả lời được, chuyện riêng của bạn thì chuyển thầy cô" };
    // The management's own word on a matter ("lớp B2 nghỉ Tết từ …") stands beside the record.
    const notes = ctx.pack.modeOf("knowledge-notes") === "off" ? [] : familyNotes(ctx, classId, ctx.clock.now()).slice(0, 20).map((n) => n.text);
    return Promise.resolve({ data: { class: classFactsForAll(ctx, classId), child, howToHandIn: howtoOf(ctx, classId) ?? HAND_IN.vi, ...(notes.length > 0 ? { centreSays: notes } : {}) } });
  },
});

// --- howto -----------------------------------------------------------------------------------------------------------------

/** The text BQL set for the class's level, word for word; nothing set → how work is handed in is known anyway; for files a line to the family and one alert to BQL. */
function howtoAnswer(ctx: Ctx, classId: string, about: "hand-in" | "files"): Bi {
  const text = howtoOf(ctx, classId);
  if (text !== undefined) return ctx.templates.both("howto", { text });
  if (about === "hand-in") return HAND_IN;
  const level = ctx.pack.classes.get(classId)?.level ?? levelOf(classId) ?? "?";
  ctx.pack.alert({
    level: "warn",
    key: `family-qa:howto-missing:${level}`,
    titleVi: `Chưa có hướng dẫn nộp bài cho trình độ ${level}`,
    detailVi: `Một gia đình lớp ${classId} hỏi cách nộp bài hoặc file sách, nhưng mục “Hướng dẫn cho gia đình” của trình độ ${level} còn trống. Nhờ ban quản lý trả lời gia đình và điền nội dung ở mục Cài đặt (family-qa.howto.${level}).`,
    titleEn: `No homework how-to for level ${level}`,
    detailEn: `A family of class ${classId} asked how to hand in homework or for the book files, but the family how-to of level ${level} is empty. Please answer the family and fill it in under Settings (family-qa.howto.${level}).`,
  });
  return ctx.templates.both("howto-missing", {});
}

const howtoArgs = familyArgs.extend({ about: z.enum(["hand-in", "files"]).default("files") });
type HowtoArgs = z.infer<typeof howtoArgs>;

const howtoAction = defineAction({
  id: "howto",
  feature: FEATURE_ID,
  ...FAMILY_READ,
  classWide: true,
  description: desc(
    "File sách và tài liệu của lớp (about = files), hay cách nộp bài (about = hand-in; đã có sẵn ở howToHandIn trong hồ sơ, trả lời luôn được), đúng nội dung ban quản lý đã soạn.",
    "The class's book files and materials (about = files), or how to hand in (about = hand-in; already in the record as howToHandIn, answer at once), exactly as the management wrote it.",
    true,
  ),
  examples: [{ vi: "Cho em xin file sách với ạ", en: "Can I have the book files?" }],
  args: howtoArgs,
  idempotencyKey: (a) => a.nonce,
  // The management's own text with its links, word for word: never rephrased.
  run: (actx, a: HowtoArgs) => aboutClass(actx, a, (ctx, classId) => howtoAnswer(ctx, classId, a.about)),
});

const howtoStaffAction = staffTool(defineAction({
  id: "howto.staff",
  feature: FEATURE_ID,
  ...STAFF_READ,
  description: desc(
    "Nội dung hướng dẫn nộp bài, file sách đang gửi cho gia đình của một lớp (theo trình độ). Chỉ đọc. classId: mã lớp như B2.2.",
    "The how-to and book files text families of a class get (per level). Read-only. classId: a class code such as B2.2.",
    false,
  ),
  examples: [{ vi: "Hướng dẫn nộp bài của lớp B2.2 đang là gì?", en: "what is the homework how-to for B2.2?" }, { vi: "em gửi file sách cho phụ huynh B2.2 thế nào", en: "how do you send B2.2 families the book files?" }],
  args: staffClassArgs,
  scope: (a) => a.classId,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  run: (actx, a) =>
    staffAboutClass(actx, a.classId, (ctx, classId) => {
      const text = howtoOf(ctx, classId);
      return text !== undefined
        ? ctx.templates.both("howto", { text })
        : { vi: `Chưa ai soạn hướng dẫn nộp bài cho trình độ của lớp ${classId} ạ. Ban quản lý soạn trên Bảng điều khiển, mục Cài đặt.`, en: `Nobody has written the homework guide for the level of ${classId} yet. The management writes it on the dashboard, under Settings.` };
    }),
}));

export const familyQaActions: AnyActionDef[] = [childOpenAction, howtoAction, howtoStaffAction];

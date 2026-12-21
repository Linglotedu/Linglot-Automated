import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type Requester } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import type { KeyItemChange } from "../../src/domain/keys.js";
import { normalizeLabel, type AnswerKey, type KeyItem } from "../../src/domain/scoring.js";
import {
  approverOf,
  bookProblem,
  classesOf,
  countOf,
  draftOf,
  FEATURE_ID,
  keyList,
  latestPhotos,
  markPhotoUsed,
  mayAddKeys,
  mayKeyBook,
  notYourBook,
  pickBook,
  readPhoto,
  recentKeyOf,
  recordDraft,
  setUnit,
  staffGroup,
  unitOf,
  yesWord,
  type Ctx,
  type ShownItem,
} from "./engine.js";
import { FILE_ACTION, saveFile, takeFile } from "./files.js";
import { NO_KEY_ACTION, sayNoKey } from "./no-key.js";
import { answersOf, bookName, cleanAnswer, parseTypedKey } from "./parse.js";

const nonce = z.string().min(1).default(() => randomUUID());
/**
 * Who adds and fixes keys: the teachers of some class, the chuyên môn and the management. The book is checked in the run
 * (`mayKeyBook`): keys belong to books, so a teacher or a scoped chuyên môn changes only the books of their own classes.
 */
const KEY_PEOPLE = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"] as const;

const TRIAL: Bi = { vi: "(Chế độ thử: chưa lưu gì.) ", en: "(Trial mode: nothing was stored.) " };
const ADD_EXAMPLE: Bi = { vi: "đáp án trang 24 sách B2", en: "answer key page 24 book B2" };

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("answer-keys actions need their feature context");
  return ctx;
}

const byOf = (r: Requester): string => (r.kind === "person" ? r.zaloId : r.kind);
const threadOf = (r: Requester): string => (r.kind === "person" ? r.threadId : r.kind);
const join2 = (a: Bi, b: Bi, sep = "\n"): Bi => ({ vi: `${a.vi}${sep}${b.vi}`, en: `${a.en}${sep}${b.en}` });
const withTrial = (b: Bi): Bi => ({ vi: `${TRIAL.vi}${b.vi}`, en: `${TRIAL.en}${b.en}` });

const zItem = z.object({
  exercise: z.string().min(1).max(20),
  item: z.string().min(1).max(20),
  answers: z.array(z.string().max(200)).max(10),
  excluded: z.boolean().optional(),
  open: z.boolean().optional(),
});
/** The group the read-back goes to (a teacher group or the operations group); absent: the person's direct message. */
const zGroup = z.string().min(1).optional();
const zItems = z.array(zItem).min(1).max(300);
const zPage = z.number().int().min(1).max(2000);

/** What the person is asked to answer under a draft's read-back. */
const howToOk = (group: string | undefined): Bi => ({
  vi: `{{You}} trả lời “${yesWord(group).vi}” thì {{me}} lưu; sai câu nào thì nhắn, ví dụ “bài 2 câu 3 là has gone”.`,
  en: `Reply “${yesWord(group).en}” and I will store it; to change one, write e.g. “exercise 2 item 3 is has gone”.`,
});

// --- key.approve (step two of key.add) -------------------------------------------------------------------------------------

const approveArgs = z.object({ keyId: z.string().min(1), bookId: z.string().min(1), page: zPage, items: zItems, unread: z.array(z.string()).max(80).default([]), unit: z.string().optional(), by: z.string().min(1), group: zGroup, nonce });
type ApproveArgs = z.infer<typeof approveArgs>;

const unreadLine = (unread: readonly string[]): Bi =>
  unread.length === 0
    ? { vi: "", en: "" }
    : {
        vi: `\n{{Me}} chưa đọc được: ${unread.map((u) => `bài ${u.replace("/", " câu ")}`).join(", ")}; {{you}} nhắn thêm giúp {{me}} (“bài 2 câu 3 là …”).`,
        en: `\nI could not read: ${unread.map((u) => `exercise ${u.replace("/", " item ")}`).join(", ")}; please add them (“exercise 2 item 3 is …”).`,
      };

function draftText(a: { bookId: string; page: number; items: readonly ShownItem[]; unread: readonly string[]; unit?: string | undefined; group?: string | undefined }): Bi {
  const how = howToOk(a.group);
  const list = keyList(a);
  const u = unreadLine(a.unread);
  return { vi: `${list.vi}${u.vi}\n${how.vi}`, en: `${list.en}${u.en}\n${how.en}` };
}

/**
 * Step two, reached only through `key.add`: the read-back goes to the person who sent the key, and their "ok" approves
 * the draft as it stands then (an edit made before the "ok" is part of it). Every class on the book uses it from then on.
 */
export const approveAction = defineAction({
  id: "key.approve",
  feature: FEATURE_ID,
  args: approveArgs,
  permission: [...KEY_PEOPLE],
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: approverOf,
  describeVi: (a) => draftText(a).vi,
  describeEn: (a) => draftText(a).en,
  run(actx, a: ApproveArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (actx.mode === "shadow") return Promise.resolve(biMessage(withTrial(keyList(a))));
    const k = ctx.pack.keys.get(a.keyId);
    if (!k || k.state === "replaced") {
      return Promise.resolve(biMessage({ vi: `Đáp án trang ${a.page} sách ${a.bookId} này đã được thay rồi; {{me}} không lưu bản này.`, en: `This key for page ${a.page}, book ${a.bookId}, was replaced; I did not store it.` }));
    }
    setUnit(ctx, k.bookId, k.page, a.unit);
    const approved = k.state === "approved" ? k : ctx.pack.keys.approve(k.id, actx.approvedBy ?? a.by);
    return Promise.resolve(
      biMessage({
        vi: `Đã lưu đáp án trang ${approved.page} sách ${approved.bookId} (${countOf(approved.items).vi}). Mọi lớp dùng sách ${approved.bookId} được chấm theo đáp án này.`,
        en: `Stored the answer key for page ${approved.page}, book ${approved.bookId} (${countOf(approved.items).en}). Every class on book ${approved.bookId} is graded with it.`,
      }),
    );
  },
});

// --- key.none ---------------------------------------------------------------------------------------------------------------

const noneArgs = z.object({ page: zPage.optional(), book: z.string().min(1).max(80).optional(), classId: zClassId.optional(), nonce });

export const noneAction = defineAction({
  id: NO_KEY_ACTION,
  feature: FEATURE_ID,
  description: {
    vi: "Thầy cô hoặc ban quản lý trả lời là trang {{me}} đang hỏi không có đáp án, hoặc bảo {{me}} cứ tự chấm: {{me}} tự giải bài rồi chấm. Chỉ dùng cho bài học sinh nộp đang chờ đáp án, không dùng để chấm ảnh hay tệp gửi trong chat. page, book, classId: chỉ khi họ nói rõ; bỏ trống là những trang {{me}} đang hỏi lớp này.",
    en: "A teacher or the management answers that the page I asked about has no answer key, or tells me to mark without one: I solve it myself and mark. Only for homework waiting for a key, not for marking a photo or file sent in the chat. page, book, classId: only when they name them; empty means the pages I am asking this class about.",
  },
  examples: [
    { vi: "không có đáp án đâu em, em tự chấm đi", en: "there is no key, just mark it yourself" },
    { vi: "trang 24 không có đáp án", en: "no key for page 24" },
  ],
  grounded: ["classId"],
  reach: "class",
  args: noneArgs,
  permission: [...KEY_PEOPLE],
  noConfirm: true,
  // An answer to his own question; a key that comes later replaces what he solved, so nothing is read back.
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => Promise.resolve(sayNoKey(needCtx(actx), actx.requester, a, actx.mode)),
});

// --- key.add (step one) ----------------------------------------------------------------------------------------------------

const addArgs = z.object({
  page: zPage.optional(),
  book: z.string().min(1).max(80).optional(),
  exercise: z.string().min(1).max(20).optional(),
  items: z.string().min(1).max(4000).optional(),
  nonce,
});
type AddArgs = z.infer<typeof addArgs>;

const PHOTO_PROBLEM: Record<"download" | "not-image" | "budget" | "ai" | "unreadable", Bi> = {
  download: { vi: "{{Me}} chưa tải được ảnh. {{You}} gửi lại ảnh giúp {{me}} nhé; {{me}} chưa lưu gì.", en: "I could not download the photo. Please send it again; nothing was stored." },
  "not-image": { vi: "Tệp này không phải ảnh. {{You}} chụp trang đáp án gửi {{me}} nhé; {{me}} chưa lưu gì.", en: "That file is not a photo. Please send a photo of the answer page; nothing was stored." },
  budget: {
    vi: "Tháng này hết phần chi phí AI để đọc ảnh. {{You}} gõ đáp án giúp {{me}}, ví dụ “đáp án trang 24 bài 1: 1 went, 2 saw”; {{me}} chưa lưu gì.",
    en: "This month's AI budget for reading photos is used up. Please type the key, e.g. “answer key page 24 exercise 1: 1 went, 2 saw”; nothing was stored.",
  },
  ai: {
    vi: "{{Me}} chưa đọc được ảnh lúc này. {{You}} gửi lại sau ít phút, hoặc gõ đáp án, ví dụ “đáp án trang 24 bài 1: 1 went, 2 saw”; {{me}} chưa lưu gì.",
    en: "I cannot read the photo right now. Please send it again in a few minutes, or type the key, e.g. “answer key page 24 exercise 1: 1 went, 2 saw”; nothing was stored.",
  },
  unreadable: {
    vi: "{{Me}} không đọc được đáp án trong ảnh (mờ, nghiêng hoặc thiếu). {{You}} chụp lại thẳng, rõ cả trang giúp {{me}}, hoặc gõ đáp án; {{me}} chưa lưu gì.",
    en: "I could not read the answers in the photo (blurred, tilted or cut off). Please take it again, straight and whole, or type the key; nothing was stored.",
  },
};

/** No photo and no typed items: the stored key of the page, or how to add one. */
function showOrHow(ctx: Ctx, page: number | undefined, book: string | undefined, by: string, canAdd: boolean): Bi {
  const how: Bi = canAdd
    ? { vi: "Để thêm đáp án, {{you}} gửi ảnh trang đáp án trong sách giáo viên kèm câu “đáp án trang 24 sách B2”, hoặc gõ “đáp án trang 24 bài 1: 1 went, 2 saw”.", en: "To add a key, send a photo of the answer page of the teacher's book with “answer key page 24 book B2”, or type “answer key page 24 exercise 1: 1 went, 2 saw”." }
    : { vi: "", en: "" };
  if (page === undefined) return how;
  const pick = pickBook(ctx, book === undefined ? undefined : bookName(book), by);
  if (!pick.ok) return bookProblem(pick, ADD_EXAMPLE);
  const k = ctx.pack.keys.forPage(pick.bookId, page);
  if (!k) {
    return {
      vi: `Chưa có đáp án trang ${page} sách ${pick.bookId}. ${how.vi}`.trim(),
      en: `There is no key for page ${page}, book ${pick.bookId}. ${how.en}`.trim(),
    };
  }
  return keyList({ ...k, unit: unitOf(ctx, k.bookId, k.page) });
}

export async function addRun(actx: ActionCtx, a: AddArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const by = byOf(actx.requester);
  const threadId = threadOf(actx.requester);
  const canAdd = mayAddKeys(ctx, by);
  const photos = a.items === undefined ? latestPhotos(ctx, by, threadId) : [];
  const photo = photos[0];
  if (a.items === undefined && photo === undefined) return biMessage(showOrHow(ctx, a.page, a.book, by, canAdd));
  if (!canAdd) {
    return biMessage({ vi: "Đáp án do thầy cô của lớp, chuyên môn hoặc ban quản lý thêm; {{me}} chưa lưu gì.", en: "Answer keys are added by a teacher, the chuyên môn or the management; nothing was stored." });
  }
  const pick = pickBook(ctx, a.book === undefined ? undefined : bookName(a.book), by);
  if (!pick.ok) return biMessage(bookProblem(pick, ADD_EXAMPLE));
  const bookId = pick.bookId;
  if (!mayKeyBook(ctx, by, bookId)) return biMessage(notYourBook(bookId));

  // A file, or several photos: read sheet by sheet and put to the person once.
  const media = a.page === undefined ? photos : photos.slice(0, 1);
  const sheets = media.flatMap((p) => p.attachments);
  if (sheets.length > 1 || sheets[0]?.kind === "file") {
    takeFile(ctx, { by, threadId, bookId, pages: a.page === undefined ? [] : [a.page], media });
    return biMessage({ vi: `Dạ {{me}} nhận đáp án sách ${bookId} rồi ạ, {{me}} đọc xong sẽ gửi lại để {{you}} xem.`, en: `I have the key of ${bookId}. I will read it and show you what I found.` });
  }

  let page = a.page;
  let items: KeyItem[];
  let unread: string[] = [];
  let hash: string | undefined;
  let unit: string | undefined;
  if (a.items !== undefined) {
    if (page === undefined) return biMessage({ vi: "Trang mấy ạ? Ví dụ “đáp án trang 24 bài 1: 1 went, 2 saw”; {{me}} chưa lưu gì.", en: "Which page? E.g. “answer key page 24 exercise 1: 1 went, 2 saw”; nothing was stored." });
    const typed = parseTypedKey(a.items, a.exercise === undefined ? undefined : normalizeLabel(a.exercise));
    if (typed.bad.length > 0 || typed.items.length === 0) {
      const bad = typed.bad.length > 0 ? typed.bad : [a.items];
      return biMessage({
        vi: `{{Me}} chưa đọc được: “${bad.join("”, “")}”. {{You}} ghi số bài rồi từng câu, ví dụ “đáp án trang ${page} bài 1: 1 went, 2 saw/seen”; {{me}} chưa lưu gì.`,
        en: `I could not read: “${bad.join("”, “")}”. Write the exercise, then each item, e.g. “answer key page ${page} exercise 1: 1 went, 2 saw/seen”; nothing was stored.`,
      });
    }
    items = typed.items;
  } else {
    const read = await readPhoto(ctx, sheets[0] as NonNullable<(typeof sheets)[0]>, page);
    if (!read.ok) return biMessage(PHOTO_PROBLEM[read.reason]);
    if (page !== undefined && read.page !== undefined && read.page !== page) {
      return biMessage({
        vi: `Ảnh là trang ${read.page} nhưng {{you}} ghi trang ${page}. {{You}} gửi lại đúng trang, hoặc nhắn lại số trang giúp {{me}}; {{me}} chưa lưu gì.`,
        en: `The photo shows page ${read.page}, but you wrote page ${page}. Please send the right page, or the page number again; nothing was stored.`,
      });
    }
    page = page ?? read.page;
    if (page === undefined) {
      return biMessage({ vi: "{{Me}} không thấy số trang trong ảnh. {{You}} nhắn “đáp án trang … sách …” giúp {{me}} nhé; {{me}} chưa lưu gì.", en: "I cannot see the page number in the photo. Please send “answer key page … book …”; nothing was stored." });
    }
    items = read.items;
    unread = read.unread;
    hash = read.hash;
    unit = read.unit;
  }

  const group = staffGroup(ctx, threadId);
  const shown = { bookId, page, items, unread, unit };
  if (actx.mode === "shadow") return biMessage(withTrial(keyList(shown)));
  const draft = ctx.pack.keys.draft({ bookId, page, items, by, ...(hash === undefined ? {} : { fromMediaHash: hash }) });
  if (photo) markPhotoUsed(ctx, photo.msgId);
  const open = draftOf(ctx, draft.id);
  if (open) {
    return biMessage({
      vi: `{{Me}} đã gửi bản đọc lại trang này (${open.ask_code}); {{you}} trả lời “ok” ở đó thì {{me}} lưu.`,
      en: `I already sent the read-back of this page (${open.ask_code}); reply “ok” there and I will store it.`,
    });
  }
  const out = await ctx.pack.run({
    action: approveAction.id,
    args: { keyId: draft.id, bookId, page, items: draft.items, unread, by, ...(unit !== undefined ? { unit } : {}), ...(group !== undefined ? { group } : {}), nonce: a.nonce },
    requester: actx.requester,
    reason: actx.reason,
  });
  if (out.status === "awaiting_confirmation") {
    const code = out.askCode ?? "#A";
    recordDraft(ctx, draft.id, by, threadId, code);
    // In a staff group the read-back is right there.
    if (group !== undefined) return { data: { askCode: out.askCode, keyId: draft.id } };
    const what: Bi = { vi: `đáp án trang ${page} sách ${bookId} (${countOf(draft.items).vi})`, en: `the key for page ${page}, book ${bookId} (${countOf(draft.items).en})` };
    // In the direct message the read-back is the message just above; anywhere else it went there.
    const said: Bi =
      threadId === by
        ? { vi: `Bản đọc lại ${what.vi} ở trên (${code}).`, en: `The read-back of ${what.en} is above (${code}).` }
        : { vi: `{{Me}} đã gửi bản đọc lại ${what.vi} qua tin nhắn riêng (${code}).`, en: `I sent the read-back of ${what.en} by direct message (${code}).` };
    return {
      ...biMessage(said),
      data: { askCode: out.askCode, keyId: draft.id },
    };
  }
  if (out.messageVi !== undefined) return { messageVi: out.messageVi, ...(out.messageEn !== undefined ? { messageEn: out.messageEn } : {}) };
  return biMessage({ vi: "{{Me}} chưa lưu được đáp án này.", en: "I could not store this key." });
}

/** "Đáp án trang 24 sách B2" with a photo, or typed items: read back as a numbered list; "ok" stores it for the book. */
export const addAction = defineAction({
  id: "key.add",
  feature: FEATURE_ID,
  description: {
    vi: "Thêm đáp án một trang sách (bài tập về nhà) để {{me}} chấm bài: từ ảnh trang đáp án sách giáo viên gửi kèm hoặc ngay trước tin này, hoặc đáp án gõ tay. Gửi cả tệp hoặc nhiều ảnh thì {{me}} đọc hết rồi hỏi một lần. {{Me}} đọc lại danh sách đáp án (ngay trong nhóm giáo viên, nhóm vận hành, hoặc qua tin nhắn riêng), người gửi đồng ý rồi mới lưu; mọi lớp dùng sách đó dùng chung. page: số trang; book: tên sách hoặc mã lớp, trình độ (bỏ trống thì lấy sách của lớp người gửi); exercise: số bài khi gõ tay; items: các câu gõ tay, nguyên văn (“1 went, 2 saw”). Không có ảnh và không gõ câu nào thì cho xem đáp án đã lưu của trang đó.",
    en: "Adds the answer key of one book page so the bot can grade homework: from a photo of the teacher's book sent with or just before this message, or typed. A file or several photos are read as a whole and asked about once. The bot reads the key back (in the teacher or operations group it was sent in, else by direct message) and stores it once the sender agrees; every class on that book shares it. page: the page number; book: the book's name, or a class or level code (empty: the sender's class's book); exercise: the exercise number when typed; items: the typed items, word for word (“1 went, 2 saw”). With no photo and no items, it shows the stored key of that page.",
  },
  examples: [
    { vi: "Đáp án trang 24 sách B2 nhé (kèm ảnh)", en: "Answer key page 24 book B2 (with a photo)" },
    { vi: "đáp án trang 24 bài 1: 1 went, 2 saw, 3 has gone", en: "answer key page 24 exercise 1: 1 went, 2 saw, 3 has gone" },
  ],
  verbatim: ["items", "book"],
  reach: "class",
  args: addArgs,
  permission: [...KEY_PEOPLE],
  // The first step only reads (the photo, or the typed items); the read-back of step two is the one question asked.
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `thêm đáp án${a.page === undefined ? "" : ` trang ${a.page}`}${a.book === undefined ? "" : ` sách ${a.book}`}`,
  describeEn: (a) => `add the answer key${a.page === undefined ? "" : ` of page ${a.page}`}${a.book === undefined ? "" : `, book ${a.book}`}`,
  run: addRun,
});

// --- key.file.save: a file or several photos, read and put to their sender ---------------------------------------------------

const fileArgs = z.object({ fileId: z.string().min(1), by: z.string().min(1), group: zGroup, summary: z.object({ vi: z.string().max(40_000), en: z.string().max(40_000) }) });

/** Reached only through a file or photos that were sent (`files.ts`): the sender's one yes stores every page. */
export const fileSaveAction = defineAction({
  id: FILE_ACTION,
  feature: FEATURE_ID,
  args: fileArgs,
  permission: [...KEY_PEOPLE],
  internal: true,
  idempotencyKey: (a) => a.fileId,
  requiresApproval: approverOf,
  describeVi: (a) => a.summary.vi,
  describeEn: (a) => a.summary.en,
  run(actx, a): Promise<ActionResult> {
    if (actx.mode === "shadow") return Promise.resolve(biMessage(withTrial(a.summary)));
    const pages = saveFile(needCtx(actx), a.fileId, actx.approvedBy ?? a.by);
    if (pages.length === 0) return Promise.resolve(biMessage({ vi: "Đáp án này {{me}} lưu từ trước rồi ạ.", en: "This key was stored before." }));
    return Promise.resolve(biMessage({ vi: `Dạ {{me}} lưu đáp án ${pages.length === 1 ? `trang ${pages[0]}` : `${pages.length} trang`} rồi ạ. Bài nào đang chờ thì {{me}} chấm luôn.`, en: `Stored the key of ${pages.length === 1 ? `page ${pages[0]}` : `${pages.length} pages`}. Work that was waiting for it is marked now.` }));
  },
});

// --- key.fix ---------------------------------------------------------------------------------------------------------------

const zChange = z.enum(["answers", "variant", "exclude", "open"]);
const fixArgs = z.object({
  page: zPage.optional(),
  book: z.string().min(1).max(80).optional(),
  exercise: z.string().min(1).max(20).optional(),
  item: z.string().min(1).max(20),
  change: zChange,
  answer: z.string().min(1).max(300).optional(),
  nonce,
});
type FixArgs = z.infer<typeof fixArgs>;

const zKeyChange = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("answers"), exercise: z.string().min(1), item: z.string().min(1), answers: z.array(z.string().min(1)).min(1).max(10) }),
  z.object({ kind: z.literal("variant"), exercise: z.string().min(1), item: z.string().min(1), answer: z.string().min(1) }),
  z.object({ kind: z.literal("exclude"), exercise: z.string().min(1), item: z.string().min(1) }),
  z.object({ kind: z.literal("open"), exercise: z.string().min(1), item: z.string().min(1) }),
]);

/** One change, as read back. */
function changeText(k: { bookId: string; page: number; items: readonly ShownItem[] }, c: KeyItemChange): Bi {
  const where: Bi = { vi: `trang ${k.page} sách ${k.bookId}, bài ${c.exercise} câu ${c.item}`, en: `page ${k.page}, book ${k.bookId}, exercise ${c.exercise} item ${c.item}` };
  const cur = k.items.find((i) => normalizeLabel(i.exercise) === normalizeLabel(c.exercise) && normalizeLabel(i.item) === normalizeLabel(c.item));
  const was = cur ? cur.answers.join(" / ") : "—";
  if (c.kind === "answers") return { vi: `${where.vi}: ${was} → ${c.answers.join(" / ")}`, en: `${where.en}: ${was} → ${c.answers.join(" / ")}` };
  if (c.kind === "variant") return { vi: `${where.vi}: chấp nhận cả “${c.answer}” (đang có: ${was})`, en: `${where.en}: also accept “${c.answer}” (now: ${was})` };
  if (c.kind === "open") return { vi: `${where.vi}: là câu mở, “${was}” chỉ là đáp án mẫu`, en: `${where.en}: is an open question, “${was}” is only a sample` };
  return { vi: `${where.vi}: không tính điểm câu này`, en: `${where.en}: not scored` };
}

const fixSaveArgs = z.object({ keyId: z.string().min(1), bookId: z.string().min(1), page: zPage, items: zItems, change: zKeyChange, by: z.string().min(1), group: zGroup, nonce });
type FixSaveArgs = z.infer<typeof fixSaveArgs>;

/**
 * Step two of `key.fix` on a stored key: after the person's "ok" the key gets a new version (the old one is kept for the
 * gradings made with it) and `key.approved` lets grading score its drafts again.
 */
export const fixSaveAction = defineAction({
  id: "key.fix.save",
  feature: FEATURE_ID,
  args: fixSaveArgs,
  permission: [...KEY_PEOPLE],
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: approverOf,
  describeVi: (a) => `Sửa đáp án ${changeText(a, a.change).vi}?`,
  describeEn: (a) => `Change the answer key: ${changeText(a, a.change).en}?`,
  run(actx, a: FixSaveArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const said = changeText(a, a.change);
    if (actx.mode === "shadow") return Promise.resolve(biMessage(withTrial(said)));
    try {
      const k = ctx.pack.keys.fix(a.keyId, a.change, actx.approvedBy ?? a.by);
      const regrade: Bi = k.state === "approved" ? { vi: " Bài chưa chuyển cho các em được chấm lại theo đáp án mới.", en: " Work not passed on to the students yet is marked again with the new key." } : { vi: "", en: "" };
      return Promise.resolve(biMessage({ vi: `Đã sửa: ${said.vi}.${regrade.vi}`, en: `Changed: ${said.en}.${regrade.en}` }));
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      return Promise.resolve(
        biMessage({
          vi: `Đáp án trang ${a.page} sách ${a.bookId} đã đổi sau khi {{me}} hỏi, nên {{me}} chưa sửa. {{You}} nhắn lại thay đổi giúp {{me}} nhé.`,
          en: `The key for page ${a.page}, book ${a.bookId}, changed after I asked, so I changed nothing. Please send the change again.`,
        }),
      );
    }
  },
});

/** The key the fix means: the page named (the person's own draft of it first, else the stored key), else their latest one. */
function targetOf(ctx: Ctx, a: FixArgs, by: string): { ok: true; key: AnswerKey } | { ok: false; say: Bi } {
  if (a.page === undefined) {
    const k = recentKeyOf(ctx, by);
    if (k) return { ok: true, key: k };
    // The answers Vinh worked out and showed these teachers lately ("sai câu nào thầy cô nhắn em sửa").
    const shown = ctx.pack.solved.toldTo(classesOf(ctx, by), new Date(ctx.clock.now().getTime() - 7 * 86_400_000)).filter((s) => ctx.pack.keys.forPage(s.bookId, s.page) === undefined && s.items.some((i) => normalizeLabel(i.item) === normalizeLabel(a.item) && (a.exercise === undefined || normalizeLabel(i.exercise) === normalizeLabel(a.exercise))));
    if (shown.length === 1 && shown[0]) return { ok: true, key: shown[0] };
    return { ok: false, say: { vi: "Đáp án trang nào, sách nào ạ? Ví dụ “trang 24 sách B2 bài 3 câu 2 chấp nhận cả has gone”.", en: "Which page and book? E.g. “page 24 book B2 exercise 3 item 2 also accept has gone”." } };
  }
  const pick = pickBook(ctx, a.book === undefined ? undefined : bookName(a.book), by);
  if (!pick.ok) return { ok: false, say: bookProblem(pick, { vi: "trang 24 sách B2 bài 3 câu 2 là has gone", en: "page 24 book B2 exercise 3 item 2 is has gone" }) };
  const mine = recentKeyOf(ctx, by);
  if (mine && mine.state === "draft" && mine.bookId === pick.bookId && mine.page === a.page) return { ok: true, key: mine };
  const k = ctx.pack.keys.forPage(pick.bookId, a.page) ?? ctx.pack.solved.forPage(pick.bookId, a.page);
  if (k) return { ok: true, key: k };
  return { ok: false, say: { vi: `Chưa có đáp án trang ${a.page} sách ${pick.bookId} để sửa.`, en: `There is no key for page ${a.page}, book ${pick.bookId}, to change.` } };
}

export async function fixRun(actx: ActionCtx, a: FixArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const by = byOf(actx.requester);
  const target = targetOf(ctx, a, by);
  if (!target.ok) return biMessage(target.say);
  const k = target.key;
  // The admin page (not a person) is bound to no class.
  if (actx.requester.kind === "person" && !mayKeyBook(ctx, by, k.bookId)) return biMessage(notYourBook(k.bookId));
  const item = normalizeLabel(a.item);
  let exercise = a.exercise === undefined ? undefined : normalizeLabel(a.exercise);
  if (exercise === undefined) {
    const holders = [...new Set(k.items.filter((i) => normalizeLabel(i.item) === item).map((i) => normalizeLabel(i.exercise)))];
    const only = holders[0];
    if (holders.length !== 1 || only === undefined) {
      return biMessage({
        vi: `Câu ${a.item} của bài nào ạ? Ví dụ “bài ${holders[0] ?? "2"} câu ${a.item} …” (trang ${k.page} sách ${k.bookId}).`,
        en: `Item ${a.item} of which exercise? E.g. “exercise ${holders[0] ?? "2"} item ${a.item} …” (page ${k.page}, book ${k.bookId}).`,
      });
    }
    exercise = only;
  }
  const has = k.items.some((i) => normalizeLabel(i.exercise) === exercise && normalizeLabel(i.item) === item);
  if (!has && a.change !== "answers") {
    return biMessage({ vi: `Đáp án trang ${k.page} sách ${k.bookId} không có bài ${exercise} câu ${a.item}.`, en: `The key for page ${k.page}, book ${k.bookId}, has no exercise ${exercise} item ${a.item}.` });
  }
  let change: KeyItemChange;
  if (a.change === "exclude" || a.change === "open") change = { kind: a.change, exercise, item };
  else {
    const answers = a.change === "answers" ? answersOf(a.answer ?? "") : [cleanAnswer(a.answer ?? "")].filter((x) => x !== "");
    if (answers.length === 0) return biMessage({ vi: "Đáp án mới là gì ạ? Ví dụ “bài 2 câu 3 là has gone”.", en: "What is the new answer? E.g. “exercise 2 item 3 is has gone”." });
    change = a.change === "answers" ? { kind: "answers", exercise, item, answers } : { kind: "variant", exercise, item, answer: answers[0] as string };
  }
  const said = changeText(k, change);
  if (actx.mode === "shadow") return biMessage(withTrial(said));

  // Vinh's own provisional answers: the teacher's word is enough, nothing a teacher approved changes.
  if (k.state === "solved") {
    ctx.pack.solved.fix(k.bookId, k.page, change, by);
    return biMessage({ vi: `Dạ {{me}} sửa rồi ạ: ${said.vi}. Bài các bạn chưa được trả {{me}} chấm lại theo đó, bài thầy cô đã sửa thì {{me}} giữ nguyên.`, en: `Changed: ${said.en}. Work not passed on yet is marked again with it; what a teacher corrected stays.` });
  }
  const group = staffGroup(ctx, threadOf(actx.requester));
  // A draft read back to this person here is edited at once: its yes is still to come.
  const open = k.state === "draft" ? draftOf(ctx, k.id) : undefined;
  if (open && open.by === by && (threadOf(actx.requester) === by || threadOf(actx.requester) === open.thread_id)) {
    let edited: AnswerKey;
    try {
      edited = ctx.pack.keys.fix(k.id, change, by);
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      return biMessage({ vi: `{{Me}} chưa sửa được: ${said.vi}.`, en: `I could not make the change: ${said.en}.` });
    }
    const head: Bi = { vi: `Đã sửa trong bản nháp: ${said.vi}.`, en: `Changed in the draft: ${said.en}.` };
    const tail: Bi = { vi: `{{You}} trả lời “${open.ask_code} ${yesWord(group).vi}” thì {{me}} lưu.`, en: `Reply “${open.ask_code} ${yesWord(group).en}” and I will store it.` };
    return biMessage(join2(join2(head, keyList(edited)), tail));
  }
  const out = await ctx.pack.run({
    action: fixSaveAction.id,
    args: { keyId: k.id, bookId: k.bookId, page: k.page, items: k.items, change, by, ...(group !== undefined ? { group } : {}), nonce: a.nonce },
    requester: actx.requester,
    reason: actx.reason,
  });
  if (out.status === "awaiting_confirmation") {
    if (group !== undefined) return { data: { askCode: out.askCode } };
    const code = out.askCode ?? "#A";
    return {
      ...biMessage({ vi: `{{Me}} đã gửi bản đọc lại qua tin nhắn riêng (${code}): {{you}} trả lời “ok” ở đó thì {{me}} sửa.`, en: `I sent the read-back by direct message (${code}): reply “ok” there and I will make the change.` }),
      data: { askCode: out.askCode },
    };
  }
  if (out.messageVi !== undefined) return { messageVi: out.messageVi, ...(out.messageEn !== undefined ? { messageEn: out.messageEn } : {}) };
  return biMessage({ vi: "{{Me}} chưa sửa được đáp án này.", en: "I could not change this key." });
}

/** "Bài 3 câu 2 chấp nhận cả 'has gone'", "bỏ câu 4, không tính", "bài 2 câu 3 là went": one item of a key changes. */
export const fixAction = defineAction({
  id: "key.fix",
  feature: FEATURE_ID,
  description: {
    vi: "Sửa một câu của đáp án đã lưu (hoặc bản nháp đang chờ “ok”): đổi đáp án, chấp nhận thêm một đáp án, bỏ câu đó không tính điểm, hoặc ghi là câu mở (đáp án chỉ là mẫu). {{Me}} đọc lại thay đổi, người nhắn đồng ý rồi mới sửa; bài chưa chuyển cho các em được chấm lại theo đáp án mới. page, book: trang và sách (bỏ trống thì là đáp án người gửi vừa thêm hoặc sửa trong 24 giờ qua); exercise: số bài; item: số câu; change: answers (đổi đáp án), variant (chấp nhận thêm), exclude (không tính), open (câu mở); answer: đáp án nguyên văn.",
    en: "Changes one item of a stored key (or of a draft waiting for “ok”): a new answer, one more accepted answer, leaving the item out of the score, or marking it an open question (the answer is only a sample). The bot reads the change back and makes it once the person agrees; work not passed on yet is marked again with the new key. page, book: the page and book (empty: the key the sender added or changed in the last 24 hours); exercise: the exercise number; item: the item number; change: answers (replace), variant (also accept) or exclude (not scored), open (an open question); answer: the answer word for word.",
  },
  examples: [
    { vi: "Bài 3 câu 2 chấp nhận cả 'has gone'", en: "Exercise 3 item 2 also accept 'has gone'" },
    { vi: "bỏ câu 4, không tính", en: "drop item 4, not scored" },
    { vi: "trang 24 sách B2 bài 2 câu 3 là went", en: "page 24 book B2 exercise 2 item 3 is went" },
  ],
  verbatim: ["answer", "book"],
  reach: "class",
  args: fixArgs,
  permission: [...KEY_PEOPLE],
  // The first step finds the item; a stored key's change is read back in step two (a draft's edit waits for its own "ok").
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `sửa đáp án${a.page === undefined ? "" : ` trang ${a.page}`}${a.exercise === undefined ? "" : ` bài ${a.exercise}`} câu ${a.item}`,
  describeEn: (a) => `change the key${a.page === undefined ? "" : `, page ${a.page}`}${a.exercise === undefined ? "" : `, exercise ${a.exercise}`}, item ${a.item}`,
  run: fixRun,
});

// --- key.show ----------------------------------------------------------------------------------------------------------------

const showArgs = z.object({ page: zPage, book: z.string().min(1).max(80).optional(), nonce });

/** "Xem đáp án trang 24 sách B2": the stored key (in a family's group, by direct message: the access table's "private"). */
export const showAction = defineAction({
  id: "key.show",
  feature: FEATURE_ID,
  description: {
    vi: "Cho thầy cô xem đáp án đã lưu của một trang sách. page: số trang; book: tên sách hoặc mã lớp, trình độ (bỏ trống thì lấy sách của lớp người hỏi).",
    en: "Shows a teacher the stored answer key of a book page. page: the page number; book: the book's name, or a class or level code (empty: the asker's class's book).",
  },
  examples: [
    { vi: "cho chị xem đáp án trang 24 sách B2", en: "show me the answer key for page 24 of book B2" },
  ],
  readOnly: true,
  reach: "read",
  args: showArgs,
  permission: [...KEY_PEOPLE],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const by = byOf(actx.requester);
    const pick = pickBook(ctx, a.book === undefined ? undefined : bookName(a.book), by);
    if (!pick.ok) return Promise.resolve(biMessage(bookProblem(pick, { vi: "xem đáp án trang 24 sách B2", en: "show answer key page 24 book B2" })));
    const k = ctx.pack.keys.forPage(pick.bookId, a.page);
    if (!k) return Promise.resolve(biMessage({ vi: `Chưa có đáp án trang ${a.page} sách ${pick.bookId}.`, en: `There is no key for page ${a.page}, book ${pick.bookId}.` }));
    return Promise.resolve(biMessage(keyList({ ...k, unit: unitOf(ctx, k.bookId, k.page) })));
  },
});

// --- key.book ----------------------------------------------------------------------------------------------------------------

const bookArgs = z.object({ classId: zClassId, book: z.string().min(1).max(80), nonce });
const bookSaveArgs = z.object({ classId: zClassId, book: z.string().min(1).max(80), by: z.string().min(1), group: zGroup, nonce });
type BookSaveArgs = z.infer<typeof bookSaveArgs>;

const bookSaid = (a: { classId: string; book: string }): Bi => ({ vi: `lớp ${a.classId} dùng sách ${a.book}`, en: `class ${a.classId} uses book ${a.book}` });

/** Step two of `key.book`: stored after the person's "ok". */
export const bookSaveAction = defineAction({
  id: "key.book.save",
  feature: FEATURE_ID,
  args: bookSaveArgs,
  permission: ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)"],
  scope: (a) => a.classId,
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: approverOf,
  describeVi: (a) => `Ghi: ${bookSaid(a).vi}?`,
  describeEn: (a) => `Record: ${bookSaid(a).en}?`,
  run(actx, a: BookSaveArgs): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (actx.mode === "shadow") return Promise.resolve(biMessage(withTrial(bookSaid(a))));
    ctx.pack.books.set(a.classId, a.book, actx.approvedBy ?? a.by);
    const now = ctx.pack.books.of(a.classId);
    const note: Bi =
      now !== undefined && now !== a.book
        ? { vi: ` Lưu ý: cài đặt “answer-keys.books” vẫn ghi lớp này dùng sách ${now}, nên {{me}} vẫn chấm theo sách đó; nhờ anh Tri sửa cài đặt nếu cần.`, en: ` Note: the setting “answer-keys.books” still gives this class book ${now}, so I keep grading with it; ask Tri to change the setting if needed.` }
        : { vi: "", en: "" };
    return Promise.resolve(biMessage({ vi: `Đã ghi: ${bookSaid(a).vi}.${note.vi} Sai thì {{you}} nhắn lại câu này với tên đúng.`, en: `Recorded: ${bookSaid(a).en}.${note.en} If it is wrong, send the line again with the right name.` }));
  },
});

/** "Lớp B2.2 dùng sách Prepare 6": the answer to "Lớp B2.2 dùng sách nào ạ?", read back before it is stored. */
export const bookAction = defineAction({
  id: "key.book",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi lớp nào dùng sách nào (để chấm bài theo đáp án của sách đó). {{Me}} đọc lại qua tin nhắn riêng, chờ “ok” rồi mới ghi. classId: mã lớp như B2.2; book: tên sách, nguyên văn.",
    en: "Records which book a class works from (so its homework is graded with that book's keys). The bot reads it back by direct message and records it after “ok”. classId: a class code such as B2.2; book: the book's name, word for word.",
  },
  examples: [{ vi: "Lớp B2.2 dùng sách Prepare 6", en: "Class B2.2 uses book Prepare 6" }],
  verbatim: ["book"],
  grounded: ["classId"],
  reach: "class",
  args: bookArgs,
  permission: ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => bookSaid(a).vi,
  describeEn: (a) => bookSaid(a).en,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    if (ctx.pack.classes.get(a.classId)?.status !== "active") {
      return biMessage({ vi: `{{Me}} không thấy lớp ${a.classId} đang học. {{You}} kiểm tra lại mã lớp giúp {{me}} nhé.`, en: `I cannot find an active class ${a.classId}. Please check the class code.` });
    }
    const book = bookName(a.book);
    if (book === "") return biMessage({ vi: "Sách tên gì ạ? Ví dụ “lớp B2.2 dùng sách Prepare 6”.", en: "Which book? E.g. “class B2.2 uses book Prepare 6”." });
    // A book already in use keeps its spelling, so "prepare 6" and "Prepare 6" are one book.
    const known = pickBook(ctx, book, byOf(actx.requester));
    const name = known.ok ? known.bookId : book;
    const save = { classId: a.classId, book: name };
    if (actx.mode === "shadow") return biMessage(withTrial(bookSaid(save)));
    const group = staffGroup(ctx, threadOf(actx.requester));
    const out = await ctx.pack.run({ action: bookSaveAction.id, args: { ...save, by: byOf(actx.requester), ...(group !== undefined ? { group } : {}), nonce: a.nonce }, requester: actx.requester, reason: actx.reason });
    if (out.status === "awaiting_confirmation") {
      if (group !== undefined) return { data: { askCode: out.askCode } };
      const code = out.askCode ?? "#A";
      return { ...biMessage({ vi: `{{Me}} đã gửi bản đọc lại qua tin nhắn riêng (${code}): {{you}} trả lời “ok” ở đó thì {{me}} ghi.`, en: `I sent the read-back by direct message (${code}): reply “ok” there and I will record it.` }), data: { askCode: out.askCode } };
    }
    if (out.messageVi !== undefined) return { messageVi: out.messageVi, ...(out.messageEn !== undefined ? { messageEn: out.messageEn } : {}) };
    return biMessage({ vi: "{{Me}} chưa ghi được.", en: "I could not record it." });
  },
});

export const answerKeysActions: AnyActionDef[] = [addAction, noneAction, approveAction, fixAction, fixSaveAction, showAction, bookAction, bookSaveAction, fileSaveAction];

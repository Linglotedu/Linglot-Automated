import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type CommandOutcome, type Requester } from "@linglot/core";
import { byOf, needCtx } from "../../src/common.js";
import { zClassId, zSaidClass } from "../../src/class-id.js";
import { notDone, saidBy, staffTool } from "../../src/coping.js";
import type { KeyItemChange } from "../../src/domain/keys.js";
import { normalizeLabel, type AnswerKey, type KeyItem } from "../../src/domain/scoring.js";
import { keyOrBook } from "./ask.js";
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
  pickSaid,
  readPhoto,
  recentKeyOf,
  recordDraft,
  setUnit,
  staffGroup,
  storedKeyList,
  withTrial,
  yesWord,
  type Ctx,
  type ShownItem,
} from "./engine.js";
import { FILE_ACTION, saveFile, takeFile } from "./files.js";
import { libraryActions } from "./library.js";
import { NO_KEY_ACTION, sayNoKey } from "./no-key.js";
import { answersOf, bookName, cleanAnswer, parseTypedKey } from "./parse.js";

const nonce = z.string().min(1).default(() => randomUUID());
/**
 * Who adds and fixes keys: the teachers of some class, the chuyên môn and the management. The book is checked in the run
 * (`mayKeyBook`): keys belong to books, so a teacher or a scoped chuyên môn changes only the books of their own classes.
 */
const KEY_PEOPLE = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"] as const;

const threadOf = (r: Requester): string => (r.kind === "person" ? r.threadId : r.kind);

const zItem = z.object({
  exercise: z.string().min(1).max(20),
  item: z.string().min(1).max(20),
  answers: z.array(z.string().max(200)).max(10),
  excluded: z.boolean().optional(),
  open: z.boolean().optional(),
});
/**
 * What follows the second step of a command: asked for an "ok", the read-back is right there in a staff group, else `byDm`
 * says where it went; else what the step itself said, or `failed`.
 */
function afterAsk(out: CommandOutcome, group: string | undefined, byDm: (code: string) => Bi, failed: Bi, data: Record<string, unknown> = {}): ActionResult {
  if (out.status === "awaiting_confirmation") {
    const said = { data: { askCode: out.askCode, ...data } };
    return group !== undefined ? said : { ...biMessage(byDm(out.askCode ?? "#A")), ...said };
  }
  if (out.messageVi !== undefined) return saidBy(out);
  return notDone(failed, { why: `lệnh không chạy (${out.status})` });
}

/** The group the read-back goes to (a teacher group or the operations group); absent: the person's direct message. */
const zGroup = z.string().min(1).optional();
const zItems = z.array(zItem).min(1).max(300);
const zPage = z.number().int().min(1).max(2000);

// --- key.approve (step two of key.add) -------------------------------------------------------------------------------------

const approveArgs = z.object({ keyId: z.string().min(1), bookId: z.string().min(1), page: zPage, items: zItems, unread: z.array(z.string()).max(80).default([]), unit: z.string().optional(), by: z.string().min(1), group: zGroup, nonce });
type ApproveArgs = z.infer<typeof approveArgs>;

/** A draft's read-back: the key, what could not be read, and what to answer. */
function draftText(a: ApproveArgs): Bi {
  const list = keyList(a);
  const u =
    a.unread.length === 0
      ? { vi: "", en: "" }
      : {
          vi: `\n{{Me}} chưa đọc được: ${a.unread.map((x) => `bài ${x.replace("/", " câu ")}`).join(", ")}; {{you}} cho {{me}} đáp án mấy câu đó nhé.`,
          en: `\nI could not read: ${a.unread.map((x) => `exercise ${x.replace("/", " item ")}`).join(", ")}; please give me those answers.`,
        };
  const yes = yesWord(a.group);
  return {
    vi: `${list.vi}${u.vi}\n{{You}} trả lời “${yes.vi}” thì {{me}} lưu; sai câu nào thì nói {{me}} sửa.`,
    en: `${list.en}${u.en}\nReply “${yes.en}” and I will store it; tell me which item is wrong.`,
  };
}

/**
 * Step two, reached only through `key.add`: the read-back goes to the person who sent the key, and their "ok" approves
 * the draft as it stands then (an edit made before the "ok" is part of it). Every class on the book uses it from then on.
 */
const approveAction = defineAction({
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

const noneArgs = z.object({ page: zPage.optional(), book: z.string().min(1).max(80).optional(), classId: zSaidClass.optional(), nonce });

const noneAction = staffTool(defineAction({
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
  reach: "class",
  args: noneArgs,
  permission: [...KEY_PEOPLE],
  noConfirm: true,
  // An answer to his own question; a key that comes later replaces what he solved, so nothing is read back.
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx, a) => Promise.resolve(sayNoKey(needCtx(actx), actx.requester, a, actx.mode)),
}));

// --- key.add (step one) ----------------------------------------------------------------------------------------------------

const addArgs = z.object({
  page: zPage.optional(),
  book: z.string().min(1).max(80).optional(),
  exercise: z.string().min(1).max(20).optional(),
  items: z.string().min(1).max(4000).optional(),
  nonce,
});
type AddArgs = z.infer<typeof addArgs>;

const PHOTO_PROBLEM: Record<"download" | "not-image" | "budget" | "ai" | "unreadable", { reply: Bi; why: string; need: string }> = {
  download: { reply: { vi: "{{Me}} chưa tải được ảnh ạ, {{you}} gửi lại giúp {{me}} nhé.", en: "I could not download the photo; please send it again." }, why: "ảnh không tải về được", need: "gửi lại ảnh" },
  "not-image": { reply: { vi: "Tệp này không phải ảnh ạ, {{you}} chụp trang đáp án gửi {{me}} nhé.", en: "That file is not a photo; please send a photo of the answer page." }, why: "tệp gửi không phải ảnh", need: "ảnh trang đáp án" },
  budget: { reply: { vi: "Tháng này hết phần chi phí AI để đọc ảnh rồi ạ. {{You}} gõ đáp án thì {{me}} vẫn nhận được.", en: "This month's AI budget for reading photos is used up. I can still take a key you type." }, why: "hết chi phí AI đọc ảnh tháng này", need: "đáp án gõ tay" },
  ai: { reply: { vi: "Lúc này {{me}} chưa đọc được ảnh ạ. {{You}} gửi lại sau ít phút, hoặc gõ đáp án cũng được.", en: "I cannot read the photo right now. Please send it again in a few minutes, or type the key." }, why: "phần đọc ảnh đang trục trặc", need: "gửi lại ảnh sau ít phút, hoặc đáp án gõ tay" },
  unreadable: { reply: { vi: "Ảnh này {{me}} không đọc ra đáp án ạ (mờ, nghiêng hoặc thiếu). {{You}} chụp lại thẳng, rõ cả trang giúp {{me}} nhé.", en: "I could not read the answers in this photo (blurred, tilted or cut off). Please take it again, straight and whole." }, why: "ảnh mờ, nghiêng hoặc thiếu", need: "ảnh rõ cả trang" },
};

/** No photo and no typed items: the stored key of the page, or what is needed to add one. */
async function showOrHow(ctx: Ctx, page: number | undefined, book: string | undefined, by: string, canAdd: boolean): Promise<ActionResult> {
  const need = canAdd ? "ảnh trang đáp án của sách giáo viên, hoặc đáp án gõ tay" : "giáo viên của lớp gửi đáp án";
  if (page === undefined) return notDone({ vi: "{{You}} gửi {{me}} ảnh trang đáp án, hoặc gõ đáp án vào đây nhé.", en: "Please send me a photo of the answer page, or type the answers here." }, { why: "chưa thấy ảnh hay đáp án nào", need, keep: false });
  const pick = pickSaid(ctx, book, by);
  if (!pick.ok) return bookProblem(pick);
  const k = await keyOrBook(ctx, pick.bookId, page);
  if (!k) return notDone({ vi: `Chưa có đáp án trang ${page} sách ${pick.bookId} ạ.${canAdd ? " {{You}} gửi ảnh trang đáp án là {{me}} lưu." : ""}`, en: `There is no key for page ${page}, book ${pick.bookId}.${canAdd ? " Send a photo of the answer page and I will store it." : ""}` }, { why: "trang này chưa có đáp án", need, keep: false, facts: { book: pick.bookId, page } });
  if (k.items.length === 0) return biMessage({ vi: `Trang ${page} sách ${pick.bookId} chỉ có bài đọc, không có câu nào phải làm ạ.`, en: `Page ${page} of ${pick.bookId} is only a text: there is nothing to fill in.` });
  return biMessage(storedKeyList(ctx, k));
}

async function addRun(actx: ActionCtx, a: AddArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const by = byOf(actx.requester);
  const threadId = threadOf(actx.requester);
  const canAdd = mayAddKeys(ctx, by);
  const photos = a.items === undefined ? latestPhotos(ctx, by, threadId) : [];
  const photo = photos[0];
  if (a.items === undefined && photo === undefined) return showOrHow(ctx, a.page, a.book, by, canAdd);
  if (!canAdd) {
    return notDone({ vi: "Đáp án do thầy cô của lớp, chuyên môn hoặc ban quản lý thêm ạ.", en: "Answer keys are added by a teacher, the chuyên môn or the management." }, { why: "người này không thêm được đáp án", keep: false });
  }
  const pick = pickSaid(ctx, a.book, by);
  if (!pick.ok) return bookProblem(pick);
  const bookId = pick.bookId;
  if (!mayKeyBook(ctx, by, bookId)) return notYourBook(ctx, by, bookId);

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
    if (page === undefined) return notDone({ vi: "Trang mấy ạ?", en: "Which page is it?" }, { why: "chưa rõ trang nào", need: "số trang" });
    const typed = parseTypedKey(a.items, a.exercise === undefined ? undefined : normalizeLabel(a.exercise));
    if (typed.bad.length > 0 || typed.items.length === 0) {
      const bad = typed.bad.length > 0 ? typed.bad : [a.items];
      return notDone(
        { vi: `Chỗ này {{me}} chưa đọc ra ạ: “${bad.join("”, “")}”. Bài mấy, câu mấy, đáp án là gì ạ?`, en: `I could not read “${bad.join("”, “")}”. Which exercise, which item, and what is the answer?` },
        { why: "chưa đọc ra một phần đáp án", need: "số bài, số câu và đáp án của chỗ đó", facts: { unread: bad, read: typed.items.length } },
      );
    }
    items = typed.items;
  } else {
    const read = await readPhoto(ctx, sheets[0] as NonNullable<(typeof sheets)[0]>, page);
    if (!read.ok) return notDone(PHOTO_PROBLEM[read.reason].reply, { why: PHOTO_PROBLEM[read.reason].why, need: PHOTO_PROBLEM[read.reason].need, keep: false });
    if (page !== undefined && read.page !== undefined && read.page !== page) {
      return notDone({ vi: `Ảnh này là trang ${read.page}, còn {{you}} nói trang ${page}. Trang nào đúng ạ?`, en: `The photo shows page ${read.page}, but you said page ${page}. Which one is right?` }, { why: "số trang trong ảnh khác số trang được nói", need: "số trang đúng", facts: { pageInPhoto: read.page, pageSaid: page } });
    }
    page = page ?? read.page;
    if (page === undefined) {
      return notDone({ vi: "Trong ảnh {{me}} không thấy số trang, đây là trang mấy ạ?", en: "I cannot see the page number in the photo. Which page is it?" }, { why: "ảnh không có số trang", need: "số trang" });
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
    // Typed, it is the person's own word and stored at once; read from a photo, they look once at what he read.
    ...(a.items !== undefined ? { agreed: true } : {}),
    reason: actx.reason,
  });
  if (out.status === "awaiting_confirmation") recordDraft(ctx, draft.id, by, threadId, out.askCode ?? "#A");
  const what: Bi = { vi: `đáp án trang ${page} sách ${bookId} (${countOf(draft.items).vi})`, en: `the key for page ${page}, book ${bookId} (${countOf(draft.items).en})` };
  return afterAsk(
    out,
    group,
    // In the direct message the read-back is the message just above; anywhere else it went there.
    (code) =>
      threadId === by
        ? { vi: `Bản đọc lại ${what.vi} ở trên (${code}).`, en: `The read-back of ${what.en} is above (${code}).` }
        : { vi: `{{Me}} đã gửi bản đọc lại ${what.vi} qua tin nhắn riêng (${code}).`, en: `I sent the read-back of ${what.en} by direct message (${code}).` },
    { vi: "{{Me}} chưa lưu được đáp án này ạ.", en: "I could not store this key." },
    { keyId: draft.id },
  );
}

/** "Đáp án trang 24 sách B2" with a photo, or typed items: read back as a numbered list; "ok" stores it for the book. */
const addAction = staffTool(defineAction({
  id: "key.add",
  feature: FEATURE_ID,
  description: {
    vi: "Thêm đáp án một trang sách (bài tập về nhà) để {{me}} chấm bài: từ ảnh trang đáp án sách giáo viên gửi kèm hoặc ngay trước tin này, hoặc đáp án gõ tay. Gửi cả tệp (tới 10 trang) hoặc nhiều ảnh thì {{me}} đọc hết rồi hỏi một lần; tệp dài hơn, cả quyển đáp án thì {{me}} không đọc, họ gửi cho Trí chuẩn bị. Đáp án gõ tay thì lưu ngay; đọc từ ảnh thì {{me}} đưa người gửi xem một lần rồi lưu. Mọi lớp dùng sách đó dùng chung. page: số trang; book: tên sách hoặc mã lớp, trình độ (bỏ trống thì lấy sách của lớp người gửi); exercise: số bài khi gõ tay; items: các câu gõ tay, nguyên văn (“1 went, 2 saw”). Không có ảnh và không gõ câu nào thì cho xem đáp án đã lưu của trang đó.",
    en: "Adds the answer key of one book page so the bot can grade homework: from a photo of the teacher's book sent with or just before this message, or typed. A file (up to 10 pages) or several photos are read as a whole and asked about once; a longer file or a whole answer book is not read here, it goes to Trí. A typed key is stored at once; one read from a photo is shown to the sender once, then stored. Every class on that book shares it. page: the page number; book: the book's name, or a class or level code (empty: the sender's class's book); exercise: the exercise number when typed; items: the typed items, word for word (“1 went, 2 saw”). With no photo and no items, it shows the stored key of that page.",
  },
  examples: [
    { vi: "Đáp án trang 24 sách B2 nhé (kèm ảnh)", en: "Answer key page 24 book B2 (with a photo)" },
    { vi: "đáp án trang 24 bài 1: 1 went, 2 saw, 3 has gone", en: "answer key page 24 exercise 1: 1 went, 2 saw, 3 has gone" },
  ],
  reach: "class",
  args: addArgs,
  permission: [...KEY_PEOPLE],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `thêm đáp án${a.page === undefined ? "" : ` trang ${a.page}`}${a.book === undefined ? "" : ` sách ${a.book}`}`,
  describeEn: (a) => `add the answer key${a.page === undefined ? "" : ` of page ${a.page}`}${a.book === undefined ? "" : `, book ${a.book}`}`,
  run: addRun,
}));

// --- key.file.save: a file or several photos, read and put to their sender ---------------------------------------------------

const fileArgs = z.object({ fileId: z.string().min(1), by: z.string().min(1), group: zGroup, summary: z.object({ vi: z.string().max(40_000), en: z.string().max(40_000) }) });

/** Reached only through a file or photos that were sent (`files.ts`): the sender's one yes stores every page. */
const fileSaveAction = defineAction({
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
const fixSaveAction = defineAction({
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
          vi: `Đáp án trang ${a.page} sách ${a.bookId} đã đổi sau khi {{me}} hỏi, nên {{me}} chưa sửa ạ. {{You}} còn muốn đổi câu này không?`,
          en: `The key for page ${a.page}, book ${a.bookId}, changed after I asked, so I have not changed it. Do you still want this change?`,
        }),
      );
    }
  },
});

/** The key the fix means: the page named (the person's own draft of it first, else the stored key), else their latest one. */
function targetOf(ctx: Ctx, a: FixArgs, by: string): { ok: true; key: AnswerKey } | { ok: false; result: ActionResult } {
  if (a.page === undefined) {
    const k = recentKeyOf(ctx, by);
    if (k) return { ok: true, key: k };
    // The answers Vinh worked out and showed these teachers lately ("sai câu nào thầy cô nhắn em sửa").
    const shown = ctx.pack.solved.toldTo(classesOf(ctx, by), new Date(ctx.clock.now().getTime() - 7 * 86_400_000)).filter((s) => ctx.pack.keys.forPage(s.bookId, s.page) === undefined && s.items.some((i) => normalizeLabel(i.item) === normalizeLabel(a.item) && (a.exercise === undefined || normalizeLabel(i.exercise) === normalizeLabel(a.exercise))));
    if (shown.length === 1 && shown[0]) return { ok: true, key: shown[0] };
    return { ok: false, result: notDone({ vi: "Đáp án trang nào, sách nào ạ?", en: "Which page, of which book?" }, { why: "chưa rõ trang nào", need: "số trang và tên sách" }) };
  }
  const pick = pickSaid(ctx, a.book, by);
  if (!pick.ok) return { ok: false, result: bookProblem(pick) };
  const mine = recentKeyOf(ctx, by);
  if (mine && mine.state === "draft" && mine.bookId === pick.bookId && mine.page === a.page) return { ok: true, key: mine };
  const k = ctx.pack.keys.forPage(pick.bookId, a.page) ?? ctx.pack.solved.forPage(pick.bookId, a.page);
  if (k) return { ok: true, key: k };
  return { ok: false, result: notDone({ vi: `Trang ${a.page} sách ${pick.bookId} chưa có đáp án nào để sửa ạ. {{You}} gửi {{me}} ảnh trang đáp án nhé?`, en: `There is no key yet for page ${a.page}, book ${pick.bookId}. Could you send me a photo of the answer page?` }, { why: "trang này chưa có đáp án", need: "đáp án của trang (key.add)", facts: { page: a.page, book: pick.bookId } }) };
}

async function fixRun(actx: ActionCtx, a: FixArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const by = byOf(actx.requester);
  const target = targetOf(ctx, a, by);
  if (!target.ok) return target.result;
  const k = target.key;
  // The admin page (not a person) is bound to no class.
  if (actx.requester.kind === "person" && !mayKeyBook(ctx, by, k.bookId)) return notYourBook(ctx, by, k.bookId);
  const item = normalizeLabel(a.item);
  let exercise = a.exercise === undefined ? undefined : normalizeLabel(a.exercise);
  if (exercise === undefined) {
    const holders = [...new Set(k.items.filter((i) => normalizeLabel(i.item) === item).map((i) => normalizeLabel(i.exercise)))];
    const only = holders[0];
    if (holders.length !== 1 || only === undefined) {
      return notDone({ vi: `Câu ${a.item} của bài nào ạ${holders.length > 0 ? `: bài ${holders.join(", ")}` : ""}?`, en: `Item ${a.item} of which exercise${holders.length > 0 ? `: ${holders.join(", ")}` : ""}?` }, { why: holders.length > 0 ? "nhiều bài có câu này" : "đáp án không có câu này", need: "số bài", facts: { page: k.page, book: k.bookId, exercises: holders } });
    }
    exercise = only;
  }
  const has = k.items.some((i) => normalizeLabel(i.exercise) === exercise && normalizeLabel(i.item) === item);
  if (!has && a.change !== "answers") {
    return notDone({ vi: `Đáp án trang ${k.page} sách ${k.bookId} không có bài ${exercise} câu ${a.item} ạ. Câu nào đúng ạ?`, en: `The key for page ${k.page}, book ${k.bookId}, has no exercise ${exercise} item ${a.item}. Which item do you mean?` }, { why: "đáp án không có câu này", need: "đúng số bài, số câu" });
  }
  let change: KeyItemChange;
  if (a.change === "exclude" || a.change === "open") change = { kind: a.change, exercise, item };
  else {
    const answers = a.change === "answers" ? answersOf(a.answer ?? "") : [cleanAnswer(a.answer ?? "")].filter((x) => x !== "");
    if (answers.length === 0) return notDone({ vi: "Đáp án đúng là gì ạ?", en: "What is the right answer?" }, { why: "chưa có đáp án mới", need: "đáp án đúng" });
    change = a.change === "answers" ? { kind: "answers", exercise, item, answers } : { kind: "variant", exercise, item, answer: answers[0] as string };
  }
  const said = changeText(k, change);
  if (actx.mode === "shadow") return biMessage(withTrial(said));

  // Vinh's own provisional answers: the teacher's word is enough, nothing a teacher approved changes.
  if (k.state === "solved") {
    ctx.pack.solved.fix(k.bookId, k.page, change, by);
    return biMessage({ vi: `Dạ {{me}} sửa rồi ạ: ${said.vi}. Bài các bạn chưa được trả {{me}} chấm lại theo đó, bài thầy cô đã sửa thì {{me}} giữ nguyên.`, en: `Changed: ${said.en}. Work not passed on yet is marked again with it; what a teacher corrected stays.` });
  }
  const threadId = threadOf(actx.requester);
  const group = staffGroup(ctx, threadId);
  // A draft read back to this person here is edited at once: its yes is still to come.
  const open = k.state === "draft" ? draftOf(ctx, k.id) : undefined;
  if (open && open.by === by && (threadId === by || threadId === open.thread_id)) {
    let edited: AnswerKey;
    try {
      edited = ctx.pack.keys.fix(k.id, change, by);
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      return notDone({ vi: `{{Me}} chưa sửa được ạ: ${said.vi}.`, en: `I could not make the change: ${said.en}.` }, { why: "đáp án vừa đổi trong lúc sửa" });
    }
    const list = keyList(edited);
    const yes = yesWord(group);
    return biMessage({
      vi: `Đã sửa trong bản nháp: ${said.vi}.\n${list.vi}\n{{You}} trả lời “${open.ask_code} ${yes.vi}” thì {{me}} lưu.`,
      en: `Changed in the draft: ${said.en}.\n${list.en}\nReply “${open.ask_code} ${yes.en}” and I will store it.`,
    });
  }
  const out = await ctx.pack.run({
    action: fixSaveAction.id,
    args: { keyId: k.id, bookId: k.bookId, page: k.page, items: k.items, change, by, ...(group !== undefined ? { group } : {}), nonce: a.nonce },
    requester: actx.requester,
    agreed: true,
    reason: actx.reason,
  });
  return afterAsk(
    out,
    group,
    (code) => ({ vi: `{{Me}} đã gửi bản đọc lại qua tin nhắn riêng (${code}): {{you}} trả lời “ok” ở đó thì {{me}} sửa.`, en: `I sent the read-back by direct message (${code}): reply “ok” there and I will make the change.` }),
    { vi: "{{Me}} chưa sửa được đáp án này ạ.", en: "I could not change this key." },
  );
}

/** "Bài 3 câu 2 chấp nhận cả 'has gone'", "bỏ câu 4, không tính", "bài 2 câu 3 là went": one item of a key changes. */
const fixAction = staffTool(defineAction({
  id: "key.fix",
  feature: FEATURE_ID,
  description: {
    vi: "Sửa một câu của đáp án đã lưu (hoặc bản nháp đang chờ “ok”): đổi đáp án, chấp nhận thêm một đáp án, bỏ câu đó không tính điểm, hoặc ghi là câu mở (đáp án chỉ là mẫu). {{Me}} sửa ngay; bài chưa chuyển cho các em được chấm lại theo đáp án mới. page, book: trang và sách (bỏ trống thì là đáp án người gửi vừa thêm hoặc sửa trong 24 giờ qua); exercise: số bài; item: số câu; change: answers (đổi đáp án), variant (chấp nhận thêm), exclude (không tính), open (câu mở); answer: đáp án nguyên văn.",
    en: "Changes one item of a stored key (or of a draft waiting for “ok”): a new answer, one more accepted answer, leaving the item out of the score, or marking it an open question (the answer is only a sample). Changed at once; work not passed on yet is marked again with the new key. page, book: the page and book (empty: the key the sender added or changed in the last 24 hours); exercise: the exercise number; item: the item number; change: answers (replace), variant (also accept) or exclude (not scored), open (an open question); answer: the answer word for word.",
  },
  examples: [
    { vi: "Bài 3 câu 2 chấp nhận cả 'has gone'", en: "Exercise 3 item 2 also accept 'has gone'" },
    { vi: "bỏ câu 4, không tính", en: "drop item 4, not scored" },
    { vi: "trang 24 sách B2 bài 2 câu 3 là went", en: "page 24 book B2 exercise 2 item 3 is went" },
  ],
  reach: "class",
  args: fixArgs,
  permission: [...KEY_PEOPLE],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `sửa đáp án${a.page === undefined ? "" : ` trang ${a.page}`}${a.exercise === undefined ? "" : ` bài ${a.exercise}`} câu ${a.item}`,
  describeEn: (a) => `change the key${a.page === undefined ? "" : `, page ${a.page}`}${a.exercise === undefined ? "" : `, exercise ${a.exercise}`}, item ${a.item}`,
  run: fixRun,
}));

// --- key.show ----------------------------------------------------------------------------------------------------------------

const showArgs = z.object({ page: zPage, book: z.string().min(1).max(80).optional(), nonce });

/** "Xem đáp án trang 24 sách B2": the stored key (in a family's group, by direct message: the access table's "private"). */
const showAction = staffTool(defineAction({
  id: "key.show",
  feature: FEATURE_ID,
  description: {
    vi: "Cho thầy cô xem đáp án đã lưu của một trang sách. page: số trang; book: tên sách hoặc mã lớp, trình độ (bỏ trống thì lấy sách của lớp người hỏi).",
    en: "Shows a teacher the stored answer key of a book page. page: the page number; book: the book's name, or a class or level code (empty: the asker's class's book).",
  },
  examples: [
    { vi: "cho chị xem đáp án trang 24 sách B2", en: "show me the answer key for page 24 of book B2" },
    { vi: "trang 30 mình có đáp án chưa em", en: "do we have the key for page 30?" },
  ],
  readOnly: true,
  reach: "read",
  args: showArgs,
  permission: [...KEY_PEOPLE],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const pick = pickSaid(ctx, a.book, byOf(actx.requester));
    if (!pick.ok) return bookProblem(pick);
    const k = await keyOrBook(ctx, pick.bookId, a.page);
    if (!k) return { ...biMessage({ vi: `Chưa có đáp án trang ${a.page} sách ${pick.bookId} ạ.`, en: `There is no key for page ${a.page}, book ${pick.bookId}.` }), data: { keyFound: false, page: a.page, book: pick.bookId } };
    return biMessage(storedKeyList(ctx, k));
  },
}));

// --- key.book ----------------------------------------------------------------------------------------------------------------

const bookArgs = z.object({ classId: zSaidClass, book: z.string().min(1).max(80), nonce });
const bookSaveArgs = z.object({ classId: zClassId, book: z.string().min(1).max(80), by: z.string().min(1), group: zGroup, nonce });
type BookSaveArgs = z.infer<typeof bookSaveArgs>;

const bookSaid = (a: { classId: string; book: string }): Bi => ({ vi: `lớp ${a.classId} dùng sách ${a.book}`, en: `class ${a.classId} uses book ${a.book}` });

/** Step two of `key.book`: stored after the person's "ok". */
const bookSaveAction = defineAction({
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
    return Promise.resolve(biMessage({ vi: `Đã ghi: ${bookSaid(a).vi}.${note.vi} Sai thì {{you}} bảo {{me}} sửa.`, en: `Recorded: ${bookSaid(a).en}.${note.en} Tell me if it is wrong.` }));
  },
});

/** "Lớp B2.2 dùng sách Prepare 6": the answer to "Lớp B2.2 dùng sách nào ạ?", read back before it is stored. */
const bookAction = staffTool(defineAction({
  id: "key.book",
  feature: FEATURE_ID,
  description: {
    vi: "Ghi lớp nào dùng sách nào (để chấm bài theo đáp án của sách đó). {{Me}} ghi ngay. classId: mã lớp như B2.2; book: tên sách, nguyên văn.",
    en: "Records which book a class works from (so its homework is graded with that book's keys). Recorded at once. classId: a class code such as B2.2; book: the book's name, word for word.",
  },
  examples: [{ vi: "Lớp B2.2 dùng sách Prepare 6", en: "Class B2.2 uses book Prepare 6" }, { vi: "IE8 học quyển Mindset nhé em", en: "IE8 works from Mindset" }],
  reach: "class",
  args: bookArgs,
  permission: ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)"],
  scope: (a) => a.classId,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => bookSaid(a).vi,
  describeEn: (a) => bookSaid(a).en,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const book = bookName(a.book);
    if (book === "") return notDone({ vi: `Lớp ${a.classId} dùng sách tên gì ạ?`, en: `What is the book of ${a.classId} called?` }, { why: "chưa rõ tên sách", need: "tên sách" });
    // A book already in use keeps its spelling, so "prepare 6" and "Prepare 6" are one book.
    const known = pickBook(ctx, book, byOf(actx.requester));
    const name = known.ok ? known.bookId : book;
    const save = { classId: a.classId, book: name };
    if (actx.mode === "shadow") return biMessage(withTrial(bookSaid(save)));
    const group = staffGroup(ctx, threadOf(actx.requester));
    const out = await ctx.pack.run({ action: bookSaveAction.id, args: { ...save, by: byOf(actx.requester), ...(group !== undefined ? { group } : {}), nonce: a.nonce }, requester: actx.requester, agreed: true, reason: actx.reason });
    return afterAsk(
      out,
      group,
      (code) => ({ vi: `{{Me}} đã gửi bản đọc lại qua tin nhắn riêng (${code}): {{you}} trả lời “ok” ở đó thì {{me}} ghi.`, en: `I sent the read-back by direct message (${code}): reply “ok” there and I will record it.` }),
      { vi: "{{Me}} chưa ghi được ạ.", en: "I could not record it." },
    );
  },
}));

export const answerKeysActions: AnyActionDef[] = [addAction, noneAction, approveAction, fixAction, fixSaveAction, showAction, bookAction, bookSaveAction, fileSaveAction, ...libraryActions];

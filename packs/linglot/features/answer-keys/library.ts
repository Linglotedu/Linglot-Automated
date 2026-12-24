import { randomUUID } from "node:crypto";
import { mkdir, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { biMessage, biText, compactVi, defineAction, MediaError, type ActionCtx, type ActionResult, type AttachmentRef, type Bi } from "@linglot/core";
import { byOf, msgOf, needCtx } from "../../src/common.js";
import { zSaidClass } from "../../src/class-id.js";
import { notDone, staffTool } from "../../src/coping.js";
import type { LibraryBook } from "../../src/domain/library.js";
import { isPage, keepAsJpeg, pagesOf } from "../../src/media/pages.js";
import { FEATURE_ID, isBudgetError, latestPhotos, markPhotoUsed, type Ctx } from "./engine.js";

/**
 * The centre's books, sent once as a file ("đây là sách Workbook Prepare 5") and kept: marking opens the page a student's answers
 * belong to instead of asking for a photo of it. The file is drawn page by page, then the vision tier reads the number printed on each.
 */
const PEOPLE = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)", "role:staff"] as const;

/** A scanned book is far bigger than a photo. */
const MAX_BOOK_BYTES = 300 * 1024 * 1024;
const MAX_BOOK_PAGES = 450;
const DRAW_TIMEOUT_MS = 30 * 60_000;
const PER_READ = 8;
const MAX_FAILS = 5;

const keepArgs = z.object({ book: z.string().max(120).optional(), classId: zSaidClass.optional(), nonce: z.string().min(1).default(() => randomUUID()) });

/** "Sách Workbook Prepare 5" → "Prepare 5": the name a class's book goes by, whichever of its volumes this is. */
function bareTitle(title: string): string {
  return title.normalize("NFC").replace(/\.pdf$/iu, "").replace(/(?:^|(?<=[\s_-]))(?:sách|sach|quyển|cuốn|bài tập|bai tap|giáo khoa|học sinh|work ?book|(?:student|teacher)['’]?s?['’]? ?book|wb|sb|sbt|sgk)(?=$|[\s_-])/giu, " ").replace(/[\s_-]+/gu, " ").trim();
}

/** The book this file belongs to: one a class already works from when the title names it, else the class's own when it names none, else a new one. */
function bookIdFor(ctx: Ctx, title: string, classId: string | undefined): string {
  const said = compactVi(title);
  const known = [...new Set([...ctx.pack.books.known(), ...ctx.pack.keys.bookIds(), ...ctx.pack.library.ready().map((b) => b.bookId)])].sort((a, b) => b.length - a.length);
  const bare = bareTitle(title);
  return known.find((b) => said.includes(compactVi(b))) ?? (bare === "" && classId !== undefined ? ctx.pack.books.of(classId) : undefined) ?? (bare === "" ? title : bare);
}

function keepRun(actx: ActionCtx, a: z.infer<typeof keepArgs>): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  const by = byOf(r);
  const threadId = r.kind === "person" ? r.threadId : r.kind;
  const files = (list: readonly AttachmentRef[]): AttachmentRef[] => list.filter((x) => x.kind === "file");
  const before = latestPhotos(ctx, by, threadId);
  const now = files(actx.attachments ?? []);
  const last = before.find((p) => files(p.attachments).length > 0);
  const sent = now.length > 0 ? now : files(last?.attachments ?? []);
  if (sent.length === 0) return Promise.resolve(notDone({ vi: "{{Me}} chưa thấy tệp sách nào ạ. {{You}} gửi tệp PDF của sách vào đây, kèm tên sách, {{me}} giữ luôn.", en: "I see no book file. Send the book's PDF here with its name and I will keep it." }, { why: "chưa thấy tệp sách", need: "tệp PDF của sách", keep: false }));
  const [only] = sent;
  if (sent.length === 1 && only !== undefined) return Promise.resolve(keepOne(actx, a, only, before));
  // Several at once: each goes by the name of its own file.
  const each = sent.map((file) => keepOne(actx, { ...a, book: undefined }, file, before));
  return Promise.resolve({
    ...biMessage({ vi: each.map((x) => x.messageVi ?? "").join("\n"), en: each.map((x) => x.messageEn ?? "").join("\n") }),
    data: { books: each.map((x) => x.data) },
  });
}

/** The name in a file's own name: "PREPARE 4 TEACHER_S BOOK (2).pdf" is "PREPARE 4 TEACHER'S BOOK". */
const titleOfFile = (name: string): string => name.normalize("NFC").replace(/\.pdf$/iu, "").replace(/\s*\(\d+\)\s*$/u, "").replace(/(?<=\p{L})_(s)(?=[\s_]|$)/giu, "'$1").replace(/_+/gu, " ").replace(/\s+/gu, " ").trim();

function keepOne(actx: ActionCtx, a: { book?: string | undefined; classId?: string | undefined }, file: AttachmentRef, before: ReturnType<typeof latestPhotos>): ActionResult {
  const ctx = needCtx(actx);
  const r = actx.requester;
  const by = byOf(r);
  const threadId = r.kind === "person" ? r.threadId : r.kind;
  const same = ctx.pack.library.ofFile(file.refId);
  if (same !== undefined) {
    const pages = ctx.pack.library.pageCount(same.id);
    return {
      ...biMessage(same.state === "ready"
        ? { vi: `Sách ${same.title} {{me}} đọc xong và cất rồi ạ, đủ ${pages} trang.`, en: `I have read ${same.title} and keep it, all ${pages} pages.` }
        : { vi: `Sách ${same.title} {{me}} đang đọc ạ, xong {{me}} báo ở đây.`, en: `I am still reading ${same.title} and say here when it is done.` }),
      data: { ok: true, title: same.title, state: same.state === "ready" ? "đọc xong hết, đã cất" : "đang đọc", ...(same.state === "ready" ? { pages } : {}) },
    };
  }
  const title = (a.book?.trim() ?? "") !== "" ? (a.book as string).trim() : titleOfFile(file.name ?? "");
  if (title === "") return notDone({ vi: "Sách này tên gì ạ?", en: "What is this book called?" }, { why: "chưa rõ tên sách", need: "tên sách", keep: false });
  const place = ctx.directory.group(threadId);
  const classId = a.classId ?? (place?.kind === "teachers" && place.confirmed ? place.classId : undefined);
  const bookId = bookIdFor(ctx, title, classId);
  for (const p of before) if (p.attachments.some((x) => x.refId === file.refId)) markPhotoUsed(ctx, p.msgId);
  ctx.pack.library.add({ bookId, title, by, threadId, file });
  // The class it was sent for works from it, unless it is known to use another.
  if (classId !== undefined && ctx.pack.books.of(classId) === undefined) ctx.pack.books.set(classId, bookId, by);
  return {
    ...biMessage({ vi: `Dạ {{me}} nhận sách ${title} rồi ạ. {{Me}} đọc từng trang rồi cất, xong {{me}} báo ở đây.`, en: `I have ${title}. I read it page by page and keep it, and say here when it is done.` }),
    data: { ok: true, book: bookId, title, state: "mới nhận, đang đọc, chưa cất xong; đọc xong em tự báo ở đây", use: "khi chấm em mở trang có đề, và lấy đáp án in trong sách (sách giáo viên, phần đáp án cuối sách) nếu có" },
  };
}

const keepAction = staffTool(defineAction({
  id: "book.keep",
  feature: FEATURE_ID,
  description: {
    vi: "Giữ một quyển sách của trung tâm (tệp PDF cả quyển: sách bài tập, sách học sinh) để dùng mãi: sau này chấm bài thì {{me}} tự mở đúng trang có đề. Dùng khi người ta gửi hay trả lời vào tệp sách và nói đây là sách gì, “cất sách này nhé”, “sách của lớp B2.2 đây”. Tệp lớn mấy cũng nhận, không cần mở xem trước. book: tên sách như họ nói (“Workbook Prepare 5”), bỏ trống thì lấy tên tệp; classId: lớp dùng sách, khi họ nói. Tệp là đáp án thì dùng key.add, không dùng cái này.",
    en: "Keeps one of the centre's books (a PDF of the whole workbook or student's book) for good: when marking, I open the page with the questions myself. For when somebody sends or replies to a book file and says which book it is (“keep this book”, “here is the book of B2.2”). Any size; it need not be opened first. book: its name as they say it (“Workbook Prepare 5”), empty: the file's name; classId: the class that uses it, when they say. A file of answers is for key.add instead.",
  },
  examples: [
    { vi: "đây là sách Workbook Prepare 5 em cất đi nhé", en: "this is the Prepare 5 workbook, keep it" },
    { vi: "sách bài tập lớp B2.2 nè", en: "here is the workbook of B2.2" },
  ],
  reach: "class",
  args: keepArgs,
  permission: [...PEOPLE],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `giữ sách ${a.book ?? "vừa gửi"}`,
  describeEn: (a) => `keep the book ${a.book ?? "just sent"}`,
  run: keepRun,
}));

const listAction = staffTool(defineAction({
  id: "book.list",
  feature: FEATURE_ID,
  description: { vi: "Xem {{me}} đang giữ những quyển sách nào của trung tâm, quyển nào còn đang đọc.", en: "Which of the centre's books I keep, and which I am still reading." },
  examples: [{ vi: "em đang có sách nào rồi", en: "which books do you have" }, { vi: "sách Prepare 5 em đọc xong chưa", en: "have you finished reading Prepare 5" }],
  readOnly: true,
  reach: "read",
  args: z.object({}),
  permission: [...PEOPLE],
  idempotencyKey: () => randomUUID(),
  run(actx): Promise<ActionResult> {
    const lib = needCtx(actx).pack.library;
    const [ready, waiting] = [lib.ready().map((b) => `${b.title} (${lib.pageCount(b.id)} trang)`), lib.waiting().map((b) => b.title)];
    const none = ready.length + waiting.length === 0;
    return Promise.resolve({
      ...biMessage(none ? { vi: "{{Me}} chưa giữ quyển nào ạ. {{You}} gửi tệp PDF kèm tên sách là {{me}} giữ.", en: "I keep no book yet. Send a PDF with the book's name and I will keep it." } : {
        vi: [ready.length > 0 ? `{{Me}} đang giữ: ${ready.join(", ")}.` : "", waiting.length > 0 ? `Đang đọc: ${waiting.join(", ")}.` : ""].filter((x) => x !== "").join(" "),
        en: [ready.length > 0 ? `I keep: ${ready.join(", ")}.` : "", waiting.length > 0 ? `Still reading: ${waiting.join(", ")}.` : ""].filter((x) => x !== "").join(" "),
      }),
      data: { ok: true, ready, stillReading: waiting },
    });
  },
}));

// --- the dashboard's page of books ---------------------------------------------------------------------------------------------------

const MANAGEMENT = ["role:bql", "role:admin"] as const;
const nonce = z.string().min(1).max(64);
const title = z.string().trim().min(1).max(120);
const classIds = z.array(zSaidClass).max(100);

/** The ticked classes work from this book; one that did and is not ticked any more has none. */
function setClasses(ctx: Ctx, bookId: string, wanted: readonly string[], by: string): void {
  const { books } = ctx.pack;
  for (const { id } of ctx.db.prepare("SELECT id FROM p_linglot_classes").all() as { id: string }[]) {
    if (wanted.includes(id)) {
      if (books.of(id) !== bookId) books.set(id, bookId, by);
    } else if (books.of(id) === bookId) books.clear(id);
  }
}

const receiveAction = defineAction({
  id: "book.receive",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ upload: z.uuid(), title, classIds, nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const by = byOf(actx.requester);
    const bookId = bookIdFor(ctx, a.title, a.classIds[0]);
    // Nobody waits in a chat: the page shows how far it is.
    ctx.pack.library.add({ bookId, title: a.title, by, threadId: "", file: { kind: "file", refId: `upload:${a.upload}`, name: `${a.title}.pdf` } });
    for (const c of a.classIds) ctx.pack.books.set(c, bookId, by);
    return Promise.resolve({ data: { ok: true } });
  },
});

const changeAction = defineAction({
  id: "book.change",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ id: z.uuid(), title, classIds, nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const book = ctx.pack.library.get(a.id);
    if (book === undefined) return Promise.resolve({ data: { ok: false } });
    ctx.pack.library.rename(a.id, a.title);
    setClasses(ctx, book.bookId, a.classIds, byOf(actx.requester));
    return Promise.resolve({ data: { ok: true } });
  },
});

/** One class's book, picked on the page; empty: none. False when a setting names another book for the class, which wins. */
const assignAction = defineAction({
  id: "book.assign",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ classId: zSaidClass, bookId: z.string().trim().max(120), nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a): Promise<ActionResult> {
    const { books } = needCtx(actx).pack;
    if (a.bookId === "") books.clear(a.classId);
    else books.set(a.classId, a.bookId, byOf(actx.requester));
    return Promise.resolve({ data: { ok: (books.of(a.classId) ?? "") === a.bookId } });
  },
});

const removeAction = defineAction({
  id: "book.remove",
  feature: FEATURE_ID,
  internal: true,
  args: z.object({ id: z.uuid(), nonce }),
  permission: [...MANAGEMENT],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const lib = ctx.pack.library;
    const book = lib.get(a.id);
    if (book === undefined) return { data: { ok: false } };
    lib.remove(a.id);
    for (const path of [lib.folderOf(a.id), lib.uploadPath(book.file.refId)]) if (path !== undefined) await rm(path, { recursive: true, force: true }).catch(() => undefined);
    return { data: { ok: true } };
  },
});

export const libraryActions = [keepAction, listAction, receiveAction, changeAction, assignAction, removeAction];

// --- reading a book ----------------------------------------------------------------------------------------------------------------

const numbersSchema = z.object({ pages: z.array(z.object({ image: z.number().int().min(1), numbers: z.array(z.number().int().min(1).max(2000)).max(2).default([]) })).max(PER_READ) });

function tell(ctx: Ctx, b: LibraryBook, text: Bi, what: string): void {
  if (b.threadId === "") return;
  const group = ctx.directory.group(b.threadId) !== null;
  // They sent the book and wait to hear of it: said also while the feature only drafts.
  ctx.send({ threadId: b.threadId, threadKind: group ? "group" : "user", ...biText(text) }, { idempotencyKey: `${FEATURE_ID}:library:${what}:${b.id}`, priority: 1, asked: true });
}

async function drop(ctx: Ctx, b: LibraryBook, why: Bi): Promise<void> {
  ctx.pack.library.fail(b.id, why);
  await rm(ctx.pack.library.folderOf(b.id), { recursive: true, force: true }).catch(() => undefined);
  tell(ctx, b, { vi: `Sách ${b.title} {{me}} chưa giữ được ạ: ${why.vi}.`, en: `I could not keep ${b.title}: ${why.en}.` }, "failed");
}

/** The file, drawn page by page into the book's own folder. False when it cannot be used (its sender is told). */
async function draw(ctx: Ctx, b: LibraryBook): Promise<boolean> {
  const upload = ctx.pack.library.uploadPath(b.file.refId);
  let file;
  try {
    file = upload !== undefined ? { path: upload, mime: "application/pdf" } : await ctx.media.get(b.file, { maxBytes: MAX_BOOK_BYTES });
  } catch (err) {
    if (!(err instanceof MediaError)) throw err;
    ctx.log.warn({ reason: err.reason }, "a book's file could not be fetched");
    await drop(ctx, b, err.reason === "too-large" ? { vi: "tệp trên 300 MB, nhờ gửi bản nén nhỏ hơn hoặc chia đôi", en: "the file is over 300 MB; please send a smaller copy or two halves" } : { vi: "tệp tải về không được, nhờ gửi lại", en: "the file could not be downloaded; please send it again" });
    return false;
  }
  // Only a PDF is drawn apart from the bot, in a worker that can be stopped: nothing else may be this big.
  const head = Buffer.alloc(1024);
  const f = await open(file.path);
  await f.read(head, 0, head.length, 0).finally(() => f.close());
  if (!head.includes("%PDF-")) {
    await drop(ctx, b, { vi: "tệp không phải PDF, nhờ gửi bản PDF", en: "the file is not a PDF; please send it as a PDF" });
    return false;
  }
  const folder = ctx.pack.library.folderOf(b.id);
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  const drawn = await pagesOf([{ path: file.path, mime: "application/pdf" }], { outDir: join(folder, "drawn"), maxPdfPages: MAX_BOOK_PAGES, maxBytes: MAX_BOOK_BYTES, pdfTimeoutMs: DRAW_TIMEOUT_MS, pdfMemoryMb: 1024 });
  const good = drawn.filter(isPage);
  if (good.length === 0) {
    const problem = drawn.find((d) => !isPage(d));
    await drop(ctx, b, problem !== undefined && !isPage(problem) ? problem.error : { vi: "tệp không có trang nào", en: "the file has no page" });
    return false;
  }
  for (const [i, p] of good.entries()) await keepAsJpeg(p.path, ctx.pack.library.sheetPath(b.id, i));
  await rm(join(folder, "drawn"), { recursive: true, force: true });
  ctx.pack.library.keepSheets(b.id, good.length);
  if (upload !== undefined) await rm(upload, { force: true }).catch(() => undefined);
  return true;
}

const fails = new WeakMap<object, Map<string, number>>();

/** Reads the page numbers; false when it has to go on later. */
async function readNumbers(ctx: Ctx, b: LibraryBook): Promise<boolean> {
  const lib = ctx.pack.library;
  const failed = fails.get(ctx.pack) ?? new Map<string, number>();
  fails.set(ctx.pack, failed);
  for (let left = lib.unread(b.id); left.length > 0; left = lib.unread(b.id)) {
    const part = left.slice(0, PER_READ);
    try {
      const got = await ctx.ai.extract(numbersSchema, { images: part.map((i) => lib.sheetPath(b.id, i)), system: `Số trang in trên ${part.length} ảnh / the page numbers printed on ${part.length} picture(s) of a book.` }, { tier: "vision", feature: FEATURE_ID, prompt: "book-pages", background: true, effort: "none", maxTokens: 1024 });
      part.forEach((idx, n) => lib.readNumbers(b.id, idx, got.pages.find((p) => p.image === n + 1)?.numbers ?? []));
    } catch (err) {
      if (isBudgetError(err)) return false;
      ctx.log.warn({ err: msgOf(err) }, "page numbers of a book not read");
      const n = (failed.get(b.id) ?? 0) + 1;
      failed.set(b.id, n);
      if (n < MAX_FAILS) return false;
      // These pages get their numbers from the pages around them.
      failed.delete(b.id);
      for (const idx of part) lib.readNumbers(b.id, idx, []);
    }
  }
  return true;
}

/** Every field is asked for: one that may be left out is left out in silence. */
const aboutSchema = z.object({
  pages: z.array(z.object({ image: z.number().int().min(1), unit: z.string().max(60).nullable().default(null), shows: z.number().int().min(1).max(2000).nullable().default(null), tasks: z.array(z.string().max(200)).max(20).default([]), answers: z.enum(["workbook", "student"]).nullable().default(null), answerUnits: z.array(z.string().max(60)).max(20).default([]) })).max(PER_READ),
});
/** Parts of a book looked at in one go of the job: the next minute goes on. */
const PARTS_PER_TICK = 12;

/** What every page of a kept book is, so that the printed answers of an exercise can be found. Goes on at the next minute. */
async function lookThrough(ctx: Ctx, b: LibraryBook): Promise<void> {
  const lib = ctx.pack.library;
  const all = lib.unlooked(b.id);
  if (all.length === 0) return;
  const parts = Array.from({ length: Math.min(PARTS_PER_TICK, Math.ceil(all.length / PER_READ)) }, (_, n) => all.slice(n * PER_READ, (n + 1) * PER_READ));
  const look = async (part: number[]): Promise<void> => {
    try {
      const got = await ctx.ai.extract(aboutSchema, { images: part.map((i) => lib.sheetPath(b.id, i)), system: `Mỗi trang trong ${part.length} ảnh này là trang gì / what each of these ${part.length} page(s) of “${b.title}” is.` }, { tier: "vision", feature: FEATURE_ID, prompt: "book-index", background: true, effort: "none", maxTokens: 2048, timeoutMs: 120_000 });
      if (lib.get(b.id) === undefined) return;
      part.forEach((idx, n) => {
        const p = got.pages.find((x) => x.image === n + 1);
        lib.say(b.id, idx, { unit: p?.unit?.trim() || null, // Notes with answers name student's pages too, but show none.
          shows: p?.answers == null ? (p?.shows ?? null) : null, answers: p?.answers ?? null, answerUnits: p?.answerUnits ?? [], tasks: (p?.tasks ?? []).join(" ") });
      });
    } catch (err) {
      if (!isBudgetError(err)) ctx.log.warn({ err: msgOf(err) }, "pages of a kept book not looked through");
    }
  };
  for (let i = 0; i < parts.length; i += 4) await Promise.all(parts.slice(i, i + 4).map(look));
  if (lib.unlooked(b.id).length === 0) lib.forgetNotFound(b.bookId);
}

const TICK = "answer-keys:library";

/** One book at a time. */
export async function libraryTick(ctx: Ctx): Promise<void> {
  if (ctx.pack.busy.has(TICK)) return;
  ctx.pack.busy.add(TICK);
  try {
    for (const b of ctx.pack.library.waiting()) {
      try {
        if (b.state === "new" && !(await draw(ctx, b))) continue;
        if (!(await readNumbers(ctx, b))) continue;
        // Taken off the dashboard's page meanwhile.
        if (ctx.pack.library.get(b.id) === undefined) continue;
        const { pages, replaced } = ctx.pack.library.finish(b.id);
        for (const old of replaced) await rm(ctx.pack.library.folderOf(old), { recursive: true, force: true }).catch(() => undefined);
        if (pages.length === 0) {
          await drop(ctx, b, { vi: "{{me}} không thấy số trang in trên trang nào", en: "I see no page number on any page" });
          continue;
        }
        const span = `${pages[0]}–${pages.at(-1)}`;
        tell(ctx, b, { vi: `{{Me}} đọc xong và cất sách ${b.title} rồi ạ: ${pages.length} trang (${span}). Bài nào thiếu đề thì {{me}} tự mở sách ra chấm.`, en: `I have read ${b.title} and keep it: ${pages.length} pages (${span}). When work comes without its questions I open the book myself.` }, "done");
      } catch (err) {
        ctx.log.error({ err: msgOf(err) }, "a book was not kept");
        await drop(ctx, b, { vi: "máy đọc tệp bị lỗi, nhờ gửi lại", en: "reading the file failed; please send it again" });
      }
    }
    for (const b of ctx.pack.library.ready()) await lookThrough(ctx, b);
  } finally {
    ctx.pack.busy.delete(TICK);
  }
}

import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { biText, foldVi, MediaError, type AttachmentRef, type Bi, type IncomingEvent, takeMessage } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import type { KeyItem } from "../../src/domain/scoring.js";
import { workSetIn } from "../../src/grading/work-set.js";
import { isPage, pagesOf } from "../../src/media/pages.js";
import { askedPages, onMissing } from "./ask.js";
import { FEATURE_ID, isBudgetError, isPhotoOrFile, keyList, labelKey, mayAddKeys, mayKeyBook, modeOf, readSheet, sectionsOf, setUnit, settingsOf, staffGroup, sweepPhotos, yesWord, type Ctx, type KeyPage, type Photo } from "./engine.js";

/**
 * Keys sent as a short file (`maxFilePages`; a whole answer book is prepared by hand, `src/domain/prepared-book.ts`) or as photos in a
 * teacher group that was asked for them. Every sheet is read once by the vision tier; each answer goes to the workbook page printed
 * beside it, with its unit. The sender says yes once, for the whole file. A page that already has a key keeps it, and an answer whose
 * page cannot be told is named, never guessed.
 */

export const FILE_ACTION = "key.file.save";

/** Photos of one key sent one after the other are read together. */
const GATHER_MS = 60_000;
const SHEETS_PER_TICK = 10;
const MAX_TRIES = 3;
/** A class whose book nobody names in this time: its photos are let go. */
const WAIT_FOR_BOOK_MS = 3 * 86_400_000;

type FileRow = {
  id: string;
  by: string;
  thread_id: string;
  class_id: string | null;
  book_id: string | null;
  asked: number;
  pages_json: string;
  msg_ids_json: string;
  attachments_json: string;
  too_long: number;
  state: string;
  last_at: string;
};
type SheetRow = { file_id: string; idx: number; path: string | null; state: "new" | "read" | "unread"; attempts: number; result_json: string | null };

const rowOf = (ctx: Ctx, id: string): FileRow | undefined => ctx.db.prepare("SELECT * FROM f_answer_keys_files WHERE id = ?").get(id) as FileRow | undefined;
const sheetsOf = (ctx: Ctx, id: string): SheetRow[] => ctx.db.prepare("SELECT * FROM f_answer_keys_sheets WHERE file_id = ? ORDER BY idx").all(id) as SheetRow[];
const setState = (ctx: Ctx, id: string, state: string): void => void ctx.db.prepare("UPDATE f_answer_keys_files SET state = ? WHERE id = ?").run(state, id);

// --- taking it in ------------------------------------------------------------------------------------------------------------

type NewFile = { by: string; threadId: string; classId?: string; bookId?: string; asked: boolean; pages: number[]; media: Photo[]; at: Date };

function insert(ctx: Ctx, f: NewFile): void {
  ctx.db
    .prepare(
      "INSERT INTO f_answer_keys_files (id, by, thread_id, class_id, book_id, asked, pages_json, msg_ids_json, attachments_json, state, last_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'collecting', ?, ?)",
    )
    .run(
      randomUUID(),
      f.by,
      f.threadId,
      f.classId ?? null,
      f.bookId ?? null,
      f.asked ? 1 : 0,
      JSON.stringify(f.pages),
      JSON.stringify(f.media.map((m) => m.msgId)),
      JSON.stringify(f.media.flatMap((m) => m.attachments)),
      f.at.toISOString(),
      ctx.clock.now().toISOString(),
    );
}

/** "Đáp án sách B1" with a file or several photos: taken in under the book named, oldest photo first. */
export function takeFile(ctx: Ctx, f: { by: string; threadId: string; bookId: string; pages: number[]; media: Photo[] }): void {
  // The same photos noticed in the teacher group a moment ago are this file.
  const ids = new Set(f.media.map((m) => m.msgId));
  for (const r of ctx.db.prepare("SELECT * FROM f_answer_keys_files WHERE by = ? AND thread_id = ? AND state = 'collecting'").all(f.by, f.threadId) as FileRow[]) {
    if ((JSON.parse(r.msg_ids_json) as string[]).some((id) => ids.has(id))) setState(ctx, r.id, "dropped");
  }
  insert(ctx, { ...f, asked: true, media: [...f.media].reverse(), at: ctx.clock.now() });
}

/**
 * A photo or file in a teacher group that was asked for a key, with no words or "đáp án đây em": read as the key, without a command.
 * Words that follow it ("trang 24 nhé") name its page.
 */
export function onTeacherMedia(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off" || e.fromSelf === true || !mayAddKeys(ctx, e.senderId)) return;
  const g = ctx.directory.group(e.threadId);
  if (g?.kind !== "teachers" || !g.confirmed || g.classId === undefined) return;
  const media = e.attachments.filter(isPhotoOrFile);
  const text = (e.text ?? "").trim();
  const named = /\b(?:dap an|answer key|key)\b/u.test(foldVi(text));
  const pages = workSetIn(text).map((p) => p.page);
  const open = ctx.db
    .prepare("SELECT * FROM f_answer_keys_files WHERE by = ? AND thread_id = ? AND state = 'collecting' AND last_at >= ? ORDER BY last_at DESC LIMIT 1")
    .get(e.senderId, e.threadId, new Date(e.at.getTime() - 2 * GATHER_MS).toISOString()) as FileRow | undefined;
  if (media.length === 0 ? open === undefined || pages.length === 0 : text !== "" && !named) return;
  if (!open) {
    const bookAsked = ctx.pack.books.of(g.classId) === undefined && ctx.db.prepare("SELECT 1 FROM f_answer_keys_book_asks WHERE class_id = ? AND asked_at IS NOT NULL").get(g.classId) !== undefined;
    if (!named && !bookAsked && askedPages(ctx, g.classId, { open: true }).length === 0) return;
    takeMessage();
    return insert(ctx, { by: e.senderId, threadId: e.threadId, classId: g.classId, asked: named, pages, media: [{ msgId: e.msgId, attachments: media }], at: e.at });
  }
  takeMessage();
  const plus = (json: string, more: unknown[]): string => JSON.stringify([...(JSON.parse(json) as unknown[]), ...more]);
  ctx.db
    .prepare("UPDATE f_answer_keys_files SET msg_ids_json = ?, attachments_json = ?, pages_json = ?, asked = MAX(asked, ?), last_at = ? WHERE id = ?")
    .run(plus(open.msg_ids_json, media.length > 0 ? [e.msgId] : []), plus(open.attachments_json, media), plus(open.pages_json, pages), named ? 1 : 0, e.at.toISOString(), open.id);
}

// --- reading it --------------------------------------------------------------------------------------------------------------

function say(ctx: Ctx, f: FileRow, b: Bi, what: string): void {
  const group = ctx.directory.group(f.thread_id) !== null;
  ctx.send({ threadId: f.thread_id, threadKind: group ? "group" : "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:file:${what}:${f.id}`, priority: 1 });
}

/** Makes the sheets of the file: each photo one, a PDF one per page, a PDF that is too long none. The file waits while the class's book is not known. */
async function open(ctx: Ctx, f: FileRow): Promise<void> {
  const ids = JSON.parse(f.msg_ids_json) as string[];
  const used = ctx.db.prepare("SELECT 1 FROM f_answer_keys_photos WHERE msg_id = ? AND used_at IS NOT NULL");
  // "Đáp án trang 24" right after the photo read it already.
  if (f.class_id !== null && ids.some((id) => used.get(id) !== undefined)) return setState(ctx, f.id, "dropped");
  const bookId = f.book_id ?? (f.class_id === null ? undefined : ctx.pack.books.of(f.class_id));
  if (bookId === undefined) {
    if (f.class_id !== null) onMissing(ctx, { classId: f.class_id });
    if (ctx.clock.now().getTime() - Date.parse(f.last_at) > WAIT_FOR_BOOK_MS) setState(ctx, f.id, "dropped");
    return;
  }
  if (!mayKeyBook(ctx, f.by, bookId)) return setState(ctx, f.id, "dropped");
  const now = ctx.clock.now().toISOString();
  for (const id of ids) ctx.db.prepare("UPDATE f_answer_keys_photos SET used_at = ? WHERE msg_id = ? AND used_at IS NULL").run(now, id);
  const put = ctx.db.prepare("INSERT OR IGNORE INTO f_answer_keys_sheets (file_id, idx, path, state) VALUES (?, ?, ?, ?)");
  const most = settingsOf(ctx).maxFilePages;
  let idx = 0;
  for (const att of JSON.parse(f.attachments_json) as AttachmentRef[]) {
    let file;
    try {
      file = await ctx.media.get(att);
    } catch (err) {
      if (!(err instanceof MediaError)) throw err;
      put.run(f.id, idx++, null, "unread");
      continue;
    }
    const made = await pagesOf([{ path: file.path, mime: file.mime }], { outDir: join(dirname(file.path), "key-pages", f.id), maxPdfPages: most, bookFrom: most });
    for (const r of made) {
      if (isPage(r)) put.run(f.id, idx++, r.path, "new");
      else if (r.error.code === "book" || r.error.code === "pdf-too-long") ctx.db.prepare("UPDATE f_answer_keys_files SET too_long = ? WHERE id = ?").run(r.error.pages ?? 0, f.id);
      else put.run(f.id, idx++, null, "unread");
    }
  }
  ctx.db.prepare("UPDATE f_answer_keys_files SET book_id = ?, state = 'reading' WHERE id = ?").run(bookId, f.id);
}

/** Reads the next sheets; false when the month's AI budget stopped it (it goes on when there is room again). */
async function read(ctx: Ctx, f: FileRow): Promise<boolean> {
  const set = ctx.db.prepare("UPDATE f_answer_keys_sheets SET state = ?, attempts = ?, result_json = ? WHERE file_id = ? AND idx = ?");
  for (const s of sheetsOf(ctx, f.id)
    .filter((x) => x.state === "new")
    .slice(0, SHEETS_PER_TICK)) {
    try {
      const got = await readSheet(ctx, s.path ?? "");
      const good = got.unreadable !== true && sectionsOf(got).length > 0;
      set.run(good ? "read" : "unread", s.attempts, good ? JSON.stringify(got) : null, f.id, s.idx);
    } catch (err) {
      if (isBudgetError(err)) {
        const b = {
          vi: "Tháng này hết phần chi phí AI để đọc ảnh nên {{me}} chưa đọc xong đáp án ạ. Có lại thì {{me}} đọc tiếp.",
          en: "This month's AI budget for reading photos is used up, so I have not finished reading the key. I go on when there is room again.",
        };
        say(ctx, f, b, "budget");
        return false;
      }
      ctx.log.warn({ file: f.id, sheet: s.idx, err: msgOf(err) }, "a sheet of answers was not read");
      set.run(s.attempts + 1 >= MAX_TRIES ? "unread" : "new", s.attempts + 1, null, f.id, s.idx);
    }
  }
  return true;
}

// --- where each answer belongs ------------------------------------------------------------------------------------------------

/** `known`: pages that have a key already, which stays; `lost`: sheets (from 1) with nothing readable or whose page cannot be told. */
type Placed = { pages: { page: number; unit?: string; items: KeyItem[] }[]; known: number[]; lost: number[]; unread: string[] };

/**
 * The answers of the file by workbook page. A sheet that starts with no page number goes on with the page before it, unless it
 * repeats an item of that page; a lone photo with none is the page its sender named, or the only one they were asked for.
 */
function placeAnswers(ctx: Ctx, f: FileRow): Placed {
  const sheets = sheetsOf(ctx, f.id);
  const named = [...new Set(JSON.parse(f.pages_json) as number[])];
  const asked = f.class_id === null ? [] : askedPages(ctx, f.class_id);
  const lone = sheets.length !== 1 ? undefined : named.length > 0 ? (named.length === 1 ? named[0] : undefined) : asked.length === 1 ? asked[0] : undefined;
  const byPage = new Map<number, { unit?: string; items: Map<string, KeyItem> }>();
  const lost = new Set<number>();
  const unread: string[] = [];
  let before: number | undefined;
  for (const s of sheets) {
    if (s.result_json === null) {
      lost.add(s.idx + 1);
      before = undefined;
      continue;
    }
    for (const [i, sec] of sectionsOf(JSON.parse(s.result_json) as KeyPage).entries()) {
      const page = sec.page ?? (i === 0 ? (before ?? lone) : undefined);
      const have = page === undefined ? undefined : byPage.get(page);
      if (page === undefined || (sec.page === undefined && have !== undefined && sec.items.some((it) => have.items.has(labelKey(it))))) {
        lost.add(s.idx + 1);
        continue;
      }
      const into = have ?? { items: new Map<string, KeyItem>() };
      for (const it of sec.items) if (!into.items.has(labelKey(it))) into.items.set(labelKey(it), it);
      if (sec.unit !== undefined) into.unit = sec.unit;
      byPage.set(page, into);
      unread.push(...sec.unread.map((u) => `trang ${page} bài ${u.replace("/", " câu ")}`));
      before = page;
    }
  }
  const all = [...byPage].sort(([a], [b]) => a - b).filter(([, p]) => p.items.size > 0);
  const has = (page: number): boolean => ctx.pack.keys.forPage(f.book_id ?? "", page) !== undefined;
  return {
    pages: all.filter(([page]) => !has(page)).map(([page, p]) => ({ page, ...(p.unit !== undefined ? { unit: p.unit } : {}), items: [...p.items.values()] })),
    known: all.map(([page]) => page).filter(has),
    lost: [...lost],
    unread,
  };
}

/** "24, 25, 30" or, for many, "4–60". */
const span = (xs: readonly number[]): string => (xs.length <= 12 ? xs.join(", ") : `${xs[0]}–${xs.at(-1)}`);

/** What the sender approves: a short key is shown whole, a book by its count, its pages and one example. */
function summary(bookId: string, p: Placed, tooLong: number, group: string | undefined): Bi {
  const vi: string[] = [];
  const en: string[] = [];
  const first = p.pages[0];
  if (p.pages.length <= 2) {
    for (const x of p.pages) {
      const l = keyList({ bookId, ...x });
      vi.push(l.vi);
      en.push(l.en);
    }
  } else if (first) {
    const pages = span(p.pages.map((x) => x.page));
    const count = p.pages.reduce((n, x) => n + x.items.length, 0);
    const units = [...new Set(p.pages.flatMap((x) => (x.unit !== undefined ? [x.unit] : [])))];
    const unit = (to: string): string => (units.length === 0 ? "" : `, Unit ${units.length <= 3 ? units.join(", ") : `${units[0]} ${to} ${units.at(-1)}`}`);
    const some = first.items.slice(0, 3).map((i) => `${i.item}. ${i.answers.join(" / ")}`).join("; ");
    const ex = first.items[0]?.exercise ?? "";
    vi.push(`{{Me}} đọc xong đáp án sách ${bookId} rồi ạ: ${p.pages.length} trang (${pages})${unit("đến")}, ${count} câu.`, `Ví dụ trang ${first.page} bài ${ex}: ${some}.`);
    en.push(`I have read the key of ${bookId}: ${p.pages.length} pages (${pages})${unit("to")}, ${count} items.`, `For example page ${first.page} exercise ${ex}: ${some}.`);
  }
  if (p.known.length > 0) {
    vi.push(`Trang ${span(p.known)} có đáp án từ trước, {{me}} giữ nguyên bản cũ.`);
    en.push(`Page ${span(p.known)} already has a key, which I keep.`);
  }
  if (p.lost.length > 0) {
    vi.push(`Tờ số ${span(p.lost)} {{me}} không đọc được hoặc không thấy ghi trang mấy, {{you}} gửi lại sau giúp {{me}} nhé.`);
    en.push(`On sheet ${span(p.lost)} I could not read the answers or the page number; please send them again later.`);
  }
  if (p.unread.length > 0) {
    const list = p.unread.slice(0, 10).join("; ");
    const more = p.unread.length - 10;
    vi.push(`Câu chưa đọc rõ: ${list}${more > 0 ? ` và ${more} câu nữa` : ""}.`);
    en.push(`Items I could not read: ${list}${more > 0 ? ` and ${more} more` : ""}.`);
  }
  if (tooLong > 0) {
    vi.push(`Có tệp dài ${tooLong} trang {{me}} không đọc hết: cả quyển đáp án thì {{you}} gửi cho Trí giúp {{me}} nhé.`);
    en.push(`One file has ${tooLong} pages, which I did not read through: a whole answer book goes to Trí.`);
  }
  const yes = yesWord(group);
  vi.push(`{{You}} trả lời “${yes.vi}” thì {{me}} lưu. Lưu rồi vẫn sửa được từng câu, ví dụ “trang ${first?.page ?? 24} bài 1 câu 2 là has gone”.`);
  en.push(`Reply “${yes.en}” and I will store it. Single items can still be changed then, e.g. “page ${first?.page ?? 24} exercise 1 item 2 is has gone”.`);
  return { vi: vi.join("\n"), en: en.join("\n") };
}

async function removeSheets(ctx: Ctx, f: FileRow): Promise<void> {
  for (const s of sheetsOf(ctx, f.id)) if (s.path !== null) await rm(s.path, { force: true }).catch((err: unknown) => ctx.log.warn({ err: msgOf(err) }, "key sheet not deleted"));
}

/** Nothing to store: what the sender is told (nothing when the photo was no key and nobody said it was). */
function nothing(ctx: Ctx, f: FileRow, p: Placed): void {
  const read = sheetsOf(ctx, f.id).some((s) => s.state === "read");
  if (f.too_long > 0) {
    const most = settingsOf(ctx).maxFilePages;
    say(ctx, f, {
      vi: `Tệp này có ${f.too_long} trang, dài quá nên {{me}} không đọc ạ. {{Me}} đọc được tệp đáp án tới ${most} trang; sách hay cả quyển đáp án thì {{you}} gửi cho Trí, Trí chuẩn bị xong là {{me}} có.`,
      en: `This file has ${f.too_long} pages, too many for me to read. I read files of answers up to ${most} pages; a book or a whole answer book goes to Trí, and I have it once it is prepared.`,
    }, "too-long");
  } else if (p.known.length > 0) say(ctx, f, { vi: `Đáp án trang ${span(p.known)} {{me}} có rồi ạ, {{me}} giữ bản đã lưu.`, en: `I already have the key of page ${span(p.known)} and keep it.` }, "known");
  else if (read) {
    say(ctx, f, { vi: "{{Me}} đọc được đáp án nhưng không thấy ghi trang mấy ạ. {{You}} gửi lại ảnh kèm câu “đáp án trang …” giúp {{me}} nhé.", en: "I can read the answers but see no page number. Please send the photo again with “answer key page …”." }, "page");
  } else if (f.asked === 1) {
    say(ctx, f, { vi: "{{Me}} không đọc được đáp án vừa gửi ạ. {{You}} chụp lại thẳng và rõ cả trang giúp {{me}} nhé.", en: "I could not read the answers just sent. Please take a straight, clear photo of the whole page." }, "unreadable");
  }
}

/** Everything is read: put to the sender once. */
async function propose(ctx: Ctx, f: FileRow): Promise<void> {
  const p = placeAnswers(ctx, f);
  await removeSheets(ctx, f);
  if (p.pages.length === 0) {
    setState(ctx, f.id, "dropped");
    return nothing(ctx, f, p);
  }
  const group = staffGroup(ctx, f.thread_id);
  setState(ctx, f.id, "asked");
  const out = await ctx.pack.run({
    action: FILE_ACTION,
    args: { fileId: f.id, by: f.by, ...(group !== undefined ? { group } : {}), summary: summary(f.book_id ?? "", p, f.too_long, group) },
    requester: { kind: "person", zaloId: f.by, threadId: f.thread_id },
    reason: "answer key file read",
  });
  if (out.status === "awaiting_confirmation") return;
  if (out.messageVi !== undefined) say(ctx, f, { vi: out.messageVi, en: out.messageEn ?? out.messageVi }, "answer");
  else ctx.log.error({ file: f.id, status: out.status }, "the key file could not be put to its sender");
}

/** The sender said yes: every page without a key gets this one. Returns the pages stored. */
export function saveFile(ctx: Ctx, fileId: string, by: string): number[] {
  const f = rowOf(ctx, fileId);
  if (f?.state !== "asked" || f.book_id === null) return [];
  const stored: number[] = [];
  for (const p of placeAnswers(ctx, f).pages) {
    setUnit(ctx, f.book_id, p.page, p.unit);
    ctx.pack.keys.approve(ctx.pack.keys.draft({ bookId: f.book_id, page: p.page, items: p.items, by: f.by }).id, by);
    stored.push(p.page);
  }
  setState(ctx, f.id, "saved");
  return stored;
}

const TICK = "answer-keys:files";

/** Every minute, one tick at a time: photos gathered, sheets read a few at a time, a finished file put to its sender. */
export async function filesTick(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off" || ctx.pack.busy.has(TICK)) return;
  ctx.pack.busy.add(TICK);
  try {
    sweepPhotos(ctx);
    const now = ctx.clock.now().getTime();
    for (const f of ctx.db.prepare("SELECT * FROM f_answer_keys_files WHERE state IN ('collecting', 'reading') ORDER BY created_at, rowid").all() as FileRow[]) {
      try {
        if (f.state === "collecting") {
          if (now - Date.parse(f.last_at) < GATHER_MS) continue;
          await open(ctx, f);
        }
        const cur = rowOf(ctx, f.id);
        if (cur?.state !== "reading" || !(await read(ctx, cur))) continue;
        if (!sheetsOf(ctx, f.id).some((s) => s.state === "new")) await propose(ctx, cur);
      } catch (err) {
        ctx.log.error({ file: f.id, err: msgOf(err) }, "an answer key file was not read");
        setState(ctx, f.id, "dropped");
        say(ctx, f, { vi: "{{Me}} chưa đọc được đáp án vừa gửi ạ. {{You}} gửi lại giúp {{me}} nhé.", en: "I could not read the key just sent. Please send it again." }, "failed");
      }
    }
  } finally {
    ctx.pack.busy.delete(TICK);
  }
}

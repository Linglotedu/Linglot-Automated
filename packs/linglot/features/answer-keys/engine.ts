import { isPage, pagesOf } from "../../src/media/pages.js";
import { z } from "zod";
import { compactVi, MediaError, type ActionResult, type AttachmentRef, type Bi, type FeatureCtx, type IncomingEvent, type Mode } from "@linglot/core";
import { normalClassId } from "../../src/class-id.js";
import { notDone } from "../../src/coping.js";
import { isPossibleClass, levelOf, LEVELS } from "../../src/domain/classes.js";
import { distinctExercises, normalizeLabel, type AnswerKey, type KeyItem } from "../../src/domain/scoring.js";
import type { LinglotServices } from "../../src/services.js";
import { bookName } from "./parse.js";
import type { AnswerKeysSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "answer-keys";
export const EXTRACT_PROMPT = "key-extract";

/** How long a draft key waits for its "ok" and may be edited, and how long "bài 3 câu 2 …" with no page names the last key (24 hours, the approval's life). */
export const RECENT_MS = 24 * 3_600_000;

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
export const settingsOf = (ctx: Ctx): AnswerKeysSettings => ctx.settings.get<AnswerKeysSettings>();
export const isBudgetError = (err: unknown): boolean => err instanceof Error && err.name === "AiBudgetError";
export const isPhotoOrFile = (a: AttachmentRef): boolean => a.kind === "photo" || a.kind === "file";
/** One item of a key, for matching. */
export const labelKey = (x: { exercise: string; item: string }): string => `${normalizeLabel(x.exercise)}\u0000${normalizeLabel(x.item)}`;
export const withTrial = (b: Bi): Bi => ({ vi: `(Chế độ thử) ${b.vi}`, en: `(Trial mode) ${b.en}` });

/** The roles that add and fix keys: the class's teachers (both read its teacher group), the chuyên môn and the management. */
const KEY_ROLES = new Set(["admin", "bql", "chuyen_mon", "gv", "ta"]);
export const mayAddKeys = (ctx: Ctx, zaloId: string): boolean => ctx.directory.rolesOf(zaloId).some((r) => KEY_ROLES.has(r.role));

// --- what the vision tier reads ---------------------------------------------------------------------------------------------

const zExercises = z
  .array(
    z.object({
      exercise: z.string().min(1).max(40),
      items: z.array(z.object({ item: z.string().min(1).max(20), answers: z.array(z.string().max(200)).max(10), open: z.boolean().optional() })).max(80),
    }),
  )
  .max(40)
  .default([]);
const zPageNo = z.number().int().min(1).max(2000).nullable().optional();
const zUnit = z.string().max(20).nullable().optional();

/**
 * The teacher's answer page as the vision tier reads it (`key-extract.v1.md`): the workbook page and unit printed on it, and per
 * exercise the items with their accepted answers (`open`: only samples); `more`: further workbook pages on the same sheet. An
 * answer it cannot read is left out (the item then has none).
 */
const keyPageSchema = z.object({
  unreadable: z.boolean().optional(),
  page: zPageNo,
  unit: zUnit,
  exercises: zExercises,
  more: z.array(z.object({ page: zPageNo, unit: zUnit, exercises: zExercises })).max(12).optional(),
});
export type KeyPage = z.infer<typeof keyPageSchema>;

/** The answers of one workbook page on a sheet. */
type KeySection = { page?: number; unit?: string; items: KeyItem[]; unread: string[] };

/** The workbook pages a sheet gives answers for, in the order printed. */
export const sectionsOf = (p: KeyPage): KeySection[] =>
  [p, ...(p.more ?? [])]
    .map((s): KeySection => ({ ...(s.page != null ? { page: s.page } : {}), ...(s.unit != null && s.unit.trim() !== "" ? { unit: s.unit.trim() } : {}), ...itemsOfPage(s) }))
    .filter((s) => s.items.length > 0 || s.unread.length > 0);

/** The items of a read page: labels trimmed, an item twice kept once, an item with no readable answer named in `unread`. */
export function itemsOfPage(p: Pick<KeyPage, "exercises">): { items: KeyItem[]; unread: string[] } {
  const items: KeyItem[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  for (const ex of distinctExercises(p.exercises)) {
    for (const it of ex.items) {
      const exercise = normalizeLabel(ex.exercise);
      const item = normalizeLabel(it.item);
      if (exercise === "" || item === "") continue;
      const label = `${exercise}\u0000${item}`;
      if (seen.has(label)) continue;
      seen.add(label);
      const answers = [...new Set(it.answers.map((a) => a.normalize("NFC").trim()).filter((a) => a !== ""))];
      if (answers.length === 0) unread.push(`${exercise}/${item}`);
      else items.push({ exercise, item, answers, ...(it.open === true ? { open: true } : {}) });
    }
  }
  return { items, unread };
}

// --- photos and files the staff sent, for "đáp án trang 24" right after a photo --------------------------------------------------------

/** Keeps the photos and files a person who may add keys sends (any thread they write in): `key.add` reads the latest one. */
export function onMessage(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off" || e.kind !== "message" || e.fromSelf === true) return;
  const photos = e.attachments.filter(isPhotoOrFile);
  if (photos.length === 0 || !mayAddKeys(ctx, e.senderId)) return;
  ctx.db
    .prepare("INSERT OR IGNORE INTO f_answer_keys_photos (msg_id, thread_id, sender_id, attachments_json, at) VALUES (?, ?, ?, ?, ?)")
    .run(e.msgId, e.threadId, e.senderId, JSON.stringify(photos), e.at.toISOString());
}

export type Photo = { msgId: string; attachments: AttachmentRef[] };

/** Photos are kept two days. */
export function sweepPhotos(ctx: Ctx): void {
  ctx.db.prepare("DELETE FROM f_answer_keys_photos WHERE at < ?").run(new Date(ctx.clock.now().getTime() - 2 * 86_400_000).toISOString());
}

/** What the person sent in this thread in the last `photoMinutes` that no key was made from yet, newest first. */
export function latestPhotos(ctx: Ctx, by: string, threadId: string): Photo[] {
  const since = new Date(ctx.clock.now().getTime() - settingsOf(ctx).photoMinutes * 60_000).toISOString();
  const rows = ctx.db
    .prepare("SELECT msg_id, attachments_json FROM f_answer_keys_photos WHERE sender_id = ? AND thread_id = ? AND at >= ? AND used_at IS NULL ORDER BY at DESC, rowid DESC")
    .all(by, threadId, since) as { msg_id: string; attachments_json: string }[];
  return rows.map((r) => ({ msgId: r.msg_id, attachments: JSON.parse(r.attachments_json) as AttachmentRef[] }));
}

export function markPhotoUsed(ctx: Ctx, msgId: string): void {
  ctx.db.prepare("UPDATE f_answer_keys_photos SET used_at = ? WHERE msg_id = ? AND used_at IS NULL").run(ctx.clock.now().toISOString(), msgId);
}

type PhotoRead =
  | { ok: true; page: number | undefined; unit?: string; items: KeyItem[]; unread: string[]; hash: string }
  | { ok: false; reason: "download" | "not-image" | "budget" | "ai" | "unreadable" };

/** One vision call on a sheet of answers. Throws what the AI client throws. */
export const readSheet = (ctx: Ctx, path: string, hint = ""): Promise<KeyPage> =>
  ctx.ai.extract(
    keyPageSchema,
    { images: [path], system: `Trang đáp án trong sách giáo viên / a page of the teacher's book with the answers.${hint}` },
    { tier: "vision", feature: FEATURE_ID, prompt: EXTRACT_PROMPT },
  );

/** Reads the photo of one page of answers with the vision tier. `typedPage`: the workbook page the person named. */
export async function readPhoto(ctx: Ctx, photo: AttachmentRef, typedPage: number | undefined): Promise<PhotoRead> {
  let file;
  try {
    file = await ctx.media.get(photo);
  } catch (err) {
    if (err instanceof MediaError) return { ok: false, reason: "download" };
    throw err;
  }
  // A PDF or Word file of answers is read as its first page here; a longer one goes through the files job.
  const path = file.mime.startsWith("image/") ? file.path : (await pagesOf([file], { maxPdfPages: 1 })).find(isPage)?.path;
  if (path === undefined) return { ok: false, reason: "not-image" };
  let read: KeyPage;
  try {
    read = await readSheet(ctx, path, typedPage === undefined ? "" : ` The teacher says this is page ${typedPage}.`);
  } catch (err) {
    ctx.log.warn({ err: msgOf(err) }, "answer key photo not read by the vision tier");
    return { ok: false, reason: isBudgetError(err) ? "budget" : "ai" };
  }
  const all = sectionsOf(read);
  const s = all.find((x) => typedPage !== undefined && x.page === typedPage) ?? all[0];
  if (read.unreadable === true || s === undefined || s.items.length === 0) return { ok: false, reason: "unreadable" };
  return { ok: true, page: s.page, ...(s.unit !== undefined ? { unit: s.unit } : {}), items: s.items, unread: s.unread, hash: file.sha256 };
}

// --- units -------------------------------------------------------------------------------------------------------------------

/** The unit of a book page, when a key named it. */
export const unitOf = (ctx: Ctx, bookId: string, page: number): string | undefined =>
  (ctx.db.prepare("SELECT unit FROM f_answer_keys_units WHERE book_id = ? AND page = ?").get(bookId, page) as { unit: string } | undefined)?.unit;

export function setUnit(ctx: Ctx, bookId: string, page: number, unit: string | undefined): void {
  if (unit === undefined) return;
  ctx.db.prepare("INSERT INTO f_answer_keys_units (book_id, page, unit) VALUES (?, ?, ?) ON CONFLICT (book_id, page) DO UPDATE SET unit = excluded.unit").run(bookId, page, unit);
}

// --- books --------------------------------------------------------------------------------------------------------------------

/** The active classes a person works for (GV, TA or chuyên môn of the class, or a role granted for it). */
export function classesOf(ctx: Ctx, by: string): string[] {
  const granted = new Set(ctx.directory.rolesOf(by).filter((r) => r.classId !== undefined && r.role !== "hs" && r.role !== "ph").map((r) => r.classId as string));
  return ctx.pack.classes
    .list({ status: "active" })
    .filter((c) => c.gvId === by || c.ta === by || c.chuyenMonId === by || granted.has(c.id))
    .map((c) => c.id);
}

/** Roles whose unscoped grant covers every book; a GV is always bound to the books of their own classes. */
const GLOBAL_KEY_ROLES = new Set(["admin", "bql", "chuyen_mon"]);

/**
 * True when the person may add or change the key of `bookId`. Keys are shared by book, so a change reaches every class
 * on it: the management and an unscoped chuyên môn may change any book; anyone else (a GV, a chuyên môn of a level or
 * class) only the book of an active class they teach or oversee (its GV, assistant or chuyên môn, or a key role granted for
 * the class or its level).
 */
export function mayKeyBook(ctx: Ctx, by: string, bookId: string): boolean {
  const roles = ctx.directory.rolesOf(by).filter((r) => KEY_ROLES.has(r.role));
  if (roles.some((r) => r.classId === undefined && GLOBAL_KEY_ROLES.has(r.role))) return true;
  if (roles.length === 0) return false;
  const scopes = new Set(roles.map((r) => r.classId).filter((c): c is string => c !== undefined));
  return ctx.pack.classes
    .list({ status: "active" })
    .some((c) => (c.gvId === by || c.ta === by || c.chuyenMonId === by || scopes.has(c.id) || scopes.has(levelOf(c.id) ?? "")) && ctx.pack.books.of(c.id) === bookId);
}

/** The answer when the book is not one of the person's classes'. A class of theirs with no book on record may well use it: that is asked. */
export function notYourBook(ctx: Ctx, by: string, bookId: string): ActionResult {
  const open = classesOf(ctx, by).filter((c) => ctx.pack.books.of(c) === undefined);
  return open.length > 0
    ? notDone({ vi: `Lớp ${open.join(", ")} dùng sách ${bookId} ạ?`, en: `Does ${open.join(", ")} use book ${bookId}?` }, { why: "chưa ai nói lớp này dùng sách nào", need: "lớp dùng sách nào (key.book)", facts: { book: bookId, classes: open } })
    : notDone(
        { vi: `Sách ${bookId} không phải sách của lớp {{you}} dạy, đáp án sách này do giáo viên các lớp dùng nó, chuyên môn hoặc ban quản lý thêm ạ.`, en: `Book ${bookId} is not used in a class you teach; its key is added by the teachers of the classes on it, the chuyên môn or the management.` },
        { why: "không phải sách của lớp người này", keep: false },
      );
}

type BookPick = { ok: true; bookId: string } | { ok: false; why: "unknown"; named: string; known: string[] } | { ok: false; why: "which"; options: string[] } | { ok: false; why: "class"; classId: string };

/**
 * The book a command means. A named book is matched (accents, case and spaces ignored) to a book the centre already uses
 * (the setting `answer-keys.books`, the books GVs named for their classes, the books with a key); a class or level code
 * ("B2.2", "B2") stands for that class's book. Never a new book from a typo: an unknown name beside known books is asked about;
 * the very first book of a centre is taken as named. Without a name: the book of the person's classes, when they share one.
 */
export function pickBook(ctx: Ctx, named: string | undefined, by: string): BookPick {
  const known = [...new Set([...ctx.pack.books.known(), ...ctx.pack.keys.bookIds()])].sort();
  if (named !== undefined && named.trim() !== "") {
    const want = compactVi(named);
    const hit = known.find((b) => compactVi(b) === want);
    if (hit) return { ok: true, bookId: hit };
    const byCode = ctx.pack.books.of(named.trim().replace(/^(?:lớp|lop|class)\s+/iu, "").toUpperCase().replace(/\s+/gu, ""));
    if (byCode) return { ok: true, bookId: byCode };
    const code = normalClassId(named);
    if (isPossibleClass(code) || (LEVELS as readonly string[]).includes(code)) return { ok: false, why: "class", classId: code };
    if (known.length === 0) return { ok: true, bookId: named.trim() };
    return { ok: false, why: "unknown", named: named.trim(), known };
  }
  const mine = [...new Set(classesOf(ctx, by).map((c) => ctx.pack.books.of(c)).filter((b): b is string => b !== undefined))].sort();
  if (mine.length === 1) return { ok: true, bookId: mine[0] as string };
  return { ok: false, why: "which", options: mine.length > 0 ? mine : known };
}

/** `pickBook` for a book as typed in a command ("B2 nhé"). */
export const pickSaid = (ctx: Ctx, book: string | undefined, by: string): BookPick => pickBook(ctx, book === undefined ? undefined : bookName(book), by);

/** What to say about a book that could not be picked. */
export function bookProblem(p: Exclude<BookPick, { ok: true }>): ActionResult {
  if (p.why === "class") return notDone({ vi: `Lớp ${p.classId} dùng sách nào ạ?`, en: `Which book does ${p.classId} use?` }, { why: "chưa ai nói lớp này dùng sách nào", need: "tên sách của lớp (key.book)", facts: { classId: p.classId } });
  if (p.why === "unknown") {
    return notDone(
      { vi: `Sách “${p.named}” {{me}} chưa gặp, các lớp đang dùng ${p.known.join(", ")}. Đây là sách mới của lớp nào ạ?`, en: `I have not seen the book “${p.named}”; the classes use ${p.known.join(", ")}. Which class has it as a new book?` },
      { why: "chưa lớp nào dùng sách này", need: "tên sách đúng, hoặc lớp nào dùng sách mới này (key.book)", facts: { known: p.known } },
    );
  }
  const list = p.options.join(", ");
  return notDone({ vi: list === "" ? "Sách nào ạ?" : `Sách nào ạ: ${list}?`, en: list === "" ? "Which book?" : `Which book: ${list}?` }, { why: "chưa rõ sách nào", need: "tên sách", facts: { candidates: p.options } });
}

// --- how a key is shown -------------------------------------------------------------------------------------------------------

/** An item as shown to people (a stored item, or one carried in an approval's arguments). */
export type ShownItem = { exercise: string; item: string; answers: readonly string[]; excluded?: boolean | undefined; open?: boolean | undefined };

/** The key as a numbered list per exercise, with the page and the book. */
export function keyList(k: { bookId: string; page: number; items: readonly ShownItem[]; unit?: string | undefined }): Bi {
  const unit = k.unit === undefined ? "" : ` (Unit ${k.unit})`;
  const vi: string[] = [`Đáp án trang ${k.page}${unit}, sách ${k.bookId}:`];
  const en: string[] = [`Answer key, page ${k.page}${unit}, book ${k.bookId}:`];
  let exercise: string | undefined;
  for (const i of k.items) {
    if (i.exercise !== exercise) {
      exercise = i.exercise;
      vi.push(`Bài ${i.exercise}`);
      en.push(`Exercise ${i.exercise}`);
    }
    const answers = i.answers.join(" / ");
    vi.push(`${i.item}. ${answers}${i.excluded === true ? " (không tính điểm)" : i.open === true ? " (câu mở, đáp án mẫu)" : ""}`);
    en.push(`${i.item}. ${answers}${i.excluded === true ? " (not scored)" : i.open === true ? " (open question, sample answer)" : ""}`);
  }
  return { vi: vi.join("\n"), en: en.join("\n") };
}

/** A stored key as shown to people, with the unit of its page. */
export const storedKeyList = (ctx: Ctx, k: AnswerKey): Bi => keyList({ ...k, unit: unitOf(ctx, k.bookId, k.page) });

/** The items' count, as people say it. */
export const countOf = (items: readonly ShownItem[]): Bi => ({ vi: `${items.length} câu`, en: `${items.length} item${items.length === 1 ? "" : "s"}` });

// --- drafts waiting for their "ok" --------------------------------------------------------------------------------------------

export type DraftRow = { key_id: string; by: string; thread_id: string; ask_code: string; created_at: string };

export function recordDraft(ctx: Ctx, keyId: string, by: string, threadId: string, askCode: string): void {
  ctx.db
    .prepare("INSERT OR REPLACE INTO f_answer_keys_drafts (key_id, by, thread_id, ask_code, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(keyId, by, threadId, askCode, ctx.clock.now().toISOString());
}

/** The open read-back of a draft key (asked in the last 24 hours), if any. */
export function draftOf(ctx: Ctx, keyId: string): DraftRow | undefined {
  const since = new Date(ctx.clock.now().getTime() - RECENT_MS).toISOString();
  return ctx.db.prepare("SELECT * FROM f_answer_keys_drafts WHERE key_id = ? AND created_at >= ?").get(keyId, since) as DraftRow | undefined;
}

/** The key "bài 3 câu 2 …" with no page means: the one the person dealt with in the last 24 hours. */
export const recentKeyOf = (ctx: Ctx, by: string): AnswerKey | undefined => ctx.pack.keys.recentBy(by, new Date(ctx.clock.now().getTime() - RECENT_MS));

// --- where a key is read back ---------------------------------------------------------------------------------------------------

/** The teacher group or operations group the person wrote in: the read-back goes there, where they are; else undefined (a direct message). */
export function staffGroup(ctx: Ctx, threadId: string): string | undefined {
  if (threadId === ctx.pack.pinned().controlGroupId) return threadId;
  const g = ctx.directory.group(threadId);
  return g?.kind === "teachers" && g.confirmed ? threadId : undefined;
}

/** Only the sender's yes counts, in the group the key was sent in or in their direct message. */
export const approverOf = (a: { by: string; group?: string | undefined }): { zaloIds: string[]; threadIds?: string[] } => ({ zaloIds: [a.by], ...(a.group !== undefined ? { threadIds: [a.group] } : {}) });
/** In a group a bare "ok" may be meant for someone else, so the word there is "duyệt". */
export const yesWord = (group: string | undefined): Bi => (group !== undefined ? { vi: "duyệt", en: "duyệt" } : { vi: "ok", en: "ok" });

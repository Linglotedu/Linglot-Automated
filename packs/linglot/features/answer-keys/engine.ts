import { z } from "zod";
import { biText, compactVi, MediaError, vnParts, type AttachmentRef, type Bi, type FeatureCtx, type IncomingEvent, type Mode } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { levelOf } from "../../src/domain/classes.js";
import { normalizeLabel, type AnswerKey, type KeyItem } from "../../src/domain/scoring.js";
import type { LinglotServices } from "../../src/services.js";
import type { AnswerKeysSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "answer-keys";
export const EXTRACT_PROMPT = "key-extract";

/** How long a draft key waits for its "ok" and may be edited, and how long "bài 3 câu 2 …" with no page names the last key (24 hours, the approval's life). */
export const RECENT_MS = 24 * 3_600_000;

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
export const settingsOf = (ctx: Ctx): AnswerKeysSettings => ctx.settings.get<AnswerKeysSettings>();

/** The roles that add and fix keys (feature design §5.1: the GV; also the chuyên môn and the management). */
const KEY_ROLES = new Set(["admin", "bql", "chuyen_mon", "gv"]);
export const mayAddKeys = (ctx: Ctx, zaloId: string): boolean => ctx.directory.rolesOf(zaloId).some((r) => KEY_ROLES.has(r.role));

// --- what the vision tier reads ---------------------------------------------------------------------------------------------

/**
 * The teacher's answer page as the vision tier reads it (`key-extract.v1.md`): the page number printed on it, and per
 * exercise the items with their accepted answers. An answer it cannot read is left out (the item then has none).
 */
export const keyPageSchema = z.object({
  unreadable: z.boolean().optional(),
  page: z.number().int().min(1).max(2000).nullable().optional(),
  exercises: z
    .array(
      z.object({
        exercise: z.string().min(1).max(20),
        items: z.array(z.object({ item: z.string().min(1).max(20), answers: z.array(z.string().max(200)).max(10) })).max(80),
      }),
    )
    .max(40)
    .default([]),
});
export type KeyPage = z.infer<typeof keyPageSchema>;

/** The items of a read page: labels trimmed, an item twice kept once, an item with no readable answer named in `unread`. */
export function itemsOfPage(p: KeyPage): { items: KeyItem[]; unread: string[] } {
  const items: KeyItem[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  for (const ex of p.exercises) {
    for (const it of ex.items) {
      const exercise = normalizeLabel(ex.exercise);
      const item = normalizeLabel(it.item);
      if (exercise === "" || item === "") continue;
      const label = `${exercise}\u0000${item}`;
      if (seen.has(label)) continue;
      seen.add(label);
      const answers = [...new Set(it.answers.map((a) => a.normalize("NFC").trim()).filter((a) => a !== ""))];
      if (answers.length === 0) unread.push(`${exercise}/${item}`);
      else items.push({ exercise, item, answers });
    }
  }
  return { items, unread };
}

// --- photos the staff sent, for "đáp án trang 24" right after a photo --------------------------------------------------------

/** Keeps the photos a person who may add keys sends (any thread they write in): `key.add` reads the latest one. */
export function onMessage(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off" || e.kind !== "message" || e.fromSelf === true) return;
  const photos = e.attachments.filter((a) => a.kind === "photo");
  if (photos.length === 0 || !mayAddKeys(ctx, e.senderId)) return;
  ctx.db
    .prepare("INSERT OR IGNORE INTO f_answer_keys_photos (msg_id, thread_id, sender_id, attachments_json, at) VALUES (?, ?, ?, ?, ?)")
    .run(e.msgId, e.threadId, e.senderId, JSON.stringify(photos), e.at.toISOString());
}

export type Photo = { msgId: string; attachments: AttachmentRef[] };

/** The person's latest photo in this thread from the last `photoMinutes` that no key was made from yet. */
export function latestPhoto(ctx: Ctx, by: string, threadId: string): Photo | undefined {
  const since = new Date(ctx.clock.now().getTime() - settingsOf(ctx).photoMinutes * 60_000).toISOString();
  const r = ctx.db
    .prepare("SELECT msg_id, attachments_json FROM f_answer_keys_photos WHERE sender_id = ? AND thread_id = ? AND at >= ? AND used_at IS NULL ORDER BY at DESC, rowid DESC LIMIT 1")
    .get(by, threadId, since) as { msg_id: string; attachments_json: string } | undefined;
  return r ? { msgId: r.msg_id, attachments: JSON.parse(r.attachments_json) as AttachmentRef[] } : undefined;
}

export function markPhotoUsed(ctx: Ctx, msgId: string): void {
  ctx.db.prepare("UPDATE f_answer_keys_photos SET used_at = ? WHERE msg_id = ? AND used_at IS NULL").run(ctx.clock.now().toISOString(), msgId);
}

export type PhotoRead =
  | { ok: true; page: number | undefined; items: KeyItem[]; unread: string[]; hash: string }
  | { ok: false; reason: "several" | "download" | "not-image" | "budget" | "ai" | "unreadable" };

/** Reads the teacher's page with the vision tier. One page per key: a message with several photos is asked again. */
export async function readPhoto(ctx: Ctx, photo: Photo, typedPage: number | undefined): Promise<PhotoRead> {
  if (photo.attachments.length !== 1) return { ok: false, reason: "several" };
  let file;
  try {
    file = await ctx.media.get(photo.attachments[0] as AttachmentRef);
  } catch (err) {
    if (err instanceof MediaError) return { ok: false, reason: "download" };
    throw err;
  }
  if (!file.mime.startsWith("image/")) return { ok: false, reason: "not-image" };
  const hint = typedPage === undefined ? "" : ` The teacher says this is page ${typedPage}.`;
  let read: KeyPage;
  try {
    read = await ctx.ai.extract(
      keyPageSchema,
      { images: [file.path], system: `Trang đáp án trong sách giáo viên / a page of the teacher's book with the answers.${hint}` },
      { tier: "vision", feature: FEATURE_ID, prompt: EXTRACT_PROMPT },
    );
  } catch (err) {
    ctx.log.warn({ err: msgOf(err) }, "answer key photo not read by the vision tier");
    return { ok: false, reason: err instanceof Error && err.name === "AiBudgetError" ? "budget" : "ai" };
  }
  const { items, unread } = itemsOfPage(read);
  if (read.unreadable === true || items.length === 0) return { ok: false, reason: "unreadable" };
  return { ok: true, page: read.page ?? undefined, items, unread, hash: file.sha256 };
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
 * class) only the book of an active class they teach or oversee (its GV or chuyên môn, or a key role granted for the
 * class or its level).
 */
export function mayKeyBook(ctx: Ctx, by: string, bookId: string): boolean {
  const roles = ctx.directory.rolesOf(by).filter((r) => KEY_ROLES.has(r.role));
  if (roles.some((r) => r.classId === undefined && GLOBAL_KEY_ROLES.has(r.role))) return true;
  if (roles.length === 0) return false;
  const scopes = new Set(roles.map((r) => r.classId).filter((c): c is string => c !== undefined));
  return ctx.pack.classes
    .list({ status: "active" })
    .some((c) => (c.gvId === by || c.chuyenMonId === by || scopes.has(c.id) || scopes.has(levelOf(c.id) ?? "")) && ctx.pack.books.of(c.id) === bookId);
}

/** The reply when a person names a book that is not one of their classes'. */
export const notYourBook = (bookId: string): Bi => ({
  vi: `Sách ${bookId} không phải sách của lớp {{you}} phụ trách, nên {{me}} chưa lưu gì. Đáp án sách này do giáo viên các lớp dùng sách đó, chuyên môn hoặc ban quản lý thêm và sửa.`,
  en: `Book ${bookId} is not the book of a class you teach, so nothing was stored. Its key is added and changed by the teachers of the classes on it, the chuyên môn or the management.`,
});

export type BookPick = { ok: true; bookId: string } | { ok: false; why: "unknown"; named: string; known: string[] } | { ok: false; why: "which"; options: string[] };

/**
 * The book a command means. A named book is matched (accents, case and spaces ignored) to a book the centre already uses
 * (the setting `answer-keys.books`, the books GVs named for their classes, the books with a key); a class or level code
 * ("B2.2", "B2") stands for that class's book. Never a new book from a typo: an unknown name is refused, and a class's new
 * book is named first ("lớp B2.2 dùng sách …"). Without a name: the book of the person's classes, when they share one.
 */
export function pickBook(ctx: Ctx, named: string | undefined, by: string): BookPick {
  const known = [...new Set([...ctx.pack.books.known(), ...ctx.pack.keys.bookIds()])].sort();
  if (named !== undefined && named.trim() !== "") {
    const want = compactVi(named);
    const hit = known.find((b) => compactVi(b) === want);
    if (hit) return { ok: true, bookId: hit };
    const byCode = ctx.pack.books.of(named.trim().toUpperCase().replace(/\s+/gu, ""));
    if (byCode) return { ok: true, bookId: byCode };
    return { ok: false, why: "unknown", named: named.trim(), known };
  }
  const mine = [...new Set(classesOf(ctx, by).map((c) => ctx.pack.books.of(c)).filter((b): b is string => b !== undefined))].sort();
  if (mine.length === 1) return { ok: true, bookId: mine[0] as string };
  return { ok: false, why: "which", options: mine.length > 0 ? mine : known };
}

/** The reply to a book that could not be picked. */
export function bookProblem(p: Exclude<BookPick, { ok: true }>, example: Bi): Bi {
  const list = (xs: string[]): string => (xs.length > 0 ? xs.join(", ") : "—");
  if (p.why === "unknown") {
    return {
      vi: `{{Me}} chưa biết sách “${p.named}”. Sách đang dùng: ${list(p.known)}. Nếu đây là sách mới của một lớp, {{you}} nhắn “lớp B2.2 dùng sách ${p.named}” trước giúp {{me}} nhé.`,
      en: `I do not know the book “${p.named}”. Books in use: ${list(p.known)}. If a class has a new book, first send “class B2.2 uses book ${p.named}”.`,
    };
  }
  return {
    vi: `Sách nào ạ? ${p.options.length > 0 ? `Sách đang dùng: ${list(p.options)}. ` : ""}{{You}} ghi tên sách giúp {{me}}, ví dụ “${example.vi}”.`,
    en: `Which book? ${p.options.length > 0 ? `Books in use: ${list(p.options)}. ` : ""}Please name it, e.g. “${example.en}”.`,
  };
}

// --- how a key is shown -------------------------------------------------------------------------------------------------------

/** An item as shown to people (a stored item, or one carried in an approval's arguments). */
export type ShownItem = { exercise: string; item: string; answers: readonly string[]; excluded?: boolean | undefined };

/** The key as a numbered list per exercise, with the page and the book. */
export function keyList(k: { bookId: string; page: number; items: readonly ShownItem[] }): Bi {
  const vi: string[] = [`Đáp án trang ${k.page}, sách ${k.bookId}:`];
  const en: string[] = [`Answer key, page ${k.page}, book ${k.bookId}:`];
  let exercise: string | undefined;
  for (const i of k.items) {
    if (i.exercise !== exercise) {
      exercise = i.exercise;
      vi.push(`Bài ${i.exercise}`);
      en.push(`Exercise ${i.exercise}`);
    }
    const answers = i.answers.join(" / ");
    vi.push(`${i.item}. ${answers}${i.excluded === true ? " (không tính điểm)" : ""}`);
    en.push(`${i.item}. ${answers}${i.excluded === true ? " (not scored)" : ""}`);
  }
  return { vi: vi.join("\n"), en: en.join("\n") };
}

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

// --- asking the GV for what is missing ----------------------------------------------------------------------------------------

/** A page with no approved key (or a class with no book): kept until the daily question to the class's GV. */
export function onMissing(ctx: Ctx, e: LinglotEvents["key.missing"]): void {
  if (modeOf(ctx) === "off") return;
  const at = ctx.clock.now().toISOString();
  if (e.bookId === undefined) {
    ctx.db.prepare("INSERT OR IGNORE INTO f_answer_keys_book_asks (class_id, first_at) VALUES (?, ?)").run(e.classId, at);
    return;
  }
  if (e.page === undefined || !Number.isInteger(e.page) || e.page <= 0) return;
  if (ctx.pack.keys.forPage(e.bookId, e.page)) return;
  ctx.db.prepare("INSERT OR IGNORE INTO f_answer_keys_missing (book_id, page, class_id, first_at) VALUES (?, ?, ?, ?)").run(e.bookId, e.page, e.classId, at);
}

type MissingRow = { book_id: string; page: number; class_id: string };

const ymd = (d: Date): string => {
  const p = vnParts(d);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
};

/**
 * Once a day: each GV gets one direct message naming every page still without a key in their classes' books, and every
 * class of theirs whose book nobody named. A page (and a class's book) is asked once, ever; in trial mode the message is a
 * draft and the question stays open, so it is asked for real once the feature runs. A page whose key came meanwhile, or
 * a class whose book is now known, is dropped. Returns how many messages were queued.
 */
export function askMissing(ctx: Ctx): number {
  const mode = modeOf(ctx);
  if (mode === "off") return 0;
  const now = ctx.clock.now();
  ctx.db.prepare("DELETE FROM f_answer_keys_photos WHERE at < ?").run(new Date(now.getTime() - 2 * 86_400_000).toISOString());
  const byGv = new Map<string, { pages: MissingRow[]; classes: string[] }>();
  const slot = (gv: string): { pages: MissingRow[]; classes: string[] } => {
    const s = byGv.get(gv) ?? { pages: [], classes: [] };
    byGv.set(gv, s);
    return s;
  };
  const gvOf = (classId: string): string | undefined => {
    const c = ctx.pack.classes.get(classId);
    return c?.status === "active" ? c.gvId : undefined;
  };
  for (const r of ctx.db.prepare("SELECT book_id, page, class_id FROM f_answer_keys_missing WHERE asked_at IS NULL ORDER BY book_id, page").all() as MissingRow[]) {
    if (ctx.pack.keys.forPage(r.book_id, r.page)) {
      ctx.db.prepare("UPDATE f_answer_keys_missing SET asked_at = ?, asked_to = 'key-came' WHERE book_id = ? AND page = ?").run(now.toISOString(), r.book_id, r.page);
      continue;
    }
    const gv = gvOf(r.class_id);
    if (gv === undefined) {
      ctx.log.warn({ classId: r.class_id }, "a missing answer key has no GV to ask");
      continue;
    }
    slot(gv).pages.push(r);
  }
  for (const r of ctx.db.prepare("SELECT class_id FROM f_answer_keys_book_asks WHERE asked_at IS NULL ORDER BY class_id").all() as { class_id: string }[]) {
    if (ctx.pack.books.of(r.class_id) !== undefined) {
      ctx.db.prepare("UPDATE f_answer_keys_book_asks SET asked_at = ?, asked_to = 'book-known' WHERE class_id = ?").run(now.toISOString(), r.class_id);
      continue;
    }
    const gv = gvOf(r.class_id);
    if (gv !== undefined) slot(gv).classes.push(r.class_id);
  }
  let sent = 0;
  for (const [gv, s] of byGv) {
    const first = s.pages[0];
    const data = {
      pages: s.pages.map((p) => ({ book: p.book_id, page: p.page, cls: p.class_id })),
      books: s.classes,
      example: first ? { vi: `đáp án trang ${first.page} sách ${first.book_id}`, en: `answer key page ${first.page} book ${first.book_id}` } : { vi: "", en: "" },
      bookClass: s.classes[0] ?? "",
    };
    const b = ctx.templates.both("ask", data);
    ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:ask:${gv}:${ymd(now)}`, priority: 2 });
    sent++;
    if (mode === "shadow") continue;
    for (const p of s.pages) ctx.db.prepare("UPDATE f_answer_keys_missing SET asked_at = ?, asked_to = ? WHERE book_id = ? AND page = ?").run(now.toISOString(), gv, p.book_id, p.page);
    for (const c of s.classes) ctx.db.prepare("UPDATE f_answer_keys_book_asks SET asked_at = ?, asked_to = ? WHERE class_id = ?").run(now.toISOString(), gv, c);
  }
  return sent;
}

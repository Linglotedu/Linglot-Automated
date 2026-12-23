import type { IncomingEvent } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { vnDay } from "../../src/domain/calendar.js";
import type { LinglotEvents } from "../../src/domain/events.js";
import type { AnswerKey } from "../../src/domain/scoring.js";
import { namesWorkbook, workbookSetIn, type SetPage } from "../../src/grading/work-set.js";
import { printedKeyOf } from "../../src/grading/printed-key.js";
import { addressOf, tellTeachers } from "../../src/teachers.js";
import { FEATURE_ID, isBudgetError, modeOf, unitOf, type Ctx } from "./engine.js";

/**
 * Asking for keys (BS-1 §8): the moment Workbook pages are set and one has no key, the class's teacher group is asked, once per
 * book page; the same for a class whose book nobody named. The request is a teacher task: `teacher-watch` follows it up until the
 * key is there.
 */

// --- what was set ------------------------------------------------------------------------------------------------------------

/** Notes the pages without a key (or the class without a book); the next minute asks for them together. */
function noteSet(ctx: Ctx, classId: string, set: readonly SetPage[]): void {
  if (set.length === 0 || ctx.pack.classes.get(classId)?.status !== "active") return;
  const bookId = ctx.pack.books.of(classId);
  if (bookId === undefined) return onMissing(ctx, { classId });
  for (const { page } of set) onMissing(ctx, { classId, bookId, page });
}

export function onAssigned(ctx: Ctx, e: LinglotEvents["assignment.created"]): void {
  if (modeOf(ctx) === "off" || e.kind !== "workbook") return;
  const a = ctx.pack.weeks.assignments(e.classId, e.isoWeek).find((x) => x.id === e.id);
  if (a) noteSet(ctx, e.classId, workbookSetIn(a.title));
}

export function onReport(ctx: Ctx, e: LinglotEvents["report.received"]): void {
  if (modeOf(ctx) === "off") return;
  const text = ctx.pack.calendar.reportOf(e.sessionId)?.fields.homework;
  if (typeof text === "string" && namesWorkbook(text)) noteSet(ctx, e.classId, workbookSetIn(text));
}

/** A teacher sets Workbook pages in the class's main group in their own words ("Các em làm Workbook trang 24 nhé"). */
export function onMainMessage(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off" || e.text === undefined || !namesWorkbook(e.text)) return;
  const g = ctx.directory.group(e.threadId);
  if (g?.kind !== "main" || !g.active || g.classId === undefined || !ctx.pack.people.isStaffOf(e.senderId, g.classId)) return;
  noteSet(ctx, g.classId, workbookSetIn(e.text));
}

/** A page with no approved key (or a class with no book): kept until it is asked for. */
export function onMissing(ctx: Ctx, e: LinglotEvents["key.missing"]): void {
  if (modeOf(ctx) === "off") return;
  const at = ctx.clock.now().toISOString();
  if (e.bookId === undefined) {
    ctx.db.prepare("INSERT OR IGNORE INTO f_answer_keys_book_asks (class_id, first_at) VALUES (?, ?)").run(e.classId, at);
    return;
  }
  if (e.page === undefined || !Number.isInteger(e.page) || e.page <= 0) return;
  if (settled(ctx, e.bookId, e.page)) return;
  ctx.db.prepare("INSERT OR IGNORE INTO f_answer_keys_missing (book_id, page, class_id, first_at) VALUES (?, ?, ?, ?)").run(e.bookId, e.page, e.classId, at);
}

type MissingRow = { book_id: string; page: number; class_id: string };

/** Nothing is asked about the page any more: its key is there, or the teachers said there is none. */
const settled = (ctx: Ctx, bookId: string, page: number): boolean => ctx.pack.keys.forPage(bookId, page) !== undefined || ctx.pack.solved.noneSaid(bookId, page);

/** The pages this class's teachers were asked for and that still have no key; `open`: only those they have not answered about. */
export function askedPages(ctx: Ctx, classId: string, o: { open?: boolean } = {}): number[] {
  const rows = ctx.db.prepare("SELECT book_id, page, class_id FROM f_answer_keys_missing WHERE class_id = ? AND asked_at IS NOT NULL ORDER BY page").all(classId) as MissingRow[];
  return rows.filter((r) => (o.open === true ? !settled(ctx, r.book_id, r.page) : ctx.pack.keys.forPage(r.book_id, r.page) === undefined)).map((r) => r.page);
}

// --- asking --------------------------------------------------------------------------------------------------------------------

const TASK = `${FEATURE_ID}:ask:`;

/** The requests whose keys (and book) are all there, or that were answered with "there is none", are done: no more reminders. */
export function closeAsks(ctx: Ctx): void {
  for (const t of ctx.pack.teacherTasks.openTasks()) {
    if (!t.key.startsWith(TASK)) continue;
    const pages = ctx.db.prepare("SELECT book_id, page, class_id FROM f_answer_keys_missing WHERE asked_to = ?").all(t.key) as MissingRow[];
    const books = ctx.db.prepare("SELECT class_id FROM f_answer_keys_book_asks WHERE asked_to = ?").all(t.key) as { class_id: string }[];
    if (pages.every((p) => settled(ctx, p.book_id, p.page)) && books.every((b) => ctx.pack.books.of(b.class_id) !== undefined)) ctx.pack.teacherTasks.done(t.key);
  }
}

/** The page's key: the stored one, else copied now from the kept book that prints it. */
export async function keyOrBook(ctx: Ctx, bookId: string, page: number): Promise<AnswerKey | undefined> {
  const q = ctx.pack.keys.forPage(bookId, page) === undefined ? ctx.pack.library.questionPages(bookId, [page]).find((p) => p.workbook) : undefined;
  if (q !== undefined) await printedKeyOf(ctx, q, FEATURE_ID).catch((err: unknown) => ctx.log.warn({ err: msgOf(err), page }, "the printed answers of a page were not copied"));
  return ctx.pack.keys.forPage(bookId, page);
}

/** A book that was just sent is still being looked through, or the AI did not answer: the teachers are not troubled before this long. */
const WAIT_FOR_BOOK_MS = 30 * 60_000;

/**
 * Before the teachers are asked: the answers of the page are copied from the centre's own book when it prints them. The pages it may
 * still give are kept back for now.
 */
export async function fromBooks(ctx: Ctx): Promise<ReadonlySet<string>> {
  const wait = new Set<string>();
  if (modeOf(ctx) === "off") return wait;
  const { library } = ctx.pack;
  for (const r of ctx.db.prepare("SELECT book_id, page, class_id, first_at FROM f_answer_keys_missing WHERE asked_at IS NULL ORDER BY book_id, page").all() as (MissingRow & { first_at: string })[]) {
    if (settled(ctx, r.book_id, r.page) || library.ready(r.book_id).length === 0) continue;
    const later = (): void => void (ctx.clock.now().getTime() - Date.parse(r.first_at) < WAIT_FOR_BOOK_MS && wait.add(pageKey(r)));
    const q = library.questionPages(r.book_id, [r.page]).find((p) => p.workbook);
    try {
      if (q !== undefined && (await printedKeyOf(ctx, q, FEATURE_ID)) !== undefined) continue;
      if (!library.looked(r.book_id)) later();
    } catch (err) {
      if (isBudgetError(err)) return wait;
      ctx.log.warn({ err: msgOf(err), page: r.page }, "the printed answers of a page were not copied");
      later();
    }
  }
  return wait;
}

const pageKey = (r: MissingRow): string => `${r.book_id}|${r.page}`;

/**
 * Once a minute: one message per class with every page noted and not asked for yet, and the question about its book. A page is
 * asked for once, ever; in trial mode the message is a draft and the question stays open. A page whose key came meanwhile, or a
 * class whose book is known by now, is dropped.
 */
export function askMissing(ctx: Ctx, wait: ReadonlySet<string> = new Set()): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  closeAsks(ctx);
  const at = ctx.clock.now().toISOString();
  const pageAsked = ctx.db.prepare("UPDATE f_answer_keys_missing SET asked_at = ?, asked_to = ? WHERE book_id = ? AND page = ?");
  const bookAsked = ctx.db.prepare("UPDATE f_answer_keys_book_asks SET asked_at = ?, asked_to = ? WHERE class_id = ?");
  const byClass = new Map<string, { pages: MissingRow[]; book: boolean }>();
  const slot = (classId: string): { pages: MissingRow[]; book: boolean } => {
    const s = byClass.get(classId) ?? { pages: [], book: false };
    byClass.set(classId, s);
    return s;
  };
  for (const r of ctx.db.prepare("SELECT book_id, page, class_id FROM f_answer_keys_missing WHERE asked_at IS NULL ORDER BY class_id, book_id, page").all() as MissingRow[]) {
    if (settled(ctx, r.book_id, r.page)) pageAsked.run(at, "key-came", r.book_id, r.page);
    else if (!wait.has(pageKey(r))) slot(r.class_id).pages.push(r);
  }
  for (const r of ctx.db.prepare("SELECT class_id FROM f_answer_keys_book_asks WHERE asked_at IS NULL ORDER BY class_id").all() as { class_id: string }[]) {
    if (ctx.pack.books.of(r.class_id) !== undefined) bookAsked.run(at, "book-known", r.class_id);
    else slot(r.class_id).book = true;
  }
  for (const [classId, s] of byClass) {
    if (ctx.pack.classes.get(classId)?.status !== "active") continue;
    const units = new Set(s.pages.map((p) => unitOf(ctx, p.book_id, p.page)).filter((u) => u !== undefined));
    const pages = s.pages.map((p) => p.page).join(", ");
    const both = (send: string[], name: string[]): string[] => [...(pages === "" ? [] : send), ...(s.book ? name : [])];
    const key = `${TASK}${classId}:${s.book ? "book" : ""}:${s.pages[0]?.book_id ?? ""}:${pages}`;
    const told = tellTeachers(ctx, {
      key,
      classId,
      text: ctx.templates.both("ask", { ...addressOf(ctx, ctx.pack.people.gvOf(classId)), classId, hasPages: pages !== "", pages, hasUnit: units.size === 1, unit: [...units][0] ?? "", askBook: s.book }),
      task: {
        text: {
          vi: both([`gửi đáp án Workbook trang ${pages} lớp ${classId}`], [`nhắn tên sách Workbook lớp ${classId} đang dùng`]).join(" và "),
          en: both([`send the Workbook key of page ${pages} for ${classId}`], [`name the Workbook ${classId} uses`]).join(" and "),
        },
      },
    });
    if (!told.ok) {
      ctx.pack.askOperations({ key: `${FEATURE_ID}:nobody:${classId}:${vnDay(ctx.clock.now())}`, feature: FEATURE_ID, classId, text: told.reason });
      continue;
    }
    if (mode === "shadow" || told.send.dropped) continue;
    for (const p of s.pages) pageAsked.run(at, key, p.book_id, p.page);
    if (s.book) bookAsked.run(at, key, classId);
  }
}

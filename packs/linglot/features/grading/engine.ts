import { readdir, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { biText, foldVi, MEDIA_KEEP_DAYS, MediaError, PERSONA_DEFAULTS, PERSONA_SCOPE, vnParts, type AttachmentRef, type Bi, type FeatureCtx, type Mode, type PersonaSettings } from "@linglot/core";
import type { Assignment } from "../../src/domain/weeks.js";
import type { LinglotEvents } from "../../src/domain/events.js";
import type { GradedPage, Grading } from "../../src/domain/gradings.js";
import { annotate, type AnnotationCopy } from "../../src/grading/annotate.js";
import { formatScore, scoreItems, scoreOf, type AnswerKey, type Box, type ExtractedAnswer, type Graded } from "../../src/domain/scoring.js";
import type { Submission } from "../../src/domain/submissions.js";
import { isPage, pagesOf, samePage, type Page, type PageError } from "../../src/media/pages.js";
import type { LinglotServices } from "../../src/services.js";
import { commentFactsOf, gvTitleOf, writeComment } from "./comment.js";
import type { GradingSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "grading";
export const EXTRACT_PROMPT = "answers-extract";

const DAY_MS = 86_400_000;
/**
 * A submission whose grading fails (the AI did not answer, a file could not be written) is tried again after 2, 4, 8 …
 * minutes; after this many failures (about eight hours) it is given up and logged. A wait for a key or the budget is not a failure.
 */
const MAX_ATTEMPTS = 8;
/** The folder beside the media files (`data/media`) where the pages made for grading go; the `pages` job deletes them with the media. */
const PAGES_DIR = "grading-pages";

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const settingsOf = (ctx: Ctx, classId: string): GradingSettings => ctx.settings.get<GradingSettings>(classId);
const nowIso = (ctx: Ctx): string => ctx.clock.now().toISOString();

// --- what the vision tier reads ---------------------------------------------------------------------------------------------

/**
 * A student's workbook page as the vision tier reads it (`answers-extract.v1.md`): which of the offered book pages it is
 * (null when none), and per exercise the student's answer to each item, how sure the reading is and where it sits.
 */
export const answersPageSchema = z.object({
  unreadable: z.boolean().optional(),
  page: z.number().int().min(1).max(2000).nullable().optional(),
  exercises: z
    .array(
      z.object({
        exercise: z.string().min(1).max(20),
        items: z
          .array(
            z.object({
              item: z.string().min(1).max(20),
              answer: z.string().max(200),
              confidence: z.number().min(0).max(1),
              box: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
            }),
          )
          .max(80),
      }),
    )
    .max(40)
    .default([]),
});
export type AnswersPage = z.infer<typeof answersPageSchema>;

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** A box inside the page (fractions 0–1); undefined when the reading gave none or nonsense. */
function boxOf(b: { x: number; y: number; w: number; h: number } | undefined): Box | undefined {
  if (b === undefined || ![b.x, b.y, b.w, b.h].every(Number.isFinite) || b.w <= 0 || b.h <= 0) return undefined;
  return { x: clamp01(b.x), y: clamp01(b.y), w: clamp01(b.w), h: clamp01(b.h) };
}

/** The answers of a read page, one per item. */
export function answersOf(p: AnswersPage): ExtractedAnswer[] {
  return p.exercises.flatMap((ex) =>
    ex.items.map((it): ExtractedAnswer => {
      const a: ExtractedAnswer = { exercise: ex.exercise.trim(), item: it.item.trim(), answer: it.answer.normalize("NFC"), confidence: it.confidence };
      const box = boxOf(it.box);
      if (box !== undefined) a.box = box;
      return a;
    }),
  );
}

// --- which book pages the work may be ---------------------------------------------------------------------------------------

/**
 * The book pages an assignment's title names ("Workbook trang 24-25", "WB p. 24, 26", "pages 30 and 31"); empty when it
 * names none. A range counts only up to 10 pages. The title is cut to 200 characters first.
 */
export function pagesFromTitle(title: string): number[] {
  const f = foldVi(title.slice(0, 200));
  const out = new Set<number>();
  for (const m of f.matchAll(/(?:^|[^a-z])(?:trang|tr|pages?|pp?)\.?\s*(\d{1,4}(?:\s*(?:-|–|,|&|va|and|den|to)\s*\d{1,4})*)/gu)) {
    const list = m[1] ?? "";
    for (const part of list.split(/\s*(?:,|&|\bva\b|\band\b)\s*/u)) {
      const range = /^(\d{1,4})\s*(?:-|–|den|to)\s*(\d{1,4})$/u.exec(part.trim());
      if (range) {
        const a = Number(range[1]);
        const b = Number(range[2]);
        if (b >= a && b - a < 10) for (let p = a; p <= b; p++) out.add(p);
        else out.add(a);
      } else if (/^\d{1,4}$/u.test(part.trim())) out.add(Number(part.trim()));
    }
  }
  return [...out].filter((p) => p >= 1).sort((a, b) => a - b);
}

/** "bài 1: câu 1, 2, 3; bài 2: câu 1, 2" — the exercises and items of a key, for the vision tier's options. */
function exercisesLine(key: Pick<AnswerKey, "items">): string {
  const by = new Map<string, string[]>();
  for (const it of key.items) by.set(it.exercise, [...(by.get(it.exercise) ?? []), it.item]);
  return [...by].map(([ex, items]) => `bài / exercise ${ex}: câu / items ${items.join(", ")}`).join("; ");
}

/** The vision tier's instructions for one workbook page: the book pages it may be, each with its key's exercises and items. */
export function extractSystem(options: readonly { page: number; key: Pick<AnswerKey, "items"> | undefined }[]): string {
  const lines = options.map((o) => `- trang / page ${o.page}: ${o.key ? exercisesLine(o.key) : ""}`);
  return ["Bài làm của học sinh trong sách bài tập / a student's workbook page.", "Các trang có thể là / the pages it may be:", ...lines].join("\n");
}

// --- the queue --------------------------------------------------------------------------------------------------------------

type QueueState = "pending" | "waiting" | "graded" | "duplicate" | "skipped" | "failed";
type QueueRow = {
  submission_id: string;
  student_id: string;
  class_id: string;
  state: QueueState;
  reason: string | null;
  detail_json: string | null;
  attempts: number;
  grading_id: string | null;
  updated_at: string;
};

function setState(ctx: Ctx, id: string, state: QueueState, o: { reason?: string; detail?: unknown; gradingId?: string } = {}): void {
  ctx.db
    .prepare("UPDATE f_grading_queue SET state = ?, reason = ?, detail_json = ?, grading_id = COALESCE(?, grading_id), updated_at = ? WHERE submission_id = ?")
    .run(state, o.reason ?? null, o.detail === undefined ? null : JSON.stringify(o.detail), o.gradingId ?? null, nowIso(ctx), id);
}

/** `submission.recorded`: the submission is queued; the tick grades it once its burst of photos is over. */
export function onRecorded(ctx: Ctx, e: LinglotEvents["submission.recorded"]): void {
  if (modeOf(ctx) === "off") return;
  const at = nowIso(ctx);
  ctx.db
    .prepare("INSERT OR IGNORE INTO f_grading_queue (submission_id, student_id, class_id, state, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?)")
    .run(e.id, e.studentId, e.classId, at, at);
}

/** `key.approved`: drafts of that book page are graded again with the new key at the next tick (from the stored readings). */
export function onKeyApproved(ctx: Ctx, e: LinglotEvents["key.approved"]): void {
  if (modeOf(ctx) === "off") return;
  ctx.db.prepare("INSERT OR IGNORE INTO f_grading_key_changes (key_id, book_id, page, at) VALUES (?, ?, ?, ?)").run(e.keyId, e.bookId, e.page, nowIso(ctx));
}

/** Rows of another feature's table, or none when that feature's table is not there (its feature never ran here). */
function rowsOf<T>(ctx: Ctx, sql: string, ...args: unknown[]): T[] {
  try {
    return ctx.db.prepare(sql).all(...args) as T[];
  } catch (err) {
    if (/no such table/u.test(msgOf(err))) return [];
    throw err;
  }
}

// --- the budget -------------------------------------------------------------------------------------------------------------

/** The grading share of the month's AI budget (setting `ai.featureMonthlyUsd.grading`); undefined when it has none. */
function shareOf(ctx: Ctx): number | undefined {
  try {
    return ctx.pack.settings.effective<{ featureMonthlyUsd?: Record<string, number> }>("ai").featureMonthlyUsd?.[FEATURE_ID];
  } catch {
    return undefined;
  }
}

/** True while the month's cap and the grading share leave room for a call (read from the ledger; calls nothing). */
export function budgetLeft(ctx: Ctx): boolean {
  const s = ctx.ai.spend();
  if (s.monthUsd >= s.capUsd) return false;
  const share = shareOf(ctx);
  return share === undefined || (s.byFeature[FEATURE_ID] ?? 0) < share;
}

/** One alert a day to BQL while submissions wait for the budget. */
function alertBudget(ctx: Ctx): void {
  const p = vnParts(ctx.clock.now());
  const day = `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
  if (ctx.db.prepare("INSERT OR IGNORE INTO f_grading_budget_alerts (day, at) VALUES (?, ?)").run(day, nowIso(ctx)).changes === 0) return;
  const n = (ctx.db.prepare("SELECT COUNT(*) AS n FROM f_grading_queue WHERE state = 'waiting' AND reason = 'budget'").get() as { n: number }).n;
  ctx.pack.alert({
    level: "warn",
    key: `grading-budget:${day}`,
    titleVi: "Chấm bài tạm dừng: hết ngân sách AI tháng",
    detailVi: `Phần ngân sách AI tháng này dành cho chấm bài đã dùng hết, nên ${n} bài đang chờ chấm. Bài vẫn được giữ và sẽ được chấm khi sang tháng mới hoặc khi tăng phần ngân sách (cài đặt ai.featureMonthlyUsd, do Tri sửa). Giáo viên được báo tên các bạn đang chờ.`,
    titleEn: "Grading paused: the month's AI budget is used up",
    detailEn: `This month's share of the AI budget for grading is used up, so ${n} submissions are waiting. They are kept and will be graded in the new month or when the share is raised (setting ai.featureMonthlyUsd, changed by Tri). Teachers are told which students are waiting.`,
  });
}

/**
 * The line for the GV's next batch message naming the class's students whose work waits for the month's budget
 * ("Chưa chấm được vì hết ngân sách tháng: Minh, An"); undefined when nobody waits.
 */
export function budgetWaitingLine(ctx: Ctx, classId: string): Bi | undefined {
  const ids = (ctx.db.prepare("SELECT DISTINCT student_id FROM f_grading_queue WHERE class_id = ? AND state = 'waiting' AND reason = 'budget' ORDER BY created_at").all(classId) as { student_id: string }[]).map(
    (r) => r.student_id,
  );
  if (ids.length === 0) return undefined;
  const names = ids.map((id) => ctx.pack.students.get(id)?.name ?? id).join(", ");
  return ctx.templates.both("budget-waiting", { names });
}

/** The students of a class whose work waits, and for what ("key": an answer key; "budget": the month's budget). */
export function waitingOf(ctx: Ctx, classId: string): { studentId: string; submissionId: string; reason: "key" | "budget" }[] {
  return (
    ctx.db.prepare("SELECT student_id, submission_id, reason FROM f_grading_queue WHERE class_id = ? AND state = 'waiting' ORDER BY created_at").all(classId) as {
      student_id: string;
      submission_id: string;
      reason: "key" | "budget";
    }[]
  ).map((r) => ({ studentId: r.student_id, submissionId: r.submission_id, reason: r.reason }));
}

// --- what the work is and which keys it needs ---------------------------------------------------------------------------------

function assignmentOf(ctx: Ctx, sub: Submission): Assignment | undefined {
  if (sub.assignmentId === undefined) return undefined;
  const weeks = [...new Set([sub.forWeek, sub.isoWeek])];
  return weeks.flatMap((w) => ctx.pack.weeks.assignments(sub.classId, w)).find((a) => a.id === sub.assignmentId);
}

type Plan =
  | { go: true; bookId: string; options: number[] }
  | { go: false; state: "waiting"; reason: "key"; detail: { bookId?: string; pages: number[] } }
  | { go: false; state: "skipped"; reason: string };

/**
 * Which book pages the work may be, each with an approved key. Workbook: the pages the assignment's title names, every
 * one with a key (else it waits for them, and the GV is asked through `key.missing`), or, when the title names none,
 * every page of the class's book that has a key. Supplementary work is graded only when its title names pages that all
 * have a key.
 */
function planOf(ctx: Ctx, sub: Submission, kind: "workbook" | "supplementary", assignment: Assignment | undefined): Plan {
  const bookId = ctx.pack.books.of(sub.classId);
  if (bookId === undefined) return kind === "workbook" ? { go: false, state: "waiting", reason: "key", detail: { pages: [] } } : { go: false, state: "skipped", reason: "no-key" };
  const named = assignment ? pagesFromTitle(assignment.title) : [];
  if (named.length > 0) {
    const missing = named.filter((p) => ctx.pack.keys.forPage(bookId, p) === undefined);
    if (missing.length === 0) return { go: true, bookId, options: named };
    return kind === "workbook" ? { go: false, state: "waiting", reason: "key", detail: { bookId, pages: missing } } : { go: false, state: "skipped", reason: "no-key" };
  }
  if (kind === "supplementary") return { go: false, state: "skipped", reason: "no-key" };
  const options = ctx.pack.keys.approvedPages(bookId);
  return options.length > 0 ? { go: true, bookId, options } : { go: false, state: "waiting", reason: "key", detail: { bookId, pages: [] } };
}

/** Waits for keys; the GV is asked (`key.missing`) each time what is missing changes, never on every tick. */
function waitForKeys(ctx: Ctx, row: QueueRow, detail: { bookId?: string; pages: number[] }): void {
  const before = row.state === "waiting" && row.reason === "key" ? row.detail_json : null;
  const now = JSON.stringify(detail);
  if (before !== now) {
    if (detail.bookId === undefined) ctx.pack.emit("key.missing", { classId: row.class_id });
    else for (const page of detail.pages) ctx.pack.emit("key.missing", { classId: row.class_id, bookId: detail.bookId, page });
  }
  setState(ctx, row.submission_id, "waiting", { reason: "key", detail });
}

// --- pages ------------------------------------------------------------------------------------------------------------------

type PageError_ = PageError["error"] & { file: boolean };
type PageRow = {
  submission_id: string;
  idx: number;
  path: string | null;
  width: number | null;
  height: number | null;
  hash: string | null;
  error_json: string | null;
  duplicate_of: string | null;
  extraction_json: string | null;
  read_page: number | null;
};

const pageRows = (ctx: Ctx, submissionId: string): PageRow[] =>
  ctx.db.prepare("SELECT * FROM f_grading_pages WHERE submission_id = ? ORDER BY idx").all(submissionId) as PageRow[];

const asPage = (r: PageRow): Page => ({ path: r.path ?? "", width: r.width ?? 0, height: r.height ?? 0, hash: r.hash ?? "", from: { mediaPath: r.path ?? "" } });
const isGood = (r: PageRow): boolean => r.error_json === null && r.path !== null && r.hash !== null;
/** The vision tier read the page and found nothing it could read on it (blurred or dark). */
function unreadableRead(r: PageRow): boolean {
  if (r.extraction_json === null) return false;
  const read = answersPageSchema.safeParse(JSON.parse(r.extraction_json));
  return read.success && read.data.unreadable === true && read.data.exercises.length === 0;
}

/**
 * Makes the pages of a submission once (downloaded, upright, PDFs drawn) and stores them; later ticks read the stored
 * rows. A page that is the same picture as one already made for this student and class (a re-sent photo) is marked as a
 * duplicate of it. Returns the rows; empty when the submission carried no photo or file.
 */
async function makePages(ctx: Ctx, sub: Submission, set: GradingSettings): Promise<PageRow[]> {
  const stored = pageRows(ctx, sub.id);
  if (stored.length > 0) return stored;
  const atts = rowsOf<{ attachments_json: string }>(ctx, "SELECT attachments_json FROM f_submissions_media WHERE submission_id = ? ORDER BY at, rowid", sub.id).flatMap(
    (r) => JSON.parse(r.attachments_json) as AttachmentRef[],
  );
  if (atts.length === 0) return [];
  // Only pages that are or will be graded count: a page the vision tier could not read (blurred, dark) or one of a
  // submission that was never graded (skipped, failed) must not swallow the student's retake of it.
  const earlier = (
    ctx.db
      .prepare(
        `SELECT p.* FROM f_grading_pages p JOIN f_grading_queue q ON q.submission_id = p.submission_id
         WHERE q.student_id = ? AND q.class_id = ? AND p.submission_id <> ? AND q.state IN ('graded', 'waiting', 'pending')
           AND p.duplicate_of IS NULL AND p.error_json IS NULL AND p.hash IS NOT NULL`,
      )
      .all(sub.studentId, sub.classId, sub.id) as PageRow[]
  ).filter((r) => !unreadableRead(r));
  const made: { result: Page | PageError; file: boolean }[] = [];
  for (const [i, att] of atts.entries()) {
    const index = i + 1;
    let file;
    try {
      file = await ctx.media.get(att);
    } catch (err) {
      if (!(err instanceof MediaError)) throw err;
      const error = { code: "unreadable" as const, index, vi: "tệp không tải về được", en: "the file could not be downloaded" };
      made.push({ result: { error, from: { mediaPath: "" } }, file: att.kind === "file" });
      continue;
    }
    const isFile = file.mime === "application/pdf" || att.kind === "file";
    for (const r of await pagesOf([{ path: file.path, mime: file.mime }], { outDir: join(dirname(file.path), PAGES_DIR), maxPdfPages: set.maxPdfPages })) {
      made.push({ result: isPage(r) ? r : { ...r, error: { ...r.error, index } }, file: isFile });
    }
  }
  const at = nowIso(ctx);
  const kept: Page[] = [];
  ctx.db.transaction(() => {
    made.forEach(({ result, file }, idx) => {
      if (!isPage(result)) {
        const error: PageError_ = { ...result.error, file };
        ctx.db.prepare("INSERT OR IGNORE INTO f_grading_pages (submission_id, idx, error_json, created_at) VALUES (?, ?, ?, ?)").run(sub.id, idx, JSON.stringify(error), at);
        return;
      }
      const again = earlier.find((r) => samePage(asPage(r), result))?.submission_id ?? (kept.some((k) => samePage(k, result)) ? sub.id : null);
      if (again === null) kept.push(result);
      ctx.db
        .prepare("INSERT OR IGNORE INTO f_grading_pages (submission_id, idx, path, width, height, hash, duplicate_of, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(sub.id, idx, result.path, result.width, result.height, result.hash, again, at);
    });
  })();
  return pageRows(ctx, sub.id);
}

/** The page's reading by the vision tier, or why there is none. Never `essential`: grading waits for the budget instead. */
async function readPage(ctx: Ctx, row: PageRow, bookId: string, options: number[]): Promise<"ok" | "budget" | "failed"> {
  if (!budgetLeft(ctx)) return "budget";
  const system = extractSystem(options.map((p) => ({ page: p, key: ctx.pack.keys.forPage(bookId, p) })));
  let read: AnswersPage;
  try {
    read = await ctx.ai.extract(answersPageSchema, { images: [row.path ?? ""], system }, { tier: "vision", feature: FEATURE_ID, prompt: EXTRACT_PROMPT });
  } catch (err) {
    if (err instanceof Error && err.name === "AiBudgetError") return "budget";
    ctx.log.warn({ err: msgOf(err), submission: row.submission_id, page: row.idx }, "workbook page not read by the vision tier");
    return "failed";
  }
  const page = read.page !== null && read.page !== undefined && options.includes(read.page) ? read.page : null;
  ctx.db.prepare("UPDATE f_grading_pages SET extraction_json = ?, read_page = ? WHERE submission_id = ? AND idx = ?").run(JSON.stringify(read), page, row.submission_id, row.idx);
  return "ok";
}

/**
 * The graded pages of a submission from its stored readings, scored in code against the current approved keys. A page
 * matched to no key page is all unsure with no page number ("trang?" for the GV). A page the vision tier could not read
 * at all is not graded: it is a problem told to the student.
 */
function build(ctx: Ctx, rows: PageRow[], bookId: string, set: GradingSettings): { pages: GradedPage[]; versions: string[]; unreadable: number[] } {
  const pages: GradedPage[] = [];
  const versions = new Set<string>();
  const unreadable: number[] = [];
  for (const r of rows) {
    if (!isGood(r) || r.duplicate_of !== null || r.extraction_json === null) continue;
    if (unreadableRead(r)) {
      unreadable.push(r.idx);
      continue;
    }
    const read = answersPageSchema.parse(JSON.parse(r.extraction_json));
    const answers = answersOf(read);
    const key = r.read_page === null ? undefined : ctx.pack.keys.forPage(bookId, r.read_page);
    if (key === undefined) {
      const items = answers.map((a): Graded => {
        const g: Graded = { exercise: a.exercise, item: a.item, answer: a.answer, verdict: "unsure", confidence: a.confidence };
        if (a.box !== undefined) g.box = a.box;
        return g;
      });
      pages.push({ hash: r.hash ?? "", path: r.path ?? "", items });
      continue;
    }
    versions.add(key.id);
    const scored = scoreItems(key, answers, { strictSpelling: set.strictSpelling, unsureBelow: set.unsureBelow });
    pages.push({ page: key.page, hash: r.hash ?? "", path: r.path ?? "", items: scored.items });
  }
  return { pages, versions: [...versions], unreadable };
}

/** "Ảnh 2: ảnh nhỏ quá, không đọc rõ chữ" for each photo or file that gave no page, then each page that could not be read. */
function problemsOf(rows: PageRow[], unreadable: number[]): Bi[] {
  const label = (file: boolean): Bi => (file ? { vi: "Tệp", en: "File" } : { vi: "Ảnh", en: "Photo" });
  const out: Bi[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.error_json !== null) {
      const e = JSON.parse(r.error_json) as PageError_;
      const l = label(e.file);
      const line = { vi: `${l.vi} ${e.index}: ${e.vi}`, en: `${l.en} ${e.index}: ${e.en}` };
      if (!seen.has(line.vi)) out.push(line);
      seen.add(line.vi);
    }
  }
  for (const idx of unreadable) {
    const n = rows.findIndex((r) => r.idx === idx) + 1;
    out.push({ vi: `Trang ${n}: ảnh mờ hoặc tối quá, không đọc rõ chữ`, en: `Page ${n}: the photo is too blurred or dark to read` });
  }
  return out;
}

/** One line in the family's thread about the photos that could not be read; only where the bot may write, once per submission. */
function tellProblems(ctx: Ctx, sub: Submission, problems: Bi[]): void {
  if (problems.length === 0) return;
  const burst = rowsOf<{ thread_id: string; may_write: number }>(ctx, "SELECT thread_id, may_write FROM f_submissions_bursts WHERE submission_id = ?", sub.id)[0];
  if (burst?.may_write !== 1) return;
  const b = ctx.templates.both("page-problem", { lines: problems });
  ctx.send({ threadId: burst.thread_id, threadKind: "group", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:pages:${sub.classId}:${sub.id}` });
}

/** The comment of graded pages (`comment.ts`): the writer tier's, checked against the facts, else the template's. */
export async function commentOf(ctx: Ctx, classId: string, pages: readonly GradedPage[], score: number | undefined): Promise<Bi> {
  let persona: PersonaSettings | undefined;
  try {
    persona = ctx.pack.settings.effective<PersonaSettings>(PERSONA_SCOPE);
  } catch {
    persona = undefined;
  }
  const voice = settingsOf(ctx, classId).commentVoice;
  // In Vinh's own voice he calls himself as he does with students ("thầy").
  const title = voice === "persona" ? (persona ?? PERSONA_DEFAULTS).studentSelf : gvTitleOf(persona, ctx.pack.classes.get(classId)?.gvId);
  const facts = commentFactsOf(pages, score, voice, title);
  return writeComment({ ai: ctx.ai, budgetLeft: () => budgetLeft(ctx), both: (n, d) => ctx.templates.both(n, d), feature: FEATURE_ID, log: ctx.log }, facts);
}

const sameVersions = (a: readonly string[], b: readonly string[]): boolean => JSON.stringify([...new Set(a)].sort()) === JSON.stringify([...new Set(b)].sort());

/**
 * Drafts the grading of the built pages with its comment (the store keeps one per submission and key versions, so a
 * restart grades once; the comment is not written again for a grading already made).
 */
async function draft(ctx: Ctx, sub: Submission, built: { pages: GradedPage[]; versions: string[] }): Promise<string> {
  const current = ctx.pack.gradings.forSubmission(sub.id);
  if (current !== undefined && sameVersions(current.keyVersions, built.versions)) return current.id;
  const score = scoreOf(built.pages.flatMap((p) => p.items)).score;
  const comment = await commentOf(ctx, sub.classId, built.pages, score);
  const g = ctx.pack.gradings.draft({
    submissionId: sub.id,
    studentId: sub.studentId,
    classId: sub.classId,
    isoWeek: sub.isoWeek,
    pages: built.pages,
    score,
    comment,
    keyVersions: built.versions,
    late: sub.late,
  });
  return g.id;
}

// --- the annotated pages ------------------------------------------------------------------------------------------------------

/** Where the annotated copies of graded pages go: an `annotated` folder beside the pages (the `pages` job deletes them). */
const ANNOTATED_DIR = "annotated";

/**
 * Draws a grading's pages with the red marks (`src/grading/annotate.ts`): the review copy for the GV (with "?" beside
 * unsure items) or the return copy for the student. The score and the comment go on the first page; the comment in the
 * language of `lang` (Vietnamese by default). Returns the PNG files, in page order; a page whose file is gone is skipped.
 * Throws when a stored page could not be drawn, so a caller never sends a partial set (every failure is logged first).
 */
export async function drawGrading(ctx: Ctx, g: Grading, copy: AnnotationCopy, lang: "vi" | "en" = "vi"): Promise<string[]> {
  const out: string[] = [];
  const failed: number[] = [];
  for (const [i, p] of g.pages.entries()) {
    const row = ctx.db.prepare("SELECT width, height FROM f_grading_pages WHERE path = ? AND removed_at IS NULL LIMIT 1").get(p.path) as { width: number; height: number } | undefined;
    if (row === undefined) continue;
    const first = out.length === 0;
    const file = join(dirname(p.path), ANNOTATED_DIR, `${g.id}-${i + 1}-${copy}.png`);
    const comment = first ? g.comment[lang] : undefined;
    const score = first && g.score !== undefined ? formatScore(g.score, lang) : undefined;
    try {
      await annotate({ page: { path: p.path, width: row.width, height: row.height }, items: p.items, copy, out: file, score, comment });
      out.push(file);
    } catch (err) {
      ctx.log.warn({ err: msgOf(err), grading: g.id, page: i + 1 }, "graded page not drawn");
      failed.push(i + 1);
    }
  }
  if (failed.length > 0) throw new Error(`grading ${g.id}: page ${failed.join(", ")} of ${g.pages.length} not drawn (${copy} copy)`);
  return out;
}

// --- one submission ---------------------------------------------------------------------------------------------------------

/**
 * Grades one queued submission as far as it can go now: its burst must be over, its class's TA the bot (Q-15), its work a
 * workbook (or supplementary work with keys), its keys approved and the month's budget not used up. Every page is read
 * once; a page already graded for this student is not graded again.
 */
async function gradeOne(ctx: Ctx, row: QueueRow): Promise<void> {
  const sub = ctx.pack.submissions.get(row.submission_id);
  if (!sub) return setState(ctx, row.submission_id, "skipped", { reason: "gone" });
  const burst = rowsOf<{ state: string; kind: string | null }>(ctx, "SELECT state, kind FROM f_submissions_bursts WHERE submission_id = ?", sub.id)[0];
  if (burst?.state === "open") return; // more photos may still come
  const cls = ctx.pack.classes.get(sub.classId);
  if (!cls) return setState(ctx, sub.id, "skipped", { reason: "no-class" });
  if (cls.ta !== "bot") return setState(ctx, sub.id, "skipped", { reason: "human-ta" });
  const assignment = assignmentOf(ctx, sub);
  const kind = assignment?.kind ?? burst?.kind ?? undefined;
  if (kind !== "workbook" && kind !== "supplementary") return setState(ctx, sub.id, "skipped", { reason: "not-workbook" });
  const plan = planOf(ctx, sub, kind, assignment);
  if (!plan.go) {
    if (plan.state === "waiting") return waitForKeys(ctx, row, plan.detail);
    return setState(ctx, sub.id, "skipped", { reason: plan.reason });
  }
  const set = settingsOf(ctx, sub.classId);
  let rows = pageRows(ctx, sub.id);
  const unread = (rs: PageRow[]): PageRow[] => rs.filter((r) => isGood(r) && r.duplicate_of === null && r.extraction_json === null);
  if (rows.length === 0 || unread(rows).length > 0) {
    if (!budgetLeft(ctx)) {
      setState(ctx, sub.id, "waiting", { reason: "budget" });
      return alertBudget(ctx);
    }
    rows = await makePages(ctx, sub, set);
    if (rows.length === 0) return setState(ctx, sub.id, "skipped", { reason: "no-pages" });
    for (const r of unread(rows)) {
      const got = await readPage(ctx, r, plan.bookId, plan.options);
      if (got === "budget") {
        setState(ctx, sub.id, "waiting", { reason: "budget" });
        return alertBudget(ctx);
      }
      if (got === "failed") throw new Error(`page ${r.idx} of submission ${sub.id} was not read`);
    }
    rows = pageRows(ctx, sub.id);
  }
  const built = build(ctx, rows, plan.bookId, set);
  const problems = problemsOf(rows, built.unreadable);
  if (built.pages.length === 0) {
    const dup = rows.some((r) => r.duplicate_of !== null);
    tellProblems(ctx, sub, problems);
    return dup ? setState(ctx, sub.id, "duplicate", { reason: "duplicate" }) : setState(ctx, sub.id, "skipped", { reason: "no-pages" });
  }
  const gradingId = await draft(ctx, sub, built);
  tellProblems(ctx, sub, problems);
  setState(ctx, sub.id, "graded", { gradingId });
}

// --- a key changed ----------------------------------------------------------------------------------------------------------

/**
 * Drafts of a book page whose key was approved or fixed are graded again from their stored readings (no AI call), unless
 * the GV already decided something on them (an item, a score or the comment): those keep what the GV saw.
 */
async function rescoreChanged(ctx: Ctx): Promise<void> {
  const changes = ctx.db.prepare("SELECT key_id, book_id, page FROM f_grading_key_changes WHERE done_at IS NULL ORDER BY at").all() as { key_id: string; book_id: string; page: number }[];
  for (const c of changes) {
    const subs = ctx.db.prepare("SELECT DISTINCT submission_id FROM f_grading_pages WHERE read_page = ?").all(c.page) as { submission_id: string }[];
    for (const { submission_id: id } of subs) {
      const g = ctx.pack.gradings.forSubmission(id);
      if (g?.state !== "draft" || ctx.pack.books.of(g.classId) !== c.book_id) continue;
      const touched = g.scoreOverride !== undefined || g.commentBy !== undefined || g.pages.some((p) => p.items.some((i) => i.by !== undefined));
      const sub = ctx.pack.submissions.get(id);
      if (touched || !sub) continue;
      const built = build(ctx, pageRows(ctx, id), c.book_id, settingsOf(ctx, g.classId));
      if (built.pages.length === 0) continue;
      const next = await draft(ctx, sub, built);
      ctx.db.prepare("UPDATE f_grading_queue SET grading_id = ?, updated_at = ? WHERE submission_id = ?").run(next, nowIso(ctx), id);
    }
    ctx.db.prepare("UPDATE f_grading_key_changes SET done_at = ? WHERE key_id = ?").run(nowIso(ctx), c.key_id);
  }
}

// --- the jobs ---------------------------------------------------------------------------------------------------------------

const TICK = "grading:tick";

/**
 * Every minute: drafts whose key changed are graded again, then every queued submission (new, or waiting for a key or the
 * budget, which are looked at again each time at no cost) goes as far as it can. One tick at a time.
 */
export async function tick(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off" || ctx.pack.busy.has(TICK)) return;
  ctx.pack.busy.add(TICK);
  try {
    await rescoreChanged(ctx);
    const rows = ctx.db.prepare("SELECT * FROM f_grading_queue WHERE state IN ('pending', 'waiting') ORDER BY created_at, rowid").all() as QueueRow[];
    const now = ctx.clock.now().getTime();
    for (const row of rows) {
      if (row.attempts > 0 && now - Date.parse(row.updated_at) < 2 ** row.attempts * 60_000) continue;
      try {
        await gradeOne(ctx, row);
      } catch (err) {
        const attempts = row.attempts + 1;
        ctx.log.error({ err: msgOf(err), submission: row.submission_id, attempts }, "submission not graded");
        ctx.db
          .prepare("UPDATE f_grading_queue SET attempts = ?, state = ?, updated_at = ? WHERE submission_id = ?")
          .run(attempts, attempts >= MAX_ATTEMPTS ? "failed" : row.state, nowIso(ctx), row.submission_id);
      }
    }
  } finally {
    ctx.pack.busy.delete(TICK);
  }
}

/**
 * Once a day: page files made for grading are deleted when the media they came from is (after `MEDIA_KEEP_DAYS` days), and
 * so are annotated copies older than that.
 */
export async function sweepPages(ctx: Ctx): Promise<number> {
  const cutoff = new Date(ctx.clock.now().getTime() - MEDIA_KEEP_DAYS * DAY_MS).toISOString();
  const old = ctx.db.prepare("SELECT submission_id, idx, path FROM f_grading_pages WHERE created_at < ? AND removed_at IS NULL AND path IS NOT NULL").all(cutoff) as {
    submission_id: string;
    idx: number;
    path: string;
  }[];
  let removed = 0;
  const folders = new Set(
    (ctx.db.prepare("SELECT DISTINCT path FROM f_grading_pages WHERE path IS NOT NULL").all() as { path: string }[]).map((r) => join(dirname(r.path), ANNOTATED_DIR)),
  );
  for (const dir of folders) {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      continue; // nothing drawn there yet
    }
    for (const name of names.filter((n) => n.endsWith(".png"))) {
      const file = join(dir, basename(name));
      try {
        if ((await stat(file)).mtime.toISOString() < cutoff) {
          await rm(file, { force: true });
          removed++;
        }
      } catch (err) {
        ctx.log.warn({ err: msgOf(err), path: file }, "annotated page not deleted; the next sweep tries again");
      }
    }
  }
  for (const r of old) {
    try {
      await rm(r.path, { force: true });
      ctx.db.prepare("UPDATE f_grading_pages SET removed_at = ? WHERE submission_id = ? AND idx = ?").run(nowIso(ctx), r.submission_id, r.idx);
      removed++;
    } catch (err) {
      ctx.log.warn({ err: msgOf(err), path: r.path }, "grading page not deleted; the next sweep tries again");
    }
  }
  return removed;
}

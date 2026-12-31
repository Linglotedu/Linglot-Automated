import { existsSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { z } from "zod";
import { aiIsAway, MEDIA_KEEP_DAYS, MediaError, personaOf, type AttachmentRef, type Bi, type FeatureCtx, type Mode } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { vnDay } from "../../src/domain/calendar.js";
import type { LinglotEvents } from "../../src/domain/events.js";
import type { GradedPage, Grading } from "../../src/domain/gradings.js";
import { annotate, type Corners } from "../../src/grading/annotate.js";
import { placeAnswers } from "../../src/grading/answers-alone.js";
import { countsOn } from "../../src/grading/one-page.js";
import { placeTyped } from "../../src/grading/typed.js";
import { byKeyNumbers, distinctExercises, exercisesBegun, formatScore, keyNames, labelKey, matchesKey, needsJudge, normalizeLabel, scoreItems, scoreOf, type AnswerKey, type Box, type ExtractedAnswer, type Graded } from "../../src/domain/scoring.js";
import { isToldOnly, type Submission } from "../../src/domain/submissions.js";
import { asSquare, isPage, linesOf, offSquare, PAGE_CALL, pagesOf, samePage, type Page, type PageError } from "../../src/media/pages.js";
import { exerciseBox, placesOf, questionOf } from "../../src/media/places.js";
import { inkAt, isPlaced, onOwnLines, onThePen, partOf, standIn, standOn, writingOn } from "../../src/media/writing.js";
import type { SetPage } from "../../src/grading/work-set.js";
import type { LinglotServices } from "../../src/services.js";
import { STAFF_TYPE_ROLES } from "../../src/staff-person.js";
import { commentFactsOf, writeComment, type CommentFacts } from "./comment.js";
import { findPages } from "./find-page.js";
import { pagesLately } from "./flat.js";
import { lookAgain, looksOf, type InBook, type Looker, type Looks, type SeenAgain } from "./look-again.js";
import { tellLatePhoto, tellUnread } from "./flow.js";
import { askedOf, judged, judgeNew, type Asked } from "./judge.js";
import { printedQuestions, readQuestions } from "./printed-questions.js";
import { dropOldest, keepForTests, keepReturned } from "./test-pages.js";
import { forgetKept } from "./kept.js";
import { askPhoto, askUnclear, moveQuestion, saidOf, type Said } from "./questions.js";
import type { GradingSettings } from "./settings.js";
import { solvePictures, surest } from "./solve.js";
import { standing } from "./upright.js";
import { assignmentOf, nameOf, setFor, type WorkSet } from "./work.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "grading";
const EXTRACT_PROMPT = "answers-extract";

const DAY_MS = 86_400_000;
/**
 * A submission whose grading fails (the AI did not answer, a file could not be written) is tried again after 2, 4, 8 …
 * minutes; after this many failures (about eight hours) it is given up and logged. A wait for a key or the budget is not a failure.
 */
export const MAX_ATTEMPTS = 8;
/** Why a photo is not marked: the homework's marking is with the teachers. "Chấm lại bài của …" takes it in. */
export const AFTER_MARKED = "after-marked";
/** The folder beside the media files (`data/media`) where the pages made for grading go; the `pages` job deletes them with the media. */
const PAGES_DIR = "grading-pages";

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
export const isBudgetError = (err: unknown): boolean => err instanceof Error && err.name === "AiBudgetError";
export const isPhotoOrFile = (a: AttachmentRef): boolean => a.kind === "photo" || a.kind === "file";
export { labelKey };
/** Staff of any kind, or the class's GV or TA. */
export const isStaff = (ctx: Ctx, zaloId: string, classId: string): boolean =>
  ctx.directory.rolesOf(zaloId).some((r) => STAFF_TYPE_ROLES.includes(r.role)) || ctx.pack.people.isStaffOf(zaloId, classId);
/** Who may look at marking without changing it: the management, the chuyên môn and the teachers. */
export const VIEWERS = ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)"] as const;
export const settingsOf = (ctx: Ctx, classId: string): GradingSettings => ctx.settings.get<GradingSettings>(classId);
/** The key a page is marked with: the teachers', else the one Vinh solved after they said there is none. */
export const keyOf = (ctx: Ctx, bookId: string, page: number): AnswerKey | undefined => ctx.pack.keys.forPage(bookId, page) ?? ctx.pack.solved.forPage(bookId, page);
/** No teacher's key, and the teachers said there is none: Vinh solves the page himself. */
const solvesHimself = (ctx: Ctx, bookId: string, page: number): boolean => ctx.pack.keys.forPage(bookId, page) === undefined && ctx.pack.solved.noneSaid(bookId, page);
const nowIso = (ctx: Ctx): string => ctx.clock.now().toISOString();

// --- what the vision tier reads ---------------------------------------------------------------------------------------------

/**
 * A student's workbook page as the vision tier reads it (`answers-extract.v1.md`): which of the offered book pages it is
 * (null when none), and per exercise the student's answer to each item, how sure the reading is and where it sits.
 */
export const answersPageSchema = z.object({
  /** Where the top of the text is, asked first and always: a page lying on its side is turned and read again. */
  top: z.enum(["top", "right", "bottom", "left"]).default("top"),
  /** The corners of the sheet itself, [y, x] each, from the top left one clockwise: nothing is written on the table beside it. */
  sheet: z.array(z.array(z.number())).nullable().default(null),
  unreadable: z.boolean().optional(),
  page: z.number().int().min(1).max(2000).nullable().optional(),
  /** The number printed on a page that is none of those offered. */
  printed: z.number().int().min(1).max(2000).nullable().optional(),
  exercises: z
    .array(
      z.object({
        exercise: z.string().min(1).max(40),
        items: z
          .array(
            z.looseObject({
              item: z.string().min(1).max(20),
              answer: z.string().max(200),
              confidence: z.number().min(0).max(1),
              other: z.string().max(200).optional(),
              /** Whole numbers, as the model was trained on: in fractions it loses a zero now and then (0.22 for 0.022). */
              box_2d: z.array(z.number()).default([]),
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

/** A box inside the picture (fractions 0–1); undefined when the reading gave none or nonsense. */
export function boxOf(i: Record<string, unknown>): Box | undefined {
  const [top, left, bottom, right] = Array.isArray(i.box_2d) ? (i.box_2d as number[]).map((v) => v / 1000) : [];
  // Pages read before 21/12/2026 are kept with `box` in fractions.
  const b = top !== undefined && left !== undefined && bottom !== undefined && right !== undefined ? { x: left, y: top, w: right - left, h: bottom - top } : (i.box as Box | undefined);
  if (b === undefined || ![b.x, b.y, b.w, b.h].every(Number.isFinite) || b.w <= 0 || b.h <= 0) return undefined;
  return { x: clamp01(b.x), y: clamp01(b.y), w: clamp01(b.w), h: clamp01(b.h) };
}

/** Where the sheet lies on its photo; undefined when the reading does not say. */
export const sheetOf = (p: Pick<AnswersPage, "sheet"> | undefined): Corners | undefined =>
  p?.sheet?.length === 4 ? p.sheet.map(([y = NaN, x = NaN]) => ({ x: clamp01(x / 1000), y: clamp01(y / 1000) })) : undefined;

/** The answers of a read page, one per item. */
export function answersOf(p: AnswersPage): ExtractedAnswer[] {
  return distinctExercises(p.exercises).flatMap((ex) =>
    ex.items.map((it): ExtractedAnswer => {
      const a: ExtractedAnswer = { exercise: ex.exercise.trim(), item: it.item.trim(), answer: it.answer.normalize("NFC"), confidence: it.confidence };
      if (it.other !== undefined && it.other.trim() !== "") a.other = it.other.normalize("NFC");
      // "Nothing, or perhaps ran": the one thing that may stand there, in doubt.
      if (a.answer.trim() === "" && a.other !== undefined) {
        a.answer = a.other;
        a.confidence = Math.min(a.confidence, 0.5);
        delete a.other;
      }
      const box = boxOf(it);
      if (box !== undefined) a.box = box;
      return a;
    }),
  );
}

const box2d = (b: Box): number[] => [b.y, b.x, b.y + b.h, b.x + b.w].map((v) => v * 1000);

/** The answers of a page he drew from a typed file, with their places and letters as the file has them. Undefined for every other page. */
export async function asTyped<T extends Pick<AnswersPage, "exercises">>(page: Page, got: T): Promise<T | undefined> {
  const lines = await linesOf(page);
  const found = lines === undefined ? undefined : placeTyped(lines, got.exercises.flatMap((e) => e.items.map((i) => ({ item: i.item, answer: i.answer, box: boxOf(i) }))), page);
  if (found === undefined) return undefined;
  const next = found.values();
  return {
    ...got,
    exercises: got.exercises.map((e) => ({
      ...e,
      items: e.items.map((i) => {
        const at = next.next().value;
        return at === undefined ? i : { ...i, ...(at.answer === undefined ? {} : { answer: at.answer, confidence: 1, other: undefined }), box_2d: box2d(at.box) };
      }),
    })),
  };
}

/** The questions of a page without a key, as they were read: all it takes to look at each exercise from close up. */
export const asRead = (got: Pick<AnswersPage, "exercises">): Pick<AnswerKey, "items"> => ({
  items: got.exercises.flatMap((e) => e.items.map((i) => ({ exercise: e.exercise.trim(), item: i.item.trim(), answers: [] }))),
});

/**
 * The whole page at once: which one it is, where each answer stands and what it seems to say. `printed`: the picture of that page in the
 * centre's book. Beside it a photo of half a page is read right: without the exercise's number, its questions were taken for another one's.
 */
export async function readWhole(ai: Pick<Ctx["ai"], "extract">, path: string, system: string, printed?: string): Promise<AnswersPage> {
  const beside = printed !== undefined && existsSync(printed) ? [printed] : [];
  const shown = await asSquare(path);
  const input = { images: [shown.path, ...beside], system: beside.length === 0 ? system : `${system}\nẢnh 2: trang đó in trong sách, chưa ai làm / picture 2: that page as the book prints it.` };
  const got = await ai.extract(answersPageSchema, input, { tier: "vision", feature: FEATURE_ID, prompt: EXTRACT_PROMPT, effort: "low", ...PAGE_CALL });
  return onPicture({ ...got, exercises: distinctExercises(got.exercises) }, shown.high);
}

/** What was read on a page shown as a square (`asSquare`), with its places on the page itself. */
export const onPicture = <T extends Pick<AnswersPage, "sheet" | "exercises">>(got: T, high: number): T => ({
  ...got,
  sheet: got.sheet?.map((corner) => offSquare(corner, high)) ?? null,
  exercises: got.exercises.map((e) => ({ ...e, items: e.items.map((i) => ({ ...i, box_2d: offSquare(i.box_2d, high) })) })),
});

/** That reading with what the closer look at each exercise says instead (`look-again.ts`), the place on the page too. */
function withCloser(got: AnswersPage, seen: ReadonlyMap<string, SeenAgain>): AnswersPage {
  const item = (exercise: string, i: AnswersPage["exercises"][number]["items"][number]): typeof i => {
    const s = seen.get(labelKey({ exercise, item: i.item }));
    if (s === undefined) return i;
    const { box, ...says } = s;
    return { ...i, other: undefined, ...says, ...(box === undefined ? {} : { box_2d: box2d(box) }) };
  };
  return { ...got, exercises: got.exercises.map((e) => ({ ...e, items: e.items.map((i) => item(e.exercise, i)) })) };
}

/** `settle`: a reading with its places put right. `book`: what the book says of an exercise on this page. */
type Placing = {
  settle: (got: AnswersPage) => AnswersPage;
  /** A choice that was read as one with no pen on it, while the right one (`right`) has: that one was chosen, and the teachers hear of it (`told`: how sure it is). */
  byPen?: (got: AnswersPage, right: (exercise: string, item: string) => readonly string[], told: number) => AnswersPage;
  book?: InBook;
};
/**
 * Puts the places of a reading onto what the student wrote on this page, exercise by exercise, and each answer onto its own question's line where
 * the book says which that is (`media/writing.ts`). `printed`: that page in the centre's book.
 */
async function onWriting(ctx: Looker, page: Page, printed: string | undefined): Promise<Placing> {
  const writing = await writingOn(page.path, printed).catch((err: unknown) => {
    ctx.log.warn({ err: msgOf(err) }, "what a student wrote was not found on the page; its marks go where the reading put the answers");
    return undefined;
  });
  if (writing === undefined) return { settle: (got) => got };
  const places = printed === undefined ? undefined : await placesOf(printed).catch((err: unknown) => {
    ctx.log.warn({ err: msgOf(err), file: basename(printed) }, "the file with the places of a book's page cannot be read; its marks go where the reading put the answers");
    return undefined;
  });
  /** The exercises whose answers do stand at their questions, by the reading before: not a crossword, whose clues the book knows as well. */
  const atHome = new Set<string>();
  const standOf = (e: AnswersPage["exercises"][number], item: string): ReturnType<typeof standOn> =>
    standOn(writing, questionOf(places, e.exercise, item), exerciseBox(places, e.exercise)) ?? (e.items.length === 1 ? standIn(writing, exerciseBox(places, e.exercise)) : undefined);
  const settle = (got: AnswersPage): AnswersPage => ({
    ...got,
    exercises: got.exercises.map((e) => {
      const placed = e.items.flatMap((i) => {
        const box = boxOf(i);
        return box === undefined ? [] : [{ i, box, letters: i.answer.replace(/\s/gu, "").length }];
      });
      const pen = onThePen(writing, placed);
      const near = new Map(placed.map(({ i }, n) => [i, pen[n]!]));
      const moved = new Map(placed.flatMap(({ i, box }) => (near.get(i) === box ? [] : [[i, near.get(i)!]])));
      const own = places === undefined ? [] : onOwnLines(writing, e.items.map((i) => ({ box: near.get(i), says: i.answer, stand: standOf(e, i.item) })));
      for (const [n, box] of own.entries()) if (box !== undefined) moved.set(e.items[n]!, box);
      if (own.some((box) => box !== undefined)) atHome.add(normalizeLabel(e.exercise));
      return { ...e, items: e.items.map((i) => (moved.has(i) ? { ...i, box_2d: box2d(moved.get(i)!) } : i)) };
    }),
  });
  if (places === undefined) return { settle };
  const byPen: Placing["byPen"] = (got, right, told) => ({
    ...got,
    exercises: got.exercises.map((e) => ({
      ...e,
      items: e.items.map((i) => {
        const s = standOf(e, i.item), answers = right(e.exercise, i.item);
        if (s === undefined || s.gaps.length > 0 || i.answer.trim() === "" || answers.some((a) => matchesKey(i.answer, [a], { strictSpelling: true })) || (inkAt(writing, s, i.answer) ?? 1) > 0.05) return i;
        const picked = answers.find((a) => (inkAt(writing, s, a) ?? 0) >= 0.5);
        return picked === undefined ? i : { ...i, answer: picked, other: i.answer, confidence: told };
      }),
    })),
  });
  const of = (exercise: string): Parameters<typeof partOf>[1] => places.get(normalizeLabel(exercise));
  return { settle, byPen, book: (exercise, questions) => ({ part: partOf(writing, of(exercise), questions), placed: atHome.has(normalizeLabel(exercise)) && isPlaced(writing, of(exercise), questions) }) };
}

/**
 * The page's reading (`got`), each exercise looked at once more from close up. `look` reads the page once again: now and then a reading puts
 * all its answers too high by the same measure, and none is found where it says. Where that is no better, the reading stands without
 * places, and its marks go into the list under the page instead of over another exercise. `note` is told what the closer look changed.
 */
export async function readClosely(ctx: Looker, page: Page, key: Pick<AnswerKey, "items">, read: AnswersPage, unsureBelow: number, look: () => Promise<AnswersPage>, printed?: string, note?: (looks: Looks) => void): Promise<AnswersPage> {
  const { settle, book, byPen } = await onWriting(ctx, page, printed);
  const answers = new Map(key.items.map((k) => [labelKey(k), k.answers]));
  const last = (p: AnswersPage): AnswersPage => settle(byPen?.(p, (exercise, item) => answers.get(labelKey({ exercise, item })) ?? [], unsureBelow - 0.05) ?? p);
  const named = (p: AnswersPage): AnswersPage => {
    const names = keyNames(key.items, answersOf(p));
    return names.size === 0 ? p : { ...p, exercises: p.exercises.map((e) => ({ ...e, exercise: names.get(e.exercise.trim()) ?? e.exercise })) };
  };
  // First, so that the right part of the page is looked at from close up; and after, as that look can be off as well.
  const got = settle(named(read));
  const seen = await lookAgain(ctx, page, key, answersOf(got), unsureBelow, book);
  if (seen !== undefined) {
    note?.(looksOf(key, answersOf(got), seen));
    return last(withCloser(got, seen));
  }
  try {
    ctx.log.warn({}, "the answers of a page are not where its reading put them; it is read once more");
    const more = settle(named(await look()));
    const again = await lookAgain(ctx, page, key, answersOf(more), unsureBelow, book);
    if (again !== undefined && again.size > 0) {
      note?.(looksOf(key, answersOf(more), again));
      return last(withCloser(more, again));
    }
  } catch (err) {
    if (aiIsAway(err)) throw err;
    ctx.log.warn({ err: msgOf(err) }, "a page was not read once more; its first reading is kept without places");
  }
  return { ...got, exercises: got.exercises.map((e) => ({ ...e, items: e.items.map((i) => ({ ...i, box_2d: [], box: undefined })) })) };
}

// --- which book pages the work may be ---------------------------------------------------------------------------------------

/** "bài 1: câu 1, 2, 3; bài 2: câu 1, 2" — the exercises and items of a key, for the vision tier's options. */
function exercisesLine(key: Pick<AnswerKey, "items">): string {
  const by = new Map<string, string[]>();
  for (const it of key.items) by.set(it.exercise, [...(by.get(it.exercise) ?? []), it.item]);
  return [...by].map(([ex, items]) => `bài / exercise ${ex}: câu / items ${items.join(", ")}`).join("; ");
}

/**
 * The vision tier's instructions for one workbook page: the book pages it may be, each with its key's exercises and items. Without one it
 * is another book's page or the student's own sheet; `stopped`: where the sheet before it ended, as a typed list breaks anywhere.
 */
export function extractSystem(options: readonly { page: number; key: Pick<AnswerKey, "items"> | undefined }[], stopped?: { exercise: string; item: string }): string {
  if (options.length > 0) {
    const lines = options.map((o) => `- trang / page ${o.page}: ${o.key ? exercisesLine(o.key) : ""}`);
    return ["Bài làm của học sinh trong sách bài tập / a student's workbook page.", "Các trang có thể là / the pages it may be:", ...lines].join("\n");
  }
  const own = "Không phải trang nào của sách lớp: trang của sách khác, hoặc tờ bạn ấy tự gõ hay viết câu trả lời / it is no page of the class's book: another book's page, or a sheet on which the student typed or wrote the answers.";
  const on = stopped === undefined ? [] : [`Tờ trước dừng ở bài ${stopped.exercise} câu ${stopped.item} / the sheet before it stops at exercise ${stopped.exercise}, item ${stopped.item}.`];
  return ["Bài làm của học sinh / a student's homework.", own, ...on].join("\n");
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
  clock_at: string | null;
  wanted_at: string | null;
  updated_at: string;
};

function setState(ctx: Ctx, id: string, state: QueueState, o: { reason?: string; detail?: unknown; gradingId?: string } = {}): void {
  ctx.db
    .prepare("UPDATE f_grading_queue SET state = ?, reason = ?, detail_json = ?, grading_id = COALESCE(?, grading_id), updated_at = ? WHERE submission_id = ?")
    .run(state, o.reason ?? null, o.detail === undefined ? null : JSON.stringify(o.detail), o.gradingId ?? null, nowIso(ctx), id);
}

/** The 30 minutes before the marked pages go to the teachers start again from `at`. */
function restartClock(ctx: Ctx, submissionId: string, at: string): void {
  ctx.db.prepare("UPDATE f_grading_queue SET clock_at = ? WHERE submission_id = ?").run(at, submissionId);
}

/** A teacher changed the score, the comment or an item. */
const touched = (g: Grading): boolean => g.scoreOverride !== undefined || g.commentBy !== undefined || g.pages.some((p) => p.items.some((i) => i.by !== undefined));
/** The teachers have this marking, or changed it: nothing a student sends later may undo it; a teacher decides. */
export const settled = (g: Grading): boolean => g.state !== "draft" || touched(g);

/**
 * The work is marked again from its stored readings: its grading is dropped and it goes back in the queue. Marking the teachers
 * have or changed is kept, and the answer is false, unless a teacher asks for it (`byTeacher`): then also what the student has.
 */
export function reopen(ctx: Ctx, submissionId: string, o: { byTeacher?: boolean } = {}): boolean {
  const g = ctx.pack.gradings.forSubmission(submissionId);
  if (g !== undefined && o.byTeacher !== true && settled(g)) return false;
  if (g) ctx.pack.gradings.discard(g.id);
  ctx.db.prepare("UPDATE f_grading_queue SET state = 'pending', reason = NULL, attempts = 0, clock_at = ?, updated_at = ? WHERE submission_id = ?").run(nowIso(ctx), nowIso(ctx), submissionId);
  return true;
}

/** A step that failed: counted, and given up (`failed`) after `MAX_ATTEMPTS`, else left in `state` to be tried again. */
export function noteFailure(ctx: Ctx, submissionId: string, attempts: number, state: QueueState): void {
  ctx.db.prepare("UPDATE f_grading_queue SET attempts = ?, state = ?, updated_at = ? WHERE submission_id = ?").run(attempts, attempts >= MAX_ATTEMPTS ? "failed" : state, nowIso(ctx), submissionId);
}

/**
 * `submission.recorded`: the submission is queued; the tick grades it once its burst of photos is over. Not what a student sent before he was
 * in their group (read back later), nor what a teacher only told him of: the teachers have that work, and ask him when they want it marked.
 */
export function onRecorded(ctx: Ctx, e: LinglotEvents["submission.recorded"]): void {
  if (modeOf(ctx) === "off") return;
  const [sub, since] = [ctx.pack.submissions.get(e.id), ctx.pack.families.readSince(e.studentId)];
  if (sub === undefined || isToldOnly(sub) || (since !== undefined && sub.receivedAt.getTime() < since.getTime())) return;
  const at = nowIso(ctx);
  ctx.db
    .prepare("INSERT OR IGNORE INTO f_grading_queue (submission_id, student_id, class_id, state, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?)")
    .run(e.id, e.studentId, e.classId, at, at);
}

/** `key.approved`, `solved.changed`: work on that book page not returned yet is graded again with the new key at the next tick (from the stored readings). */
export function onKeyApproved(ctx: Ctx, e: LinglotEvents["solved.changed"]): void {
  if (modeOf(ctx) === "off") return;
  ctx.db.prepare("INSERT OR IGNORE INTO f_grading_key_changes (key_id, book_id, page, at) VALUES (?, ?, ?, ?)").run(e.keyId, e.bookId, e.page, nowIso(ctx));
}

/** Rows of another feature's table, or none when that feature's table is not there (its feature never ran here). */
export function rowsOf<T>(ctx: Ctx, sql: string, ...args: unknown[]): T[] {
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
  const day = vnDay(ctx.clock.now());
  if (ctx.db.prepare("INSERT OR IGNORE INTO f_grading_budget_alerts (day, at) VALUES (?, ?)").run(day, nowIso(ctx)).changes === 0) return;
  const n = (ctx.db.prepare("SELECT COUNT(*) AS n FROM f_grading_queue WHERE state = 'waiting' AND reason = 'budget'").get() as { n: number }).n;
  ctx.pack.alert({
    level: "warn",
    key: `grading-budget:${day}`,
    titleVi: "Chấm bài tạm dừng: hết ngân sách AI tháng",
    detailVi: `Phần ngân sách AI tháng này dành cho chấm bài đã dùng hết, nên ${n} bài đang chờ chấm. Bài vẫn được giữ và sẽ được chấm khi sang tháng mới hoặc khi tăng phần ngân sách (cài đặt ai.featureMonthlyUsd, do Tri sửa). Nhắn “chấm bài đến đâu rồi” để xem tên các bạn đang chờ.`,
    titleEn: "Grading paused: the month's AI budget is used up",
    detailEn: `This month's share of the AI budget for grading is used up, so ${n} submissions are waiting. They are kept and will be graded in the new month or when the share is raised (setting ai.featureMonthlyUsd, changed by Tri). Send “grading status” to see which students are waiting.`,
  });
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

/** The class's book has no answers at all: a teacher cannot help, the book has to be loaded. Said once, when the first work waits for it. */
function alertNoBook(ctx: Ctx, classId: string, bookId: string, detail: string): void {
  if (ctx.db.prepare("SELECT 1 FROM f_grading_queue WHERE class_id = ? AND state = 'waiting' AND detail_json = ? LIMIT 1").get(classId, detail) !== undefined) return;
  ctx.pack.alert({
    level: "warn",
    key: `grading-no-book:${classId}:${bookId}`,
    titleVi: `Workbook lớp ${classId} chưa chấm được: chưa có đáp án sách ${bookId}`,
    detailVi: `Học sinh lớp ${classId} đã nộp Workbook nhưng chưa có trang nào của sách ${bookId} có đáp án. Bài vẫn được giữ, và được chấm ngay khi Workbook của sách này được nạp.`,
    titleEn: `The Workbooks of ${classId} cannot be marked: no answers for ${bookId}`,
    detailEn: `Students of ${classId} handed in their Workbook, but no page of ${bookId} has answers. The work is kept and is marked as soon as the Workbook of this book is loaded.`,
  });
}

// --- what the work is and which keys it needs ---------------------------------------------------------------------------------

type Plan =
  | { go: true; bookId: string; options: number[] }
  | { go: false; state: "waiting"; reason: "key"; detail: { bookId?: string; pages: number[] } }
  | { go: false; state: "skipped"; reason: string };

/**
 * Which book pages the work may be, each with an approved key or said by the teachers to have none (Vinh solves it then). Workbook: the pages set for this very work (`setFor`), every one
 * with a key (else it waits for them, and the teachers are asked through `key.missing`); when that is not sure, every page of the
 * class's book that has a key. Supplementary work is graded only when its title names pages that all have a key.
 */
function planOf(ctx: Ctx, sub: Submission, kind: "workbook" | "supplementary", set: WorkSet): Plan {
  const bookId = ctx.pack.books.of(sub.classId);
  if (bookId === undefined) return kind === "workbook" ? { go: false, state: "waiting", reason: "key", detail: { pages: [] } } : { go: false, state: "skipped", reason: "no-key" };
  const pages = set.pages.map((s) => s.page);
  if (set.sure && pages.length > 0) {
    const missing = pages.filter((p) => keyOf(ctx, bookId, p) === undefined && !solvesHimself(ctx, bookId, p));
    if (missing.length === 0) return { go: true, bookId, options: pages };
    return kind === "workbook" ? { go: false, state: "waiting", reason: "key", detail: { bookId, pages: missing } } : { go: false, state: "skipped", reason: "no-key" };
  }
  if (kind === "supplementary") return { go: false, state: "skipped", reason: "no-key" };
  const options = [...new Set([...ctx.pack.keys.approvedPages(bookId), ...ctx.pack.solved.nonePages(bookId)])].sort((a, b) => a - b);
  return options.length > 0 ? { go: true, bookId, options } : { go: false, state: "waiting", reason: "key", detail: { bookId, pages } };
}

/** Waits for keys; the teachers are asked (`key.missing`) each time what is missing changes, never on every tick. */
function waitForKeys(ctx: Ctx, row: QueueRow, detail: { bookId?: string; pages: number[] }): void {
  const before = row.state === "waiting" && row.reason === "key" ? row.detail_json : null;
  const now = JSON.stringify(detail);
  if (before !== now) {
    if (detail.bookId === undefined) ctx.pack.emit("key.missing", { classId: row.class_id });
    else if (detail.pages.length === 0) alertNoBook(ctx, row.class_id, detail.bookId, now);
    else for (const page of detail.pages) ctx.pack.emit("key.missing", { classId: row.class_id, bookId: detail.bookId, page });
  }
  setState(ctx, row.submission_id, "waiting", { reason: "key", detail });
}

// --- pages ------------------------------------------------------------------------------------------------------------------

/** Why a photo or file gave no page, as stored in `error_json`. */
type FailedPage = PageError["error"] & { file: boolean };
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
  found_json: string | null;
};

const pageRows = (ctx: Ctx, submissionId: string): PageRow[] =>
  ctx.db.prepare("SELECT * FROM f_grading_pages WHERE submission_id = ? ORDER BY idx").all(submissionId) as PageRow[];

const asPage = (r: PageRow): Page => ({ path: r.path ?? "", width: r.width ?? 0, height: r.height ?? 0, hash: r.hash ?? "", from: { mediaPath: r.path ?? "" } });
const isGood = (r: PageRow): boolean => r.error_json === null && r.path !== null && r.hash !== null;
/** A page of this work to mark: it gave a picture and is not a photo sent twice. */
const isOwn = (r: PageRow): boolean => isGood(r) && r.duplicate_of === null;
/** The page is read again at the next pass, and looked for again where it was found to be none of the book's. */
function forgetReading(ctx: Ctx, r: PageRow): void {
  ctx.db
    .prepare("UPDATE f_grading_pages SET extraction_json = NULL, read_page = NULL, found_json = CASE WHEN json_extract(found_json, '$.page') IS NULL THEN NULL ELSE found_json END WHERE submission_id = ? AND idx = ?")
    .run(r.submission_id, r.idx);
}
type Found = { book: string; page: number | null; foreign?: true };
const foundIn = (r: PageRow, bookId: string): Found | undefined => {
  const f = r.found_json === null ? undefined : (JSON.parse(r.found_json) as Found);
  return f?.book === bookId ? f : undefined;
};
/** The page of this book the picture was found to show, null for none of them; undefined when it was not looked for. */
const foundOn = (r: PageRow, bookId: string): number | null | undefined => foundIn(r, bookId)?.page;
/**
 * The homework these very files were handed in as, when it is marked. The same file (it is named after what is in it), not a picture
 * like it: two children's scans of one page look nearly the same.
 */
export function markedAlready(ctx: Ctx, pages: readonly Page[]): Grading | undefined {
  const holding = ctx.db.prepare("SELECT DISTINCT submission_id AS id FROM f_grading_pages WHERE instr(path, ?) > 0 AND removed_at IS NULL");
  const works = pages.map((p) => (holding.all(`${basename(p.from.mediaPath, extname(p.from.mediaPath))}-`) as { id: string }[]).map((r) => r.id));
  const all = (works[0] ?? []).filter((id) => works.every((w) => w.includes(id)));
  return all.flatMap((id) => ctx.pack.gradings.forSubmission(id) ?? ctx.pack.gradings.markedAgain({ submissionId: id }) ?? []).findLast((g) => g.state !== "held");
}

/** What he says of work he is marking again (`gradings.markedAgain`). No refusal: how it stands. */
export const stillMarking = (name: string): Bi => ({ vi: `Bài của ${name} {{me}} đang đọc và chấm lại, chưa xong ạ. Xong {{me}} gửi vào nhóm giáo viên.`, en: `I am reading and marking ${name}'s work again; it is not finished yet. It comes to the teachers' group when it is.` });

/** What he says of work whose photos were deleted (`sweepPages`): it can neither be shown nor read again. */
export function photosGone(ctx: Ctx, g: Grading): Bi | undefined {
  if (ctx.db.prepare("SELECT 1 FROM f_grading_pages WHERE submission_id = ? AND removed_at IS NOT NULL").get(g.submissionId) === undefined) return undefined;
  const name = nameOf(ctx, g.studentId);
  return { vi: `Bài này của ${name} quá ${MEDIA_KEEP_DAYS} ngày rồi nên {{me}} không còn giữ ảnh ạ, điểm vẫn như cũ.`, en: `This work of ${name}'s is more than ${MEDIA_KEEP_DAYS} days old, so I no longer have its photos; the score stays as it was.` };
}

const saysUnreadable = (p: AnswersPage): boolean => p.unreadable === true && p.exercises.length === 0;

/** The vision tier read the page and found nothing it could read on it (blurred or dark). */
function unreadableRead(r: PageRow): boolean {
  if (r.extraction_json === null) return false;
  const read = answersPageSchema.safeParse(JSON.parse(r.extraction_json));
  return read.success && saysUnreadable(read.data);
}

/** A photo or page of the work that gave nothing to read. Pages taken over from an earlier photo have a number below 0. */
const isLost = (r: PageRow): boolean => r.idx >= 0 && (r.error_json !== null || unreadableRead(r));

/** The last answer on the sheets of the work read before this one. */
function stoppedAt(ctx: Ctx, row: PageRow): ExtractedAnswer | undefined {
  const before = pageRows(ctx, row.submission_id).filter((r) => r.idx < row.idx && r.extraction_json !== null).at(-1);
  return before === undefined ? undefined : answersOf(answersPageSchema.parse(JSON.parse(before.extraction_json as string))).at(-1);
}

const attachmentsOf = (ctx: Ctx, submissionId: string): AttachmentRef[] =>
  rowsOf<{ attachments_json: string }>(ctx, "SELECT attachments_json FROM f_submissions_media WHERE submission_id = ? ORDER BY at, rowid", submissionId).flatMap((r) =>
    (JSON.parse(r.attachments_json) as AttachmentRef[]).filter(isPhotoOrFile),
  );

type Made = { result: Page | PageError; file: boolean };

/** The pages of one photo or file, the `index`-th of the work (from 1), or why it gave none. */
async function openOne(ctx: Ctx, att: AttachmentRef, index: number, set: GradingSettings): Promise<Made[]> {
  let file;
  try {
    file = await ctx.media.get(att);
  } catch (err) {
    if (!(err instanceof MediaError)) throw err;
    const error = { code: "unreadable" as const, index, vi: "tệp không tải về được", en: "the file could not be downloaded" };
    return [{ result: { error, from: { mediaPath: "" } }, file: att.kind === "file" }];
  }
  const isFile = file.mime === "application/pdf" || att.kind === "file";
  const got = await pagesOf([{ path: file.path, mime: file.mime }], { outDir: join(dirname(file.path), PAGES_DIR), maxPdfPages: set.maxPdfPages, keepLines: true });
  return got.map((r) => ({ result: isPage(r) ? r : { ...r, error: { ...r.error, index } }, file: isFile }));
}

/** The pages of all that came with a work. */
async function openAll(ctx: Ctx, sub: Submission, set: GradingSettings): Promise<Made[]> {
  const made: Made[] = [];
  for (const [i, att] of attachmentsOf(ctx, sub.id).entries()) made.push(...(await openOne(ctx, att, i + 1, set)));
  return made;
}

/**
 * Opens what came with a work once more, for a teacher who has it marked again: he starts from the photos as they were sent, not from what
 * he cut out of them. When one of them cannot be had any more, all stay as they are.
 */
export async function openAgain(ctx: Ctx, sub: Submission): Promise<void> {
  const made = await openAll(ctx, sub, settingsOf(ctx, sub.classId));
  const had = new Set(pageRows(ctx, sub.id).flatMap((r) => (r.idx >= 0 && isGood(r) ? [r.hash] : [])));
  if (made.filter((m) => isPage(m.result)).length < Math.max(1, had.size)) return;
  ctx.db.transaction(() => {
    ctx.db.prepare("DELETE FROM f_grading_pages WHERE submission_id = ? AND idx >= 0").run(sub.id);
    keepPages(ctx, sub, made);
  })();
}

/**
 * Makes the pages of a submission once (downloaded, upright, PDFs drawn) and stores them; later ticks read the stored
 * rows. Returns the rows; empty when the submission carried no photo or file.
 */
async function makePages(ctx: Ctx, sub: Submission, set: GradingSettings): Promise<PageRow[]> {
  const stored = pageRows(ctx, sub.id);
  if (stored.length > 0) return stored;
  const made = await openAll(ctx, sub, set);
  ctx.db.transaction(() => keepPages(ctx, sub, made))();
  return pageRows(ctx, sub.id);
}

/** Stores the pages of a submission. One that is the same picture as a page already made for this student and class (a re-sent photo) is marked as a duplicate of it. */
function keepPages(ctx: Ctx, sub: Submission, made: readonly Made[]): void {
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
  const at = nowIso(ctx);
  const kept: Page[] = [];
  made.forEach(({ result, file }, idx) => {
    if (!isPage(result)) {
      const error: FailedPage = { ...result.error, file };
      ctx.db.prepare("INSERT OR IGNORE INTO f_grading_pages (submission_id, idx, error_json, created_at) VALUES (?, ?, ?, ?)").run(sub.id, idx, JSON.stringify(error), at);
      return;
    }
    const again = earlier.find((r) => samePage(asPage(r), result))?.submission_id ?? (kept.some((k) => samePage(k, result)) ? sub.id : null);
    if (again === null) kept.push(result);
    ctx.db
      .prepare("INSERT OR IGNORE INTO f_grading_pages (submission_id, idx, path, width, height, hash, duplicate_of, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(sub.id, idx, result.path, result.width, result.height, result.hash, again, at);
  });
}

/**
 * Finds which page of the class's workbook each photo not read yet shows (`find-page.ts`) and keeps the page alone in its place; an open
 * book gives a second page, after the others. `likely`: the pages set for this work; of an open book only those are the homework.
 */
async function findAll(ctx: Ctx, { id: submissionId, classId }: Submission, bookId: string, likely: readonly number[]): Promise<"ok" | "budget"> {
  const recent = pagesLately(ctx, classId, bookId);
  for (const { idx } of pageRows(ctx, submissionId)) {
    const rows = pageRows(ctx, submissionId);
    const r = rows.find((x) => x.idx === idx) as PageRow;
    if (!isOwn(r) || r.extraction_json !== null || foundOn(r, bookId) !== undefined) continue;
    // Homework is mostly pages that follow one another.
    const beside = rows.flatMap((x) => foundOn(x, bookId) ?? []).flatMap((p) => [p - 1, p + 1]);
    if (!budgetLeft(ctx)) return "budget";
    let found;
    try {
      found = await findPages(ctx, asPage(r), bookId, [...likely, ...beside], recent);
    } catch (err) {
      if (isBudgetError(err)) return "budget";
      throw err;
    }
    if (found === undefined) return "ok";
    const set = found.filter((f) => f.page !== undefined && likely.includes(f.page));
    ctx.db.transaction(() => {
      for (const [i, { picture, page, foreign }] of (set.length > 0 ? set : found).entries()) {
        const at = [picture.path, picture.width, picture.height, JSON.stringify({ book: bookId, page: page ?? null, ...(foreign ? { foreign } : {}) } satisfies Found)];
        if (i === 0) ctx.db.prepare("UPDATE f_grading_pages SET path = ?, width = ?, height = ?, found_json = ? WHERE submission_id = ? AND idx = ?").run(...at, r.submission_id, r.idx);
        else {
          ctx.db
            .prepare("INSERT INTO f_grading_pages (path, width, height, found_json, submission_id, idx, hash, created_at) SELECT ?, ?, ?, ?, submission_id, MAX(0, MAX(idx) + 1), ?, ? FROM f_grading_pages WHERE submission_id = ?")
            .run(...at, r.hash, nowIso(ctx), r.submission_id);
        }
      }
    })();
  }
  return "ok";
}

/**
 * The page's reading by the vision tier, or why there is none. Never `essential`: grading waits for the budget instead. A page that was
 * found is read against its own exercises alone; `sure`: the pages this work is about were named.
 */
async function readPage(ctx: Ctx, row: PageRow, bookId: string, options: number[], sure: boolean, unsureBelow: number): Promise<"ok" | "budget" | "failed"> {
  if (!budgetLeft(ctx)) return "budget";
  const found = foundOn(row, bookId);
  const offered = found === undefined ? options : options.filter((p) => p === found);
  let looks: Looks | undefined;
  const keep = (read: AnswersPage, page: number | null): void =>
    void ctx.db
      .prepare("UPDATE f_grading_pages SET extraction_json = ?, read_page = ?, looks_json = ? WHERE submission_id = ? AND idx = ?")
      .run(JSON.stringify(read), page, looks === undefined ? null : JSON.stringify(looks), row.submission_id, row.idx);
  // Nothing to read on a page that is only a text. One without a key is read when its key is there: that is asked for first.
  const own = found == null ? undefined : keyOf(ctx, bookId, found);
  if (found != null && (own === undefined ? offered.length === 0 && !sure : own.items.length === 0)) {
    keep({ top: "top", sheet: null, page: own === undefined ? null : found, printed: found, exercises: [] }, own === undefined ? null : found);
    return "ok";
  }
  const system = extractSystem(offered.map((p) => ({ page: p, key: keyOf(ctx, bookId, p) })), found === null ? stoppedAt(ctx, row) : undefined);
  const printed = found == null ? undefined : ctx.pack.library.workbookPages(bookId).find((p) => p.page === found)?.path;
  const look = async (path: string): Promise<AnswersPage> => {
    const got = await readWhole(ctx.ai, path, system, printed);
    // It was said of a clear sheet: looked at once more before the page counts as lost.
    return saysUnreadable(got) ? readWhole(ctx.ai, path, system, printed) : got;
  };
  try {
    const sent = asPage(row);
    const { page, got } = found === undefined ? await standing(ctx, sent, look) : { page: sent, got: await look(sent.path) };
    if (page.path !== sent.path) ctx.db.prepare("UPDATE f_grading_pages SET path = ?, width = ?, height = ? WHERE submission_id = ? AND idx = ?").run(page.path, page.width, page.height, row.submission_id, row.idx);
    const is = found !== undefined ? (offered[0] ?? null) : got.page != null && options.includes(got.page) ? got.page : null;
    const key = is === null ? undefined : keyOf(ctx, bookId, is);
    const read = (await asTyped(page, got)) ?? (await readClosely(ctx, page, key ?? asRead(got), got, unsureBelow, () => look(page.path), printed, (l) => { looks = l; }));
    keep(found === undefined ? read : { ...read, page: is, printed: found }, is);
    return "ok";
  } catch (err) {
    if (isBudgetError(err)) return "budget";
    if (aiIsAway(err)) throw err;
    ctx.log.warn({ err: msgOf(err), submission: row.submission_id, page: row.idx }, "workbook page not read by the vision tier");
    return "failed";
  }
}

/** The book pages being solved right now: another piece with the same page waits for the answers. */
const solving = new Map<string, Promise<unknown>>();

/** Solves these pages, one piece at a time where two have the same page. */
async function solvePages(ctx: Ctx, rows: readonly PageRow[], bookId: string, pages: readonly number[]): Promise<"ok" | "budget"> {
  const keys = pages.map((p) => `${bookId}|${p}`);
  for (let at = keys.find((k) => solving.has(k)); at !== undefined; at = keys.find((k) => solving.has(k))) await solving.get(at)?.catch(() => undefined);
  const work = solveNow(ctx, rows, bookId, pages);
  for (const k of keys) solving.set(k, work);
  try {
    return await work;
  } finally {
    for (const k of keys) solving.delete(k);
  }
}

/**
 * Solves book pages the teachers have no key of, from the student's photos of them, and keeps the answers as Vinh's own provisional
 * keys. One call for all the photos; a page already solved from a whole photo is not solved again.
 */
async function solveNow(ctx: Ctx, rows: readonly PageRow[], bookId: string, pages: readonly number[]): Promise<"ok" | "budget"> {
  const todo = pages.filter((p) => solvesHimself(ctx, bookId, p) && ctx.pack.solved.forPage(bookId, p)?.cut !== false);
  const photos = rows.filter(isOwn).slice(0, 10);
  if (todo.length === 0 || photos.length === 0) return "ok";
  if (!budgetLeft(ctx)) return "budget";
  try {
    const got = await solvePictures(ctx, photos.map((r) => r.path ?? ""), ` Các trang sách có thể là / the book pages these may be: ${todo.join(", ")}.`);
    for (const page of todo) {
      const parts = got.filter((g) => g.page === page && g.items.length > 0);
      const items = surest(parts.flatMap((g) => g.items));
      if (items.length > 0) ctx.pack.solved.save(bookId, page, items, parts.length === 1 && parts[0]?.cut === true);
    }
  } catch (err) {
    if (isBudgetError(err)) return "budget";
    throw err;
  }
  return "ok";
}

/** One photo of a keyed page with the answers read on it (what the student said when asked in place of an unclear reading). */
type ReadPage = { row: PageRow; key: AnswerKey; answers: ExtractedAnswer[] };

/** Every key of the book, as it was printed there or approved by its teachers. */
export const approvedKeys = (ctx: Ctx, bookId: string): AnswerKey[] => ctx.pack.keys.approvedPages(bookId).flatMap((page) => ctx.pack.keys.forPage(bookId, page) ?? []);

/** The keyed pages of the work, in order, and the photos that match no key page. `named`: the pages that were set for it. */
function readPages(ctx: Ctx, rows: PageRow[], bookId: string, said: readonly Said[], named: readonly number[]): { keyed: ReadPage[]; unknown: { row: PageRow; answers: ExtractedAnswer[] }[]; unreadable: number[] } {
  const out = { keyed: [] as ReadPage[], unknown: [] as { row: PageRow; answers: ExtractedAnswer[] }[], unreadable: [] as number[] };
  const keyed = (row: PageRow, key: AnswerKey, answers: readonly ExtractedAnswer[]): ReadPage => ({
    row,
    key,
    answers: byKeyNumbers(key.items, answers).map((a) => {
      const own = said.find((s) => s.page === key.page && labelKey(s) === labelKey(a));
      return own === undefined ? a : { exercise: a.exercise, item: a.item, answer: own.answer, confidence: 1, said: true, ...(a.box !== undefined ? { box: a.box } : {}) };
    }),
  });
  for (const r of rows) {
    if (!isOwn(r) || r.extraction_json === null) continue;
    if (unreadableRead(r)) {
      out.unreadable.push(r.idx);
      continue;
    }
    const answers = answersOf(answersPageSchema.parse(JSON.parse(r.extraction_json)));
    const key = r.read_page === null ? undefined : keyOf(ctx, bookId, r.read_page);
    if (key === undefined) out.unknown.push({ row: r, answers });
    else out.keyed.push(keyed(r, key, answers));
  }
  // Only a sheet of the student's own is looked for in the keys: a page of another book has a "Grammar 2" as well.
  const own = out.unknown.map((u) => (foundIn(u.row, bookId)?.foreign === true ? [] : u.answers));
  if (own.some((answers) => answers.length > 0)) {
    const found = placeAnswers(own, approvedKeys(ctx, bookId), named);
    out.unknown = out.unknown.flatMap(({ row, answers }, i) => {
      if (own[i]?.length === 0) return [{ row, answers }];
      const { placed, rest } = found[i] ?? { placed: [], rest: [] };
      out.keyed.push(...placed.map((p) => keyed(row, p.key, p.answers)));
      return placed.length > 0 && rest.length === 0 ? [] : [{ row, answers: rest }];
    });
  }
  return out;
}

/** The items each photo is marked for. An item no photo of its page shows goes with the last one. */
export function itemsPerPhoto<P extends { key: Pick<AnswerKey, "page" | "items">; answers: ExtractedAnswer[] }>(pages: readonly P[]): Map<P, Set<string>> {
  const out = new Map<P, Set<string>>(pages.map((p) => [p, new Set()]));
  for (const page of new Set(pages.map((p) => p.key.page))) {
    const photos = pages.filter((p) => p.key.page === page);
    for (const k of photos[0]?.key.items ?? []) {
      const on = photos.at(countsOn(photos.map((p) => p.answers), labelKey(k)));
      if (on) out.get(on)?.add(labelKey(k));
    }
  }
  return out;
}

/** Puts an answer on this page to the judge, beside the question as the book prints it. */
export function asker(ctx: Ctx, bookId: string, key: Pick<AnswerKey, "page" | "items">): (i: { exercise: string; item: string; answer: string }) => Asked | undefined {
  const printed = printedQuestions(ctx, bookId, key.page);
  const items = new Map(key.items.map((k) => [labelKey(k), k]));
  const told = new Map(key.items.flatMap((k) => { const t = printed.get(labelKey(k))?.instruction; return t === undefined ? [] : [[normalizeLabel(k.exercise), t] as const]; }));
  // Not read from the book: what all exercises of the page ask for.
  const tasks = printed.size > 0 ? undefined : ctx.pack.library.workbookPages(bookId).find((p) => p.page === key.page)?.tasks;
  return (i) => {
    const k = items.get(labelKey(i));
    const [instruction, question] = [told.get(normalizeLabel(i.exercise)) ?? tasks, printed.get(labelKey(i))?.question];
    return k && askedOf(k, i.answer, { about: `${bookId} ${key.page}`, ...(instruction ? { instruction } : {}), ...(question ? { question } : {}) });
  };
}

/** The answers on these pages that are not the key's go to the judge, all of a piece at once. */
async function judgeAll(ctx: Ctx, bookId: string, pages: readonly ReadPage[]): Promise<void> {
  const open = pages.map((p) => ({ p, answers: p.key.items.flatMap((k) => p.answers.filter((a) => labelKey(a) === labelKey(k)).flatMap((a) => [a, ...(a.other === undefined ? [] : [{ ...a, answer: a.other }])]).filter((a) => needsJudge(k, a.answer))) })).filter((x) => x.answers.length > 0);
  for (const { p } of open) await readQuestions(ctx, bookId, p.key);
  await judgeNew(ctx, open.flatMap(({ p, answers }) => { const ask = asker(ctx, bookId, p.key); return answers.flatMap((a) => ask(a) ?? []); }));
}

/**
 * The graded pages, scored in code against the current approved keys. Only the exercises that were set count, when they were
 * named. When they were not, an exercise left blank as a whole beside others that were done is not counted and left to the
 * teacher (it may not have been set); so is a page with nothing on it that only lay open beside the homework. A page matched to
 * no key page is all unsure with no page number: the teacher's too. An exercise begun on another photo of its page is begun on
 * this one.
 */
function build(ctx: Ctx, rows: PageRow[], bookId: string, set: GradingSettings, o: { set: readonly SetPage[]; said: readonly Said[] }): { pages: GradedPage[]; versions: string[]; unreadable: number[] } {
  const read = readPages(ctx, rows, bookId, o.said, o.set.map((s) => s.page));
  const mine = itemsPerPhoto(read.keyed);
  const pages: GradedPage[] = [];
  const versions = new Set<string>();
  const lost = rows.some(isLost);
  for (const p of read.keyed) {
    const named = o.set.find((s) => s.page === p.key.page)?.exercises?.map(normalizeLabel);
    const known = named !== undefined && p.key.items.some((k) => named.includes(normalizeLabel(k.exercise)));
    const items = p.key.items.filter((k) => mine.get(p)?.has(labelKey(k)) === true && (!known || named.includes(normalizeLabel(k.exercise))));
    if (items.length === 0) continue;
    versions.add(p.key.id);
    const ask = asker(ctx, bookId, p.key);
    const begun = exercisesBegun(read.keyed.flatMap((x) => (x.key.page === p.key.page ? x.answers : [])));
    const graded = scoreItems({ items }, p.answers, {
      strictSpelling: set.strictSpelling,
      unsureBelow: set.unsureBelow,
      begun,
      lost,
      judge: (i) => { const x = ask(i); return x && judged(ctx, x); },
    }).items;
    const beside = !o.set.some((s) => s.page === p.key.page) && read.keyed.some((x) => x.row.hash === p.row.hash && x.answers.some((a) => a.answer.trim() !== ""));
    pages.push({ page: p.key.page, hash: p.row.hash ?? "", path: p.row.path ?? "", items: known ? graded : leaveBlankExercises(graded, begun, beside) });
  }
  for (const u of read.unknown) {
    const items = u.answers.map((a): Graded => ({ exercise: a.exercise, item: a.item, answer: a.answer, verdict: "unsure", confidence: a.confidence, ...(a.box !== undefined ? { box: a.box } : {}) }));
    pages.push({ hash: u.row.hash ?? "", path: u.row.path ?? "", items });
  }
  return { pages, versions: [...versions], unreadable: read.unreadable };
}

/** Nothing written there, or nothing seen of it: the photo may not show it. */
export const isBlank = (i: Graded): boolean => i.answer.trim() === "" && i.unclear !== true;

/** Exercises with no answer at all on a page where others were done (or `beside` one, on its photo): not counted until a teacher says they were set, nor asked about. */
function leaveBlankExercises(items: Graded[], begun: ReadonlySet<string>, beside: boolean): Graded[] {
  if (begun.size === 0 && !beside && items.every(isBlank)) return items;
  return items.map((i) => {
    if (begun.has(normalizeLabel(i.exercise)) || i.verdict !== "wrong") return i;
    const left: Graded = { ...i, verdict: "unsure" };
    delete left.doubt;
    delete left.unclear;
    return left;
  });
}

/** The exercises with no answer at all that were left out, for the line to the teachers. */
export const blankExercises = (g: Pick<Grading, "pages">): { page: number; exercise: string }[] =>
  g.pages.flatMap((p) => (p.page === undefined ? [] : [...new Set(p.items.filter((i) => i.verdict === "unsure" && isBlank(i)).map((i) => i.exercise))].map((exercise) => ({ page: p.page as number, exercise }))));

/** How many photos or pages of the work could not be read, for the line to the teachers. */
export const unreadPages = (ctx: Ctx, submissionId: string): number => pageRows(ctx, submissionId).filter(isLost).length;

/** "Ảnh 2: ảnh nhỏ quá, không đọc rõ chữ" for each photo or file that gave no page, then each page that could not be read. */
function problemsOf(rows: PageRow[], unreadable: number[]): Bi[] {
  const label = (file: boolean): Bi => (file ? { vi: "Tệp", en: "File" } : { vi: "Ảnh", en: "Photo" });
  const out: Bi[] = [];
  const seen = new Set<string>();
  // Pages taken over from an earlier photo come first with a number below 0: their problems were told then.
  const own = rows.filter((r) => r.idx >= 0);
  for (const r of own) {
    if (r.error_json !== null) {
      const e = JSON.parse(r.error_json) as FailedPage;
      const l = label(e.file);
      const line = { vi: `${l.vi} ${e.index}: ${e.vi}`, en: `${l.en} ${e.index}: ${e.en}` };
      if (!seen.has(line.vi)) out.push(line);
      seen.add(line.vi);
    }
  }
  for (const idx of unreadable) {
    const n = own.findIndex((r) => r.idx === idx) + 1;
    out.push({ vi: `Trang ${n}: ảnh mờ hoặc tối quá, không đọc rõ chữ`, en: `Page ${n}: the photo is too blurred or dark to read` });
  }
  return out;
}

/** How Vinh calls himself to a student ("thầy"). */
export const selfToStudent = (ctx: Ctx): Bi => ({ vi: personaOf(ctx.pack.settings).studentSelf, en: "I" });

const NO_COMMENT: Bi = { vi: "", en: "" };

/** The comment that stands under marked work: what a teacher gave him to write, else his own while he is to write one. */
export const commentShown = (ctx: Ctx, g: Grading): Bi => (g.commentBy !== undefined || ctx.settings.get<GradingSettings>(g.classId).commentVoice !== "none" ? g.comment : NO_COMMENT);

/** The comment of graded pages (`comment.ts`): the writer tier's, checked against the facts, else the template's; empty while teachers write it. */
export async function commentOf(ctx: Ctx, classId: string | undefined, pages: readonly GradedPage[], score: number | undefined, o: { listed?: boolean } = {}): Promise<Bi> {
  const persona = personaOf(ctx.pack.settings);
  const voice = ctx.settings.get<GradingSettings>(classId).commentVoice;
  if (voice === "none") return NO_COMMENT;
  // In Vinh's own voice he calls himself as he does with students ("thầy").
  const title = voice === "persona" ? persona.studentSelf : (ctx.pack.people.titleOf(ctx.pack.people.gvOf(classId ?? "") ?? "") ?? "cô");
  const rules = ctx.pack.notebook.rulesForFamilyText(classId);
  const facts: CommentFacts = { ...commentFactsOf(pages, score, voice, title), ...(rules.length > 0 ? { rules } : {}), ...(o.listed === true ? { listed: true } : {}) };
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
/** A copy is drawn anew each time it is sent, so it is only needed until that message has gone out. */
const ANNOTATED_KEEP_DAYS = 7;

/**
 * Draws a grading's pages with the red marks (`src/grading/annotate.ts`), the student's name on each; the score and the comment
 * go on the first page. Returns the PNG files, in page order; a page whose file is gone is skipped. Throws when a stored page
 * could not be drawn, so a caller never sends a partial set (every failure is logged first).
 */
export async function drawGrading(ctx: Ctx, g: Grading): Promise<string[]> {
  const out: string[] = [];
  const failed: number[] = [];
  for (const [i, p] of g.pages.entries()) {
    // Answers to two pages of the book on one sheet: it is drawn once, with all of them.
    if (g.pages.findIndex((x) => x.path === p.path) < i) continue;
    const row = ctx.db.prepare("SELECT width, height, extraction_json FROM f_grading_pages WHERE path = ? AND removed_at IS NULL LIMIT 1").get(p.path) as { width: number; height: number; extraction_json: string | null } | undefined;
    if (row === undefined) continue;
    const first = out.length === 0;
    const file = join(dirname(p.path), ANNOTATED_DIR, `${g.id}-${i + 1}.png`);
    const comment = first ? commentShown(ctx, g).vi : undefined;
    const score = first && g.score !== undefined ? formatScore(g.score, "vi") : undefined;
    try {
      const sheet = sheetOf(row.extraction_json === null ? undefined : answersPageSchema.safeParse(JSON.parse(row.extraction_json)).data);
      await annotate({ page: { path: p.path, width: row.width, height: row.height }, items: g.pages.flatMap((x) => (x.path === p.path ? x.items : [])), sheet, name: nameOf(ctx, g.studentId), out: file, score, comment });
      out.push(file);
    } catch (err) {
      ctx.log.warn({ err: msgOf(err), grading: g.id, page: i + 1 }, "graded page not drawn");
      failed.push(i + 1);
    }
  }
  if (failed.length > 0) throw new Error(`grading ${g.id}: page ${failed.join(", ")} of ${g.pages.length} not drawn`);
  return out;
}

// --- one submission ---------------------------------------------------------------------------------------------------------

/**
 * A photo sent later for the same homework makes one piece of work with what came before, while that is still Vinh's draft: the
 * earlier pages move over and their grading is dropped. Marking the teachers have or changed is kept and returned: the new photo
 * is theirs to decide about. They have decided when they asked for it (`wantedAt`) after that marking.
 */
function takeEarlier(ctx: Ctx, sub: Submission, wantedAt: string | null): Grading | undefined {
  if (sub.assignmentId === undefined) return undefined;
  const earlier = ctx.db
    .prepare(
      `SELECT q.submission_id FROM f_grading_queue q JOIN p_linglot_submissions s ON s.id = q.submission_id
       WHERE q.student_id = ? AND q.class_id = ? AND q.state = 'graded' AND s.assignment_id = ? AND q.submission_id <> ? ORDER BY q.created_at, q.rowid`,
    )
    .all(sub.studentId, sub.classId, sub.assignmentId, sub.id) as { submission_id: string }[];
  const found = earlier.flatMap(({ submission_id: id }) => ctx.pack.gradings.forSubmission(id) ?? []);
  const kept = found.find((g) => settled(g) && (wantedAt === null || g.createdAt.toISOString() > wantedAt));
  if (kept) return kept;
  for (const g of found.filter((x) => !settled(x))) {
    const id = g.submissionId;
    const rows = pageRows(ctx, id).filter((r) => isOwn(r) && !unreadableRead(r));
    const first = Math.min(0, ...pageRows(ctx, sub.id).map((r) => r.idx)) - rows.length;
    const put = ctx.db.prepare(
      `INSERT OR IGNORE INTO f_grading_pages (submission_id, idx, path, width, height, hash, extraction_json, read_page, found_json, created_at)
       SELECT ?, ?, path, width, height, hash, extraction_json, read_page, found_json, created_at FROM f_grading_pages WHERE submission_id = ? AND idx = ?`,
    );
    rows.forEach((r, i) => put.run(sub.id, first + i, id, r.idx));
    ctx.pack.gradings.discard(g.id);
    moveQuestion(ctx, id, sub.id);
    setState(ctx, id, "skipped", { reason: "merged" });
  }
  return undefined;
}

/** Pages printed with a number that is none of those offered: when the pages set are not sure, their keys are asked for. */
const printedPages = (rows: PageRow[]): number[] => [
  ...new Set(
    rows.flatMap((r) => {
      if (r.read_page !== null || r.extraction_json === null || !isOwn(r)) return [];
      const printed = answersPageSchema.safeParse(JSON.parse(r.extraction_json)).data?.printed;
      return printed === null || printed === undefined ? [] : [printed];
    }),
  ),
];

/**
 * Grades one queued submission as far as it can go now: its burst must be over, its work a workbook (or supplementary work
 * with keys), its keys approved and the month's budget not used up. Every page is read once; a page already graded for this
 * student is not graded again. Then the student is asked about what could not be read; `flow.ts` sends the marked pages on.
 */
async function gradeOne(ctx: Ctx, row: QueueRow): Promise<void> {
  const started = nowIso(ctx);
  const sub = ctx.pack.submissions.get(row.submission_id);
  if (!sub) return setState(ctx, row.submission_id, "skipped", { reason: "gone" });
  const burst = rowsOf<{ state: string; kind: string | null }>(ctx, "SELECT state, kind FROM f_submissions_bursts WHERE submission_id = ?", sub.id)[0];
  if (burst !== undefined && burst.state !== "done") return; // more photos may still come, or they are being sorted
  if (!ctx.pack.classes.get(sub.classId)) return setState(ctx, sub.id, "skipped", { reason: "no-class" });
  const wanted = row.wanted_at !== null;
  // Handed in after the week closed: not done, unless a teacher counts it within the next week.
  if (sub.closed && !wanted) return ctx.clock.now().getTime() - sub.receivedAt.getTime() > 7 * DAY_MS ? setState(ctx, sub.id, "skipped", { reason: "closed" }) : undefined;
  const assignment = assignmentOf(ctx, sub);
  const kind = assignment?.kind ?? burst?.kind ?? undefined;
  if (kind !== "workbook" && kind !== "supplementary") return setState(ctx, sub.id, "skipped", { reason: "not-workbook" });
  // The teacher marks this student's Workbook by hand this week (hand-marked): it stays as it is, unmarked by the bot.
  if (kind === "workbook" && !wanted && ctx.pack.handMarked.holds(sub.classId, sub.isoWeek, sub.studentId)) return;
  const pagesSet = setFor(ctx, sub, assignment);
  const plan = planOf(ctx, sub, kind, pagesSet);
  if (!plan.go) {
    if (plan.state === "waiting") return waitForKeys(ctx, row, plan.detail);
    return setState(ctx, sub.id, "skipped", { reason: plan.reason });
  }
  const set = settingsOf(ctx, sub.classId);
  let rows = pageRows(ctx, sub.id);
  const sure = pagesSet.sure && pagesSet.pages.length > 0;
  const printedBefore = rows.filter((r) => printedPages([r]).some((p) => solvesHimself(ctx, plan.bookId, p)));
  // A page read before its key came is read again now that its exercises are known.
  for (const r of rows) if (r.read_page === null && printedPages([r]).some((p) => plan.options.includes(p))) forgetReading(ctx, r);
  rows = pageRows(ctx, sub.id);
  const unread = (rs: PageRow[]): PageRow[] => rs.filter((r) => isOwn(r) && r.extraction_json === null);
  if (rows.length === 0 || unread(rows).length > 0) {
    const noBudget = (): void => {
      setState(ctx, sub.id, "waiting", { reason: "budget" });
      alertBudget(ctx);
    };
    if (!budgetLeft(ctx)) return noBudget();
    rows = await makePages(ctx, sub, set);
    if (rows.length === 0) return setState(ctx, sub.id, "skipped", { reason: "no-pages" });
    if ((await findAll(ctx, sub, plan.bookId, sure ? plan.options : [])) === "budget") return noBudget();
    rows = pageRows(ctx, sub.id);
    // Pages without a key are solved first, so that the answers are read against their exercises.
    const first = sure ? await solvePages(ctx, unread(rows), plan.bookId, plan.options) : await solvePages(ctx, printedBefore, plan.bookId, printedPages(printedBefore));
    if (first === "budget") return noBudget();
    for (let again = false; ; again = true) {
      for (const r of unread(rows)) {
        const got = await readPage(ctx, r, plan.bookId, plan.options, sure, set.unsureBelow);
        if (got === "budget") return noBudget();
        if (got === "failed") throw new Error(`page ${r.idx} of submission ${sub.id} was not read`);
      }
      rows = pageRows(ctx, sub.id);
      // Which page it is came out only now: it is solved, then read once more against its exercises.
      const late = again || sure ? [] : rows.filter((r) => r.read_page !== null && keyOf(ctx, plan.bookId, r.read_page) === undefined);
      if (late.length === 0) break;
      if ((await solvePages(ctx, late, plan.bookId, [...new Set(late.map((r) => r.read_page as number))])) === "budget") return noBudget();
      for (const r of late) if (keyOf(ctx, plan.bookId, r.read_page as number) !== undefined) forgetReading(ctx, r);
      rows = pageRows(ctx, sub.id);
    }
  }
  if (kind === "workbook" && !sure) {
    const missing = printedPages(rows).filter((p) => keyOf(ctx, plan.bookId, p) === undefined && !ctx.pack.solved.noneSaid(plan.bookId, p));
    if (missing.length > 0) return waitForKeys(ctx, row, { bookId: plan.bookId, pages: missing });
  }
  const fresh = rows.some((r) => isOwn(r) && !unreadableRead(r));
  const kept = fresh ? takeEarlier(ctx, sub, row.wanted_at) : undefined;
  if (kept) {
    setState(ctx, sub.id, "skipped", { reason: AFTER_MARKED });
    if (kept.state !== "held") tellLatePhoto(ctx, kept, sub.id);
    return;
  }
  rows = pageRows(ctx, sub.id);
  const said = saidOf(ctx, sub.id);
  await judgeAll(ctx, plan.bookId, readPages(ctx, rows, plan.bookId, said, pagesSet.pages.map((p) => p.page)).keyed);
  const built = build(ctx, rows, plan.bookId, set, { set: pagesSet.pages, said });
  const problems = problemsOf(rows, built.unreadable);
  const asked = askPhoto(ctx, sub, problems);
  if (built.pages.length === 0) {
    const dup = rows.some((r) => r.duplicate_of !== null);
    // Nothing to mark, and the student could not be asked: a teacher has to know.
    if (!dup && !asked) tellUnread(ctx, sub);
    return dup ? setState(ctx, sub.id, "duplicate", { reason: "duplicate" }) : setState(ctx, sub.id, "skipped", { reason: "no-pages" });
  }
  const gradingId = await draft(ctx, sub, built);
  // One question at a time: the new photo comes first, and what is unclear then is asked after it.
  if (problems.length === 0) askUnclear(ctx, sub, built.pages, kind);
  if (row.state === "waiting" && row.reason === "key") restartClock(ctx, sub.id, started);
  ctx.db.prepare("UPDATE f_grading_queue SET attempts = 0 WHERE submission_id = ?").run(sub.id);
  setState(ctx, sub.id, "graded", { gradingId });
}

// --- a key changed ----------------------------------------------------------------------------------------------------------

/** What the pages say: every item's verdict and the answer beside it. */
export const marksOf = (pages: readonly GradedPage[]): string => JSON.stringify(pages.map((p) => [p.page, p.items.map((i) => [i.exercise, i.item, i.verdict, i.key])]));

/**
 * Work on a book page whose key was approved or fixed is graded again from its stored readings and its 30 minutes start again,
 * unless a teacher decided something on it (an item, a score, the comment) or passed it on already. Work in the teacher group
 * is sent again only when the new key changes a mark.
 */
async function rescoreChanged(ctx: Ctx): Promise<void> {
  const changes = ctx.db.prepare("SELECT key_id, book_id, page FROM f_grading_key_changes WHERE done_at IS NULL ORDER BY at").all() as { key_id: string; book_id: string; page: number }[];
  for (const c of changes) {
    // A sheet without a page of its own may hold answers to this one (`placeAnswers`).
    const subs = ctx.db.prepare("SELECT DISTINCT submission_id FROM f_grading_pages WHERE read_page = ? OR (read_page IS NULL AND extraction_json IS NOT NULL)").all(c.page) as { submission_id: string }[];
    for (const { submission_id: id } of subs) {
      const g = ctx.pack.gradings.forSubmission(id);
      if ((g?.state !== "draft" && g?.state !== "sent") || ctx.pack.books.of(g.classId) !== c.book_id) continue;
      const sub = ctx.pack.submissions.get(id);
      if (touched(g) || !sub) continue;
      // The first real key of a page Vinh had solved himself may name items he did not have: the photo is read again against it.
      const key = ctx.pack.keys.forPage(c.book_id, c.page);
      const photos = pageRows(ctx, id).filter((r) => r.read_page === c.page);
      if (key !== undefined && photos.length > 0 && g.keyVersions.some((v) => ctx.pack.solved.get(v) !== undefined)) {
        const read = new Set(photos.flatMap((r) => (r.extraction_json === null ? [] : answersOf(answersPageSchema.parse(JSON.parse(r.extraction_json))).map(labelKey))));
        if (key.items.some((i) => !read.has(labelKey(i)))) {
          ctx.db.prepare("UPDATE f_grading_pages SET extraction_json = NULL, read_page = NULL WHERE submission_id = ? AND read_page = ?").run(id, c.page);
          reopen(ctx, id, { byTeacher: true });
          continue;
        }
      }
      const built = build(ctx, pageRows(ctx, id), c.book_id, settingsOf(ctx, g.classId), { set: setFor(ctx, sub, assignmentOf(ctx, sub)).pages, said: saidOf(ctx, id) });
      if (built.pages.length === 0 || sameVersions(built.versions, g.keyVersions) || (g.state === "sent" && marksOf(built.pages) === marksOf(g.pages))) continue;
      const next = await draft(ctx, sub, built);
      ctx.db.prepare("UPDATE f_grading_queue SET grading_id = ?, clock_at = ?, updated_at = ? WHERE submission_id = ?").run(next, nowIso(ctx), nowIso(ctx), id);
    }
    ctx.db.prepare("UPDATE f_grading_key_changes SET done_at = ? WHERE key_id = ?").run(nowIso(ctx), c.key_id);
  }
}

// --- the jobs ---------------------------------------------------------------------------------------------------------------

const TICK = "grading:tick";
/** So many pieces are marked at the same time: nearly all of a piece's minutes are spent waiting for the model. */
const AT_ONCE = 2;
/** How long a failed step waits before it is tried again: 2, 4, 8 … minutes. */
export const backoff = (attempts: number): number => 2 ** attempts * 60_000;

/**
 * Every minute: work whose key changed are graded again, then every queued submission (new, or waiting for a key or the
 * budget, which are looked at again each time at no cost) goes as far as it can, what was asked for last first, two at a time and never two
 * of one student: the second may hold pages of the first. What is due is sent (`then`) after each piece, for a tick lasts long with a class's
 * worth waiting. One tick at a time.
 */
export async function tick(ctx: Ctx, then: () => Promise<void> = () => Promise.resolve()): Promise<void> {
  if (modeOf(ctx) === "off" || ctx.pack.busy.has(TICK)) return;
  ctx.pack.busy.add(TICK);
  try {
    await rescoreChanged(ctx);
    const queue = ctx.db.prepare("SELECT * FROM f_grading_queue WHERE state IN ('pending', 'waiting') ORDER BY wanted_at IS NULL, wanted_at DESC, created_at, rowid");
    const marked = ctx.db.prepare("SELECT 1 FROM f_grading_queue WHERE submission_id = ? AND state = 'graded'");
    const seen = new Set<string>();
    const students = new Set<string>();
    /** The AI is away: this tick takes up nothing new, the next one tries again. */
    let away = false;
    const next = (): QueueRow | undefined =>
      away
        ? undefined
        : (queue.all() as QueueRow[]).find((r) => !seen.has(r.submission_id) && !students.has(r.student_id) && (r.attempts === 0 || ctx.clock.now().getTime() - Date.parse(r.updated_at) >= backoff(r.attempts)));
    let sending: Promise<void> = Promise.resolve();
    const send = (): Promise<void> => (sending = sending.catch(() => undefined).then(then));
    const work = async (): Promise<void> => {
      for (let row = next(); row !== undefined; row = next()) {
        seen.add(row.submission_id);
        students.add(row.student_id);
        try {
          await gradeOne(ctx, row);
        } catch (err) {
          // While the AI is away the work waits for it, looked at every few minutes and never given up.
          away ||= aiIsAway(err);
          const attempts = aiIsAway(err) ? Math.min(row.attempts + 1, 3) : row.attempts + 1;
          ctx.log.error({ err: msgOf(err), submission: row.submission_id, attempts }, "submission not graded");
          noteFailure(ctx, row.submission_id, attempts, row.state);
          seen.delete(row.submission_id); // its turn comes again after its pause, in this tick when it is still going
        } finally {
          students.delete(row.student_id);
        }
        if (marked.get(row.submission_id) !== undefined) await send();
      }
    };
    // Both have come to their end before the tick has, whatever one of them met.
    const failed = (await Promise.allSettled(Array.from({ length: AT_ONCE }, work))).find((x) => x.status === "rejected");
    if (failed) throw failed.reason;
    await send();
  } finally {
    ctx.pack.busy.delete(TICK);
  }
}

/**
 * Once a day: page files made for grading are deleted when the media they came from is (after `MEDIA_KEEP_DAYS` days; a nameless copy of a
 * marked page stays, `test-pages.ts`), and
 * so are older pictures beside them, which a page was turned or cut out of; annotated copies go after `ANNOTATED_KEEP_DAYS`.
 */
export async function sweepPages(ctx: Ctx): Promise<number> {
  const daysAgo = (days: number): string => new Date(ctx.clock.now().getTime() - days * DAY_MS).toISOString();
  const cutoff = daysAgo(MEDIA_KEEP_DAYS);
  const old = ctx.db.prepare("SELECT submission_id, idx, path FROM f_grading_pages WHERE created_at < ? AND removed_at IS NULL AND path IS NOT NULL").all(cutoff) as {
    submission_id: string;
    idx: number;
    path: string;
  }[];
  for (const r of old) await keepForTests(ctx, r.submission_id, r.path);
  await keepReturned(ctx);
  await dropOldest(ctx);
  let removed = 0;
  const pages = (ctx.db.prepare("SELECT DISTINCT path FROM f_grading_pages WHERE path IS NOT NULL").all() as { path: string }[]).map((r) => dirname(r.path));
  const folders = new Map(pages.flatMap((dir) => [[dir, cutoff], [join(dir, ANNOTATED_DIR), daysAgo(ANNOTATED_KEEP_DAYS)]] as [string, string][]));
  for (const [dir, before] of folders) {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      continue; // nothing drawn there yet
    }
    for (const name of names.filter((n) => /\.(?:png|jpg|lines\.json)$/u.test(n))) {
      const file = join(dir, basename(name));
      try {
        if ((await stat(file)).mtime.toISOString() < before) {
          await rm(file, { force: true });
          removed++;
        }
      } catch (err) {
        ctx.log.warn({ err: msgOf(err), path: file }, "old page file not deleted; the next sweep tries again");
      }
    }
  }
  ctx.db.prepare("DELETE FROM f_grading_solved WHERE at < ?").run(cutoff);
  forgetKept(ctx, cutoff);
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

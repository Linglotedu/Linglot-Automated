import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { z } from "zod";
import { biMessage, biText, compactVi, defineAction, foldVi, MediaError, photosOf, REFUSAL_TEXT, vnParts, type ActionCtx, type ActionResult, type AttachmentRef, type Bi, type IncomingEvent } from "@linglot/core";
import { msgOf, needCtx } from "../../src/common.js";
import { zSaidClass } from "../../src/class-id.js";
import { notDone, staffTool } from "../../src/coping.js";
import { clearOld } from "../../src/conversation/chat-pages.js";
import { byKeyNumbers, distinctExercises, exercisesBegun, formatScore, needsJudge, normalizeLabel, scoreItems, scoreOf, type AnswerKey, type ExtractedAnswer, type Graded, type KeyItem } from "../../src/domain/scoring.js";
import { annotate, type Corners } from "../../src/grading/annotate.js";
import { placeAnswers } from "../../src/grading/answers-alone.js";
import { joinReadings } from "../../src/grading/one-page.js";
import { alignKey, isPrinted, printedKeyOf } from "../../src/grading/printed-key.js";
import { workSetIn } from "../../src/grading/work-set.js";
import type { Grading } from "../../src/domain/gradings.js";
import type { QuestionPage } from "../../src/domain/library.js";
import { resolveName } from "../../src/matching.js";
import { recognizeGroup } from "../../src/recognition.js";
import { asSquare, isPage, isTyped, PAGE_CALL, pagesOf, samePage, type Page } from "../../src/media/pages.js";
import { answersOf, answersPageSchema, approvedKeys, asker, asRead, asTyped, budgetLeft, commentOf, commentShown, drawGrading, extractSystem, FEATURE_ID, isBudgetError, isStaff, keyOf, labelKey, itemsPerPhoto, markedAlready, modeOf, onPicture, readClosely, readWhole, rowsOf, sheetOf, stillMarking, VIEWERS, type AnswersPage, type Ctx } from "./engine.js";
import { mayAct, maySee, quietPlace, repliedTo } from "./corrections.js";
import { handsIn, markedData, noteReturned, passedKey, takeBackUndelivered, toTeachers } from "./flow.js";
import { askedOf, judged, judgeNew, type Asked } from "./judge.js";
import { readQuestions } from "./printed-questions.js";
import { checkWrong } from "./check.js";
import { facing, flattener, isFlat, pagesLately, type Flattener } from "./flat.js";
import { keep, keptIn, keptOf, keptSince, noteGiven, type Kept } from "./kept.js";
import type { GradingSettings } from "./settings.js";
import { hisAnswer, lacksLine, solvePictures, surest, type SolvedPage } from "./solve.js";
import { BEGUN, markingNow, unmarkedHomework, want } from "./unmarked.js";
import { turnedOver, upright } from "./upright.js";
import { doubtsLine, exerciseName, kindName, labelOf, nameOf, placesLine, slipsLine, spellingLine, workOf } from "./work.js";

/**
 * `grading.here`: a colleague shows a piece of work in a chat and asks to have it marked. It is read, marked with the teachers' key
 * when there is one for the page, else with Vinh's own answers, and the pages marked in red go back where they asked, and nowhere else:
 * the student's own group gets them when a colleague says so (`grading.sendMarked`). A try for a colleague: no student, no score kept,
 * no accuracy gate, and it works while the feature only drafts. Homework he has marked already is shown as it was marked, and a Workbook
 * nobody marked gets its mark as homework (`unmarked.ts`).
 */
const READ_PROMPT = "page-read";
const PICK_PROMPT = "piece-pick";
const MAX_PAGES = 20;
/** Pages read in one call: more would make the answer too long. */
const PER_CALL = 5;

const readSchema = z.object({
  pages: z.array(answersPageSchema.omit({ page: true }).extend({ image: z.number().int().min(1), printed: z.number().int().min(1).max(2000).nullable().default(null), book: z.string().max(120).nullable().optional(), refers: z.array(z.number().int().min(1).max(2000)).max(10).nullable().optional(), tasks: z.array(z.string().max(200)).max(20).default([]), writing: z.boolean().optional() })).max(PER_CALL + 2),
});
type ReadPage = z.infer<typeof readSchema>["pages"][number];

const hereArgs = z.object({
  solve: z.boolean().default(false),
  classId: zSaidClass.optional(),
  student: z.string().min(1).max(100).optional(),
  sentByFamily: z.boolean().default(false),
  which: z.string().max(300).optional(),
  nonce: z.string().min(1).default(() => randomUUID()),
});
type HereArgs = z.infer<typeof hereArgs>;

/** Changed whenever solving gets better, so that what was solved before is solved again. */
const SOLVER = 2;

/** `teachersKnow`: what is missing, when the class's teachers are the ones to have it. */
const no = (b: Bi, why: string, need?: string, teachersKnow?: Bi): ActionResult => notDone(b, { why, ...(need !== undefined ? { need } : {}), ...(teachersKnow !== undefined ? { facts: { teachersKnow } } : {}) });

// --- the pages -----------------------------------------------------------------------------------------------------------------

/** The pages of what was sent, at most `MAX_PAGES`, and what could not be opened. */
async function pagesFor(ctx: Ctx, refs: readonly AttachmentRef[]): Promise<{ pages: Page[]; problems: Bi[] }> {
  const pages: Page[] = [];
  const problems: Bi[] = [];
  let left = 0;
  for (const [i, ref] of refs.entries()) {
    if (pages.length >= MAX_PAGES) {
      left++;
      continue;
    }
    let file;
    try {
      file = await ctx.media.get(ref);
    } catch (err) {
      if (!(err instanceof MediaError)) throw err;
      problems.push({ vi: `tệp hoặc ảnh thứ ${i + 1} không tải về được`, en: `file or photo ${i + 1} could not be downloaded` });
      continue;
    }
    const outDir = join(dirname(file.path), "here-pages");
    if (i === 0) for (const dir of [outDir, join(outDir, "annotated")]) await clearOld(dir, ctx.clock.now());
    for (const r of await pagesOf([{ path: file.path, mime: file.mime }], { outDir, maxPdfPages: MAX_PAGES - pages.length, keepLines: true })) {
      // The same page sent again (the first try went wrong, a photo and its quote) is one page, not two.
      if (isPage(r)) {
        if (!pages.some((p) => samePage(p, r))) pages.push(r);
      }
      else if (r.error.code === "pdf-too-long") problems.push({ vi: `tệp có ${r.error.pages} trang, {{me}} chỉ xem ${r.error.limit} trang đầu`, en: `the file has ${r.error.pages} pages; I looked at the first ${r.error.limit}` });
      else problems.push({ vi: `ảnh hoặc tệp thứ ${i + 1}: ${r.error.vi}`, en: `photo or file ${i + 1}: ${r.error.en}` });
    }
  }
  if (left > 0) problems.push({ vi: `còn ${left} ảnh hoặc tệp {{me}} chưa xem, mỗi lần {{me}} xem được ${MAX_PAGES} trang`, en: `${left} more photos or files not looked at: I take ${MAX_PAGES} pages at a time` });
  return { pages, problems };
}

/**
 * The photos as they are marked, and what is on each. A page of the centre's books is pulled flat before it is read (`flat.ts`): at once when it
 * was named or the class works on it, else when its first reading tells which pages it may be. `on`: that page of the book; `whole`: it was
 * read with its questions beside it (`readKnown`).
 */
type Seen = { pages: Page[]; read: ReadPage[]; on: (QuestionPage | undefined)[]; whole: (AnswersPage | undefined)[] };
type Shown = { page: Page; read: ReadPage; on: QuestionPage | undefined; whole?: AnswersPage };
async function lookAt(ctx: Ctx, sent: readonly Page[], classId: string | undefined, said: string): Promise<Seen> {
  const { library } = ctx.pack;
  const bookId = bookOf(ctx, said, classId);
  const named = workSetIn(said).map((p) => p.page);
  const works = classId === undefined || bookId === undefined ? [] : [...setLately(ctx, classId), ...pagesLately(ctx, classId, bookId)];
  const expected = library.questionPages(bookId, [...named, ...named.map(facing), ...works]).filter((q) => q.workbook || named.includes(q.page));
  const sheets: { photo: Page; flat: Flattener<QuestionPage>; on?: QuestionPage }[] = [];
  for (const photo of sent) {
    const flat = flattener<QuestionPage>(ctx, photo);
    const found = await flat(expected);
    sheets.push(...(found.length > 0 ? found.map((f) => ({ photo: f.picture, flat, on: f.at })) : [{ photo, flat }]));
  }
  /** Read as homework is where the book has its answers, else like any other page. */
  const onBook = async (page: Page, on: QuestionPage): Promise<Shown> => {
    const whole = await readKnown(ctx, page, on);
    return whole === undefined ? { page, read: (await readAll(ctx, [page]))[0] as ReadPage, on } : { page, read: { ...whole, image: 1, printed: on.page, tasks: [] }, on, whole };
  };
  const others = sheets.filter((s) => s.on === undefined);
  const [known, { pages, read }] = await Promise.all([Promise.all(sheets.map((s) => (s.on === undefined ? Promise.resolve(undefined) : onBook(s.photo, s.on)))), readUpright(ctx, others.map((s) => s.photo))]);
  const all: Shown[] = [];
  for (const [i, sheet] of sheets.entries()) {
    if (known[i] !== undefined) {
      all.push(known[i]);
      continue;
    }
    const { flat, on } = sheet;
    const at = others.indexOf(sheet);
    const [page, r] = [pages[at] as Page, read[at] as ReadPage];
    const may = on !== undefined || r.exercises.length === 0 ? [] : library.likelyPages(bookOf(ctx, [said, r.book ?? ""].join(" "), classId), { seen: [r.tasks.join(" ")], named: r.printed == null ? [] : [r.printed], near: r.printed == null ? [] : [facing(r.printed)] }, MAX_BOOK_PAGES);
    const found = await flat(may);
    if (found.length === 0) all.push({ page, read: r, on });
    else all.push(...(await Promise.all(found.map((f) => onBook(f.picture, f.at)))));
  }
  // What the book says of a page is surer than what was read of its number.
  const told = all.map(({ page, read: r, on, whole }) => ({ page, on, whole, read: on === undefined ? r : { ...r, printed: on.page, book: on.title } }));
  if (told.every((s) => s.read.printed != null)) told.sort((a, b) => (a.read.printed ?? 0) - (b.read.printed ?? 0));
  return { pages: told.map((s) => s.page), read: told.map((s, i) => ({ ...s.read, image: i + 1 })), on: told.map((s) => s.on), whole: told.map((s) => s.whole) };
}

/**
 * A page of the book that is known by its print is read at once as homework is, with its questions beside it (`readAsHomework` goes on from
 * there): nobody waits for a reading that only says which page it is. Undefined where the book's answers to it are not kept, or nothing came of it.
 */
async function readKnown(ctx: Ctx, photo: Page, q: QuestionPage): Promise<AnswersPage | undefined> {
  // The keys by page number are the workbook's; page 24 of another book of the same name is another page.
  const stored = q.workbook ? keyOf(ctx, q.bookId, q.page) : undefined;
  const items = stored !== undefined && !isPrinted(stored) ? stored.items : (printedKeyOf(ctx.pack, q)?.items ?? []);
  if (items.length === 0) return undefined;
  try {
    const got = await readWhole(ctx.ai, photo.path, extractSystem([{ page: q.page, key: { items: items.map((k) => ({ ...k, exercise: normalizeLabel(k.exercise) })) } }]), q.path);
    return (got.page !== undefined && got.page !== q.page) || got.unreadable === true || got.exercises.length === 0 ? undefined : got;
  } catch (err) {
    if (isBudgetError(err)) throw err;
    ctx.log.warn({ err: msgOf(err) }, "a known page was not read with its questions; it is read like any other");
    return undefined;
  }
}

/** The pages the right way up and what is on them, or the marks would lie across it. */
async function readUpright(ctx: Ctx, sent: readonly Page[]): Promise<{ pages: Page[]; read: ReadPage[] }> {
  const pages = await Promise.all(sent.map((p) => upright(ctx, p)));
  const read = await readAll(ctx, pages);
  const lying = read.flatMap((r, i) => (r.top === "bottom" && !isTyped(pages[i] as Page) && !isFlat(pages[i] as Page) ? [i] : []));
  for (const i of lying) {
    const over = await turnedOver(ctx, pages[i] as Page);
    if (over.path === pages[i]?.path) continue;
    pages[i] = over;
    read[i] = { ...((await readAll(ctx, [over]))[0] as ReadPage), image: i + 1 };
  }
  return { pages, read };
}

/** What the student wrote on each page; a page the model said nothing about counts as unreadable. */
async function readAll(ctx: Ctx, pages: readonly Page[]): Promise<ReadPage[]> {
  const out: ReadPage[] = [];
  for (let from = 0; from < pages.length; from += PER_CALL) {
    const part = pages.slice(from, from + PER_CALL);
    const shown = await Promise.all(part.map((p) => asSquare(p.path)));
    const got = await ctx.ai.extract(
      readSchema,
      { images: shown.map((s) => s.path), system: `Đọc bài đồng nghiệp gửi, ${part.length} ảnh / read the homework a colleague sent, ${part.length} picture(s).` },
      { tier: "vision", feature: FEATURE_ID, prompt: READ_PROMPT, effort: "low", ...PAGE_CALL },
    );
    for (const [i, page] of part.entries()) {
      const one = got.pages.find((p) => p.image === i + 1) ?? { top: "top", sheet: null, image: i + 1, unreadable: true, exercises: [], printed: null, tasks: [] };
      const named = onPicture({ ...one, exercises: distinctExercises(one.exercises) }, shown[i]?.high ?? 1);
      out.push((await asTyped(page, named)) ?? named);
    }
  }
  return out;
}

// --- the key -------------------------------------------------------------------------------------------------------------------

/** What Vinh solved of these very pictures: once per piece. `labels`: the exercises and items as they were read. */
async function solutionOf(ctx: Ctx, pages: readonly Page[], labels: string, part = false): Promise<SolvedPage[]> {
  const piece = createHash("sha256").update(JSON.stringify([SOLVER, ...(part ? [labels] : []), ...pages.map((p) => [p.hash, p.width, p.height])])).digest("hex");
  const before = ctx.db.prepare("SELECT result_json FROM f_grading_solved WHERE piece = ?").get(piece) as { result_json: string } | undefined;
  if (before) return JSON.parse(before.result_json) as SolvedPage[];
  const solved = await solvePictures(ctx, pages.map((p) => p.path), labels);
  if (solved.some((s) => s.items.length > 0)) ctx.db.prepare("INSERT OR REPLACE INTO f_grading_solved (piece, result_json, at) VALUES (?, ?, ?)").run(piece, JSON.stringify(solved), ctx.clock.now().toISOString());
  return solved;
}

/** The book a page may be from: the one these words name (its printed title, the message) when the centre uses it, else that of the class asked about. */
function bookOf(ctx: Ctx, words: string | null | undefined, classId: string | undefined): string | undefined {
  const title = compactVi(words ?? "");
  const known = title === "" ? undefined : [...new Set([...ctx.pack.books.known(), ...ctx.pack.keys.bookIds()])].find((b) => title.includes(compactVi(b)));
  return known ?? (classId === undefined ? undefined : ctx.pack.books.of(classId));
}

/** The stored key of the page, when the page's exercises are the key's: a page number alone may be another book's. */
function storedKey(ctx: Ctx, read: ReadPage, answers: readonly ExtractedAnswer[], classId: string | undefined): { items: KeyItem[]; own: boolean; page: number; book: string } | undefined {
  const book = bookOf(ctx, read.book, classId);
  if (book === undefined || read.printed == null) return undefined;
  const key = keyOf(ctx, book, read.printed);
  // Copied from a kept book: found with its page (`matchBooks`), since another book may have the same page number.
  if (key === undefined || isPrinted(key)) return undefined;
  const [there, asked] = [new Set(answers.map(labelKey)), new Set(key.items.map(labelKey))];
  const both = [...there].filter((l) => asked.has(l)).length;
  return both >= 0.8 * there.size && both >= 0.8 * asked.size ? { items: key.items, own: key.state === "solved", page: read.printed, book } : undefined;
}

// --- the centre's own books ------------------------------------------------------------------------------------------------------

/** The book of the class when it is kept; every book kept while nobody said which one the class uses. */
const booksFor = (ctx: Ctx, classId: string | undefined): ReturnType<Ctx["pack"]["library"]["ready"]> => ctx.pack.library.ready(classId === undefined ? undefined : ctx.pack.books.of(classId));

const MAX_BOOK_PAGES = 8;
const matchSchema = z.object({ matches: z.array(z.object({ book: z.number().int().min(1), work: z.array(z.number().int().min(1)).max(PER_CALL).default([]) })).max(20) });
/** A page of the centre's book this work answers, and the pages of the work (from 0) that do. */
type BookMatch = { q: QuestionPage; page: Page; work: number[] };

const asBook = (q: QuestionPage): Page => ({ path: q.path, width: 0, height: 0, hash: q.path, from: { mediaPath: q.path } });
/** The pages the teachers set for the class lately. */
const setLately = (ctx: Ctx, classId: string): number[] => (ctx.db.prepare("SELECT page FROM f_grading_set WHERE class_id = ? ORDER BY at DESC, page LIMIT 6").all(classId) as { page: number }[]).map((r) => r.page);

/** The book's page of each part of the work: known for one that was pulled flat, looked for otherwise. */
async function booksOf(ctx: Ctx, { pages, read, on }: Seen, classId: string | undefined, said: string): Promise<BookMatch[]> {
  const open = pages.flatMap((_, i) => (on[i] === undefined ? [i] : []));
  const looked = open.length === 0 ? [] : await matchBooks(ctx, open.map((i) => pages[i] as Page), open.map((i) => read[i] as ReadPage), classId, said);
  const all = [...on.flatMap((q, i) => (q === undefined ? [] : [{ q, page: asBook(q), work: [i] }])), ...looked.map((m) => ({ ...m, work: m.work.map((i) => open[i] as number) }))];
  // Two photos of one page are one page.
  const by = new Map<string, BookMatch>();
  for (const m of all) by.set(m.q.path, { ...m, work: [...new Set([...(by.get(m.q.path)?.work ?? []), ...m.work])].sort((a, b) => a - b) });
  return [...by.values()];
}

/**
 * The pages of the centre's book with the questions this work answers. Which pages it may be comes from the numbers written or printed on
 * the work, from what was said, from the wording of its exercises, and from the pages set lately; he then looks which of them really fit. Empty when none does.
 */
async function matchBooks(ctx: Ctx, pages: readonly Page[], read: readonly ReadPage[], classId: string | undefined, said: string): Promise<BookMatch[]> {
  const { library } = ctx.pack;
  const bookId = bookOf(ctx, [said, ...read.map((r) => r.book ?? "")].join(" "), classId);
  if (library.ready(bookId).length === 0) return [];
  const named = [...new Set([...workSetIn(said).map((p) => p.page), ...read.flatMap((r) => [...(r.refers ?? []), ...(r.printed != null ? [r.printed] : [])])])];
  const set = classId === undefined ? [] : setLately(ctx, classId);
  // A text is often on the page beside its questions.
  const near = [...named.flatMap((p) => [p - 1, p + 1]), ...set];
  const found = library.likelyPages(bookId, { seen: read.map((r) => r.tasks.join(" ")), named, near }, MAX_BOOK_PAGES);
  if (found.length === 0) return [];
  const work = pages.slice(0, PER_CALL);
  const list = found.map((f, i) => `${work.length + i + 1}: ${f.title}, trang / page ${f.page}`).join("; ");
  const got = await ctx.ai.extract(matchSchema, { images: [...work.map((p) => p.path), ...found.map((f) => f.path)], system: `Trang sách nào có đề của bài này? / Which book pages hold the questions of this homework? Ảnh / pictures 1–${work.length}: bài làm / the homework. Trang sách / book pages: ${list}.` }, { tier: "vision", feature: FEATURE_ID, prompt: "book-match", effort: "low", ...PAGE_CALL });
  return found
    .flatMap((q, i): BookMatch[] => {
      const its = got.matches.filter((x) => x.book === work.length + i + 1);
      const on = work.length === 1 ? [1] : [...new Set(its.flatMap((x) => x.work))].filter((n) => n <= work.length).sort((a, b) => a - b);
      return its.length === 0 ? [] : [{ q, page: asBook(q), work: on.map((n) => n - 1) }];
    })
    .slice(0, PER_CALL);
}

/** A book page whose answers are known, the photos of the work (from 0) that show it, and its own picture when the book is kept. */
type KnownPage = { page: number; items: KeyItem[]; on: number[]; printed?: string };
/** The pages that are read again. None that shares a photo with another page: which of the two an exercise is on cannot be told. */
function knownPages(ctx: Ctx, stored: readonly ({ page: number; items: KeyItem[] } | undefined)[], matches: readonly BookMatch[], on: Seen["on"]): KnownPage[] {
  const books = matches.flatMap((m) => {
    const alone = m.work.every((i) => stored[i] === undefined && matches.every((x) => x === m || !x.work.includes(i)));
    const items = alone ? (printedKeyOf(ctx.pack, m.q)?.items ?? []) : [];
    return items.length === 0 ? [] : [{ page: m.q.page, items, on: m.work, printed: m.q.path }];
  });
  return [...stored.flatMap((s, i) => (s === undefined ? [] : [{ page: s.page, items: s.items, on: [i], ...(on[i] === undefined ? {} : { printed: on[i].path }) }])), ...books];
}

/** The photos of a known page, read as homework is: with the book's exercises and questions beside each (`whole`: that is done), then each exercise from close up. */
async function readAsHomework(ctx: Ctx, photos: readonly { photo: Page; first: ExtractedAnswer[]; whole: AnswersPage | undefined }[], known: KnownPage, unsureBelow: number): Promise<ExtractedAnswer[][]> {
  const key = { items: known.items.map((k) => ({ ...k, exercise: normalizeLabel(k.exercise) })) };
  const read = await Promise.all(photos.map(async ({ photo, first, whole }) => {
    try {
      if (first.length === 0) return { first };
      const look = (): ReturnType<typeof readWhole> => readWhole(ctx.ai, photo.path, extractSystem([{ page: known.page, key }]), known.printed);
      const got = whole ?? (await look());
      // The page is found already: only a reading that calls it another one, or none of the book's (null), is not of this page.
      if ((got.page !== undefined && got.page !== known.page) || got.exercises.length === 0) return { first };
      return { first, again: answersOf((await asTyped(photo, got)) ?? (await readClosely(ctx, photo, key, got, unsureBelow, look, known.printed))).map((a) => ({ ...a, exercise: normalizeLabel(a.exercise) })) };
    } catch (err) {
      if (isBudgetError(err)) throw err;
      ctx.log.warn({ err: msgOf(err) }, "a page was not read again with its key; the first reading is kept");
      return { first };
    }
  }));
  return joinReadings(key.items, read);
}

/** What the books print for each page of the work, under its own labels; nothing for a page they do not answer. */
function printedFor(ctx: Ctx, matches: readonly BookMatch[], answers: readonly (readonly ExtractedAnswer[])[]): { items: KeyItem[]; title: string }[] {
  const out = answers.map(() => ({ items: [] as KeyItem[], title: "" }));
  for (const m of matches) {
    const key = printedKeyOf(ctx.pack, m.q);
    if (key === undefined) continue;
    for (const i of m.work) {
      const at = out[i];
      if (at === undefined) continue;
      const has = new Set(at.items.map(labelKey));
      at.items.push(...alignKey(key.items, answers[i] ?? []).filter((x) => !has.has(labelKey(x))));
      if (at.items.length > 0) at.title = key.title;
    }
  }
  return out;
}

// --- marking -------------------------------------------------------------------------------------------------------------------

const short = (s: string): string => {
  const t = s.replace(/[«»“”"\s]+/gu, " ").trim();
  return t.length <= 40 ? t : `${t.slice(0, 40)}…`;
};
const ending = (b: Bi): Bi => ({ vi: `${b.vi}.`, en: `${b.en}.` });
const joined = (list: readonly Bi[], sep = "; "): Bi => ({ vi: list.map((x) => x.vi).join(sep), en: list.map((x) => x.en).join(sep) });

/** The answers of a blank exercise, in words. */
function answersText(solved: readonly SolvedPage[], problems: readonly Bi[]): ActionResult {
  const items = solved.flatMap((s) => s.items);
  if (items.length === 0) return no({ vi: "{{Me}} không thấy câu nào để giải trong bài này ạ.", en: "I found nothing to solve on these pages." }, "không thấy câu nào để giải", "ảnh có đề bài");
  const many = solved.filter((s) => s.items.length > 0).length > 1;
  const lines = (lang: "vi" | "en"): string[] =>
    solved.flatMap((s) =>
      [...new Set(s.items.map((i) => i.exercise))].map((ex) => {
        const where = `${many ? `${lang === "vi" ? "Trang" : "Page"} ${s.image}, ` : ""}${lang === "vi" ? (many ? "bài" : "Bài") : many ? "exercise" : "Exercise"} ${ex}`;
        return `${where}: ${s.items.filter((i) => i.exercise === ex).map((i) => `${i.item}. ${hisAnswer(i)[lang]}${i.open === true ? (lang === "vi" ? " (gợi ý)" : " (sample)") : ""}`).join("; ")}`;
      }),
    );
  const lacks = lacksLine(items);
  const notes: Bi[] = [
    ...(lacks.vi !== "" ? [{ vi: `Ảnh không có ${lacks.vi}`, en: `The pages do not have ${lacks.en}` }] : []),
    ...problems,
  ];
  const tail = notes.length > 0 ? ending(joined(notes)) : undefined;
  return {
    ...biMessage({
      vi: ["{{Me}} tự giải, không có đáp án của sách:", ...lines("vi"), ...(tail ? [tail.vi] : [])].join("\n"),
      en: ["Solved by me, without the book's key:", ...lines("en"), ...(tail ? [tail.en] : [])].join("\n"),
    }),
    data: { ok: true, solvedByMyself: true },
  };
}

/**
 * Photos that show no page of the book (an exercise book, a typed list): their answers under the pages and exercises they are of, as with
 * homework, and what fits none (`rest`). `items`: the questions a sheet is marked for; of an exercise it only goes on with, its own part.
 */
type OwnSheet = { i: number; key: AnswerKey; answers: ExtractedAnswer[]; items: KeyItem[] };
function placeSheets(ctx: Ctx, bookId: string | undefined, named: readonly number[], sheets: readonly (readonly ExtractedAnswer[])[]): { placed: OwnSheet[]; rest: ExtractedAnswer[][] } {
  if (bookId === undefined || sheets.every((a) => a.length === 0)) return { placed: [], rest: sheets.map((a) => [...a]) };
  const found = placeAnswers(sheets, approvedKeys(ctx, bookId), named);
  const placed = found.flatMap((f, i) => f.placed.map((p) => ({ i, ...p })));
  const mine = itemsPerPhoto(placed);
  const items = (p: (typeof placed)[number]): KeyItem[] => {
    const begun = exercisesBegun(placed.flatMap((x) => (x.key.page === p.key.page ? x.answers : [])));
    return p.key.items.filter((k) => mine.get(p)?.has(labelKey(k)) === true && begun.has(normalizeLabel(k.exercise)));
  };
  return { placed: placed.map((p) => ({ ...p, items: items(p) })).filter((p) => p.items.length > 0), rest: found.map((f) => f.rest) };
}

type Marked = { page: Page; n: number; printed?: number; sheet?: Corners | undefined; items: Graded[]; key: { own: boolean; page?: number; book?: string; printed?: string } };

/**
 * The answers without the exercises that have none at all: one may not have been set, so it is not counted and that is said, as with homework.
 * An exercise that goes on on another photo of its page (`known`) was begun if it was there.
 */
function begunIn(seen: readonly ExtractedAnswer[][], known: readonly KnownPage[] = []): { begun: (i: number) => (x: { exercise: string }) => boolean; answers: ExtractedAnswer[][] } {
  const empty = seen.map((a, i) => {
    const page = (known.find((k) => k.on.includes(i))?.on ?? [i]).flatMap((j) => seen[j] ?? []);
    return new Set(a.map((x) => normalizeLabel(x.exercise)).filter((ex) => page.every((x) => normalizeLabel(x.exercise) !== ex || x.answer.trim() === "")));
  });
  const begun = (i: number) => (x: { exercise: string }): boolean => empty[i]?.has(normalizeLabel(x.exercise)) !== true;
  return { begun, answers: seen.map((a, i) => a.filter(begun(i))) };
}

/** `named`: whose work it is was said. `group`: the family's own group it is shown in. `shown`: pages of the book with its questions. */
type Request = { classId: string | undefined; named: boolean; group: string; shown: readonly Page[]; sentAt: string; said: string };

async function mark(ctx: Ctx, sent: readonly Page[], problems: Bi[], { classId, named, group, shown, sentAt, said }: Request): Promise<ActionResult> {
  const looked = await lookAt(ctx, sent, classId, said);
  const { pages, read } = looked;
  // Taken from the child's group, the piece is named by its time: whoever asks may have meant another one.
  const piece: Bi = sentAt === "" ? { vi: "Bài này", en: "this work" } : { vi: `Bài gửi lúc ${sentAt}`, en: `the work sent at ${sentAt}` };
  const first = read.map((r) => answersOf(r));
  read.forEach((r, i) => {
    if (r.unreadable === true && r.exercises.length === 0) problems.push({ vi: `trang ${i + 1} mờ hoặc tối quá, {{me}} không đọc được`, en: `page ${i + 1} is too blurred or dark to read` });
  });
  if (first.every((a) => a.length === 0) && read.some((r) => r.writing === true)) {
    return no(
      { vi: `${piece.vi} là bài viết ạ. Bài viết và tóm tắt thầy cô chấm trên web, {{me}} chỉ chấm phần bài tập có đáp án đúng sai.`, en: `I looked at ${piece.en}: it is a piece of writing. Teachers mark writing and summaries on the web; I only mark exercises with right and wrong answers.` },
      "bài viết và tóm tắt do thầy cô chấm trên web, theo quy định của cô Hà",
    );
  }
  if (first.every((a) => a.length === 0)) {
    const why = problems.length > 0 ? ending(joined(problems)) : { vi: "", en: "" };
    return no({ vi: `${piece.vi} {{me}} không thấy câu nào để chấm ạ. ${why.vi}`.trim(), en: `I found no question to mark in ${piece.en}. ${why.en}`.trim() }, "không thấy câu nào để chấm", "ảnh rõ bài đã làm");
  }
  const written = begunIn(first).answers.map((a) => a.length > 0);
  const stored = read.map((r, i) => (written[i] === true ? storedKey(ctx, r, first[i] ?? [], classId) : undefined));
  // The pages go together: the text of one page may be needed for the questions of another.
  const matches = written.some((w, i) => w && stored[i] === undefined) ? await booksOf(ctx, looked, classId, said) : [];
  const set = ctx.settings.get<GradingSettings>(classId);
  // Answers to several pages of the book on one sheet of paper: which exercise is on which page, they tell themselves.
  const bookId = bookOf(ctx, [said, ...read.map((r) => r.book ?? "")].join(" "), classId);
  const toldPages = workSetIn(said);
  const place = (of: readonly ExtractedAnswer[][], known: readonly KnownPage[]): ReturnType<typeof placeSheets> =>
    placeSheets(ctx, bookId, toldPages.map((p) => p.page), of.map((a, i) => (looked.on[i] !== undefined || stored[i] !== undefined || known.some((k) => k.on.includes(i)) ? [] : a)));
  const early = place(first, []).placed;
  const known = knownPages(ctx, stored, matches, looked.on).filter((k) => k.on.some((i) => written[i] === true) && !k.on.some((i) => early.filter((s) => s.i === i).length > 1));
  const again = await Promise.all(known.map(async (k) => {
    const got = await readAsHomework(ctx, k.on.map((i) => ({ photo: pages[i] as Page, first: first[i] ?? [], whole: looked.whole[i] })), k, set.unsureBelow);
    return k.on.map((i, at) => [i, got[at] ?? []] as const);
  }));
  // A page of no book he knows is looked at from close up as well; a typed one says itself what stands where.
  const alone = await Promise.all(pages.map(async (page, i) => {
    const got = read[i] as ReadPage;
    if (written[i] !== true || known.some((k) => k.on.includes(i)) || isTyped(page)) return [];
    return [[i, answersOf(await readClosely(ctx, page, asRead(got), got, set.unsureBelow, async () => (await readAll(ctx, [page]))[0] as ReadPage))] as const];
  }));
  const counted = new Map([...again, ...alone].flat());
  const close = first.map((a, i) => counted.get(i) ?? a);
  const { placed, rest } = place(close, known);
  const seen = close.map((a, i) => (placed.some((s) => s.i === i) ? (rest[i] ?? []) : a));
  // The number is on one half of a page photographed in two; the book tells it for the other.
  const pageOf = (i: number): number | undefined => read[i]?.printed ?? known.find((k) => k.on.includes(i))?.page;
  const { begun, answers } = begunIn(seen, known);
  if (placed.length === 0 && answers.every((a) => a.length === 0)) {
    return {
      ...biMessage({ vi: `${piece.vi} còn trống ạ, {{me}} chưa thấy câu trả lời nào của học sinh nên chưa chấm được. {{You}} cần thì {{me}} giải luôn cho.`, en: `I looked at ${piece.en}: it is still blank, I see no student's answer, so there is nothing to mark. I can solve it if you like.` }),
      data: { ok: false, blank: true },
    };
  }
  seen.forEach((a, i) => {
    const names = [...new Set(a.filter((x) => !begun(i)(x)).map((x) => exerciseName(x.exercise)))].join(", ");
    const page = pageOf(i);
    const at = pages.length < 2 ? { vi: "", en: "" } : page === undefined ? { vi: `ảnh ${i + 1} `, en: `photo ${i + 1} ` } : { vi: `trang ${page} `, en: `page ${page} ` };
    if (names !== "") problems.push({ vi: `${at.vi}bài ${names} {{me}} không thấy làm nên không tính`, en: `${at.en}exercise ${names}: I see no answers, so it is not counted` });
  });
  // On paper of their own nothing shows what was left out: an exercise of those pages that is nowhere, of the ones named for the page if any were.
  for (const [page, key] of new Map(placed.map((p) => [p.key.page, p.key]))) {
    const done = new Set(placed.flatMap((p) => (p.key.page === page ? p.items.map((x) => normalizeLabel(x.exercise)) : [])));
    const all = [...new Set(key.items.map((x) => x.exercise))];
    const told = toldPages.find((p) => p.page === page)?.exercises?.map(normalizeLabel) ?? [];
    const set = all.filter((x) => told.includes(normalizeLabel(x)));
    const names = (set.length > 0 ? set : all).filter((x) => !done.has(normalizeLabel(x))).map(exerciseName).join(", ");
    if (names !== "") problems.push({ vi: `trang ${page} bài ${names} {{me}} không thấy làm nên không tính`, en: `page ${page} exercise ${names}: I see no answers, so it is not counted` });
  }
  const printed = printedFor(ctx, matches, seen).map((p, i) => ({ ...p, items: p.items.filter(begun(i)) }));
  const byBook = placed.length > 0 || printed.some((p) => p.items.length > 0);
  // What no key and no book answers is his to solve.
  const toSolve = answers.map((a, i) => {
    const has = new Set(printed[i]?.items.map(labelKey));
    return stored[i] !== undefined ? [] : a.filter((x) => !has.has(labelKey(x)));
  });
  const mustSolve = toSolve.some((a) => a.length > 0);
  const labels = (byBook ? toSolve : answers).flatMap((a, i) => (a.length === 0 ? [] : [`ảnh / image ${i + 1}: ${[...new Set(a.map((x) => x.exercise))].map((ex) => `bài / exercise ${ex}: ${a.filter((x) => x.exercise === ex).map((x) => x.item).join(", ")}`).join("; ")}`]));
  const hint = (book: readonly Page[]): string => book.length === 0 ? "" : ` Ảnh ${pages.length + 1}–${pages.length + book.length} là trang sách có đề của bài làm ở các ảnh trước: ghi đáp án dưới ảnh bài làm, theo đúng nhãn đã nêu / pictures ${pages.length + 1}–${pages.length + book.length} are the book pages with the questions of the work on the pictures before: give the answers under the picture of the work, with the labels listed.`;
  const solve = (book: readonly Page[]): Promise<SolvedPage[]> => solutionOf(ctx, [...pages, ...book], ` Các câu / the items: ${labels.join(". ")}.${hint(book)}`, byBook);
  let book = shown;
  let solved = mustSolve ? await solve(book) : [];
  // The questions, or the text they are about, are not on the pictures: the book is opened when the centre's own copy is kept.
  if (book.length === 0 && solved.some((s) => s.items.some((i) => i.lacks === "question" || i.lacks === "text"))) {
    book = matches.map((m) => m.page);
    if (book.length > 0) solved = await solve(book);
  }
  // An answer the solver put under the book page, where the question stands, is this work's all the same.
  const onBook = solved.filter((s) => s.image > pages.length).flatMap((s) => s.items);
  const titleOf = (page: number): string => ctx.pack.library.questionPages(bookId, [page]).find((q) => q.workbook)?.title ?? bookId ?? "";
  type Keyed = { page: Page; n: number; printed: number | undefined; answers: ExtractedAnswer[]; items: KeyItem[]; key: Marked["key"]; inPrint: ReadonlySet<string> };
  const byAnswers = placed.flatMap(({ i, key, answers: its, items }): Keyed[] => {
    const page = pages[i];
    return page === undefined ? [] : [{ page, n: i + 1, printed: key.page, answers: its, items, key: { own: false, ...(isPrinted(key) ? { printed: titleOf(key.page) } : { page: key.page }) }, inPrint: new Set(items.map(labelKey)) }];
  });
  const keyed = [...byAnswers, ...answers.flatMap((wrote, i): Keyed[] => {
    const page = pages[i];
    if (wrote.length === 0 || page === undefined) return [];
    const from = stored[i];
    const print = from === undefined ? (printed[i] ?? { items: [], title: "" }) : { items: [], title: "" };
    const a = byKeyNumbers(from?.items ?? print.items, wrote);
    const inPrint = new Set(print.items.map(labelKey));
    const wanted = new Set(a.map(labelKey));
    const his = surest([...(solved.find((s) => s.image === i + 1)?.items ?? []), ...onBook.filter((x) => wanted.has(labelKey(x)) && x.answers.length > 0)]).filter((x) => !inPrint.has(labelKey(x)));
    const items = from?.items.filter(begun(i)) ?? [...print.items, ...his];
    const has = new Set(items.map(labelKey));
    // An item he gave no answer for is told as not marked, never left out in silence.
    const rest = from ? [] : [...new Map(a.filter((x) => !has.has(labelKey(x))).map((x) => [labelKey(x), x])).values()].map((x): KeyItem => ({ exercise: x.exercise, item: x.item, answers: [], unsure: true }));
    const key: Marked["key"] = from ?? { own: items.length + rest.length > print.items.length, ...(print.items.length > 0 ? { printed: print.title } : {}) };
    return [{ page, n: i + 1, printed: pageOf(i), answers: a, items: [...items, ...rest], key, inPrint }];
  })].sort((x, y) => x.n - y.n);
  // What he solved himself is looked at again on the page (`checkWrong`); there the judge reads only answers to open questions.
  const asked = (k: Keyed): ((i: { exercise: string; item: string; answer: string }) => Asked | undefined) => {
    const items = new Map(k.items.filter((i) => i.open === true || !k.key.own || k.inPrint.has(labelKey(i))).map((i) => [labelKey(i), i]));
    const byBook = bookId === undefined || k.printed === undefined ? undefined : asker(ctx, bookId, { page: k.printed, items: k.items });
    return (i) => { const item = items.get(labelKey(i)); return item && (byBook?.(i) ?? askedOf(item, i.answer, {})); };
  };
  const toJudge = keyed.map((k) => ({ k, answers: k.items.flatMap((i) => k.answers.filter((a) => labelKey(a) === labelKey(i) && needsJudge(i, a.answer) && asked(k)(a) !== undefined)) })).filter((x) => x.answers.length > 0);
  if (bookId !== undefined) for (const { k } of toJudge) if (k.printed !== undefined) await readQuestions(ctx, bookId, { page: k.printed, items: k.items });
  await judgeNew(ctx, toJudge.flatMap(({ k, answers }) => { const ask = asked(k); return answers.flatMap((a) => ask(a) ?? []); }));
  const marked = await Promise.all(keyed.map(async (k): Promise<Marked> => {
    const ask = asked(k);
    const { items } = scoreItems({ items: k.items }, k.answers, { strictSpelling: set.strictSpelling, unsureBelow: set.unsureBelow, judge: (i) => { const x = ask(i); return x && judged(ctx, x); } });
    // What the book prints is right: only an answer of his own is looked at again before it counts as wrong.
    const checked = k.key.own ? await checkWrong(ctx, k.page, items, [...pages, ...book], (i) => !k.inPrint.has(labelKey(i))) : items;
    return { page: k.page, n: k.n, ...(k.printed !== undefined ? { printed: k.printed } : {}), sheet: sheetOf(read[k.n - 1]), items: checked, key: k.key };
  }));
  const all = scoreOf(marked.flatMap((m) => m.items));
  // Only the answers and not the questions, or nothing he could settle: a page without a mark helps nobody, so it goes nowhere and he says what he needs.
  const unanswered = keyed.flatMap((k) => k.items.filter((i) => i.lacks === "question"));
  if (unanswered.length > all.graded && book.length === 0 && booksFor(ctx, classId).length > 0) {
    // Told the page already, he does not ask for it again: the work is not from there.
    const told = workSetIn(said).map((p) => p.page).join(", ");
    if (told !== "") {
      return no(
        { vi: `${piece.vi} {{me}} tìm theo trang ${told} trong sách mà không thấy khớp, nên chưa chấm được ạ. {{You}} xem giúp {{me}} có đúng bài này không, hoặc gửi {{me}} ảnh trang sách có đề nhé.`, en: `I looked for page ${told} of the book for ${piece.en} and it does not fit, so I cannot mark it. Is this the right work? Or send me a photo of the book page with the questions.` },
        `bài chỉ có câu trả lời, không khớp trang ${told} trong sách`, "bài đúng cần chấm, hoặc ảnh trang sách có đề",
      );
    }
    return no(
      { vi: `${piece.vi} {{me}} xem rồi nhưng chưa chấm được ạ: ảnh chỉ có câu trả lời, mà {{me}} chưa rõ bài này trang mấy trong sách. {{You}} cho {{me}} số trang, {{me}} mở sách chấm luôn.`, en: `I looked at ${piece.en} but cannot mark it: it has only the answers, and I do not know which page of the book it is. Tell me the page and I open the book and mark it.` },
      "bài chỉ có câu trả lời, chưa rõ trang mấy trong sách", "số trang trong sách (gọi lại với which: “trang …”)", { vi: "số trang của bài trong sách", en: "the page of the book it is from" },
    );
  }
  if (unanswered.length > all.graded) {
    return no(
      { vi: `${piece.vi} {{me}} xem rồi nhưng chưa chấm được ạ: ảnh chỉ có câu trả lời, không có đề. {{You}} gửi {{me}} ảnh trang sách có đề, {{me}} chấm luôn.`, en: `I looked at ${piece.en} but cannot mark it: it has only the answers, not the questions. Send me a photo of the book page with the questions and I will mark it.` },
      "bài chỉ có câu trả lời, không có đề", "ảnh trang sách có đề của bài này", { vi: "ảnh trang sách có đề", en: "a photo of the book page with the questions" },
    );
  }
  if (all.graded === 0 && named) {
    const missing = lacksLine(keyed.flatMap((k) => k.items));
    return no(
      { vi: `${piece.vi} {{me}} xem rồi nhưng chưa chấm được câu nào ạ${missing.vi === "" ? ", {{me}} không giải được" : `: ảnh không có ${missing.vi}`}.`, en: `I looked at ${piece.en} but could settle none of it${missing.en === "" ? ": I could not solve it" : `: the pictures do not have ${missing.en}`}.` },
      "không chấm được câu nào", missing.vi === "" ? "đáp án" : missing.vi, missing.vi === "" ? { vi: "đáp án", en: "the answers" } : missing,
    );
  }
  // A score says how the whole piece went: with a real part of it still open there is none, or a page half marked would read as a 10.
  // What the pages do not have (a recording) is said by itself.
  const lacked = new Set(keyed.flatMap((k) => k.items.filter((i) => i.lacks !== undefined).map((i) => `${k.n}/${labelKey(i)}`)));
  const open = marked.flatMap((m) => m.items.filter((i) => i.verdict === "unsure" && !lacked.has(`${m.n}/${labelKey(i)}`))).length;
  const total = { ...all, open, score: open > Math.max(1, 0.1 * (all.graded + open)) ? undefined : all.score };
  const images = await draw(marked, total.score);
  const comment = await commentOf(ctx, classId, marked.map((m) => ({ page: m.printed ?? 0, hash: "", path: m.page.path, items: m.items })), total.score, { listed: true });
  const blurred = read.flatMap((r, i) => (r.unreadable === true && r.exercises.length === 0 ? [i + 1] : [])).join(", ");
  const data = hereData(marked, keyed.flatMap((k) => k.items.filter((i) => i.unsure === true)), total, problems);
  return {
    ...biMessage(ctx.templates.both("here", { ...data, who: sentAt === "" ? { vi: "{{Me}}", en: "I" } : { vi: `${piece.vi} {{me}}`, en: `The work sent at ${sentAt}: I` } })),
    data: { ok: true, ...(total.score !== undefined ? { score: total.score } : {}), right: total.right, counted: total.graded, noKey: marked.some((m) => m.key.own), ...(data.hasBook === true ? { answersPrintedIn: data.bookTitles } : {}), recorded: false },
    images,
    forFamily: { text: ctx.templates.both("here-family", { ...data, comment, hasComment: data.hasScore === true && comment.vi !== "", hasBlurred: blurred !== "", blurred }), note: ctx.templates.both("here-note", { ...data, group, sentAt }) },
  };
}

/** Homework he has marked already, as it was marked: one piece of work never has two scores. */
async function markedBefore(ctx: Ctx, g: Grading): Promise<ActionResult> {
  const marked = g.pages.map((p, i): Marked => ({ page: { path: p.path, width: 0, height: 0, hash: "", from: { mediaPath: p.path } }, n: i + 1, ...(p.page !== undefined ? { printed: p.page } : {}), items: p.items, key: { own: false } }));
  const data = hereData(marked, [], { ...scoreOf(marked.flatMap((m) => m.items)), open: 0, score: g.score }, []);
  const shown = ctx.templates.both("shown", markedData(ctx, g));
  const comment = commentShown(ctx, g);
  return {
    ...biMessage(shown),
    data: { ok: true, already: "bài tập về nhà này {{me}} chấm rồi, đây là đúng bản đó. Họ bảo chấm lại, đọc lại thì gọi luôn grading.regrade; chỉ muốn xem hay hỏi thì không", ...(g.score !== undefined ? { score: g.score } : {}) },
    images: await drawGrading(ctx, g),
    piece: g.submissionId,
    forFamily: { text: ctx.templates.both("here-family", { ...data, comment, hasComment: data.hasScore === true && comment.vi !== "", hasBlurred: false, blurred: "" }), note: shown },
  };
}

/** The pages with the red marks, the score on the first; the same piece gives the same files. */
async function draw(marked: readonly Marked[], score: number | undefined): Promise<string[]> {
  const out: string[] = [];
  for (const [i, m] of marked.entries()) {
    // Answers to two pages of the book on one sheet: it is drawn once, with all of them.
    if (marked.findIndex((x) => x.page.path === m.page.path) < i) continue;
    const file = join(dirname(m.page.path), "annotated", `${createHash("sha256").update(m.page.path).digest("hex").slice(0, 16)}.png`);
    await annotate({ page: m.page, items: marked.flatMap((x) => (x.page.path === m.page.path ? x.items : [])), sheet: m.sheet, out: file, ...(out.length === 0 && score !== undefined ? { score: formatScore(score, "vi") } : {}) });
    out.push(file);
  }
  return out;
}

function hereData(marked: readonly Marked[], unsolved: readonly KeyItem[], total: { score: number | undefined; right: number; graded: number; open: number }, problems: readonly Bi[]): Record<string, unknown> {
  const MAX_WRONG = 10;
  const wrong = marked.flatMap((m) => m.items.filter((i) => i.verdict === "wrong").map((i) => ({ i, m })));
  // The page and the exercise are said once, then only the questions: "trang 37 bài 2 câu 1 …; câu 3 …".
  const line = ({ i, m }: { i: Graded; m: Marked }, k: number): Bi => {
    const [full, before] = [labelOf(i), wrong[k - 1]];
    const same = before !== undefined && before.m === m && before.i.exercise === i.exercise;
    const cut = (s: string, item: string): string => (same && s.includes(` ${item} `) ? s.slice(s.indexOf(` ${item} `) + 1) : s);
    const at = { vi: cut(full.vi, "câu"), en: cut(full.en, "item") };
    const page = marked.length < 2 || same ? { vi: "", en: "" } : m.printed === undefined ? { vi: `ảnh ${m.n} `, en: `photo ${m.n} ` } : { vi: `trang ${m.printed} `, en: `page ${m.printed} ` };
    const quoted = i.answer.trim() === "" ? undefined : `“${short(i.answer)}”`;
    const right = i.key === undefined ? { vi: "", en: "" } : { vi: `, đúng là “${short(i.key)}”`, en: `, should be “${short(i.key)}”` };
    return { vi: `${page.vi}${at.vi} ${quoted ?? "bỏ trống"}${right.vi}`, en: `${page.en}${at.en} ${quoted ?? "left blank"}${right.en}` };
  };
  const more = wrong.length - MAX_WRONG;
  const list = joined([...wrong.slice(0, MAX_WRONG).map(line), ...(more > 0 ? [{ vi: `và ${more} câu nữa`, en: `and ${more} more` }] : [])]);
  const lacking = new Set(unsolved.filter((i) => i.lacks !== undefined).map(labelKey));
  const sheets = marked.map((m) => ({ page: m.printed, photo: m.n, items: m.items }));
  const unsure = placesLine(sheets.map((s) => ({ ...s, items: s.items.filter((i) => i.verdict === "unsure" && !lacking.has(labelKey(i))) })));
  const doubts = doubtsLine(sheets);
  const slips = slipsLine(sheets);
  const spelling = spellingLine(sheets);
  const lacks = lacksLine(unsolved);
  const books = [...new Set(marked.flatMap((m) => (m.key.own || m.key.page === undefined ? [] : [m.key.page])))];
  const printed = [...new Set(marked.flatMap((m) => m.key.printed ?? []))];
  return {
    hasScore: total.score !== undefined,
    noScore: total.score === undefined && total.graded === 0,
    partly: total.score === undefined && total.graded > 0,
    open: total.open,
    score: total.score === undefined ? "" : { vi: formatScore(total.score, "vi"), en: formatScore(total.score, "en") },
    right: total.right,
    graded: total.graded,
    hasWrong: wrong.length > 0,
    wrong: list,
    own: marked.some((m) => m.key.own) && printed.length === 0,
    partOwn: marked.some((m) => m.key.own) && printed.length > 0,
    hasBook: printed.length > 0,
    bookTitles: printed.join(", "),
    hasKey: books.length > 0,
    keyPages: books.join(", "),
    hasDoubts: doubts.vi !== "",
    doubts,
    hasSlips: slips.vi !== "",
    slips,
    hasSpelling: spelling.vi !== "",
    spelling,
    hasUnsure: unsure.vi !== "",
    unsure,
    hasLacks: lacks.vi !== "",
    lacks,
    hasProblems: problems.length > 0,
    problems: joined(problems),
  };
}

// --- the piece just marked, to its family ----------------------------------------------------------------------------------------

/** "Gửi vào nhóm phụ huynh nhé" is about a piece marked here within this time. */
const KEEP_MARKED_MS = 12 * 3_600_000;

function remember(ctx: Ctx, r: ActionCtx["requester"], out: ActionResult, of: Pick<Kept, "student" | "classId" | "gradingId" | "refs" | "words">): ActionResult {
  if (r.kind !== "person" || out.forFamily === undefined || out.images === undefined) return out;
  const id = keep(ctx, { by: r.zaloId, threadId: placeOf(r), ...of, images: out.images, forFamily: out.forFamily });
  return { ...out, forFamily: { ...out.forFamily, delivered: () => noteGiven(ctx, id, placeOf(r)) } };
}

/** Two children may have one name: a piece known to be of another class is not the one meant. */
const inClass = (p: Kept, classId: string | undefined): boolean => classId === undefined || p.classId === undefined || p.classId === classId;

/** The piece marked here lately that they mean: the named child's, else one nobody said whose it is; without a name the last one. `back`: how far a piece known to be that child's is looked for. */
function justMarked(ctx: Ctx, r: Person, named: string | undefined, back = KEEP_MARKED_MS, classId?: string): Kept | undefined {
  const all = keptSince(ctx, back);
  const last = (fits: (p: Kept) => boolean): Kept | undefined => all.findLast((p) => fits(p) && p.threadId === placeOf(r)) ?? all.findLast((p) => fits(p) && p.by === r.zaloId);
  const fresh = (p: Kept): boolean => ctx.clock.now().getTime() - p.at.getTime() <= KEEP_MARKED_MS;
  return named === undefined ? last(fresh) : (last((p) => p.student !== undefined && isSame(p.student, named) && inClass(p, classId)) ?? last((p) => p.student === undefined && fresh(p)));
}

/** The piece whose picture they reply to, unless they name another child; with the photos they sent since, when there are any. */
function repliedKept(ctx: Ctx, { repliesTo, attachments = [] }: ActionCtx, student: string | undefined, classId?: string): Kept | undefined {
  const kept = repliesTo === undefined ? undefined : keptIn(ctx, repliesTo);
  if (kept === undefined || !inClass(kept, classId) || (kept.student !== undefined && student !== undefined && !isSame(kept.student, student))) return undefined;
  return attachments.length === 0 ? kept : { ...kept, gradingId: undefined, refs: attachments };
}

/** Homework that was marked, or came in, after that piece was marked here: "chấm lại" is about what is newer. */
function homeworkSince(ctx: Ctx, kept: Kept, student: string | undefined, classId: string | undefined): boolean {
  if (classId === undefined) return false;
  const after = (d: Date | undefined): boolean => d !== undefined && d.getTime() > kept.at.getTime();
  // Nobody said whose that piece is: pages that came to the teachers since are nearer.
  if (student === undefined) return ctx.pack.gradings.waiting(classId).some((g) => after(g.sentAt));
  const child = resolveName(student, ctx.pack.students.list(classId));
  if (!child.ok) return false;
  const of = { classId, studentId: child.student.id };
  return ctx.pack.gradings.markedAgain(of) !== undefined || ctx.pack.gradings.ofStudent(classId, of.studentId).some((g) => after(g.createdAt)) || unmarkedHomework(ctx, of).some((s) => after(s.receivedAt));
}

/** Where it was asked: in a group families read, that group, though the answer goes to the colleague alone. */
const placeOf = (r: { threadId: string; askedIn?: string }): string => r.askedIn ?? r.threadId;

/** The marking whose page they reply to, unless they name another child. */
function repliedMarking(ctx: Ctx, r: { zaloId: string; threadId: string; askedIn?: string }, student: string | undefined): Grading | undefined {
  const g = repliedTo(ctx, { by: r.zaloId, threadId: placeOf(r) });
  if (g === undefined || student === undefined) return g;
  return isSame(nameOf(ctx, g.studentId), student) ? g : undefined;
}

/** Groups families read. */
const FAMILY_KINDS: ReadonlySet<string> = new Set(["private", "one_to_one", "main"]);
/** The answer for the colleague only: nothing of it is shown in the family's group he asked in. */
function alone(out: ActionResult): ActionResult {
  const rest = { ...out };
  delete rest.forFamily;
  return rest;
}

const wordsOf = (name: string): string[] => foldVi(name).split(/[^\p{L}\p{N}]+/u).filter((w) => w !== "");
/** "Minh" is Đỗ Đức Minh. */
const isCalled = (name: string, called: string): boolean => {
  const [has, want] = [wordsOf(name), wordsOf(called)];
  return want.length > 0 && want.every((w) => has.includes(w));
};
const isSame = (a: string, b: string): boolean => isCalled(a, b) || isCalled(b, a);

const sendArgs = z.object({ student: z.string().min(1).max(100).optional(), classId: zSaidClass.optional(), again: z.boolean().optional(), photosOnly: z.boolean().optional(), nonce: z.string().min(1).default(() => randomUUID()) });

/** The private group of the child, in a class this colleague works with (any class for the management), from the lists, else from the groups' own names (a class may have no list yet). */
function familyGroups(ctx: Ctx, by: string, student: string, classId: string | undefined): { id: string; name: string }[] {
  const roles = ctx.directory.rolesOf(by);
  const everywhere = roles.some((x) => ["bql", "admin", "chuyen_mon"].includes(x.role) && x.classId === undefined);
  const theirs = (cls: string | undefined): boolean => everywhere || (cls !== undefined && ctx.pack.people.isStaffOf(by, cls));
  return ctx.directory
    .activeGroups()
    .filter((g) => g.confirmed && (g.kind === "private" || g.kind === "one_to_one") && (classId === undefined || g.classId === classId) && theirs(g.classId))
    .filter((g) => {
      const rec = recognizeGroup(g.name, { control: [], test: [], staff: [] });
      return [g.subjectId === undefined ? "" : (ctx.pack.students.get(g.subjectId)?.name ?? ""), rec.studentName ?? rec.learnerName ?? ""].some((n) => isCalled(n, student));
    })
    .map((g) => ({ id: g.zaloId, name: g.name }));
}

/** The same, asked in a chat: in a class's teacher group it is that class's child, whose group he may not be in yet; another class's only when it was named or nobody here has that name. */
function groupsOf(ctx: Ctx, r: ActionCtx["requester"], student: string | undefined, classId: string | undefined): { id: string; name: string }[] {
  if (student === undefined || r.kind !== "person") return [];
  const place = ctx.directory.group(r.threadId);
  const here = classId === undefined && place?.kind === "teachers" && place.confirmed ? place.classId : undefined;
  const near = here === undefined ? [] : familyGroups(ctx, r.zaloId, student, here);
  if (near.length > 0 || (here !== undefined && ctx.pack.students.list(here).some((s) => isCalled(s.name, student)))) return near;
  return familyGroups(ctx, r.zaloId, student, classId);
}

type SendArgs = z.infer<typeof sendArgs>;
type Person = Extract<ActionCtx["requester"], { kind: "person" }>;
/** One marked piece and the family's group it goes to. `graded`: homework, sent as it stands then; else the `piece` just shown. */
type Sending = { group: { id: string; name: string }; student: string; graded?: Grading | undefined; piece?: Kept | undefined };
/** What he asked about, by the command's nonce: the yes sends that piece to that group, whatever was said or handed in since. In memory, like the question. */
const askedAbout = new WeakMap<object, Map<string, Sending>>();
const KEEP_ASKED = 50;

/** What they want sent, and where; or why it cannot go. */
function sendingOf(ctx: Ctx, r: Person, a: SendArgs): Sending | { no: ActionResult } {
  if (ctx.pack.sendingStopped()) return { no: no({ vi: "Đang dừng gửi nên {{me}} chưa gửi được ạ. {{You}} cho gửi trở lại rồi bảo {{me}} nhé.", en: "Sending is stopped, so I have not sent it. Let me send again, then ask me once more." }, "đang dừng gửi", "cho gửi trở lại (control.resumeSending)") };
  const kept = askedAbout.get(ctx.pack)?.get(a.nonce);
  if (kept !== undefined) return mayGo(ctx, a, kept);
  takeBackUndelivered(ctx);
  const replied = repliedMarking(ctx, r, a.student);
  // A piece known to be another child's is never the one meant.
  const named = a.student;
  let piece = replied !== undefined ? undefined : justMarked(ctx, r, named);
  const student = named ?? (replied === undefined ? piece?.student : ctx.pack.students.get(replied.studentId)?.name);
  if (student === undefined) return { no: no({ vi: "Bài này của bạn nào, lớp nào ạ? {{Me}} gửi vào nhóm riêng của nhà bạn ấy ngay.", en: "Whose work is this, and in which class? I will send it to that family's group at once." }, "chưa biết bài của bạn nào", "tên học viên và lớp") };
  const groups = groupsOf(ctx, r, student, a.classId ?? replied?.classId ?? (named === undefined ? piece?.classId : undefined));
  const [group] = groups;
  if (group === undefined) return { no: no({ vi: `{{Me}} chưa ở trong nhóm riêng nào của nhà ${student} trong lớp {{you}} phụ trách ạ. {{You}} thêm {{me}} vào nhóm đó là {{me}} gửi được ngay.`, en: `I am in no private group of ${student}'s family. Add me to it and I can send this at once.` }, "chưa ở trong nhóm riêng của gia đình này", "thêm Linglot vào nhóm đó") };
  if (groups.length > 1) return { no: no({ vi: `Có ${groups.length} nhóm hợp với tên ${student}: ${groups.map((g) => `“${g.name}”`).join(", ")}. Nhóm nào ạ?`, en: `${groups.length} groups fit the name ${student}: ${groups.map((g) => `“${g.name}”`).join(", ")}. Which one?` }, "nhiều nhóm hợp với tên này", "tên nhóm hoặc lớp") };
  const child = ctx.pack.families.childOf(group.id);
  const marked = child === undefined ? [] : ctx.pack.gradings.ofStudent(child.classId, child.studentId);
  const homework = replied === undefined ? marked[0] : marked.find((g) => g.id === replied.id);
  const another = (p: Kept): boolean => {
    // Two children may have one name.
    if (p.student !== undefined) return p.gradingId !== undefined && child !== undefined ? !marked.some((g) => g.id === p.gradingId) : p.classId !== undefined && p.classId !== ctx.directory.group(group.id)?.classId;
    // Nobody said whose it is: this child's homework is meant when it was shown here after it, or waits to be passed on and somebody else had this piece marked.
    return homework !== undefined && ((homework.sentAt !== undefined && homework.sentAt.getTime() > p.at.getTime() && ctx.directory.group(r.threadId)?.classId === homework.classId) || (homework.state === "sent" && p.by !== r.zaloId));
  };
  if (piece !== undefined && another(piece)) piece = undefined;
  if (replied?.state === "superseded" || (piece === undefined && replied === undefined && child !== undefined && ctx.pack.gradings.markedAgain(child) !== undefined)) return { no: beingMarkedAgain(student) };
  const graded = piece === undefined ? homework : marked.find((g) => g.id === piece?.gradingId);
  return mayGo(ctx, a, { group, student, graded, piece });
}

/** In these words: he promised to send it to the family by himself later, and would not have. */
const beingMarkedAgain = (student: string): ActionResult => ({
  ...no({ vi: `Bài của ${student} {{me}} chưa chấm lại xong nên chưa gửi được ạ. Xong {{me}} gửi vào nhóm giáo viên, lúc đó {{you}} bảo {{me}} gửi nhé.`, en: `${student}'s work is still being marked again, so I have not sent it. It comes to the teachers' group when it is done; tell me to send it then.` }, "đang chấm lại, chưa xong"),
  final: true,
});

const nothingAtHand = (student: string): ActionResult => no({ vi: `{{Me}} không còn giữ bài nào đã chấm của ${student} ạ. {{You}} gửi bài vào đây, {{me}} chấm rồi {{you}} bảo {{me}} gửi vào nhóm nhé.`, en: `I have no marked work of ${student} at hand. Send it here, I mark it, and then tell me to send it to the group.` }, "chưa có bài nào đã chấm của bạn này", "ảnh bài");

/** Homework in its newest marking; the old one while it is being marked again. */
function asItStands(ctx: Ctx, gradingId: string | undefined): Grading | undefined {
  const then = gradingId === undefined ? undefined : ctx.pack.gradings.get(gradingId);
  return then?.state === "superseded" ? (ctx.pack.gradings.forSubmission(then.submissionId) ?? then) : then;
}

/** The piece as it stands now, in its newest marking: not one being marked again or marked by hand, nor one the family has. */
function mayGo(ctx: Ctx, a: SendArgs, s: Sending): Sending | { no: ActionResult } {
  const graded = asItStands(ctx, s.graded?.id);
  if (graded === undefined && s.piece === undefined) return { no: nothingAtHand(s.student) };
  if (graded?.state === "superseded") return { no: beingMarkedAgain(s.student) };
  if (graded?.state === "held") return { no: no({ vi: `Bài này của ${s.student} thầy cô bảo để chấm tay, nên {{me}} không gửi bản {{me}} chấm ạ.`, en: `The teacher marks this work of ${s.student}'s by hand, so I am not sending my marking.` }, "thầy cô giữ bài này để chấm tay") };
  // A family gets a piece once, however often it is asked about. Homework's own record says so: what was sent may have been taken back since.
  const had = s.piece === undefined ? undefined : keptOf(ctx, s.piece.id)?.given;
  const given = graded !== undefined ? (graded.state === "returned" ? graded.returnedAt : undefined) : had?.groupId === s.group.id ? had.at : undefined;
  if (given !== undefined && a.again !== true) return { no: no({ vi: `Bài này gửi vào nhóm “${s.group.name}” từ lúc ${dayOf(given)} rồi ạ, {{me}} không gửi lại.`, en: `This work went to the group “${s.group.name}” at ${dayOf(given)} already, so I am not sending it again.` }, "bài này đã ở trong nhóm đó rồi", "họ bảo gửi lại thì mới gửi (again: true)") };
  return { ...s, graded };
}

/** What he is about to send, for the person who says yes to it: whose, which piece, its mark, and the group. */
function sendingQuestion(ctx: Ctx, a: SendArgs, s: Sending): Bi {
  const { graded, piece } = s;
  const of = graded !== undefined
    ? { vi: `bài ${kindName(workOf(ctx, graded).kind).vi} của ${nameOf(ctx, graded.studentId)}${graded.score === undefined ? "" : ` (${formatScore(graded.score, "vi")} điểm)`}`, en: `${nameOf(ctx, graded.studentId)}'s ${kindName(workOf(ctx, graded).kind).en}${graded.score === undefined ? "" : ` (${formatScore(graded.score, "en")} points)`}` }
    : { vi: `bài {{me}} chấm lúc ${dayOf(piece?.at ?? ctx.clock.now())} của ${s.student}`, en: `the work of ${s.student} I marked at ${dayOf(piece?.at ?? ctx.clock.now())}` };
  const alone = a.photosOnly === true ? { vi: ", chỉ ảnh, không kèm lời", en: ", the pictures alone without a word" } : { vi: "", en: "" };
  return { vi: `{{Me}} gửi ${a.again === true ? "lại " : ""}${of.vi} vào nhóm riêng “${s.group.name}”${alone.vi} nhé?`, en: `Shall I send ${of.en} to the private group “${s.group.name}”${a.again === true ? " again" : ""}${alone.en}?` };
}

export const sendMarkedAction = staffTool(defineAction({
  id: "grading.sendMarked",
  feature: FEATURE_ID,
  description: {
    vi: "Gửi bài {{me}} đã chấm (điểm, câu cần sửa, ảnh bút đỏ) vào nhóm riêng của gia đình học viên, CHỈ khi họ bảo gửi (“gửi vào nhóm phụ huynh nhé”, “trả bài cho bạn ấy”); họ hỏi đã gửi, đã trả chưa thì trả lời theo hồ sơ, không gửi. Gửi bài vừa chấm trong đoạn chat này, không có thì bài tập về nhà mới nhất của bạn ấy. Mỗi bạn gọi một lần. student: tên học viên, lấy từ đoạn chat; chưa biết của ai thì cứ gọi, bỏ trống; again: true chỉ khi họ bảo gửi LẠI bài đã gửi; photosOnly: true khi họ bảo chỉ gửi ảnh, không kèm lời.",
    en: "Sends work I marked (score, what to correct, red-pen pictures) to the student's family group, ONLY when told to: what was just marked in this chat, else the student's latest homework. One call for each student. again: only when told to send it once more; photosOnly: the pictures without words.",
  },
  examples: [
    { vi: "gửi vào nhóm phụ huynh bạn Minh nhé", en: "send it to Minh's parents' group" },
    { vi: "trả bài này cho An lớp B2.2 giúp chị", en: "give this back to An in B2.2 for me" },
  ],
  reach: "class",
  // No approval of its own: whoever asks says yes to what goes where (`readBack`), for a family reads it at once.
  noConfirm: true,
  bookkeeping: true,
  onlyWhenTold: true,
  readBack(a, feature, asker) {
    const ctx = feature as Ctx;
    if (asker?.kind !== "person") return undefined;
    const s = sendingOf(ctx, asker, a);
    if ("no" in s) return undefined;
    const all = askedAbout.get(ctx.pack) ?? new Map<string, Sending>();
    askedAbout.set(ctx.pack, new Map([...all, [a.nonce, s] as const].slice(-KEEP_ASKED)));
    return sendingQuestion(ctx, a, s);
  },
  args: sendArgs,
  permission: [...VIEWERS],
  scope: (a) => a.classId,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `Gửi bài vừa chấm vào nhóm riêng của gia đình ${a.student ?? "học viên"}${a.classId === undefined ? "" : ` (lớp ${a.classId})`}`,
  describeEn: (a) => `Send the pages just marked to the private group of ${a.student ?? "the student"}'s family${a.classId === undefined ? "" : ` (${a.classId})`}`,
  async run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const r = actx.requester;
    if (r.kind !== "person") return {};
    const s = sendingOf(ctx, r, a);
    if ("no" in s) return s.no;
    const { group, student, graded, piece } = s;
    // Homework goes as it stands now: a teacher may have corrected it since it was shown here.
    const { images, forFamily } = graded !== undefined ? await markedBefore(ctx, graded) : (piece ?? {});
    if (images === undefined || forFamily === undefined) return nothingAtHand(student);
    const sent = ctx.send({ threadId: group.id, threadKind: "group", ...(a.photosOnly === true ? {} : biText(forFamily.text)), images }, { idempotencyKey: passedKey(graded?.id, a.nonce), asked: true, reader: { audience: "student" } });
    if (sent.dropped) {
      const why = sent.refused === undefined ? { vi: "phần chấm bài đang tắt", en: "marking is switched off" } : REFUSAL_TEXT[sent.refused];
      return no({ vi: `{{Me}} chưa gửi được vào nhóm “${group.name}” ạ: ${why.vi}.`, en: `I could not send it to the group “${group.name}”: ${why.en}.` }, `chưa gửi: ${why.vi}`);
    }
    if (piece !== undefined) noteGiven(ctx, piece.id, group.id);
    if (graded !== undefined) noteReturned(ctx, graded.id, ctx.clock.now());
    const at = dayOf(graded?.sentAt ?? piece?.at ?? ctx.clock.now());
    const alone = a.photosOnly === true ? { vi: ", chỉ ảnh, không kèm lời", en: ", the pictures alone" } : { vi: "", en: "" };
    return biMessage({ vi: `Dạ {{me}} gửi bài chấm lúc ${at} vào nhóm “${group.name}” rồi ạ${alone.vi}.`, en: `Sent the work marked at ${at} to the group “${group.name}”${alone.en}.` });
  },
}));

// --- work the student sent in their own group ----------------------------------------------------------------------------------

/** How far back the last piece of work is looked for, and in how many pages of Zalo's own history. */
const WORK_BACK_MS = 14 * 86_400_000;
const HISTORY_PAGES = 4;
/** Photos this close together are one piece of work. */
const ONE_PIECE_MS = 30 * 60_000;

type Piece = { refs: AttachmentRef[]; at: Date; words: string };

/** A result screen (TAK12, shadowing) the student handed in: nothing on it can be marked. */
const isScreen = (ctx: Ctx, msgId: string): boolean =>
  rowsOf(ctx, "SELECT 1 FROM f_submissions_media m JOIN f_submissions_bursts b ON b.submission_id = m.submission_id WHERE m.msg_id = ? AND b.kind IN ('k12', 'shadowing') LIMIT 1", msgId).length > 0;

/** The pieces of work the family sent in the student's private group, newest first, read from Zalo itself: they may have come before Vinh knew the group. */
async function worksIn(ctx: Ctx, groupId: string): Promise<Piece[]> {
  const classId = ctx.directory.group(groupId)?.classId;
  const child = ctx.pack.families.childOf(groupId);
  const theirs = (e: IncomingEvent): boolean => classId === undefined || !isStaff(ctx, e.senderId, classId) || (child !== undefined && handsIn(ctx, e, child));
  const since = ctx.clock.now().getTime() - WORK_BACK_MS;
  const sent: IncomingEvent[] = [];
  let next: { before: string; old: boolean } | undefined;
  for (let i = 0; i < HISTORY_PAGES; i++) {
    if (!ctx.pack.channel.oldMessages) throw new Error("this channel cannot read earlier messages");
    const page = await ctx.pack.channel.oldMessages(groupId, next);
    sent.push(...page.messages.filter((e) => e.fromSelf !== true && e.at.getTime() >= since && theirs(e) && !isScreen(ctx, e.msgId)));
    next = page.next;
    if (next === undefined || page.messages.some((e) => e.at.getTime() < since)) break;
  }
  const byTime = [...new Map(sent.map((e) => [e.msgId, e])).values()].sort((a, b) => a.at.getTime() - b.at.getTime() || a.msgId.localeCompare(b.msgId, "en", { numeric: true }));
  const pieces: (Piece & { last: number })[] = [];
  for (const e of byTime) {
    const refs = photosOf(e);
    const before = pieces.at(-1);
    if (before !== undefined && e.at.getTime() - before.last <= ONE_PIECE_MS) {
      before.refs.push(...refs);
      before.words = `${before.words} ${e.text ?? ""}`.trim();
      before.last = e.at.getTime();
    } else pieces.push({ refs, at: e.at, words: e.text ?? "", last: e.at.getTime() });
  }
  return pieces.filter((p) => p.refs.length > 0).reverse();
}

const PIECES = 6;
const dayOf = (d: Date): string => { const p = vnParts(d); return `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")} ${p.d}/${p.m}`; };

/** The piece the colleague means: he looks at the first page of each. The newest is not always it: a notebook may have come after the workbook. */
async function meantPiece(ctx: Ctx, pieces: readonly Piece[], asked: string): Promise<Piece> {
  const newest = pieces[0] as Piece;
  const seen: { piece: Piece; path: string }[] = [];
  for (const piece of pieces.slice(0, PIECES)) {
    const [first] = (await pagesFor(ctx, piece.refs.slice(0, 1))).pages;
    if (first !== undefined) seen.push({ piece, path: first.path });
  }
  if (seen.length < 2) return seen[0]?.piece ?? newest;
  const list = seen.map((s, i) => `${i + 1}: gửi lúc / sent at ${dayOf(s.piece.at)}${s.piece.words === "" ? "" : `, kèm lời / with the words “${short(s.piece.words)}”`}`).join("; ");
  const got = await ctx.ai.classify(seen.map((_, i) => String(i + 1)), { images: seen.map((s) => s.path), system: `Đồng nghiệp nhờ chấm bài nào? / Which piece does the colleague want marked? Lời nhờ / the request: “${asked}”. Các bài / the pieces: ${list}.` }, { tier: "look", feature: FEATURE_ID, prompt: PICK_PROMPT, effort: "none", maxTokens: 128 });
  return seen[Number(got.choice) - 1]?.piece ?? newest;
}

/** What only the class's teachers have is asked for in their group, once per piece; the person who asked elsewhere hears so. */
function askTeachers(ctx: Ctx, r: ActionCtx["requester"], out: ActionResult, student: string, home: { id: string }, sentAt: string): ActionResult {
  const what = (out.data as { teachersKnow: Bi }).teachersKnow;
  const classId = ctx.directory.group(home.id)?.classId;
  const to = classId === undefined ? undefined : ctx.pack.classes.teacherGroupOf(classId);
  if (classId === undefined || to?.ok !== true || to.threadKind !== "group" || (r.kind === "person" && r.threadId === to.groupId)) return out;
  const name = ctx.directory.group(to.groupId)?.name ?? `GV ${classId}`;
  const text = ctx.templates.both("here-ask", { student, classId, sentAt, what });
  const sent = ctx.send({ threadId: to.groupId, threadKind: "group", ...biText(text) }, { idempotencyKey: `${FEATURE_ID}:here-ask:${home.id}:${sentAt}`, priority: 1, asked: true });
  if (sent.dropped || sent.refused !== undefined || sent.held === true) return out;
  return {
    ...biMessage({ vi: `{{Me}} chưa chấm được bài ${student} gửi lúc ${sentAt} ạ, còn thiếu ${what.vi}. {{Me}} hỏi thầy cô trong nhóm “${name}” rồi.`, en: `I cannot mark ${student}'s work sent at ${sentAt} yet: I need ${what.en}. I have asked the teachers in “${name}”.` }),
    data: out.data,
  };
}

// --- the action ----------------------------------------------------------------------------------------------------------------

const NO_BUDGET: Bi = { vi: "Tháng này hết phần chi phí AI dành cho chấm bài rồi ạ, nên {{me}} chưa chấm được.", en: "This month's AI budget for marking is used up, so I cannot mark this now." };

/** Handed-in work that could not be marked is said in these very words: the person counts on it being done. */
async function hereRun(actx: ActionCtx, a: HereArgs): Promise<ActionResult> {
  const out = await markHere(actx, a, repliedKept(needCtx(actx), actx, a.student, a.classId));
  return a.sentByFamily && (out.data as { ok?: boolean } | undefined)?.ok === false ? { ...out, final: true } : out;
}

/**
 * "Chấm lại" of a piece he marked in a chat as a favour, which the marking of homework knows nothing of: it is marked again here and now. It is
 * meant by a reply to its picture, else when it is newer than any homework of that student. Undefined: homework is meant.
 */
export async function markAgainHere(actx: ActionCtx, a: { student: string; classId?: string | undefined; nonce: string }): Promise<ActionResult | undefined> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person" || quietPlace(ctx, { by: r.zaloId, threadId: r.threadId })) return undefined;
  const student = a.student.trim() === "" ? undefined : a.student;
  const replied = repliedKept(ctx, actx, student, a.classId);
  const kept = replied ?? justMarked(ctx, r, student, WORK_BACK_MS, a.classId ?? ctx.directory.group(r.threadId)?.classId);
  if (kept === undefined || kept.gradingId !== undefined) return undefined;
  if (replied === undefined && homeworkSince(ctx, kept, student ?? kept.student, a.classId ?? kept.classId ?? ctx.directory.group(r.threadId)?.classId)) return undefined;
  return markHere(actx, { solve: false, sentByFamily: false, student, classId: a.classId, nonce: a.nonce }, kept);
}

/** `again`: the piece is one he marked or showed in a chat before. It is marked from the photos it came in. */
async function markHere(actx: ActionCtx, asked: HereArgs, again: Kept | undefined): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  const a: HereArgs = again === undefined ? asked : { ...asked, student: asked.student ?? again.student, classId: asked.classId ?? again.classId };
  const place = r.kind === "person" ? ctx.directory.group(placeOf(r)) : null;
  // A reply to a page he marked is about that marking.
  const replied = r.kind === "person" && !a.solve ? (repliedMarking(ctx, r, a.student) ?? asItStands(ctx, again?.gradingId)) : undefined;
  if (replied !== undefined && r.kind === "person" && maySee(ctx, r.zaloId, replied.classId)) return showMarked(ctx, r, replied);
  // What he marked here of this child stands beside what the family sent: either may be the piece they mean.
  const fitting = groupsOf(ctx, r, a.student, a.classId);
  const thisOne = fitting.filter((g) => g.id === place?.zaloId);
  const homes = thisOne.length > 0 ? thisOne : fitting;
  const [home] = homes;
  const its = a.classId ?? (home === undefined ? undefined : ctx.directory.group(home.id)?.classId) ?? place?.classId;
  const here = again !== undefined || a.sentByFamily || a.student === undefined || r.kind !== "person" ? undefined : justMarked(ctx, r, a.student, WORK_BACK_MS, its);
  let refs = again?.refs ?? actx.attachments ?? [];
  if (refs.length === 0 && home === undefined && here !== undefined) refs = here.refs;
  // With work taken from the child's group, a picture shown here is the book page with its questions.
  let shown: readonly AttachmentRef[] = [];
  let sentAt = "";
  let words = (again ?? (refs === here?.refs ? here : undefined))?.words ?? "";
  if (a.student !== undefined && (refs.length === 0 || (a.sentByFamily && again === undefined))) {
    if (home === undefined || homes.length > 1) {
      const which = homes.map((g) => `“${g.name}”`).join(", ");
      return home === undefined
        ? no({ vi: `{{Me}} chưa ở trong nhóm riêng nào của nhà ${a.student} nên chưa lấy được bài ạ.`, en: `I am in no private group of ${a.student}'s family, so I cannot get the work.` }, "chưa ở trong nhóm riêng của bạn này", "được thêm vào nhóm, hoặc gửi ảnh bài vào đây")
        : no({ vi: `Có ${homes.length} nhóm hợp với tên ${a.student}: ${which}. Nhóm nào ạ?`, en: `${homes.length} groups fit the name ${a.student}: ${which}. Which one?` }, "nhiều nhóm hợp với tên này", "tên nhóm hoặc lớp");
    }
    // What he marked is on file, whatever Zalo still shows of the group.
    const child = a.solve ? undefined : ctx.pack.families.childOf(home.id);
    const onFile = child === undefined ? undefined : ctx.pack.gradings.markedAgain(child) ?? ctx.pack.gradings.ofStudent(child.classId, child.studentId).find((g) => g.state !== "held" && ctx.clock.now().getTime() - g.createdAt.getTime() < WORK_BACK_MS);
    try {
      const sent = await worksIn(ctx, home.id);
      const alsoHere = here !== undefined && here.refs.length > 0 && !sent.some((p) => p.refs.some((x) => here.refs.some((y) => y.refId === x.refId)));
      const pieces: Piece[] = [...sent, ...(alsoHere ? [here] : [])].sort((x, y) => y.at.getTime() - x.at.getTime());
      shown = refs;
      refs = [];
      if (pieces.length > 0) {
        const piece = await meantPiece(ctx, pieces, a.which ?? "");
        refs = piece.refs;
        words = piece.words;
        sentAt = piece === here ? "" : dayOf(piece.at);
      }
    } catch (err) {
      if (isBudgetError(err)) return no(NO_BUDGET, "hết chi phí AI chấm bài tháng này");
      ctx.log.warn({ err: msgOf(err) }, "a group's earlier messages not read");
      if (onFile !== undefined && r.kind === "person") return showMarked(ctx, r, onFile);
      return no({ vi: `Zalo chưa cho {{me}} đọc lại tin cũ trong nhóm “${home.name}”, nên {{me}} chưa lấy được bài ạ.`, en: `Zalo did not let me read the earlier messages of “${home.name}”, so I do not have the work yet.` }, "Zalo chưa cho đọc lại tin cũ của nhóm", "thử lại sau, hoặc gửi ảnh bài vào đây");
    }
    if (refs.length === 0 && onFile !== undefined && r.kind === "person") return showMarked(ctx, r, onFile);
    // Homework for Monday's table: its pages and score go to the teachers. In front of the family, or with the questions shown here, it is a favour.
    const homework = child !== undefined && r.kind === "person" && mayAct(ctx, r.zaloId, child.classId) && !FAMILY_KINDS.has(place?.kind ?? "") && shown.length === 0 && modeOf(ctx, child.classId) === "auto";
    const left = homework ? unmarkedHomework(ctx, child, refs.map((x) => x.refId)) : [];
    if (left[0] !== undefined) {
      for (const s of left) want(ctx, s);
      return { ...biMessage(markingNow(left, nameOf(ctx, left[0].studentId))), anew: left[0].id, data: BEGUN };
    }
    if (refs.length === 0) return no({ vi: `Hai tuần nay {{me}} không thấy ảnh hay tệp bài nào nhà bạn gửi trong nhóm “${home.name}” ạ.`, en: `I see no photo or file from the family in “${home.name}” in the last two weeks.` }, "không thấy bài nào trong nhóm riêng của bạn này", "ảnh hoặc tệp bài");
  }
  if (refs.length === 0) return no({ vi: "{{Me}} chưa thấy ảnh hay tệp nào ạ. {{You}} gửi bài vào đây là {{me}} chấm.", en: "I see no photo or PDF. Send the work here and I will mark it." }, "chưa thấy ảnh hay tệp bài nào", "ảnh hoặc tệp PDF của bài");
  if (!budgetLeft(ctx)) return no(NO_BUDGET, "hết chi phí AI chấm bài tháng này");
  const { pages, problems } = await pagesFor(ctx, refs);
  if (pages.length === 0) return no(joined([{ vi: "{{Me}} chưa mở được bài này ạ", en: "I could not open this" }, ...problems, { vi: "{{you}} gửi lại hoặc chụp ảnh rõ giúp {{me}} nhé", en: "please send it again or take a clear photo" }]), "không mở được tệp hay ảnh", "gửi lại, hoặc ảnh chụp rõ");
  const book = shown.length === 0 ? [] : (await pagesFor(ctx, shown)).pages.filter((p) => !pages.some((x) => samePage(x, p))).slice(0, PER_CALL);
  try {
    if (a.solve && !a.sentByFamily) return answersText(await solutionOf(ctx, pages, ""), problems);
    const before = markedAlready(ctx, pages);
    if (before !== undefined && r.kind === "person" && maySee(ctx, r.zaloId, before.classId)) return await showMarked(ctx, r, before);
    const family = place !== null && FAMILY_KINDS.has(place.kind);
    const said = [a.which ?? "", actx.words ?? "", words].join(". ");
    const of = { student: a.student, classId: a.classId ?? (homes.length === 1 && home !== undefined ? ctx.directory.group(home.id)?.classId : undefined), refs: [...refs], words: said.slice(0, 1000) };
    const out = remember(ctx, r, await mark(ctx, pages, problems, { classId: a.classId ?? place?.classId, named: a.student !== undefined, group: family ? place.name : "", shown: book, sentAt, said }), of);
    if (sentAt !== "" && home !== undefined && (out.data as { teachersKnow?: Bi } | undefined)?.teachersKnow !== undefined) return askTeachers(ctx, r, out, a.student ?? "", home, sentAt);
    // Another child's work asked for in front of this family, or of the whole class: the colleague alone gets it.
    return family && a.student !== undefined && thisOne.length === 0 ? alone(out) : out;
  } catch (err) {
    if (isBudgetError(err)) return no(NO_BUDGET, "hết chi phí AI chấm bài tháng này");
    ctx.log.warn({ err: msgOf(err) }, "work shown in a chat not marked");
    return no({ vi: "{{Me}} chưa chấm được bài này, máy đọc bài đang trục trặc. {{You}} nhắn {{me}} chấm lại sau ít phút nhé.", en: "I could not mark this: reading the pages failed. Please ask me again in a few minutes." }, "phần đọc bài đang trục trặc");
  }
}

/** Homework he marked, asked for in a chat. Before its time to go to the teachers, it goes there now: they get it once. */
async function showMarked(ctx: Ctx, r: Extract<ActionCtx["requester"], { kind: "person" }>, g: Grading): Promise<ActionResult> {
  if (g.state === "superseded") return biMessage(stillMarking(nameOf(ctx, g.studentId)));
  const place = ctx.directory.group(placeOf(r));
  if (g.state === "draft" && place?.kind === "teachers" && place.classId === g.classId && modeOf(ctx, g.classId) === "auto") {
    await toTeachers(ctx, g);
    return { data: { ok: true, sent: "bài này là bài tập về nhà {{me}} chấm rồi; ảnh và điểm vừa gửi vào đây, không nhắc lại" } };
  }
  const out = remember(ctx, r, await markedBefore(ctx, g), { student: nameOf(ctx, g.studentId), classId: g.classId, gradingId: g.id, refs: [], words: "" });
  if (place === null || !FAMILY_KINDS.has(place.kind)) return out;
  if (out.forFamily === undefined || ctx.pack.families.childOf(placeOf(r))?.studentId !== g.studentId) return alone(out);
  return { ...out, forFamily: { ...out.forFamily, delivered: () => noteReturned(ctx, g.id, ctx.clock.now()) } };
}

export const hereAction = staffTool(defineAction({
  id: "grading.here",
  feature: FEATURE_ID,
  description: {
    vi: "Chấm ngay ảnh hay tệp (PDF, Word, bản quét, tới 10 trang) họ vừa gửi hay đang trả lời vào, có đáp án hay không cũng được: ảnh bút đỏ hiện ngay ở đây, không ghi điểm, không sang nhóm của gia đình (họ bảo gửi thì grading.sendMarked). Dùng cả khi họ muốn xem lại bài {{me}} đã chấm (“cho chị xem lại bài của Minh”): hiện đúng bản đã chấm. Họ bảo chấm lại, đọc lại bài tập về nhà thì grading.regrade. Họ gửi lại ảnh {{me}} đã chấm để góp ý cách chấm: đó là lời dặn, không phải nhờ chấm. Mỗi bài gọi một lần. solve: true khi nhờ giải bài còn trống; student: tên học viên của bài, khi họ nói; sentByFamily: true khi đó là bài bạn ấy đã nộp trong nhóm riêng chứ không phải ảnh trong đoạn chat này, cả khi họ gửi thêm ảnh trang sách làm đề cho bài ấy; which: bài nào, chép lời họ (“workbook”, “trang 36”, “bài gửi hôm qua”).",
    en: "Marks photos or a file (PDF, Word, a scan, up to 10 pages) just sent or replied to, with or without an answer key: the red-pen pictures come here, no score is recorded and nothing goes to the family (grading.sendMarked does that when asked). Also shows work I have marked once more. Homework to be marked again: grading.regrade. solve: solve an empty exercise; sentByFamily: the work the student handed in in their own group, not a photo in this chat.",
  },
  examples: [
    { vi: "chấm bài này rồi trả ảnh về đây cho cô", en: "mark this and send the picture back here" },
    { vi: "giải giúp cô bài này", en: "solve this one for me" },
    { vi: "cho chị xem lại bài của Minh", en: "show me Minh's work again" },
    { vi: "bài của Minh lớp B2.2 em tự chấm đi, chưa có đáp án đâu", en: "mark the work Minh in B2.2 handed in yourself, there is no key yet" },
  ],
  readOnly: true,
  reach: "read",
  args: hereArgs,
  permission: [...VIEWERS, "role:staff"],
  scope: (a) => a.classId,
  noConfirm: true,
  takesLong: true,
  idempotencyKey: (a) => a.nonce,
  run: hereRun,
}));

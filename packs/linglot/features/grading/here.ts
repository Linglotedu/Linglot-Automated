import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { z } from "zod";
import { biMessage, compactVi, defineAction, MediaError, type ActionCtx, type ActionResult, type AttachmentRef, type Bi } from "@linglot/core";
import { zSaidClass } from "../../src/class-id.js";
import { notDone, staffTool } from "../../src/coping.js";
import { clearOld } from "../../src/conversation/chat-pages.js";
import { formatScore, normalizeLabel, scoreItems, scoreOf, type ExtractedAnswer, type Graded, type KeyItem } from "../../src/domain/scoring.js";
import { annotate } from "../../src/grading/annotate.js";
import { isPage, pagesOf, samePage, type Page } from "../../src/media/pages.js";
import { answersOf, answersPageSchema, budgetLeft, FEATURE_ID, keyOf, msgOf, type Ctx } from "./engine.js";
import { judged, judgeNew } from "./judge.js";
import { checkWrong } from "./check.js";
import type { GradingSettings } from "./settings.js";
import { lacksLine, LONG_CALL, solvePictures, type SolvedPage } from "./solve.js";
import { turnedOver, upright } from "./upright.js";
import { itemsLine, labelOf } from "./work.js";

/**
 * `grading.here`: a colleague shows a piece of work in a chat and asks to have it marked. It is read, marked with the teachers' key
 * when there is one for the page, else with Vinh's own answers, and the pages marked in red go back with his answer. A try for a
 * colleague: no student, no score kept, no accuracy gate, and it works while the feature only drafts.
 */
export const READ_PROMPT = "page-read";
const MAX_PAGES = 10;
/** Pages read in one call: more would make the answer too long. */
const PER_CALL = 5;

const readSchema = z.object({
  pages: z.array(answersPageSchema.omit({ page: true }).extend({ image: z.number().int().min(1), book: z.string().max(120).nullable().optional(), writing: z.boolean().optional() })).max(PER_CALL + 2),
});
type ReadPage = z.infer<typeof readSchema>["pages"][number];

const hereArgs = z.object({
  solve: z.boolean().default(false),
  classId: zSaidClass.optional(),
  nonce: z.string().min(1).default(() => randomUUID()),
});
type HereArgs = z.infer<typeof hereArgs>;

/** Changed whenever solving gets better, so that what was solved before is solved again. */
const SOLVER = 2;

const label = (x: { exercise: string; item: string }): string => `${normalizeLabel(x.exercise)}\u0000${normalizeLabel(x.item)}`;
const no = (b: Bi, why: string, need?: string): ActionResult => notDone(b, { why, ...(need !== undefined ? { need } : {}) });

// --- the pages -----------------------------------------------------------------------------------------------------------------

/** The pages of what was sent, at most ten, and what could not be opened. */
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
    for (const r of await pagesOf([{ path: file.path, mime: file.mime }], { outDir, maxPdfPages: MAX_PAGES - pages.length })) {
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

/** The pages the right way up and what is on them, or the marks would lie across it. */
async function readUpright(ctx: Ctx, sent: readonly Page[]): Promise<{ pages: Page[]; read: ReadPage[] }> {
  const pages = await Promise.all(sent.map((p) => upright(ctx, p)));
  const read = await readAll(ctx, pages);
  const lying = read.flatMap((r, i) => (r.top === "bottom" ? [i] : []));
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
    const got = await ctx.ai.extract(
      readSchema,
      { images: part.map((p) => p.path), system: `Đọc bài đồng nghiệp gửi, ${part.length} ảnh / read the homework a colleague sent, ${part.length} picture(s).` },
      { tier: "vision", feature: FEATURE_ID, prompt: READ_PROMPT, ...LONG_CALL },
    );
    part.forEach((_, i) => out.push(got.pages.find((p) => p.image === i + 1) ?? { top: "top", image: i + 1, unreadable: true, exercises: [] }));
  }
  return out;
}

// --- the key -------------------------------------------------------------------------------------------------------------------

/** What Vinh solved of these very pictures: once per piece. `labels`: the exercises and items as they were read. */
async function solutionOf(ctx: Ctx, pages: readonly Page[], labels: string): Promise<SolvedPage[]> {
  const piece = createHash("sha256").update(JSON.stringify([SOLVER, ...pages.map((p) => [p.hash, p.width, p.height])])).digest("hex");
  const before = ctx.db.prepare("SELECT result_json FROM f_grading_solved WHERE piece = ?").get(piece) as { result_json: string } | undefined;
  if (before) return JSON.parse(before.result_json) as SolvedPage[];
  const solved = await solvePictures(ctx, pages.map((p) => p.path), labels);
  if (solved.some((s) => s.items.length > 0)) ctx.db.prepare("INSERT OR REPLACE INTO f_grading_solved (piece, result_json, at) VALUES (?, ?, ?)").run(piece, JSON.stringify(solved), ctx.clock.now().toISOString());
  return solved;
}

/** The book a page may be from: its printed title when the centre uses that book, else the book of the class asked about. */
function bookOf(ctx: Ctx, printed: string | null | undefined, classId: string | undefined): string | undefined {
  const title = compactVi(printed ?? "");
  const known = title === "" ? undefined : [...new Set([...ctx.pack.books.known(), ...ctx.pack.keys.bookIds()])].find((b) => title.includes(compactVi(b)));
  return known ?? (classId === undefined ? undefined : ctx.pack.books.of(classId));
}

/** The stored key of the page, when the page's exercises are the key's: a page number alone may be another book's. */
function storedKey(ctx: Ctx, read: ReadPage, answers: readonly ExtractedAnswer[], classId: string | undefined): { items: KeyItem[]; own: boolean; page: number; book: string } | undefined {
  const book = bookOf(ctx, read.book, classId);
  if (book === undefined || read.printed == null) return undefined;
  const key = keyOf(ctx, book, read.printed);
  if (key === undefined) return undefined;
  const [there, asked] = [new Set(answers.map(label)), new Set(key.items.map(label))];
  const both = [...there].filter((l) => asked.has(l)).length;
  return both >= 0.8 * there.size && both >= 0.8 * asked.size ? { items: key.items, own: key.state === "solved", page: read.printed, book } : undefined;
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
        return `${where}: ${s.items.filter((i) => i.exercise === ex).map((i) => `${i.item}. ${i.unsure === true ? "?" : (i.answers[0] ?? "?")}${i.open === true ? (lang === "vi" ? " (gợi ý)" : " (sample)") : ""}`).join("; ")}`;
      }),
    );
  const lacks = lacksLine(items);
  const notes: Bi[] = [
    ...(items.some((i) => i.unsure === true) ? [{ vi: "Chỗ dấu ? {{me}} không chắc", en: "I am not sure where there is a ?" }] : []),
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

type Marked = { page: Page; n: number; items: Graded[]; key: { own: boolean; page?: number; book?: string } };

async function mark(ctx: Ctx, sent: readonly Page[], problems: Bi[], classId: string | undefined): Promise<ActionResult> {
  const { pages, read } = await readUpright(ctx, sent);
  const answers = read.map((r) => answersOf(r));
  read.forEach((r, i) => {
    if (r.unreadable === true && r.exercises.length === 0) problems.push({ vi: `trang ${i + 1} mờ hoặc tối quá, {{me}} không đọc được`, en: `page ${i + 1} is too blurred or dark to read` });
  });
  if (answers.every((a) => a.length === 0) && read.some((r) => r.writing === true)) {
    return no(
      { vi: "Đây là bài viết ạ. Bài viết và tóm tắt thầy cô chấm trên web, {{me}} chỉ chấm phần bài tập có đáp án đúng sai.", en: "This is a piece of writing. Teachers mark writing and summaries on the web; I only mark exercises with right and wrong answers." },
      "bài viết và tóm tắt do thầy cô chấm trên web, theo quy định của cô Hà",
    );
  }
  if (answers.every((a) => a.length === 0)) {
    const why = problems.length > 0 ? ending(joined(problems)) : { vi: "", en: "" };
    return no({ vi: `{{Me}} không thấy câu nào để chấm trong bài này ạ. ${why.vi}`.trim(), en: `I found no question to mark on these pages. ${why.en}`.trim() }, "không thấy câu nào để chấm", "ảnh rõ bài đã làm");
  }
  if (answers.flat().every((a) => a.answer.trim() === "")) {
    return {
      ...biMessage({ vi: "Bài này còn trống ạ, {{me}} chưa thấy câu trả lời nào của học sinh nên chưa chấm được. {{You}} cần thì {{me}} giải luôn cho.", en: "This exercise is still blank: I see no student's answer, so there is nothing to mark. I can solve it if you like." }),
      data: { ok: false, blank: true },
    };
  }
  const stored = read.map((r, i) => (answers[i]?.length ? storedKey(ctx, r, answers[i], classId) : undefined));
  // The pages go together: the text of one page may be needed for the questions of another.
  const mustSolve = answers.some((a, i) => a.length > 0 && stored[i] === undefined);
  const labels = answers.flatMap((a, i) => (a.length === 0 ? [] : [`ảnh / image ${i + 1}: ${[...new Set(a.map((x) => x.exercise))].map((ex) => `bài / exercise ${ex}: ${a.filter((x) => x.exercise === ex).map((x) => x.item).join(", ")}`).join("; ")}`]));
  const solved = mustSolve ? await solutionOf(ctx, pages, ` Các câu / the items: ${labels.join(". ")}.`) : [];
  const keyed = answers.flatMap((a, i) => {
    const page = pages[i];
    if (a.length === 0 || page === undefined) return [];
    const from = stored[i];
    const items = from?.items ?? solved.find((s) => s.image === i + 1)?.items ?? [];
    const has = new Set(items.map(label));
    // An item he gave no answer for is his to be unsure about, never left out in silence.
    const rest = from ? [] : [...new Map(a.filter((x) => !has.has(label(x))).map((x) => [label(x), x])).values()].map((x): KeyItem => ({ exercise: x.exercise, item: x.item, answers: [], unsure: true }));
    return [{ page, n: i + 1, answers: a, items: [...items, ...rest], key: from ?? { own: true } }];
  });
  await judgeNew(ctx, keyed.flatMap((k) => k.items.flatMap((i) => (i.open !== true ? [] : k.answers.filter((a) => label(a) === label(i) && a.answer.trim() !== "").map((a) => ({ samples: i.answers, answer: a.answer }))))));
  const set = ctx.settings.get<GradingSettings>(classId);
  const marked = await Promise.all(keyed.map(async (k): Promise<Marked> => {
    const samples = new Map(k.items.map((i) => [label(i), i.answers]));
    const { items } = scoreItems({ items: k.items }, k.answers, { strictSpelling: set.strictSpelling, unsureBelow: set.unsureBelow, judge: (i) => judged(ctx, { samples: samples.get(label(i)) ?? [], answer: i.answer }) });
    return { page: k.page, n: k.n, items: k.key.own ? await checkWrong(ctx, k.page, items) : items, key: k.key };
  }));
  const total = scoreOf(marked.flatMap((m) => m.items));
  const images = await draw(marked, total.score);
  return {
    ...biMessage(ctx.templates.both("here", hereData(marked, keyed.flatMap((k) => k.items.filter((i) => i.unsure === true)), total, problems))),
    data: { ok: true, ...(total.score !== undefined ? { score: total.score } : {}), right: total.right, counted: total.graded, noKey: marked.some((m) => m.key.own), recorded: false },
    images,
  };
}

/** The pages with the red marks, the score on the first; the same piece gives the same files. */
async function draw(marked: readonly Marked[], score: number | undefined): Promise<string[]> {
  const out: string[] = [];
  for (const m of marked) {
    const file = join(dirname(m.page.path), "annotated", `${createHash("sha256").update(m.page.path).digest("hex").slice(0, 16)}.png`);
    await annotate({ page: m.page, items: m.items, out: file, ...(out.length === 0 && score !== undefined ? { score: formatScore(score, "vi") } : {}) });
    out.push(file);
  }
  return out;
}

function hereData(marked: readonly Marked[], unsolved: readonly KeyItem[], total: { score: number | undefined; right: number; graded: number }, problems: readonly Bi[]): Record<string, unknown> {
  const MAX_WRONG = 10;
  const wrong = marked.flatMap((m) => m.items.filter((i) => i.verdict === "wrong").map((i) => ({ i, n: m.n })));
  const line = ({ i, n }: { i: Graded; n: number }): Bi => {
    const at = labelOf(i);
    const wrote = i.answer.trim() === "" ? { vi: "bỏ trống", en: "left blank" } : { vi: `“${short(i.answer)}”`, en: `“${short(i.answer)}”` };
    const right = i.key === undefined ? { vi: "", en: "" } : { vi: `, đúng là “${short(i.key)}”`, en: `, should be “${short(i.key)}”` };
    return { vi: `${marked.length > 1 ? `trang ${n} ` : ""}${at.vi} ${wrote.vi}${right.vi}`, en: `${marked.length > 1 ? `page ${n} ` : ""}${at.en} ${wrote.en}${right.en}` };
  };
  const more = wrong.length - MAX_WRONG;
  const list = joined([...wrong.slice(0, MAX_WRONG).map(line), ...(more > 0 ? [{ vi: `và ${more} câu nữa`, en: `and ${more} more` }] : [])]);
  const lacking = new Set(unsolved.filter((i) => i.lacks !== undefined).map(label));
  const unsure = marked.flatMap((m) => m.items.filter((i) => i.verdict === "unsure" && !lacking.has(label(i))));
  const lacks = lacksLine(unsolved);
  const books = [...new Set(marked.flatMap((m) => (m.key.own || m.key.page === undefined ? [] : [m.key.page])))];
  return {
    hasScore: total.score !== undefined,
    noScore: total.score === undefined,
    score: total.score === undefined ? "" : { vi: formatScore(total.score, "vi"), en: formatScore(total.score, "en") },
    right: total.right,
    graded: total.graded,
    hasWrong: wrong.length > 0,
    wrong: list,
    own: marked.some((m) => m.key.own),
    hasKey: books.length > 0,
    keyPages: books.join(", "),
    hasUnsure: unsure.length > 0,
    unsure: itemsLine(unsure),
    hasLacks: lacks.vi !== "",
    lacks,
    hasProblems: problems.length > 0,
    problems: joined(problems),
  };
}

// --- the action ----------------------------------------------------------------------------------------------------------------

const NO_BUDGET: Bi = { vi: "Tháng này hết phần chi phí AI dành cho chấm bài rồi ạ, nên {{me}} chưa chấm được.", en: "This month's AI budget for marking is used up, so I cannot mark this now." };

async function hereRun(actx: ActionCtx, a: HereArgs): Promise<ActionResult> {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("grading.here needs its feature context");
  const r = actx.requester;
  const refs = actx.attachments ?? [];
  if (refs.length === 0) return no({ vi: "{{Me}} chưa thấy ảnh hay tệp nào ạ. {{You}} gửi bài vào đây là {{me}} chấm.", en: "I see no photo or PDF. Send the work here and I will mark it." }, "chưa thấy ảnh hay tệp bài nào", "ảnh hoặc tệp PDF của bài");
  if (!budgetLeft(ctx)) return no(NO_BUDGET, "hết chi phí AI chấm bài tháng này");
  const { pages, problems } = await pagesFor(ctx, refs);
  if (pages.length === 0) return no(joined([{ vi: "{{Me}} chưa mở được bài này ạ", en: "I could not open this" }, ...problems, { vi: "{{you}} gửi lại hoặc chụp ảnh rõ giúp {{me}} nhé", en: "please send it again or take a clear photo" }]), "không mở được tệp hay ảnh", "gửi lại, hoặc ảnh chụp rõ");
  try {
    if (a.solve) return answersText(await solutionOf(ctx, pages, ""), problems);
    const group = r.kind === "person" ? ctx.directory.group(r.threadId)?.classId : undefined;
    return await mark(ctx, pages, problems, a.classId ?? group);
  } catch (err) {
    if (err instanceof Error && err.name === "AiBudgetError") return no(NO_BUDGET, "hết chi phí AI chấm bài tháng này");
    ctx.log.warn({ err: msgOf(err) }, "work shown in a chat not marked");
    return no({ vi: "{{Me}} chưa chấm được bài này, máy đọc bài đang trục trặc. {{You}} nhắn {{me}} chấm lại sau ít phút nhé.", en: "I could not mark this: reading the pages failed. Please ask me again in a few minutes." }, "phần đọc bài đang trục trặc");
  }
}

export const hereAction = staffTool(defineAction({
  id: "grading.here",
  feature: FEATURE_ID,
  description: {
    vi: "Chấm ngay ảnh hoặc tệp (PDF, Word, bản quét…) người ta vừa gửi hay đang trả lời vào (tới 10 trang) và gửi lại đây ảnh bài đã chấm bút đỏ, có đáp án hay không cũng chấm được. Chỉ là chấm giúp: không ghi điểm, không gắn với học sinh nào. Dùng khi nhân viên nhờ “chấm”, “sửa bài này”, “trả ảnh đã chấm về đây”. Không dùng khi họ gửi lại ảnh {{me}} đã chấm để góp ý cách viết, cách chấm: đó là lời dặn. Mỗi bài gọi một lần. solve: true khi họ nhờ giải bài còn trống; classId: lớp, khi họ nói rõ.",
    en: "Marks at once the photo or file (PDF, Word, a scan…) just sent or replied to (up to 10 pages) and sends the pages marked in red back here, with or without an answer key. Only a favour: no score is kept and no student is touched. For staff who ask “mark this”, not when they send a page I marked back to comment on how I mark: that is an instruction. Once per piece. solve: true when they ask for a blank exercise to be solved; classId: the class, when they name it.",
  },
  examples: [
    { vi: "chấm bài này rồi trả ảnh về đây cho cô", en: "mark this and send the picture back here" },
    { vi: "giải giúp cô bài này", en: "solve this one for me" },
  ],
  readOnly: true,
  grounded: ["classId"],
  reach: "read",
  args: hereArgs,
  permission: ["role:bql", "role:admin", "role:chuyen_mon(any-class)", "role:gv(any-class)", "role:ta(any-class)", "role:staff"],
  scope: (a) => a.classId,
  noConfirm: true,
  waitLine: { vi: "{{Me}} chấm liền, chờ {{me}} một chút nhé.", en: "I am on it, give me a moment." },
  idempotencyKey: (a) => a.nonce,
  run: hereRun,
}));

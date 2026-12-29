import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { AiInput } from "@linglot/core";
import { bookPage } from "../../test/fixtures/book-page.js";
import { addKey, BOOK, CLASS, GV, isRead, KEY_24, markingBot, MINH, read24, reads, sendPhoto, TEACHERS, textsTo, until, type Marking } from "../../test/fixtures/marking-bot.js";
import type { KeyItem } from "../../src/domain/scoring.js";
import { imageSize } from "../../src/media/pages.js";

/**
 * Homework set as "Workbook" with no page: the page is found on the photo by the instructions printed on it, cut out, and read against its
 * own exercises alone; an open book is two pages; pages worded alike are told apart by the book's own pictures.
 */

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

const isFind = (i: AiInput): boolean => (i.system ?? "").includes("photo of a student's homework in a workbook");
const isSame = (i: AiInput): boolean => (i.system ?? "").includes("picture 1 is the homework");
const KEY_25: KeyItem[] = [1, 2].map((n) => ({ exercise: "1", item: String(n), answers: [`c${n}`] }));
const READ_25 = { page: null, exercises: [{ exercise: "1", items: [1, 2].map((n) => ({ item: String(n), answer: `c${n}`, confidence: 0.95 })) }] };
const TASKS = {
  23: ["Time for making friends"],
  24: ["Write the past simple of these verbs.", "Complete the sentences with the correct verb.", "Match the postcards to the towns."],
  25: ["Read the article quickly. Which title is best?", "Read the article again and choose the correct answer."],
  26: ["Read the article quickly. Which title is best?", "Read the article again and choose the correct answer."],
};

/** The class's workbook is kept: page 23, only a text, and 24, 25 and 26, the last two worded alike, 26 without a key. */
async function start(title = "Workbook"): Promise<Marking> {
  const m = await markingBot({ title });
  w = m;
  addKey(m, 25, KEY_25);
  m.ctx.pack.keys.fromBook(BOOK, new Map([[23, []]]));
  const { library } = m.ctx.pack;
  const id = library.idFor(BOOK, `Workbook ${BOOK}`);
  library.put(id, { bookId: BOOK, title: `Workbook ${BOOK}`, by: "test", sheets: [23, 24, 25, 26].map((page) => ({ pages: [page], tasks: TASKS[page as 24].join("\n") })) });
  mkdirSync(library.folderOf(id), { recursive: true });
  for (const i of [0, 1, 2, 3]) writeFileSync(library.sheetPath(id, i), await bookPage(500 + i));
  return m;
}
const marked = (m: Marking) => m.ctx.pack.gradings.ofStudent(CLASS, m.minh)[0];
const inputs = (m: Marking, f: (i: AiInput) => boolean): AiInput[] => m.t.ai.calls.filter((c) => f(c.input)).map((c) => c.input);

describe("which page of the workbook a photo shows", () => {
  it("is told by its instructions; the page is cut out of the photo and read against its own exercises alone, once", async () => {
    const m = await start();
    m.t.ai.reply(isFind, { pages: [{ box_2d: [0, 250, 1000, 1000], printed: null, tasks: TASKS[24] }] }).reply(isRead, read24({ "1/1": { answer: "x" } }));
    await sendPhoto(m.t, MINH.group, MINH.zaloId, 1);
    await until(m, 22, 10, 10);
    const [read] = inputs(m, isRead);
    expect(read?.system).toContain("page 24:");
    expect(read?.system).not.toContain("page 25");
    // Three quarters of the photo's width, enlarged.
    const cut = imageSize(readFileSync(read?.images?.[0] ?? "")) as { width: number; height: number };
    expect(cut.width / cut.height).toBeCloseTo((0.775 * 900) / 1200, 2);
    expect(cut.height).toBeGreaterThan(1900);
    expect(marked(m)?.pages.map((p) => p.page)).toEqual([24]);
    expect(marked(m)?.score).toBe(9);
    expect([inputs(m, isFind).length, inputs(m, isSame).length, reads(m.t)]).toEqual([1, 0, 1]);
  }, 60_000);

  it.each([
    ["one of its columns for the page", [{ box_2d: [0, 0, 1000, 450], tasks: TASKS[24] }]],
    ["its upper half for the page", [{ box_2d: [0, 0, 550, 1000], tasks: TASKS[24] }]],
    ["its two columns for two pages", [{ box_2d: [0, 0, 600, 500], tasks: TASKS[24].slice(0, 2) }, { box_2d: [0, 500, 600, 1000], tasks: TASKS[24].slice(2) }]],
  ])("reads the whole page, once, when the model took %s", async (_, pages) => {
    const m = await start();
    m.t.ai.reply(isFind, { pages: pages.map((p) => ({ printed: null, ...p })) }).reply(isRead, read24());
    await sendPhoto(m.t, MINH.group, MINH.zaloId, 1);
    await until(m, 22, 10, 10);
    const { width, height } = imageSize(readFileSync(inputs(m, isRead)[0]?.images?.[0] ?? "")) as { width: number; height: number };
    expect(width / height).toBeCloseTo(900 / 1200, 1);
    expect(marked(m)?.pages.map((p) => [p.page, p.items.length])).toEqual([[24, KEY_24.length]]);
    expect([marked(m)?.score, reads(m.t), inputs(m, isSame).length]).toEqual([10, 1, 0]);
  }, 60_000);

  it("reads both pages of an open book, each against its own key", async () => {
    const m = await start();
    m.t.ai
      .reply(isFind, { pages: [{ box_2d: [0, 0, 1000, 500], printed: 24, tasks: TASKS[24] }, { box_2d: [0, 500, 1000, 1000], printed: 25, tasks: TASKS[25] }] })
      .reply((i) => isRead(i) && (i.system ?? "").includes("page 24:"), read24())
      .reply(isRead, READ_25);
    await sendPhoto(m.t, MINH.group, MINH.zaloId, 1, "", 900, 2);
    await until(m, 22, 10, 10);
    expect(marked(m)?.pages.map((p) => [p.page, p.items.length])).toEqual([[24, KEY_24.length], [25, 2]]);
    expect(marked(m)?.score).toBe(10);
    expect(reads(m.t)).toBe(2);
  }, 60_000);

  it("starts from the photo as it was sent when it is marked again, not from what he cut out of it", async () => {
    const m = await start();
    const [left, right] = [{ box_2d: [0, 0, 1000, 500], printed: 24, tasks: TASKS[24] }, { box_2d: [0, 500, 1000, 1000], printed: 25, tasks: TASKS[25] }];
    let looks = 0;
    m.t.ai
      .reply(isFind, () => ({ pages: ++looks === 1 ? [left] : [left, right] }))
      .reply((i) => isRead(i) && (i.system ?? "").includes("page 24:"), read24())
      .reply(isRead, READ_25);
    await sendPhoto(m.t, MINH.group, MINH.zaloId, 1, "", 900, 2);
    await until(m, 22, 10, 33);
    const pages = (): unknown => marked(m)?.pages.map((p) => [p.page, p.items.length]);
    expect(pages()).toEqual([[24, KEY_24.length]]);
    for (const minute of [45, 57]) {
      await m.t.bot.services.commands.run({ action: "grading.regrade", args: { student: "Minh" }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" });
      await until(m, 22, 10, minute);
      expect(pages()).toEqual([[24, KEY_24.length], [25, 2]]);
    }
    expect(new Set(inputs(m, isFind).map((i) => i.images?.[0])).size).toBe(1);
    expect([looks, reads(m.t)]).toEqual([3, 5]);
  }, 60_000);

  it.each(["Workbook", "Workbook trang 23, 24"])("a page that is only a text has nothing to mark and nobody is asked for its answers (%s)", async (title) => {
    const m = await start(title);
    m.t.ai
      .reply(isFind, { pages: [{ box_2d: [0, 0, 1000, 500], printed: null, tasks: TASKS[23] }, { box_2d: [0, 500, 1000, 1000], printed: null, tasks: TASKS[24] }] })
      .reply(isSame, "23").reply(isRead, read24());
    await sendPhoto(m.t, MINH.group, MINH.zaloId, 1, "", 900, 2);
    await until(m, 22, 10, 10);
    expect(marked(m)?.pages.map((p) => [p.page, p.items.length])).toEqual([[24, KEY_24.length]]);
    expect([marked(m)?.score, reads(m.t), m.ctx.pack.teacherTasks.openTasks()]).toEqual([10, 1, []]);
  }, 60_000);

  it("compares pages worded alike with the book's pictures, and asks for the key of a page that has none before reading it", async () => {
    const m = await start();
    m.t.ai.reply(isFind, { pages: [{ printed: null, tasks: TASKS[26] }] }).reply(isSame, "26").reply(isRead, READ_25);
    const missing: unknown[] = [];
    (m.t.bot.services.events as unknown as { on(n: string, f: (e: unknown) => void): void }).on("key.missing", (e) => void missing.push(e));
    await sendPhoto(m.t, MINH.group, MINH.zaloId, 1);
    await until(m, 22, 10, 10);
    expect(inputs(m, isSame)[0]?.system).toMatch(/page 25; ảnh \/ picture \d: trang \/ page 26/u);
    expect(inputs(m, isSame)).toHaveLength(1);
    expect(missing).toEqual([{ classId: CLASS, bookId: BOOK, page: 26 }]);
    expect(reads(m.t)).toBe(0);
    addKey(m, 26, KEY_25);
    await until(m, 22, 10, 15);
    expect(marked(m)?.pages.map((p) => p.page)).toEqual([26]);
    expect([inputs(m, isFind).length, reads(m.t)]).toEqual([1, 1]);
  }, 60_000);

  it("leaves a sheet that is none of the book's pages to the teachers, and asks nobody for a key", async () => {
    const m = await start();
    m.t.ai.reply(isFind, { pages: [{ printed: 57, tasks: ["Choose the correct answer about the ferry."] }] }).reply(isSame, "none").reply(isRead, { page: 24, printed: 57, exercises: READ_25.exercises });
    await sendPhoto(m.t, MINH.group, MINH.zaloId, 1);
    await until(m, 22, 10, 10);
    expect(inputs(m, isRead)[0]?.system).toContain("it is no page of the class's book");
    expect(marked(m)?.pages.map((p) => [p.page, p.items.map((i) => i.verdict)])).toEqual([[undefined, ["unsure", "unsure"]]]);
    expect(m.ctx.pack.teacherTasks.openTasks()).toEqual([]);
  }, 60_000);

  it.each([
    ["is told where the first sheet stopped and looks again at the one he called unreadable", 1, ["right", "right", "wrong", "right"], 9, false],
    ["counts no answer wrong that may stand on a sheet he cannot read", 9, [], 10, true],
  ] as const)("a typed list that breaks off in the middle of an exercise: he %s", async (_, blind, rest, score, told) => {
    const m = await start();
    const key = (exercise: string, ...answers: string[]): KeyItem[] => answers.map((a, i) => ({ exercise, item: String(i + 1), answers: [a] }));
    const typed = (exercise: string, from: number, ...answers: string[]) => ({ exercise, items: answers.map((answer, i) => ({ item: String(from + i), answer, confidence: 0.95 })) });
    addKey(m, 30, key("1", "river", "window", "garden", "market"));
    addKey(m, 31, key("vocabulary 1", "b", "a", "c", "d", "e", "f"));
    const goesOn = (i: AiInput): boolean => isRead(i) && (i.system ?? "").includes("stops at exercise Vocabulary 1, item 2.");
    let looks = 0;
    m.t.ai
      .reply(isFind, { pages: [] })
      .reply(isSame, "none")
      .reply((i) => goesOn(i) && ++looks <= blind, { page: null, unreadable: true, exercises: [] })
      .reply(goesOn, { page: null, exercises: [typed("Vocabulary 1", 3, "c", "d", "a", "f")] })
      .reply(isRead, { page: null, exercises: [typed("1", 1, "river", "window", "garden", "market"), typed("Vocabulary 1", 1, "b", "a")] });
    await sendPhoto(m.t, MINH.group, MINH.zaloId, 1);
    await sendPhoto(m.t, MINH.group, MINH.zaloId, 2);
    await until(m, 22, 10, 33);
    const verdicts = marked(m)?.pages.map((p) => [p.page, ...p.items.map((i) => i.verdict)]);
    expect(verdicts).toEqual(told ? [[30, "right", "right", "right", "right"], [31, "right", "right", "unsure", "unsure", "unsure", "unsure"]] : [[30, "right", "right", "right", "right"], [31, "right", "right"], [31, ...rest]]);
    expect(marked(m)?.score).toBe(score);
    expect(reads(m.t)).toBe(3);
    expect(textsTo(m.t, TEACHERS).join("\n").includes("Có 1 ảnh em không đọc được")).toBe(told);
  }, 60_000);
});

describe("an answer that is not, word for word, the key's", () => {
  it("is judged beside the question as the book prints it, which is read from the book once; a slip counts as right, with the word put right", async () => {
    const m = await start();
    const { library } = m.ctx.pack;
    const sheet = library.sheetPath(library.idFor(BOOK, `Workbook ${BOOK}`), 1);
    const isQuestions = (i: AiInput): boolean => i.images?.length === 1 && i.images[0] === sheet;
    const isJudge = (i: AiInput): boolean => (i.text ?? "").startsWith("ANSWERS:");
    m.t.ai
      .reply(isFind, { pages: [{ box_2d: [0, 0, 1000, 1000], printed: 24, tasks: TASKS[24] }] })
      .reply(isRead, read24({ "1/1": { answer: "wennt" }, "1/2": { answer: "buyed" } }))
      .reply(isQuestions, { items: [{ exercise: "1", item: "1", instruction: "Write the past simple of these verbs.", question: "go ___" }, { exercise: "1", item: "2", instruction: null, question: "buy ___" }] })
      .reply(isJudge, { items: [{ id: 1, sentence: "wennt", verdict: "slip", fix: "went" }, { id: 2, sentence: "buyed", verdict: "wrong" }] });
    await sendPhoto(m.t, MINH.group, MINH.zaloId, 1);
    await until(m, 22, 10, 33);
    const [asked] = inputs(m, isJudge);
    expect(JSON.parse(asked?.text?.slice("ANSWERS:".length) ?? "")).toMatchObject([
      { instruction: "Write the past simple of these verbs.", question: "go ___", only: true, answer: "wennt" },
      { instruction: "Write the past simple of these verbs.", question: "buy ___", answer: "buyed" },
    ]);
    const first = (): unknown => marked(m)?.pages[0]?.items.slice(0, 2).map((i) => [i.verdict, i.fix, i.doubt]);
    expect(first()).toEqual([["right", "went", undefined], ["wrong", undefined, undefined]]);
    expect(textsTo(m.t, TEACHERS).at(-1)).toContain("Em tính đúng bài 1 câu 1, chỉ sửa chính tả một chữ.");
    // Marked again: what was said and what was read stand.
    await m.t.bot.services.commands.run({ action: "grading.regrade", args: { student: "Minh" }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" });
    await until(m, 22, 10, 45);
    expect(first()).toEqual([["right", "went", undefined], ["wrong", undefined, undefined]]);
    expect([inputs(m, isQuestions).length, inputs(m, isJudge).length]).toEqual([1, 1]);
  }, 60_000);
});

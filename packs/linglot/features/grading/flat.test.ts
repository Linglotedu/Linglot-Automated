import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AiInput } from "@linglot/core";
import { calls, hears } from "@linglot/testkit/test-bot";
import { bookPage, photoOf } from "../../test/fixtures/book-page.js";
import { addKey, AN, BOOK, CLASS, GV, isRead, KEY_24, markingBot, MINH, photo, read24, sentTo, TEACHERS, until, type Marking } from "../../test/fixtures/marking-bot.js";
import type { KeyItem } from "../../src/domain/scoring.js";
import { imageSize } from "../../src/media/pages.js";
import { placesFile } from "../../src/media/places.js";

/** Homework photographed from the side: the page is known by its print and pulled flat before anything is read, in the queue as in a chat. */

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

const KEY_25: KeyItem[] = [1, 2].map((n) => ({ exercise: "1", item: String(n), answers: [`c${n}`] }));
const read25 = (wrote: string): unknown => ({ page: null, exercises: [{ exercise: "1", items: [1, 2].map((n) => ({ item: String(n), answer: wrote === "" ? "" : `${wrote}${n}`, confidence: 0.95 })) }] });
const TASKS = { 24: ["Write the past simple of these verbs.", "Complete the sentences with the correct verb.", "Match the postcards to the towns."], 25: ["Read the article quickly. Which title is best?", "Read the article again and choose the correct answer."] };

/** The class's workbook is kept with its pictures: pages 24 and 25, side by side when the book lies open. */
async function start(title: string): Promise<Marking> {
  const m = await markingBot({ title, modes: { "control-room": "auto" } });
  w = m;
  addKey(m, 25, KEY_25);
  const { library } = m.ctx.pack;
  const id = library.idFor(BOOK, `Workbook ${BOOK}`);
  library.put(id, { bookId: BOOK, title: `Workbook ${BOOK}`, by: "test", sheets: ([24, 25] as const).map((page) => ({ pages: [page], tasks: TASKS[page].join("\n") })) });
  mkdirSync(library.folderOf(id), { recursive: true });
  for (const [i, seed] of [24, 25].entries()) writeFileSync(library.sheetPath(id, i), await bookPage(seed));
  return m;
}
const isFind = (i: AiInput): boolean => (i.system ?? "").includes("photo of a student's homework in a workbook");
const isHereRead = (i: AiInput): boolean => (i.system ?? "").includes("homework a colleague sent");
const seen = (m: Marking, f: (i: AiInput) => boolean): string[][] => m.t.ai.calls.filter((c) => f(c.input)).map((c) => (c.input.images ?? []).map((p) => basename(p).replace(/^.*?(-flat\d+\.jpg)$/u, "$1")));
async function send(m: Marking, who: { group: string; zaloId: string }, ref: string, picture: Buffer): Promise<void> {
  m.t.channel.addMedia(ref, picture, "image/jpeg");
  await m.t.say(who.group, who.zaloId, "", { msgId: `m-${ref}`, attachments: [photo(ref)] });
}

describe("a photo of a page taken from the side", () => {
  it("is read and marked as the straight page, beside the book's own, and nobody is asked which page it is", async () => {
    const m = await start("Workbook trang 24");
    m.t.ai.reply(isRead, read24({ "1/1": { answer: "x" } }));
    await send(m, MINH, "side", await photoOf([{ seed: 24 }], { tilt: [16, -24, 94], shadow: true, close: 0.8 }));
    await until(m, 22, 10, 10);
    expect(seen(m, isRead)).toEqual([["-flat24.jpg", "0001.jpg"]]);
    // The photo itself goes to no model, not even to be turned.
    expect(seen(m, () => true).flat().filter((f) => f !== "0001.jpg" && !f.includes("-flat24"))).toEqual([]);
    const [grading] = m.ctx.pack.gradings.ofStudent(CLASS, m.minh);
    expect(grading?.pages.map((p) => p.page)).toEqual([24]);
    expect(grading?.score).toBe(9);
    const { width, height } = imageSize(readFileSync(grading?.pages[0]?.path ?? "")) as { width: number; height: number };
    expect(width / height).toBeCloseTo((1.12 * 1000) / (1.06 * 1414), 1);
  }, 60_000);

  it("may be looked at from close up by a free model where the book says on which line each question stands, and is marked on that line", async () => {
    const m = await start("Workbook trang 24");
    // Both are known, each question on a line of its own; but nothing is written at those of exercise 2, as in a crossword.
    const q = (n: number, top = 0.2): unknown => ({ lines: [[0.07, top + 0.03 * n, 0.45, top + 0.011 + 0.03 * n]], gaps: [[0.3, top + 0.011 + 0.03 * n, 0.44]], end: top + 0.015 + 0.03 * n, words: [] });
    const [page] = m.ctx.pack.library.questionPages(BOOK, [24]);
    writeFileSync(placesFile(page?.path ?? ""), JSON.stringify({ "1": { box: [0.06, 0.2, 0.48, 0.4], items: Object.fromEntries([1, 2, 3, 4, 5].map((n) => [String(n), q(n)])) }, "2": { box: [0.06, 0.6, 0.48, 0.8], items: Object.fromEntries([1, 2, 3, 4, 5].map((n) => [String(n), q(n, 0.6)])) } }));
    m.t.ai.reply(isRead, read24({ "1/1": { answer: "x" } }));
    await send(m, MINH, "known", await photoOf([{ seed: 24, writing: [1, 2, 3, 4, 5].map((n) => ({ text: n === 1 ? "x" : `a${n}`, x: 0.33, y: 0.21 + 0.03 * n })) }], { tilt: [6, -8, 3] }));
    await until(m, 22, 10, 10);
    const close = m.t.ai.calls.filter((c) => (c.input.system ?? "").startsWith("ảnh / picture 1: bài / exercise ")).map((c) => [/exercise (\d)/u.exec(c.input.system ?? "")?.[1], c.exactPlaces === true]);
    expect(close.sort()).toEqual([["1", false], ["2", true]]);
    const items = m.ctx.pack.gradings.ofStudent(CLASS, m.minh)[0]?.pages[0]?.items.filter((i) => i.exercise === "1") ?? [];
    // The picture is the page and a little of the paper around it (`aroundOf`): 0.03 of its height above and below.
    for (const [i, item] of items.entries()) expect(Math.abs((item.box?.y ?? 0) + (item.box?.h ?? 0) / 2 - (0.2 + 0.03 * (i + 1) + 0.0055 + 0.03) / 1.06), `question ${i + 1}`).toBeLessThan(0.01);
  }, 60_000);

  it("is asked about once when the class has not worked on that page yet; the next student's is known by itself", async () => {
    const m = await start("Workbook");
    m.t.ai.reply(isFind, { pages: [{ box_2d: [100, 100, 900, 900], printed: null, tasks: TASKS[24] }] }).reply(isRead, read24());
    await send(m, MINH, "first", await photoOf([{ seed: 24 }], { tilt: [12, 18, 4] }));
    await until(m, 22, 10, 10);
    await send(m, AN, "second", await photoOf([{ seed: 24 }], { tilt: [-14, -20, -6] }));
    await until(m, 22, 10, 25);
    expect(seen(m, isFind)).toHaveLength(1);
    expect(seen(m, isRead)).toEqual([["-flat24.jpg", "0001.jpg"], ["-flat24.jpg", "0001.jpg"]]);
    for (const id of [m.minh, m.an]) expect(m.ctx.pack.gradings.ofStudent(CLASS, id)[0]).toMatchObject({ score: 10, pages: [{ page: 24 }] });
  }, 60_000);

  it.each([
    ["both were set", "Workbook trang 24, 25", "c", [24, 25], 12],
    ["the other one was not set", "Workbook trang 24", "c", [24], 10],
    ["nobody said which, and one with nothing on it is not counted", "Workbook", "", [24, 25], 10],
  ])("of an open book is both of its pages, each read by itself: %s", async (_, title, wrote, pages, right) => {
    const m = await start(title);
    m.t.ai.reply(isFind, { pages: [{ box_2d: [100, 100, 900, 500], printed: null, tasks: TASKS[24] }] }).reply((i) => isRead(i) && (i.system ?? "").includes("page 24:"), read24()).reply(isRead, read25(wrote));
    await send(m, MINH, "open", await photoOf([{ seed: 24 }, { seed: 25 }], { tilt: [14, 8, 3], curl: 0.08 }));
    await until(m, 22, 10, 10);
    expect(seen(m, isFind)).toHaveLength(title === "Workbook" ? 1 : 0);
    expect(seen(m, isRead)).toEqual(pages.map((p) => [`-flat${p}.jpg`, `000${p - 23}.jpg`]));
    expect(m.t.bot.services.db.prepare("SELECT found_json AS f FROM f_grading_pages ORDER BY idx").all().map((r) => (JSON.parse((r as { f: string }).f) as { page: number }).page)).toEqual(pages);
    const [grading] = m.ctx.pack.gradings.ofStudent(CLASS, m.minh);
    expect([grading?.score, grading?.pages.flatMap((p) => p.items).filter((i) => i.verdict === "right").length]).toEqual([10, right]);
  }, 60_000);

  it("is pulled flat in a chat too: at once when the page was named, else when its first reading tells which one it may be", async () => {
    const m = await start("Workbook trang 40");
    const { t } = m;
    const first = { image: 1, printed: null, tasks: TASKS[24], exercises: (read24() as { exercises: unknown[] }).exercises };
    t.ai.reply(isHereRead, { pages: [first] })
      .reply(isRead, read24({ "2/2": { answer: "x" } }))
      .reply((i) => (i.system ?? "").includes("Which book pages"), () => { throw new Error("the page is known"); })
      .reply(hears(/cham bai nay trang 24/), calls("grading.here", { which: "trang 24" }))
      .reply(hears(/cham bai nay/), calls("grading.here", {}));
    for (const [n, said, readings] of [[1, "Vinh chấm bài này nhé", 1], [2, "Vinh chấm bài này trang 24 nhé", 0]] as const) {
      t.ai.calls.length = 0;
      t.channel.addMedia(`chat-${n}`, await photoOf([{ seed: 24 }], { tilt: [10 * n, -18, 90 * n] }), "image/jpeg");
      await t.say(TEACHERS, GV, said, { attachments: [photo(`chat-${n}`)] });
      await t.flush();
      // Once the page is known by its print, it is read as homework is and not once more before that.
      expect(seen(m, isHereRead)).toHaveLength(readings);
      expect(seen(m, isHereRead).flat()).not.toContain("-flat24.jpg");
      expect(seen(m, isRead)).toEqual([["-flat24.jpg", "0001.jpg"]]);
      expect(sentTo(t, TEACHERS).at(-1)?.text).toContain(`đúng ${KEY_24.length - 1}/${KEY_24.length} câu`);
    }
  }, 90_000);
});

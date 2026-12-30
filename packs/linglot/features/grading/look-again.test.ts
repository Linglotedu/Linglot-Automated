import { existsSync, readFileSync, rmSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import type { AiInput } from "@linglot/core";
import { addKey, AN, CLASS, GV, isRead, KEY_24, markingBot, MINH, read24, reads, sendPhoto, TEACHERS, textsTo, until, type Marking } from "../../test/fixtures/marking-bot.js";
import type { Box } from "../../src/domain/scoring.js";
import { imageSize } from "../../src/media/pages.js";
import { around } from "./check.js";
import type { Looks } from "./look-again.js";

/** Every exercise that was done is read once more, enlarged, before it is marked. */

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

const isAgain = (i: AiInput): boolean => (i.system ?? "").startsWith("ảnh / picture 1: bài / exercise ");
type Seen = { item: string; answer: string; confidence?: number; struck?: string; other?: string; box_2d?: number[] };
/** Exercise 1 of `read24` is cut out from the page's left edge to 0.52 of its width, and from 0.05 to 0.71 of its height: a place on the page, on that piece. */
const onPiece = (top: number, left: number, bottom: number, right: number): number[] => [(top - 0.05) / 0.66, left / 0.52, (bottom - 0.05) / 0.66, right / 0.52].map((v) => v * 1000);
/** Where `read24` has question `n` of exercise 1. */
const line = (n: number): number[] => onPiece(0.12 * n, 0.1, 0.12 * n + 0.04, 0.3);
/** Which exercise a closer look is asked about: each is a call of its own. */
const exerciseOf = (i: AiInput): string => /exercise ([^,]+), câu/u.exec(i.system ?? "")?.[1] ?? "";
/** The first list is exercise 1's. */
const closer = (...exercises: Seen[][]): ((i: AiInput) => unknown) => (i) => ({ exercises: [{ picture: 1, items: (exercises[Number(/\d+$/u.exec(exerciseOf(i))?.[0]) - 1] ?? []).map((x) => ({ confidence: 0.95, ...x })) }] });

describe("the closer look", () => {
  it("is what counts: a crossed-out word is left out, a wrong choice first taken for the right one is found, only a real doubt is left", async () => {
    w = await markingBot();
    w.t.ai
      .reply(isRead, read24({ "1/1": { answer: "x a1" }, "1/2": { answer: "a3" }, "1/3": { answer: "a2" }, "1/4": { answer: "a9" }, "1/5": { answer: "been" } }))
      .reply(isAgain, closer([
        { item: "1", struck: "x", answer: "a1" }, { item: "2", answer: "a2" }, { item: "3", answer: "a3" },
        { item: "4", answer: "a9", confidence: 0.7, other: "a4" }, { item: "5", answer: "been", confidence: 0.85, other: "gone" },
      ], [
        // Read as b1 … b5 at first.
        { item: "1", answer: "b1" }, { item: "2", answer: "gone" }, { item: "3", answer: "gone", confidence: 0.85 }, { item: "4", answer: "b", confidence: 0.85, other: "b4" }, { item: "5", answer: "b5" },
      ]));
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 10);
    const asked = w.t.ai.calls.filter((c) => isAgain(c.input)).map((c) => `${c.input.images?.length ?? 0}: ${c.input.system ?? ""}`);
    expect(asked.sort()).toEqual([1, 2].map((n) => `1: ảnh / picture 1: bài / exercise ${n}, câu / items 1, 2, 3, 4, 5`));
    const items = w.ctx.pack.gradings.ofStudent(CLASS, w.minh)[0]?.pages[0]?.items ?? [];
    expect(items.slice(0, 5).map((i) => [i.answer, i.verdict])).toEqual([["a1", "right"], ["a2", "right"], ["a3", "right"], ["a4", "right"], ["been", "wrong"]]);
    // Neither "been" nor "gone" is the answer there: whichever it is, it is wrong.
    expect(items[4]).toMatchObject({ other: "gone" });
    expect(items[4]?.doubt).toBeUndefined();
    expect(items.filter((i) => i.doubt === true).map((i) => [i.item, i.answer, i.other, i.unclear])).toEqual([["3", "b3", "gone", true]]);
    expect(items.slice(5).map((i) => [i.answer, i.verdict, i.other])).toEqual([["b1", "right", undefined], ["gone", "wrong", undefined], ["b3", "right", "gone"], ["b", "wrong", undefined], ["b5", "right", undefined]]);
    // What the second look was worth stands beside the page: each answer it changed, and whether either reading is right.
    const looks = JSON.parse((w.t.bot.services.db.prepare("SELECT looks_json AS j FROM f_grading_pages").get() as { j: string }).j) as Looks;
    expect(looks.twice).toBe(10);
    expect(looks.changed.map((c) => [c.first, c.right, c.now, c.nowRight, c.doubt === true])).toEqual([
      ["x a1", false, "a1", true, false], ["a3", false, "a2", true, false], ["a2", false, "a3", true, false], ["a9", false, "a4", true, false], ["been", false, "been", false, true],
      ["b2", true, "gone", false, false], ["b3", true, "gone", false, true], ["b4", true, "b", false, false],
    ]);
  }, 60_000);

  it("knows the choice a line is meant for that runs under the word beside it, and asks where a word more would make the answer right", async () => {
    w = await markingBot({ noKey: true, answers: true });
    const [been, gone, whole] = ["been", "gone", "have you ever been"];
    addKey(w, 24, KEY_24.map((k, i) => (i < 5 ? { ...k, answers: [i % 2 === 0 ? been : gone] } : i === 5 ? { ...k, answers: [whole] } : k)));
    w.t.ai
      .reply(isRead, read24({ "1/1": { answer: been }, "1/2": { answer: gone }, "1/3": { answer: gone }, "1/4": { answer: been }, "1/5": { answer: been }, "2/1": { answer: whole } }))
      .reply(isAgain, closer(
        [{ item: "1", answer: "haven't been" }, { item: "2", answer: gone }, { item: "3", answer: "has been" }, { item: "4", answer: "been, gone" }, { item: "5", answer: gone }],
        [{ item: "1", answer: "have you been" }, ...[2, 3, 4, 5].map((n) => ({ item: String(n), answer: `b${n}` }))],
      ));
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 10);
    const items = w.ctx.pack.gradings.ofStudent(CLASS, w.minh)[0]?.pages[0]?.items ?? [];
    expect(items.map((i) => i.verdict)).toEqual(["right", "right", "right", "wrong", "wrong", "right", "right", "right", "right", "right"]);
    // The whole page surely showed "gone" there.
    expect(items.filter((i) => i.doubt === true).map((i) => [i.item, i.answer, i.other])).toEqual([["3", been, gone], ["1", whole, "have you been"]]);
    expect(textsTo(w.t, MINH.group)).toEqual([expect.stringMatching(/bài 1 câu 3 em viết “(?:been” hay “gone|gone” hay “been)”.*bài 2 câu 1 em viết “have you been” hay “have you ever been”\?/su)]);
  }, 60_000);

  it("asks the teachers where it missed words of a list, and does not take one letter too many for the child's, but one left out or doubled", async () => {
    w = await markingBot({ noKey: true });
    const list = "river, cloud, stone, tree";
    addKey(w, 24, KEY_24.map((k, i) => ({ ...k, answers: [[list], ["garden"], ["until"], ["written"], ["color", "colour"]][i] ?? k.answers })));
    w.t.ai
      .reply(isRead, read24({ "1/1": { answer: list }, "1/2": { answer: "garden", confidence: 0.72 }, "1/3": { answer: "until" }, "1/4": { answer: "written" }, "1/5": { answer: "color" } }))
      .reply(isAgain, closer(
        [{ item: "1", answer: "river cloud tree", confidence: 0.98 }, { item: "2", answer: "gardoen" }, { item: "3", answer: "untill" }, { item: "4", answer: "writen" }, { item: "5", answer: "colour" }],
        [1, 2, 3, 4, 5].map((n) => ({ item: String(n), answer: `b${n}` })),
      ));
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 10);
    const items = w.ctx.pack.gradings.ofStudent(CLASS, w.minh)[0]?.pages[0]?.items ?? [];
    expect(items.slice(0, 5).map((i) => [i.answer, i.verdict, i.other, i.doubt === true])).toEqual([
      [list, "right", "river cloud tree", true], ["garden", "right", "gardoen", true], ["untill", "wrong", undefined, false], ["writen", "wrong", undefined, false],
      // Both spellings are right: nothing to ask.
      ["colour", "right", undefined, false],
    ]);
  }, 60_000);

  it("believes both looks where they agree, and a letter left out whichever of them saw it; asks where the page showed more than it says", async () => {
    w = await markingBot({ noKey: true });
    const [slip, seen, choice, both, crossed, whole] = ["written", "until", "a", "where it is", "she has gone", "will not be able to swim"];
    addKey(w, 24, KEY_24.map((k, i) => ({ ...k, answers: [[slip], [seen], [choice], [both], [crossed], [whole]][i] ?? k.answers })));
    w.t.ai
      .reply(isRead, read24({
        "1/1": { answer: "writen", confidence: 0.85 }, "1/2": { answer: seen, confidence: 0.95 }, "1/3": { answer: "a, c", confidence: 0.95 },
        "1/4": { answer: "were it is", confidence: 0.85 }, "1/5": { answer: "she have gone", confidence: 0.95 }, "2/1": { answer: whole, confidence: 0.85 },
      }))
      .reply(isAgain, closer(
        [
          { item: "1", answer: slip, confidence: 0.95 }, { item: "2", answer: seen, confidence: 0.7 }, { item: "3", answer: choice, other: "c", confidence: 0.85 },
          { item: "4", answer: "were it is", other: both, confidence: 0.7 }, { item: "5", struck: "have", answer: crossed, confidence: 0.95 },
        ],
        [{ item: "1", answer: "swim", other: whole, confidence: 0.75 }, ...[2, 3, 4, 5].map((n) => ({ item: String(n), answer: `b${n}` }))],
      ));
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 10);
    const items = w.ctx.pack.gradings.ofStudent(CLASS, w.minh)[0]?.pages[0]?.items ?? [];
    expect(items.slice(0, 6).map((i) => [i.answer, i.verdict, i.other, i.doubt === true])).toEqual([
      ["writen", "wrong", undefined, true], [seen, "right", undefined, false], [choice, "right", "c", true],
      ["were it is", "wrong", undefined, true], [crossed, "right", undefined, false], [whole, "right", undefined, false],
    ]);
  }, 60_000);

  it("counts an answer that was surely a mistake on the whole page and names it to the teachers, unless the difference explains itself", async () => {
    w = await markingBot({ noKey: true });
    const [first, second] = ["was running", "fell over"];
    addKey(w, 24, KEY_24.map((k, i) => (i === 5 ? { ...k, answers: [first] } : i === 6 ? { ...k, answers: [second] } : k)));
    w.t.ai
      .reply(isRead, read24({
        "1/1": { answer: "stealed" }, "1/2": { answer: "stealed", confidence: 0.8 }, "1/3": { answer: "she a3" }, "1/4": { answer: "goed" }, "1/5": { answer: "a9" },
        "2/1": { answer: second }, "2/2": { answer: first },
      }))
      .reply(isAgain, closer(
        [{ item: "1", answer: "a1" }, { item: "2", answer: "a2" }, { item: "3", answer: "a3" }, { item: "4", struck: "goed", answer: "a4" }, { item: "5", answer: "a5" }],
        [{ item: "1", answer: first }, { item: "2", answer: second }, ...[3, 4, 5].map((n) => ({ item: String(n), answer: `b${n}` }))],
      ));
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 10);
    const items = w.ctx.pack.gradings.ofStudent(CLASS, w.minh)[0]?.pages[0]?.items ?? [];
    expect(items.map((i) => i.verdict)).toEqual(Array.from({ length: 10 }, () => "right"));
    expect(items.filter((i) => i.doubt === true).map((i) => [i.exercise, i.item, i.answer, i.other])).toEqual([["1", "1", "a1", "stealed"]]);
  }, 60_000);

  it("finds the exercises that the whole page's reading named by their number alone", async () => {
    w = await markingBot({ noKey: true, answers: true });
    addKey(w, 24, KEY_24.map((k) => ({ ...k, exercise: `vocabulary ${k.exercise}` })));
    w.t.ai
      .reply(isRead, read24({ "1/1": { answer: "x a1" }, "2/5": { answer: "b9" } }))
      .reply(isAgain, closer([1, 2, 3, 4, 5].map((n) => ({ item: String(n), answer: `a${n}`, ...(n === 1 ? { struck: "x" } : {}) })), [1, 2, 3, 4, 5].map((n) => ({ item: String(n), answer: n === 5 ? "b9" : `b${n}` }))));
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 10);
    expect(w.t.ai.calls.filter((c) => isAgain(c.input)).map((c) => exerciseOf(c.input)).sort()).toEqual(["vocabulary 1", "vocabulary 2"]);
    const items = w.ctx.pack.gradings.ofStudent(CLASS, w.minh)[0]?.pages[0]?.items ?? [];
    expect(items.map((i) => i.verdict)).toEqual([...Array<string>(9).fill("right"), "wrong"]);
  }, 60_000);

  it("is given pictures no wider than high, where a model puts every place right, and its places are taken back onto the page", async () => {
    w = await markingBot();
    // An open book, 1800 x 1200: on the square he is shown it takes the upper two thirds. The answers of an exercise stand in one line.
    const row = (y: number): Box[] => [0, 1, 2, 3, 4].map((i) => ({ x: 0.1 + 0.15 * i, y, w: 0.1, h: 0.03 }));
    const rows = [row(0.3), row(0.75)];
    const onSquare = (b: Box, part: Box, high: number): number[] =>
      [((b.y - part.y) / part.h) * high, (b.x - part.x) / part.w, ((b.y + b.h - part.y) / part.h) * high, (b.x + b.w - part.x) / part.w].map((v) => v * 1000);
    const cuts = rows.map((r) => around(r.map((box) => ({ box }))) as Box).map((part) => ({ part, high: (part.h * 1200) / (part.w * 1800) }));
    // The closer look finds each a little lower than the first reading did.
    const lower = (b: Box): Box => ({ ...b, y: b.y + 0.02 });
    w.t.ai
      .reply(isRead, { page: 24, exercises: ["a", "b"].map((x, e) => ({ exercise: String(e + 1), items: (rows[e] ?? []).map((b, i) => ({ item: String(i + 1), answer: `${x}${i + 1}`, confidence: 0.95, box_2d: onSquare(b, { x: 0, y: 0, w: 1, h: 1 }, 2 / 3) })) })) })
      .reply(isAgain, closer(...cuts.map(({ part, high }, e) => (rows[e] ?? []).map((b, i) => ({ item: String(i + 1), answer: `${"ab"[e] ?? ""}${i + 1}`, box_2d: onSquare(lower(b), part, high) })))));
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 0, "", 900, 2);
    await until(w, 22, 10, 10);
    const shapes = w.t.ai.calls.filter((c) => isRead(c.input) || isAgain(c.input)).flatMap((c) => (c.input.images ?? []).map((p) => imageSize(readFileSync(p)))).map((s) => (s?.height ?? 0) / (s?.width ?? 1));
    expect(shapes).toEqual([1, 1, 1]);
    const boxes = (w.ctx.pack.gradings.ofStudent(CLASS, w.minh)[0]?.pages[0]?.items ?? []).map((i) => i.box);
    expect(boxes).toHaveLength(10);
    for (const [n, b] of rows.flat().map(lower).entries()) {
      expect(boxes[n]?.x).toBeCloseTo(b.x, 2);
      expect(boxes[n]?.y).toBeCloseTo(b.y, 2);
      expect(boxes[n]?.h).toBeCloseTo(b.h, 2);
    }
  }, 60_000);

  it("says where an answer stands; two that only changed numbers are a doubt, two read another way where they stand are not", async () => {
    w = await markingBot({ noKey: true });
    const [been, gone] = ["been", "gone"];
    addKey(w, 24, KEY_24.map((k, i) => (i < 4 ? { ...k, answers: [i === 0 || i === 3 ? gone : been] } : k)));
    w.t.ai
      .reply(isRead, read24({ "1/1": { answer: gone }, "1/2": { answer: been }, "1/3": { answer: gone }, "1/4": { answer: gone }, "2/1": { answer: "b1" }, "2/2": { answer: "b2" } }))
      .reply(isAgain, closer([
        { item: "1", answer: gone, box_2d: onPiece(0.13, 0.12, 0.15, 0.2) },
        // The note with "gone" is taken for number 2 now, the one with "been" for number 3.
        { item: "2", answer: gone, box_2d: line(3) }, { item: "3", answer: been, box_2d: line(2) },
        { item: "4", answer: gone }, { item: "5", answer: "a5", box_2d: [900, 100, 300, 200] },
      ], [
        // The whole page had them the right way round, each on its own line.
        { item: "1", answer: "b2", box_2d: [100, 300, 160, 700] }, { item: "2", answer: "b1", box_2d: [300, 300, 360, 700] }, ...[3, 4, 5].map((n) => ({ item: String(n), answer: `b${n}` })),
      ]));
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 0);
    await until(w, 22, 10, 10);
    const items = w.ctx.pack.gradings.ofStudent(CLASS, w.minh)[0]?.pages[0]?.items ?? [];
    expect(items.map((i) => i.verdict)).toEqual(["right", "right", "right", "right", "right", "wrong", "wrong", "right", "right", "right"]);
    expect(items.filter((i) => i.doubt === true).map((i) => [i.exercise, i.item, i.answer, i.other])).toEqual([["1", "2", been, gone], ["1", "3", been, gone]]);
    const place = (n: number): number[] => { const b = items[n]?.box; return b === undefined ? [] : [b.x, b.y, b.w, b.h].map((v) => Math.round(v * 1000) / 1000); };
    expect(place(0)).toEqual([0.12, 0.13, 0.08, 0.02]);
    // None given, or none that can be: where the whole page had it.
    expect([place(3), place(4)]).toEqual([[0.1, 0.48, 0.2, 0.04], [0.1, 0.6, 0.2, 0.04]]);
  }, 60_000);

  it("reads a page once more when none of its answers is where they were said to be, and leaves the places out when that is no better", async () => {
    w = await markingBot();
    const nothing = closer([1, 2, 3, 4, 5].map((n) => ({ item: String(n), answer: "" })), []);
    const plain = closer(...["a", "b"].map((x) => [1, 2, 3, 4, 5].map((n) => ({ item: String(n), answer: `${x}${n}` }))));
    // Two exercises a look: the first page is found at its second look, the other one never.
    let look = 0;
    w.t.ai.reply(isRead, read24()).reply(isAgain, (i: AiInput) => ([3, 4].includes(++look) ? plain : nothing)(i));
    const marked = async (who: typeof MINH, id: string, seed: number, minute: number): Promise<unknown[]> => {
      await sendPhoto((w as Marking).t, who.group, who.zaloId, seed);
      await until(w as Marking, 22, 10, minute);
      const items = (w as Marking).ctx.pack.gradings.ofStudent(CLASS, id)[0]?.pages[0]?.items ?? [];
      return [items.filter((i) => i.verdict === "right" && i.doubt === undefined).length, items.filter((i) => i.box !== undefined).length];
    };
    expect([await marked(MINH, w.minh, 1, 10), look, reads(w.t)]).toEqual([[10, 10], 4, 2]);
    expect([await marked(AN, w.an, 2, 25), look, reads(w.t)]).toEqual([[10, 0], 8, 4]);
  }, 60_000);

  it("is not needed on a page he drew of a typed file: places and letters are the file's, also when one drawn before has it marked again", async () => {
    w = await markingBot();
    const { t } = w;
    const five = [1, 2, 3, 4, 5];
    const rows = ["1.", ...five.map((n) => `${n}. a${n}`), "2.", ...five.map((n) => `${n}. b${n === 4 ? 5 : n}`)];
    const file = zipSync({ "word/document.xml": strToU8(`<w:document><w:body>${rows.map((r) => `<w:p><w:r><w:t>${r}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`) });
    t.channel.addMedia("bai-go", Buffer.from(file), "application/octet-stream");
    // The reading has its places somewhere else, and takes a "1" for an "l".
    t.ai.reply(isRead, read24({ "2/1": { answer: "bl" }, "2/4": { answer: "b5" } }));
    await t.say(MINH.group, MINH.zaloId, "Workbook em gõ ạ", { msgId: "m-bai-go", attachments: [{ kind: "file", name: "bai.docx", refId: "bai-go" }] });
    await until(w, 22, 10, 33);
    const marked = (): unknown => {
      const items = (w as Marking).ctx.pack.gradings.ofStudent(CLASS, (w as Marking).minh)[0]?.pages[0]?.items ?? [];
      const middle = items.map((i) => ((i.box?.y ?? 0) + (i.box?.h ?? 0) / 2) * 1754);
      return { wrong: items.filter((i) => i.verdict === "wrong").map((i) => `${i.exercise}/${i.item} ${i.answer}`), first: items[5]?.answer, steps: middle.slice(1).map((y, i) => Math.round((y - (middle[i] ?? 0)) / 35.5)) };
    };
    // One line under the other, and the heading between the two exercises.
    const right = { wrong: ["2/4 b5"], first: "b1", steps: [1, 1, 1, 1, 2, 1, 1, 1, 1] };
    expect(marked()).toEqual(right);
    const lines = `${(t.bot.services.db.prepare("SELECT path FROM f_grading_pages").get() as { path: string }).path}.lines.json`;
    rmSync(lines);
    await t.bot.services.commands.run({ action: "grading.regrade", args: { student: "Minh" }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" });
    await until(w, 22, 10, 45);
    expect(existsSync(lines)).toBe(true);
    expect(marked()).toEqual(right);
    expect([reads(t), t.ai.calls.filter((c) => isAgain(c.input)).length]).toEqual([2, 0]);
  }, 60_000);

  it("keeps the first reading of an exercise whose closer look fails, and what was seen of the others", async () => {
    w = await markingBot({ noKey: true });
    addKey(w, 24, KEY_24);
    w.t.ai.reply(isRead, read24({ "1/1": { answer: "x a1" }, "2/1": { answer: "x b1" } })).reply(isAgain, (i: AiInput) => {
      if (exerciseOf(i) === "2") throw new Error("the host is overloaded");
      return closer([{ item: "1", struck: "x", answer: "a1" }, ...[2, 3, 4, 5].map((n) => ({ item: String(n), answer: `a${n}` }))])(i);
    });
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 10);
    const items = w.ctx.pack.gradings.ofStudent(CLASS, w.minh)[0]?.pages[0]?.items ?? [];
    expect([items[0], items[5]].map((i) => [i?.answer, i?.verdict])).toEqual([["a1", "right"], ["x b1", "wrong"]]);
    expect(items.filter((i) => i.verdict === "right")).toHaveLength(9);
  }, 60_000);

  it("takes an exercise whose only answer was the print as not done, and never drops an answer it no longer finds", async () => {
    w = await markingBot();
    const blank = Object.fromEntries([2, 3, 4, 5].map((n) => [`2/${n}`, { answer: "" }]));
    w.t.ai
      .reply(isRead, read24({ "1/1": { answer: "zz" }, "2/1": { answer: "", confidence: 0.7, other: "sing" }, ...blank }))
      .reply(isAgain, closer([1, 2, 3, 4, 5].map((n) => ({ item: String(n), answer: n === 1 ? "" : `a${n}` })), [1, 2, 3, 4, 5].map((n) => ({ item: String(n), answer: "" }))));
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 10);
    const got = w.ctx.pack.gradings.ofStudent(CLASS, w.minh)[0];
    expect(got?.pages[0]?.items.map((i) => [i.answer, i.verdict])).toEqual([["zz", "wrong"], ...[2, 3, 4, 5].map((n) => [`a${n}`, "right"]), ...[1, 2, 3, 4, 5].map(() => ["", "unsure"])]);
    expect(got?.pages[0]?.items.map((i) => i.doubt)).toEqual([true, ...Array.from({ length: 9 }, () => undefined)]);
    expect(got?.score).toBe(8);
  }, 60_000);
});

import { afterEach, describe, expect, it } from "vitest";
import type { AiInput } from "@linglot/core";
import { addKey, CLASS, isRead, KEY_24, markingBot, MINH, read24, sendPhoto, textsTo, until, type Marking } from "../../test/fixtures/marking-bot.js";

/** Every exercise that was done is read once more, enlarged, before it is marked. */

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

const isAgain = (i: AiInput): boolean => (i.system ?? "").startsWith("ảnh / picture 1: bài / exercise ");
type Seen = { item: string; answer: string; confidence?: number; struck?: string; other?: string };
const closer = (...pictures: Seen[][]): unknown => ({ exercises: pictures.map((items, i) => ({ picture: i + 1, items: items.map((x) => ({ confidence: 0.95, ...x })) })) });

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
    const [look, ...more] = w.t.ai.calls.filter((c) => isAgain(c.input));
    expect(more).toEqual([]);
    expect(look?.input.images).toHaveLength(2);
    expect(look?.input.system).toMatch(/exercise 1, câu \/ items 1, 2, 3, 4, 5\n.*exercise 2, câu \/ items 1, 2, 3, 4, 5$/u);
    const items = w.ctx.pack.gradings.ofStudent(CLASS, w.minh)[0]?.pages[0]?.items ?? [];
    expect(items.slice(0, 5).map((i) => [i.answer, i.verdict])).toEqual([["a1", "right"], ["a2", "right"], ["a3", "right"], ["a4", "right"], ["been", "wrong"]]);
    // Neither "been" nor "gone" is the answer there: whichever it is, it is wrong.
    expect(items[4]).toMatchObject({ other: "gone" });
    expect(items[4]?.doubt).toBeUndefined();
    expect(items.filter((i) => i.doubt === true).map((i) => [i.item, i.answer, i.other, i.unclear])).toEqual([["3", "b3", "gone", true]]);
    expect(items.slice(5).map((i) => [i.answer, i.verdict, i.other])).toEqual([["b1", "right", undefined], ["gone", "wrong", undefined], ["b3", "right", "gone"], ["b", "wrong", undefined], ["b5", "right", undefined]]);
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
    expect(items.filter((i) => i.doubt === true).map((i) => i.answer)).toEqual([whole]);
    expect(textsTo(w.t, MINH.group)).toEqual([expect.stringContaining("bài 2 câu 1 em viết “have you been” hay “have you ever been”?")]);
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

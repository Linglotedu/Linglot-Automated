import { afterEach, describe, expect, it } from "vitest";
import type { AiInput } from "@linglot/core";
import { CLASS, isRead, markingBot, MINH, read24, sendPhoto, until, type Marking } from "../../test/fixtures/marking-bot.js";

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
  it("is what counts: a crossed-out word is left out, a wrong choice first taken for the right one is found, only a real doubt stays open", async () => {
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
    expect(items.slice(0, 5).map((i) => [i.answer, i.verdict])).toEqual([["a1", "right"], ["a2", "right"], ["a3", "right"], ["a4", "right"], ["been", "unsure"]]);
    expect(items[4]).toMatchObject({ unclear: true, other: "gone" });
    expect(items.slice(5).map((i) => [i.answer, i.verdict, i.other])).toEqual([["b1", "right", undefined], ["gone", "wrong", undefined], ["gone", "unsure", "b3"], ["b", "wrong", undefined], ["b5", "right", undefined]]);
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
    expect(got?.pages[0]?.items.map((i) => [i.answer, i.verdict])).toEqual([["zz", "unsure"], ...[2, 3, 4, 5].map((n) => [`a${n}`, "right"]), ...[1, 2, 3, 4, 5].map(() => ["", "unsure"])]);
    expect(got?.score).toBe(10);
  }, 60_000);
});

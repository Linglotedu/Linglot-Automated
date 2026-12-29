import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { loadImage } from "@napi-rs/canvas";
import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type AiInput } from "@linglot/core";
import { type TestBot } from "@linglot/testkit/test-bot";
import { type LinglotEvents } from "../../src/index.js";
import { commentShown, drawGrading, sweepPages, waitingOf } from "./engine.js";
import { truthSchema } from "./test-pages.js";
import { FEATURE, CLASS, GV, BOOK, bus, type World, KEY_24, gradingBot, keys, approveKey, gradings, allGradings, budgetAlerts, isAnswersRead, reads, minutes, ctxOf, READ_24, handIn } from "../../test/fixtures/marking-grading.js";

/** Work that waits for a key or the budget, the comment written under a mark, and what becomes of the marked page. */

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const start = async (...args: Parameters<typeof gradingBot>): Promise<World> => {
  const world = await gradingBot(...args);
  tb = world.t;
  return world;
};

describe("grading: waiting for a key or the budget", () => {
  it("waits for a missing key without any AI call, asks for it once, and grades when it is approved", async () => {
    const w = await start({ noKey: true });
    const { t } = w;
    const missing: LinglotEvents["key.missing"][] = [];
    bus(t).on("key.missing", (e) => void missing.push(e));
    t.ai.reply(isAnswersRead, READ_24);
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 5);
    expect(reads(t)).toBe(0);
    expect(missing).toEqual([{ classId: CLASS, bookId: BOOK, page: 24 }]);
    expect(waitingOf(ctxOf(t), CLASS)).toEqual([{ studentId: w.minh, submissionId: id, reason: "key" }]);
    approveKey(t, 24, KEY_24, true);
    await minutes(t, 2);
    expect(gradings(t).forSubmission(id)).toMatchObject({ state: "draft", score: 9.5 });
    expect(reads(t)).toBe(1);
  });

  it("says once that the class's book has no answers at all, and marks the work when they are there", async () => {
    const w = await start({ noKey: true, title: "Workbook" });
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    const told = (): number => (t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE key = ?").get(`grading-no-book:${CLASS}:${BOOK}`) as { n: number }).n;
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    await handIn(t, w, { ref: "p2", seed: 2, at: vnDate(2026, 12, 22, 11, 30), studentId: w.an });
    await minutes(t, 90);
    expect([told(), reads(t)]).toEqual([1, 0]);
    approveKey(t, 24, KEY_24, true);
    await minutes(t, 2);
    expect(gradings(t).forSubmission(id)).toMatchObject({ state: "draft", score: 9.5 });
  });

  it("grades again with a fixed key from the stored reading, with no new AI call", async () => {
    const w = await start();
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    const first = gradings(t).forSubmission(id);
    keys(t, true).fix(w.keyId, { kind: "variant", exercise: "2", item: "9", answer: "went" }, GV);
    await minutes(t, 2);
    const again = gradings(t).forSubmission(id);
    expect(again?.id).not.toBe(first?.id);
    expect(again).toMatchObject({ state: "draft", score: 10 });
    expect(gradings(t).get(first?.id ?? "")?.state).toBe("superseded");
    expect(reads(t)).toBe(1);
  });

  it("with the grading budget used up: no AI call, a waiting list, one alert a day, and grading in the new month", async () => {
    const w = await start();
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    t.ai.setSpend({ monthUsd: 21, byFeature: { grading: 20 } });
    const a = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    const b = await handIn(t, w, { ref: "p2", seed: 2, at: vnDate(2026, 12, 22, 10, 1), studentId: w.an });
    await minutes(t, 10);
    expect(reads(t)).toBe(0);
    expect(allGradings(t)).toEqual([]);
    expect(waitingOf(ctxOf(t), CLASS).map((x) => x.reason)).toEqual(["budget", "budget"]);
    expect(budgetAlerts(t)).toEqual(["grading-budget:2026-12-22"]);
    await minutes(t, 24 * 60);
    expect(budgetAlerts(t)).toEqual(["grading-budget:2026-12-22", "grading-budget:2026-12-23"]);

    // A new month: the share is free again and both are graded.
    t.ai.setSpend({ monthUsd: 0, byFeature: {} });
    await minutes(t, 2);
    expect(gradings(t).forSubmission(a)).toBeDefined();
    expect(gradings(t).forSubmission(b)).toBeDefined();
    expect(waitingOf(ctxOf(t), CLASS)).toEqual([]);
  }, 60_000);
});

describe("grading: the comment and the marks", () => {
  const isComment = (input: AiInput): boolean => (input.images?.length ?? 0) === 0 && (input.text ?? "").startsWith("FACTS:");
  const vinhWrites = (t: TestBot, voice: "none" | "persona" = "persona"): void => t.bot.services.settings.setOverride(FEATURE, "commentVoice", voice, "test", "test");

  it("writes no comment, and asks no model for one: the teacher does; one written before is not shown any more, a teacher's own is", async () => {
    const w = await start();
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    const g = gradings(t).forSubmission(id)!;
    expect(g.comment).toEqual({ vi: "", en: "" });
    expect(t.ai.calls.some((c) => isComment(c.input))).toBe(false);
    const said = { vi: "Em viết chữ rõ hơn nhé.", en: "Write more clearly." };
    expect(commentShown(ctxOf(t), { ...g, comment: said }).vi).toBe("");
    expect(commentShown(ctxOf(t), { ...g, comment: said, commentBy: GV })).toEqual(said);
    vinhWrites(t);
    expect(commentShown(ctxOf(t), { ...g, comment: said })).toEqual(said);
  });

  it("stores the writer's comment when it names only the wrong item, its answer and key", async () => {
    const w = await start();
    const { t } = w;
    vinhWrites(t);
    t.ai.reply(isAnswersRead, READ_24);
    const comment = { vi: "Bài 2 câu 9 em viết “went”, đáp án là “b9”. Em xem lại câu đó nhé.", en: 'In exercise 2, item 9 the answer is "b9", not "went". Look at it again.' };
    t.ai.reply(isComment, comment);
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    expect(gradings(t).forSubmission(id)?.comment).toEqual(comment);
    const call = t.ai.calls.find((c) => isComment(c.input));
    expect(call?.tier).toBe("fast");
    // Only the grading facts: the score, the wrong item, the exercises; no name, no right item.
    const facts = JSON.parse((call?.input.text ?? "").replace(/^FACTS:\n/u, "")) as Record<string, unknown>;
    expect(facts).toEqual({ score: 9.5, perfect: false, wrong: [{ exercise: "2", item: "9", answer: "went", key: "b9" }], exercises: ["1", "2"], voice: "persona", title: "thầy" });
    expect(call?.input.text).not.toContain("Minh");
  });

  it("falls back to the template comment when the reply names an item that is not wrong", async () => {
    const w = await start();
    const { t } = w;
    vinhWrites(t);
    t.ai.reply(isAnswersRead, READ_24);
    t.ai.reply(isComment, { vi: "Em xem lại bài 1 câu 4 nhé.", en: "Look again at exercise 1, item 4." });
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    const fallback = "Điểm: 9,5. Em làm tốt lắm! Em lấy bút đỏ sửa lại lỗi sai vào bài đã làm nhé, để nhớ và rút kinh nghiệm.";
    expect(gradings(t).forSubmission(id)?.comment).toEqual({ vi: fallback, en: fallback });
  });

  it("draws the marked page from the stored one", async () => {
    const w = await start();
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    const g = gradings(t).forSubmission(id);
    if (!g) throw new Error("no grading");
    const [page] = await drawGrading(ctxOf(t), g);
    expect(page !== undefined && existsSync(page)).toBe(true);
    expect((await loadImage(page ?? "")).width).toBeGreaterThan(0);
  });

  it("clears a drawn copy after a week and the page itself after 30 days; until then the copy is drawn again", async () => {
    const w = await start();
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    const g = gradings(t).forSubmission(id);
    const page = g?.pages[0]?.path;
    if (!g || page === undefined) throw new Error("no grading");
    const drawn = async (): Promise<string> => (await drawGrading(ctxOf(t), g))[0] ?? "";
    // The files carry the time of this computer's clock; the bot in this test has its own.
    const age = (file: string, days: number): void => utimesSync(file, new Date(t.clock.now().getTime() - days * 86_400_000), new Date(t.clock.now().getTime() - days * 86_400_000));
    const copy = await drawn();
    age(page, 8);
    age(copy, 6);
    await sweepPages(ctxOf(t));
    expect([page, copy].map((f) => existsSync(f))).toEqual([true, true]);
    age(copy, 8);
    await sweepPages(ctxOf(t));
    expect([page, copy].map((f) => existsSync(f))).toEqual([true, false]);
    expect(await drawn()).toBe(copy);
    expect(existsSync(copy)).toBe(true);
    age(page, 31);
    await sweepPages(ctxOf(t));
    expect(existsSync(page)).toBe(false);
  });

  it("keeps a nameless copy of a marked page when it is deleted, with the key and the marks as they stand, for as many pages as are wanted", async () => {
    const w = await start();
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 40);
    const g = gradings(t).forSubmission(id);
    const path = g?.pages[0]?.path;
    if (!g || path === undefined) throw new Error("no grading");
    const wrong = g.pages[0]?.items.find((i) => i.verdict === "wrong");
    if (!wrong) throw new Error("nothing wrong in it");
    gradings(t).correct(g.id, { kind: "item", page: 24, exercise: wrong.exercise, item: wrong.item, verdict: "right" }, GV);
    const place = join(dirname(dirname(path)), "kept", "test-pages");
    await sweepPages(ctxOf(t));
    expect(existsSync(place)).toBe(false);
    await t.clock.leap(31 * 86_400_000);
    await sweepPages(ctxOf(t));
    expect(existsSync(path)).toBe(false);
    const [name, ...more] = readdirSync(place);
    expect(more).toEqual([]);
    const files = readdirSync(join(place, name ?? ""));
    expect(files.sort()).toEqual([`page${extname(path)}`, "truth.json"]);
    const text = readFileSync(join(place, name ?? "", "truth.json"), "utf8");
    const truth = JSON.parse(text) as { items: { exercise: string; item: string; verdict: string; by?: string }[] };
    expect(truthSchema.safeParse(truth).success).toBe(true);
    expect(truth).toMatchObject({ page: 24, book: BOOK, checked: false });
    expect(truth.items.find((i) => i.exercise === wrong.exercise && i.item === wrong.item)).toMatchObject({ verdict: "right", by: "teacher" });
    for (const secret of [id, w.minh, CLASS, "Minh", "2026"]) expect([secret, text.includes(secret), name?.includes(secret)]).toEqual([secret, false, false]);
    // Switched off, what was kept goes too, also on a day when no page is deleted.
    t.bot.services.settings.setOverride("grading", "testPages", 0, "test", "test");
    await sweepPages(ctxOf(t));
    expect(readdirSync(place)).toEqual([]);
  }, 60_000);

  it("keeps it already two days after the piece went back, once, and with what was put right later when the page goes", async () => {
    const w = await start();
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 40);
    const g = gradings(t).forSubmission(id);
    const path = g?.pages[0]?.path;
    const wrong = g?.pages[0]?.items.find((i) => i.verdict === "wrong");
    if (!g || path === undefined || !wrong) throw new Error("no grading");
    gradings(t).markReturned(g.id, t.clock.now());
    const place = join(dirname(dirname(path)), "kept", "test-pages");
    await t.clock.leap(47 * 3_600_000);
    await sweepPages(ctxOf(t));
    expect(existsSync(place)).toBe(false);
    const kept = async (days: number): Promise<unknown> => {
      await t.clock.leap(days * 86_400_000);
      await sweepPages(ctxOf(t));
      const names = readdirSync(place);
      const { items } = JSON.parse(readFileSync(join(place, names[0] ?? "", "truth.json"), "utf8")) as { items: { exercise: string; item: string; verdict: string }[] };
      return [names.length, existsSync(path), items.find((i) => i.exercise === wrong.exercise && i.item === wrong.item)?.verdict];
    };
    expect(await kept(1)).toEqual([1, true, "wrong"]);
    gradings(t).correct(g.id, { kind: "item", page: 24, exercise: wrong.exercise, item: wrong.item, verdict: "right" }, GV);
    expect(await kept(1)).toEqual([1, true, "wrong"]);
    expect(await kept(31)).toEqual([1, false, "right"]);
  }, 60_000);

  it("fails rather than send a partial set when a stored page cannot be drawn", async () => {
    const w = await start();
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    const g = gradings(t).forSubmission(id);
    if (!g) throw new Error("no grading");
    writeFileSync(g.pages[0]?.path ?? "", "not an image");
    await expect(drawGrading(ctxOf(t), g)).rejects.toThrow(/not drawn/u);
  });
});

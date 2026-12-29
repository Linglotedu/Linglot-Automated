import { createCanvas } from "@napi-rs/canvas";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type AiCallOpts, type AiInput } from "@linglot/core";
import { type TestBot } from "@linglot/testkit/test-bot";
import { type Grading } from "../../src/domain/gradings.js";
import { formatScore } from "../../src/domain/scoring.js";
import { ClassStore, WeekStore, type LinglotEvents } from "../../src/index.js";
import { blankExercises } from "./engine.js";
import { gradingMigrations } from "./migrations.js";
import { FEATURE, CLASS, WEEK, STUDENT, PG, BOOK, bus, type World, gradingBot, approveKey, gradings, subs, allGradings, queue, isAnswersRead, reads, idle, minutes, pagePhoto, READ_24, photo, sendPhoto, handIn } from "../../test/fixtures/marking-grading.js";

/**
 * Reading and scoring: photos of a workbook page become a draft grading scored in code, once per submission; a re-sent photo is
 * not graded twice; only what was set counts; open questions are read for meaning; no budget means no AI call, a waiting list and
 * one alert a day; late work is graded and marked late. What happens to the marked pages: `flow.test.ts`.
 */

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

describe("grading: its tables", () => {
  it("keeps its tables additive and its own", () => {
    for (const m of gradingMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(FEATURE, m.sql)).toEqual([]);
    }
  });
});

describe("grading: a submission becomes a draft scored in code", () => {
  it("grades 18 right, 1 wrong and 1 hard to read as 9.5, that one flagged, once, through the whole flow", async () => {
    const w = await start({ answers: true });
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    const extract = vi.spyOn(t.ai, "extract");
    await sendPhoto(t, "p1", 1, "m1");
    await t.run(60_000);
    await idle(t);
    expect(reads(t)).toBe(0); // the burst is still open: more photos may come
    await minutes(t, 3);
    expect(reads(t)).toBe(1);
    const [g] = allGradings(t);
    const grading = gradings(t).get(g?.id ?? "");
    expect(grading).toMatchObject({ state: "draft", studentId: w.minh, classId: CLASS, isoWeek: WEEK, score: 9.5, botScore: 9.5, unsure: 0, late: false, keyVersions: [w.keyId] });
    expect(formatScore(grading?.score ?? 0, "vi")).toBe("9,5");
    const items = grading?.pages[0]?.items ?? [];
    expect(grading?.pages[0]?.page).toBe(24);
    expect(items.filter((i) => i.verdict === "right")).toHaveLength(19);
    expect(items.filter((i) => i.doubt === true)).toHaveLength(1);
    expect(items.find((i) => i.exercise === "2" && i.item === "9")).toMatchObject({ verdict: "wrong", answer: "went", key: "b9" });
    expect(items.find((i) => i.exercise === "2" && i.item === "10")).toMatchObject({ verdict: "right", doubt: true, confidence: 0.5 });
    expect(items.find((i) => i.exercise === "1" && i.item === "1")?.box).toEqual({ x: 0.1, y: 0.05, w: 0.2, h: 0.04 });
    // The vision tier was offered the assignment's page and its exercises, and the call is never essential.
    const call = extract.mock.calls.find((c) => isAnswersRead(c[1]));
    expect(call?.[1].system).toContain("page 24: bài / exercise 1: câu / items 1, 2, 3");
    expect((call?.[2] as AiCallOpts).essential).toBeUndefined();
    expect((call?.[2] as AiCallOpts).feature).toBe(FEATURE);
    // The family hears no mark; the student is only asked about the word that could not be read.
    expect(t.channel.sent.filter((m) => m.threadId === PG && m.text !== undefined).map((m) => m.text)).toEqual([expect.stringContaining("bài 2 câu 10")]);

    // Later ticks and a restart grade nothing again.
    await minutes(t, 5);
    await t.restart();
    await minutes(t, 5);
    expect(allGradings(t)).toHaveLength(1);
    expect(reads(t)).toBe(1);
  });

  it("does not grade a re-sent photo of the same page a second time", async () => {
    const w = await start();
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    await handIn(t, w, { ref: "p2", seed: 1, at: vnDate(2026, 12, 22, 10, 30) });
    await minutes(t, 2);
    expect(allGradings(t)).toHaveLength(1);
    expect(reads(t)).toBe(1);
    expect(queue(t).map((q) => q.state)).toEqual(["graded", "duplicate"]);
  });

  it("reads and grades a retake of a photo it could not read, not marked a duplicate of the blurred one", async () => {
    const w = await start();
    const { t } = w;
    let n = 0;
    // Looked at twice before it counts as unreadable.
    t.ai.reply((i) => isAnswersRead(i) && ++n <= 2, { page: null, exercises: [], unreadable: true });
    t.ai.reply(isAnswersRead, READ_24);
    const first = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    expect(gradings(t).forSubmission(first)).toBeUndefined();
    const retake = await handIn(t, w, { ref: "p2", seed: 1, at: vnDate(2026, 12, 22, 10, 30) });
    await minutes(t, 2);
    expect(reads(t)).toBe(3);
    expect(gradings(t).forSubmission(retake)).toMatchObject({ state: "draft", score: 9.5 });
  });

  it("reads a retake of the one unreadable page of a graded submission", async () => {
    const w = await start();
    const { t } = w;
    let n = 0;
    t.ai.reply((i) => isAnswersRead(i) && ++n <= 2, { page: null, exercises: [], unreadable: true });
    t.ai.reply(isAnswersRead, READ_24);
    // Two photos in one submission: the first is read as unreadable, the second is graded.
    const at = vnDate(2026, 12, 22, 10, 0);
    t.channel.addMedia("p1", await pagePhoto(1), "image/jpeg");
    t.channel.addMedia("p2", await pagePhoto(2), "image/jpeg");
    const s = subs(t).record({ studentId: w.minh, classId: CLASS, isoWeek: WEEK, assignmentId: w.workbook, mediaIds: ["p1", "p2"], receivedAt: at, sourceMsgId: "msg-p12", classifiedBy: "person", confidence: 1 });
    t.bot.services.db.prepare("INSERT INTO f_submissions_media (msg_id, submission_id, attachments_json, at) VALUES (?, ?, ?, ?)").run("msg-p12", s.id, JSON.stringify([photo("p1"), photo("p2")]), at.toISOString());
    await minutes(t, 2);
    expect(gradings(t).forSubmission(s.id)?.state).toBe("draft");
    const retake = await handIn(t, w, { ref: "p3", seed: 1, at: vnDate(2026, 12, 22, 10, 30) });
    await minutes(t, 2);
    expect(reads(t)).toBe(4);
    expect(gradings(t).forSubmission(retake)).toMatchObject({ state: "draft", score: 9.5 });
  });

  it("grades late work and marks it late (F-2)", async () => {
    const w = await start();
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    // Sunday 27/12 10:00: after Saturday's deadline, before the week closes.
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 27, 10, 0) });
    expect(subs(t).get(id)?.late).toBe(true);
    await minutes(t, 2);
    expect(gradings(t).forSubmission(id)).toMatchObject({ state: "draft", late: true, score: 9.5 });
  });

  it("leaves work from before he was in the student's group to the teachers", async () => {
    const w = await start();
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    const before = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 21, 20, 0) });
    const after = await handIn(t, w, { ref: "p2", seed: 2, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    expect(gradings(t).forSubmission(before)).toBeUndefined();
    expect(gradings(t).forSubmission(after)).toMatchObject({ state: "draft", score: 9.5 });
  });

  it("marks a Workbook page in a week whose plan asks for none", async () => {
    const { t } = await start();
    new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).replaceAssignments(CLASS, WEEK, [{ kind: "notebook", title: "Vở ghi", dueAt: vnDate(2026, 12, 22, 23, 59) }], "test");
    t.ai.reply(isAnswersRead, READ_24);
    t.channel.addMedia("p1", await pagePhoto(1), "image/jpeg");
    await t.say(PG, STUDENT, "workbook ạ", { msgId: "m1", attachments: [photo("p1")] });
    await minutes(t, 5);
    const id = subs(t).bySource("m1")?.id ?? "";
    expect(subs(t).get(id)?.assignmentId).toBeUndefined();
    expect(gradings(t).forSubmission(id)).toMatchObject({ isoWeek: WEEK, late: false, score: 9.5 });
  });

  it("marks the work of a class with an assistant too", async () => {
    const w = await start();
    const { t } = w;
    new ClassStore({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} }).upsert(CLASS, { ta: "ta-chi-mai" }, "test");
    t.ai.reply(isAnswersRead, READ_24);
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    expect(gradings(t).forSubmission(id)).toMatchObject({ state: "draft", score: 9.5 });
  });

  it("marks only the exercises that were set, and leaves an exercise blank as a whole to the teacher when nobody said which", async () => {
    const blank2 = { ...READ_24, exercises: [READ_24.exercises[0], { exercise: "2", items: Array.from({ length: 10 }, (_, i) => ({ item: String(i + 1), answer: "", confidence: 0.99 })) }] };
    const w = await start({ title: "Workbook trang 24 bài 1" });
    w.t.ai.reply(isAnswersRead, blank2);
    const set = await handIn(w.t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(w.t, 2);
    expect(gradings(w.t).forSubmission(set)).toMatchObject({ score: 10, unsure: 0 });
    expect(gradings(w.t).forSubmission(set)?.pages[0]?.items).toHaveLength(10);
    await w.t.close();
    const v = await start();
    v.t.ai.reply(isAnswersRead, blank2);
    const whole = await handIn(v.t, v, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(v.t, 2);
    const g = gradings(v.t).forSubmission(whole);
    expect(g).toMatchObject({ score: 10, unsure: 10 });
    expect(blankExercises(g as Grading)).toEqual([{ page: 24, exercise: "2" }]);
  });

  it("joins a photo sent later to the same piece of work, and a better photo of a page replaces the first", async () => {
    const w = await start({ title: "Workbook trang 24-25" });
    const { t } = w;
    approveKey(t, 25, [{ exercise: "1", item: "1", answers: ["x"] }, { exercise: "1", item: "2", answers: ["y"] }]);
    const page25 = (second: string) => ({ page: 25, exercises: [{ exercise: "1", items: [{ item: "1", answer: "x", confidence: 0.95 }, { item: "2", answer: second, confidence: 0.95 }] }] });
    const replies = [READ_24, page25("no"), page25("y")];
    for (const [k, r] of replies.entries()) {
      let seen = 0;
      t.ai.reply((i) => isAnswersRead(i) && reads(t) === k + 1 && ++seen === 1, r);
    }
    await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    await handIn(t, w, { ref: "p2", seed: 2, at: vnDate(2026, 12, 22, 10, 10) });
    await minutes(t, 2);
    const last = await handIn(t, w, { ref: "p3", seed: 3, at: vnDate(2026, 12, 22, 10, 20) });
    await minutes(t, 2);
    expect(queue(t).map((q) => [q.state, q.reason])).toEqual([["skipped", "merged"], ["skipped", "merged"], ["graded", null]]);
    const g = gradings(t).forSubmission(last);
    expect(g?.pages.map((p) => p.page)).toEqual([24, 25]);
    // 19 right and 1 wrong on page 24; both right on the better photo of page 25: 21 of 22.
    expect(g?.score).toBe(9.5);
    expect(allGradings(t).filter((x) => x.state !== "superseded")).toHaveLength(1);
  });

  it("asks for the key of the page printed on the sheet when nobody said which page was set, then reads it again", async () => {
    const w = await start({ title: "Workbook" });
    const { t } = w;
    const missing: LinglotEvents["key.missing"][] = [];
    bus(t).on("key.missing", (e) => void missing.push(e));
    t.ai.reply((i) => isAnswersRead(i) && !(i.system ?? "").includes("page 30"), { page: null, printed: 30, exercises: [] });
    t.ai.reply(isAnswersRead, { page: 30, exercises: [{ exercise: "1", items: [{ item: "1", answer: "x", confidence: 0.95 }] }] });
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 4);
    expect(missing).toEqual([{ classId: CLASS, bookId: BOOK, page: 30 }]);
    expect(reads(t)).toBe(1);
    approveKey(t, 30, [{ exercise: "1", item: "1", answers: ["x"] }], true);
    await minutes(t, 2);
    expect(gradings(t).forSubmission(id)).toMatchObject({ state: "draft", score: 10 });
  });

  it("reads open questions for meaning: the model says right or wrong, the mark is counted in code, and it is asked once", async () => {
    const w = await start({ noKey: true });
    const { t } = w;
    approveKey(t, 24, ["1", "2", "3"].map((item) => ({ exercise: "5", item, answers: ["I like reading."], open: true })));
    const answers = ["I enjoy music.", "I enjoying music.", "Because."];
    t.ai.reply(isAnswersRead, { page: 24, exercises: [{ exercise: "5", items: answers.map((answer, i) => ({ item: String(i + 1), answer, confidence: 0.95 })) }] });
    const isJudge = (i: AiInput): boolean => (i.text ?? "").startsWith("ANSWERS:");
    t.ai.reply(isJudge, { items: [{ id: 1, sentence: "", verdict: "right" }, { id: 2, sentence: "", verdict: "wrong" }, { id: 3, sentence: "", verdict: "unsure" }] });
    const a = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    const g = gradings(t).forSubmission(a);
    // One the model does not decide counts as right, and is named to the teachers.
    expect(g?.pages[0]?.items.map((i) => [i.verdict, i.doubt])).toEqual([["right", undefined], ["wrong", undefined], ["right", true]]);
    expect(g?.score).toBe(6.7);
    await handIn(t, w, { ref: "p2", seed: 2, at: vnDate(2026, 12, 22, 10, 5), studentId: w.an });
    await minutes(t, 2);
    expect(t.ai.calls.filter((c) => isJudge(c.input))).toHaveLength(1);
  });

  it("marks a page it cannot match to a key page all unsure, with no page number ('trang?'); one with the answers of the page that was set is that page", async () => {
    const w = await start();
    const { t } = w;
    const pages = [{ ...READ_24, page: null, exercises: READ_24.exercises.map((x) => ({ ...x, items: x.items.map((i) => ({ ...i, answer: `c${i.item}` })) })) }, { ...READ_24, page: null }];
    t.ai.reply(isAnswersRead, () => pages.shift());
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    const own = await handIn(t, w, { ref: "p2", seed: 2, at: vnDate(2026, 12, 22, 10, 5), studentId: w.an });
    await minutes(t, 2);
    expect(gradings(t).forSubmission(own)?.pages.map((p) => p.page)).toEqual([24]);
    const g = gradings(t).forSubmission(id);
    expect(g?.pages[0]?.page).toBeUndefined();
    expect(g?.pages[0]?.items.every((i) => i.verdict === "unsure")).toBe(true);
    expect(g?.score).toBeUndefined();
    expect(g?.keyVersions).toEqual([]);
  });

  it("tries a page again later when the AI does not answer, and grades it once it does", async () => {
    const w = await start();
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    t.ai.failWith(new Error("provider down"));
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    expect(gradings(t).forSubmission(id)).toBeUndefined();
    expect(queue(t)).toEqual([expect.objectContaining({ state: "pending" })]);
    t.ai.recover();
    await minutes(t, 5);
    expect(gradings(t).forSubmission(id)).toMatchObject({ state: "draft", score: 9.5 });
  });

  it("waits a whole day while the AI is away, never gives the work up, and grades it once it is back", async () => {
    const w = await start();
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    t.ai.failWith(Object.assign(new Error("HTTP 402"), { name: "AiUnavailableError", called: true, away: true }));
    const id = await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 24 * 60);
    expect(queue(t)).toEqual([expect.objectContaining({ state: "pending" })]);
    t.ai.recover();
    await minutes(t, 12);
    expect(gradings(t).forSubmission(id)).toMatchObject({ score: 9.5 });
  }, 60_000);

  it("drafts nothing in off mode", async () => {
    const w = await start({ mode: "off" });
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    await handIn(t, w, { ref: "p1", seed: 1, at: vnDate(2026, 12, 22, 10, 0) });
    await minutes(t, 2);
    expect(reads(t)).toBe(0);
    expect(queue(t)).toEqual([]);
  });

  it("grades in shadow mode too: the draft is internal, and the line about an unreadable photo, where he answers families, is only a draft", async () => {
    const w = await start({ mode: "shadow", answers: true });
    const { t } = w;
    t.ai.reply(isAnswersRead, READ_24);
    await sendPhoto(t, "p1", 1, "m1");
    t.channel.addMedia("tiny", await createCanvas(120, 90).encode("jpeg", 80), "image/jpeg");
    await t.say(PG, STUDENT, "", { msgId: "m2", attachments: [photo("tiny")] });
    await minutes(t, 4);
    expect(allGradings(t)).toHaveLength(1);
    expect(t.channel.sent.filter((m) => m.threadId === PG && m.text !== undefined)).toEqual([]);
    const drafts = (t.bot.services.db.prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND thread_id = ?").all(PG) as { message_json: string }[]).map(
      (r) => (JSON.parse(r.message_json) as { text: string }).text,
    );
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toContain("Ảnh 2: ảnh nhỏ quá, không đọc rõ chữ");
  });
});

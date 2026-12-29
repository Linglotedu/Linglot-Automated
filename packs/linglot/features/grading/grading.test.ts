import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type AiCallOpts, type AiInput, type AttachmentRef, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { GradingStore, type Grading } from "../../src/domain/gradings.js";
import { AnswerKeyStore, ClassBooks } from "../../src/domain/keys.js";
import { formatScore, type KeyItem } from "../../src/domain/scoring.js";
import { ClassStore, createLinglotPack, StudentStore, SubmissionStore, WeekStore, type LinglotEvents } from "../../src/index.js";
import { blankExercises, commentShown, drawGrading, sweepPages, waitingOf, type Ctx } from "./engine.js";
import { gradingMigrations } from "./migrations.js";
import { truthSchema } from "./test-pages.js";

/**
 * Reading and scoring: photos of a workbook page become a draft grading scored in code, once per submission; a re-sent photo is
 * not graded twice; only what was set counts; open questions are read for meaning; no budget means no AI call, a waiting list and
 * one alert a day; late work is graded and marked late. What happens to the marked pages: `flow.test.ts`.
 */

const FEATURE = "grading";
const CLASS = "B2.2";
const WEEK = "2026-W52";
const GV = "gv-co-lan";
const STUDENT = "hs-minh";
/** Made-up ids: Minh's private group (confirmed) and the book of B2. */
const PG = "g-pg-b2-2-minh";
const BOOK = "book-b2-sb";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type Bus = {
  emit<K extends keyof LinglotEvents>(name: K, e: LinglotEvents[K]): Promise<void>;
  on<K extends keyof LinglotEvents>(name: K, fn: (e: LinglotEvents[K]) => void): void;
};
const bus = (t: TestBot): Bus => t.bot.services.events as unknown as Bus;

type World = { t: TestBot; minh: string; an: string; workbook: string; keyId: string };

/** Page 24's key: exercise 1 and exercise 2, ten items each ("a1" … "b10"). */
const KEY_24: KeyItem[] = [
  ...Array.from({ length: 10 }, (_, i) => ({ exercise: "1", item: String(i + 1), answers: [`a${i + 1}`] })),
  ...Array.from({ length: 10 }, (_, i) => ({ exercise: "2", item: String(i + 1), answers: [`b${i + 1}`] })),
];

/**
 * Tuesday 22/12/2026 10:00. B2.2 (cô Lan; the bot is its TA) works from BOOK; Minh's private group is confirmed. This
 * week's only homework is "Workbook trang 24", due Friday; page 24 has an approved key unless `noKey`.
 */
async function start(o: { mode?: Mode; noKey?: boolean; title?: string; answers?: boolean } = {}): Promise<World> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: vnDate(2026, 12, 22, 10, 0),
    enabled: ["submissions", FEATURE],
    modes: { submissions: "auto", [FEATURE]: o.mode ?? "auto" },
    ...(o.answers === true ? { settings: { "qa.answers": true } } : {}),
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  const [minh, an] = new StudentStore(db, t.clock).addMany(CLASS, [{ name: "Đỗ Đức Minh", row: 1 }, { name: "Lê An", row: 2 }]).map((s) => s.id) as [string, string];
  const at = t.clock.now();
  d.upsertGroup({ zaloId: PG, name: PG, memberCount: 3 });
  d.classifyGroup(PG, { kind: "private", classId: CLASS, subjectId: minh, confidence: 1, evidence: { source: "person", detail: "test", at } });
  d.setMemberRole(PG, STUDENT, { role: "hs", confidence: 1, evidence: { source: "person", detail: "test", at } });
  const workbook = new WeekStore({ db, clock: t.clock, emit: () => {} }).addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: o.title ?? "Workbook trang 24", dueAt: vnDate(2026, 12, 25, 23, 59) });
  new ClassBooks({ db, clock: t.clock, configured: () => ({}) }).set(CLASS, BOOK, GV);
  let keyId = "";
  if (o.noKey !== true) keyId = approveKey(t, 24, KEY_24);
  return { t, minh, an, workbook, keyId };
}

const keys = (t: TestBot, emit = false) =>
  new AnswerKeyStore({ db: t.bot.services.db, clock: t.clock, emit: emit ? (n, p) => void bus(t).emit(n, p) : () => {} });
function approveKey(t: TestBot, page: number, items: KeyItem[], emit = false): string {
  const k = keys(t, emit);
  return k.approve(k.draft({ bookId: BOOK, page, items, by: GV }).id, GV).id;
}
const gradings = (t: TestBot) => new GradingStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
const subs = (t: TestBot) => new SubmissionStore({ db: t.bot.services.db, clock: t.clock, emit: (n, p) => void bus(t).emit(n, p) });
const allGradings = (t: TestBot) => t.bot.services.db.prepare("SELECT id, submission_id, state FROM p_linglot_gradings ORDER BY created_at, rowid").all() as { id: string; submission_id: string; state: string }[];
const queue = (t: TestBot) => t.bot.services.db.prepare("SELECT submission_id, state, reason FROM f_grading_queue ORDER BY created_at, rowid").all() as { submission_id: string; state: string; reason: string | null }[];
const budgetAlerts = (t: TestBot) => (t.bot.services.db.prepare("SELECT key FROM alerts WHERE key LIKE 'grading-budget:%'").all() as { key: string }[]).map((r) => r.key);
const isAnswersRead = (input: AiInput): boolean => (input.images?.length ?? 0) > 0 && /student's workbook page|no page of the class's book/.test(input.system ?? "");
const reads = (t: TestBot) => t.ai.calls.filter((c) => c.method === "extract" && isAnswersRead(c.input)).length;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/**
 * Waits (in real time) until the grading tick is not running: it reads files and draws pages, which takes real time
 * while the test clock stands still, and the scheduler does not start a tick while the last one runs.
 */
async function idle(t: TestBot): Promise<void> {
  const busy = ctxOf(t).pack.busy;
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    await pause(20);
    if (!busy.has("grading:tick")) {
      await pause(20);
      if (!busy.has("grading:tick")) return;
    }
  }
  throw new Error("the grading tick did not finish");
}
/** `m` minutes on the test clock, then one more minute once the tick that started is over, so it saw everything. */
const minutes = async (t: TestBot, m: number): Promise<void> => {
  for (const step of [m, 1]) {
    await t.run(step * 60_000);
    await t.flush();
    await idle(t);
  }
};
/** The feature's context, as its jobs see it (for the reads the GV's batch message uses). */
const ctxOf = (t: TestBot): Ctx => t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx;

/** A drawn workbook page: blocks of "handwriting" placed from a seed, so two seeds are two different pages. */
async function pagePhoto(seed: number): Promise<Buffer> {
  const c = createCanvas(900, 1200);
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 900, 1200);
  g.fillStyle = "#000000";
  let r = seed;
  const rand = (): number => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let y = 120; y < 1100; y += 60) {
    for (let x = 60; x < 780; ) {
      const w = 30 + Math.floor(rand() * 140);
      if (rand() > 0.35) g.fillRect(x, y, w, 18);
      x += w + 25;
    }
  }
  return c.encode("jpeg", 90);
}

/** What the vision tier reads on page 24: 18 right, b9 wrong ("went"), b10 read with confidence 0.5. */
const READ_24 = {
  page: 24,
  exercises: [
    { exercise: "1", items: Array.from({ length: 10 }, (_, i) => ({ item: String(i + 1), answer: `a${i + 1}`, confidence: 0.95, box: { x: 0.1, y: 0.05 * (i + 1), w: 0.2, h: 0.04 } })) },
    {
      exercise: "2",
      items: Array.from({ length: 10 }, (_, i) => ({ item: String(i + 1), answer: i === 8 ? "went" : `b${i + 1}`, confidence: i === 9 ? 0.5 : 0.95 })),
    },
  ],
};

const photo = (ref: string): AttachmentRef => ({ kind: "photo", refId: ref, url: `https://photo.example.test/${ref}.jpg` });

/** Minh's photo in his private group, as the family sends it (the submissions feature records it). */
async function sendPhoto(t: TestBot, ref: string, seed: number, msgId: string): Promise<void> {
  t.channel.addMedia(ref, await pagePhoto(seed), "image/jpeg");
  await t.say(PG, STUDENT, "", { msgId, attachments: [photo(ref)] });
}

/** Homework recorded straight in the store (received at `at`), with its photo, as the submissions feature leaves it. */
async function handIn(t: TestBot, w: World, o: { ref: string; seed: number; at: Date; studentId?: string }): Promise<string> {
  t.channel.addMedia(o.ref, await pagePhoto(o.seed), "image/jpeg");
  const s = subs(t).record({ studentId: o.studentId ?? w.minh, classId: CLASS, isoWeek: WEEK, assignmentId: w.workbook, mediaIds: [o.ref], receivedAt: o.at, sourceMsgId: `msg-${o.ref}`, classifiedBy: "person", confidence: 1 });
  t.bot.services.db.prepare("INSERT INTO f_submissions_media (msg_id, submission_id, attachments_json, at) VALUES (?, ?, ?, ?)").run(`msg-${o.ref}`, s.id, JSON.stringify([photo(o.ref)]), o.at.toISOString());
  return s.id;
}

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

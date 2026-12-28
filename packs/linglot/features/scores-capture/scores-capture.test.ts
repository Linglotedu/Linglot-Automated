import { afterEach, describe, expect, it, vi } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type AiInput, type AttachmentRef, type Mode } from "@linglot/core";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, FeatureReads, ScoreStore, StudentStore, SubmissionStore, WeekStore } from "../../src/index.js";
import { scoresCaptureMigrations } from "./migrations.js";
import { parseEntries, resolveName, scoreFor } from "./parse.js";

const FEATURE = "scores-capture";
const CLASS = "B2.2";
const GV = "gv-co-lan";
const STUDENT = "hs-hien";
/** Made-up group ids: Hiền's private group (confirmed) and the main group. */
const PG = "g-pg-b2-2-hien";
const MG = "g-mg-b2-2";
const WEEK = "2026-W52";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type World = { t: TestBot; hien: string; an: string; minh1: string; minh2: string; k12: string };

/** Tuesday 22/12/2026 10:00. B2.2 with four students, two of them called Minh; this week has a K12, a Shadowing and a notebook. */
async function start(mode: Mode = "auto", startAt = vnDate(2026, 12, 22, 10, 0)): Promise<World> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: startAt,
    enabled: ["submissions", FEATURE],
    modes: { submissions: "auto", [FEATURE]: mode },
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  const [hien, an, minh1, minh2] = new StudentStore(db, t.clock)
    .addMany(CLASS, [{ name: "Phạm Minh Hiền", row: 1 }, { name: "Lê An", row: 2 }, { name: "Lê Văn Minh", row: 3 }, { name: "Trần Minh", row: 4 }])
    .map((s) => s.id) as [string, string, string, string];
  const at = t.clock.now();
  const group = (id: string, kind: "private" | "main", subjectId?: string): void => {
    d.upsertGroup({ zaloId: id, name: id, memberCount: 4 });
    d.classifyGroup(id, { kind, classId: CLASS, ...(subjectId ? { subjectId } : {}), confidence: 1, evidence: { source: "person", detail: "test", at } });
  };
  group(PG, "private", hien);
  group(MG, "main");
  d.setMemberRole(PG, STUDENT, { role: "hs", confidence: 1, evidence: { source: "person", detail: "test", at } });
  const w = new WeekStore({ db, clock: t.clock, emit: () => {} });
  const k12 = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "k12", title: "K12 buổi 12 (21/12)", dueAt: vnDate(2026, 12, 24, 23, 59) });
  w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "shadowing", title: "Shadowing buổi 12 (21/12)", dueAt: vnDate(2026, 12, 25, 23, 59) });
  w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "notebook", title: "Vở ghi buổi 12 (21/12)", dueAt: vnDate(2026, 12, 26, 23, 59) });
  return { t, hien, an, minh1, minh2, k12 };
}

const scores = (t: TestBot) => new ScoreStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).forWeek(CLASS, WEEK);
const unread = (t: TestBot) => new FeatureReads({ db: t.bot.services.db }).unreadScreenshots(CLASS, WEEK);
const photo = (n: number): AttachmentRef => ({ kind: "photo", refId: `p${n}`, url: `https://photo.example.test/p${n}.jpg` });
const send = (t: TestBot, n: number, text: string) => t.say(PG, STUDENT, text, { msgId: `m${n}`, attachments: [photo(n)] });
const minutes = (t: TestBot, m: number) => t.run(m * 60_000);
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const isK12Read = (input: AiInput): boolean => (input.images?.length ?? 0) > 0 && (input.system ?? "").includes("TAK12");
const asGv = { kind: "person" as const, zaloId: GV, threadId: GV };
const enter = (t: TestBot, args: Record<string, unknown>, requester = asGv) => t.bot.services.commands.run({ action: "scores.enter", args: { classId: CLASS, ...args }, requester, reason: "test" });
const openAsks = (t: TestBot): number => (t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM asks WHERE state = 'open'").get() as { n: number }).n;

describe("scores-capture: result screenshots", () => {
  it("reads a TAK12 screenshot with 18/20 as K12 “Rất tốt”", async () => {
    const { t, hien, k12 } = await start();
    t.channel.addMedia("p1", "kết quả", "image/png");
    t.ai.reply(isK12Read, { correct: 18, assigned: 20 });
    await send(t, 1, "K12 của em ạ");
    await minutes(t, 3);
    await vi.waitFor(() => expect(scores(t)).toHaveLength(1));
    expect(scores(t)[0]).toMatchObject({ studentId: hien, kind: "k12", assignmentId: k12, correct: 18, assigned: 20, level: "Rất tốt", source: "screenshot" });
    expect(t.ai.calls.map((c) => [c.method, c.tier])).toEqual([["extract", "look"]]);
    expect(unread(t)).toEqual([]);
    // Nothing is said to the family: the 👍 from submissions is all they see.
    expect(textsTo(t, PG)).toEqual([]);
  });

  it("records no score when the vision call fails, and leaves a line for the GV instead of a guess", async () => {
    const { t, hien } = await start();
    t.channel.addMedia("p1", "kết quả", "image/png");
    t.ai.failWith(new Error("AI off"));
    await send(t, 1, "TAK12 ạ");
    await minutes(t, 3);
    await vi.waitFor(() => expect(t.ai.calls).toHaveLength(1));
    await minutes(t, 1);
    await vi.waitFor(() => expect(unread(t)).toHaveLength(1));
    expect(scores(t)).toEqual([]);
    expect(unread(t)[0]).toMatchObject({ studentId: hien, kind: "k12", reason: "ai-failed" });
    expect(textsTo(t, PG)).toEqual([]);
  });

  it("waits while the AI is away, and reads the screenshot once it is back", async () => {
    const { t } = await start();
    t.channel.addMedia("p1", "kết quả", "image/png");
    t.ai.failWith(Object.assign(new Error("HTTP 402"), { name: "AiUnavailableError", called: true, away: true }));
    await send(t, 1, "TAK12 ạ");
    await minutes(t, 120);
    await vi.waitFor(() => expect(t.ai.calls.length).toBeGreaterThan(1));
    expect(unread(t)).toEqual([]);
    t.ai.recover().reply(isK12Read, { correct: 18, assigned: 20 });
    await minutes(t, 3);
    await vi.waitFor(() => expect(scores(t)).toMatchObject([{ correct: 18, assigned: 20 }]));
  });

  it("never guesses a number the screen does not show clearly", async () => {
    const { t } = await start();
    t.channel.addMedia("p1", "mờ", "image/png");
    t.ai.reply(isK12Read, { correct: 18 });
    await send(t, 1, "K12 ạ");
    await minutes(t, 3);
    await vi.waitFor(() => expect(unread(t)).toHaveLength(1));
    expect(scores(t)).toEqual([]);
    expect(unread(t)[0]?.reason).toBe("unreadable");
  });

  it("drops the GV's line once the score is in, and never replaces a person's score with a screenshot's", async () => {
    const { t, hien, k12 } = await start();
    t.channel.addMedia("p1", "kết quả", "image/png");
    t.ai.reply(isK12Read, { correct: 10, assigned: 20 });
    const store = new ScoreStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    store.record({ classId: CLASS, isoWeek: WEEK, studentId: hien, kind: "k12", assignmentId: k12, correct: 19, assigned: 20, source: "gv" });
    await send(t, 1, "K12 ạ");
    await minutes(t, 3);
    await vi.waitFor(() => expect(t.ai.calls).toHaveLength(1));
    await minutes(t, 1);
    expect(scores(t)).toMatchObject([{ correct: 19, source: "gv" }]);
    expect(unread(t)).toEqual([]);
  });

  it("reads each screenshot once, even after a restart", async () => {
    const { t } = await start();
    t.channel.addMedia("p1", "kết quả", "image/png");
    t.ai.reply(isK12Read, { correct: 15, assigned: 20 });
    await send(t, 1, "K12 ạ");
    await minutes(t, 3);
    await vi.waitFor(() => expect(scores(t)).toHaveLength(1));
    await t.restart();
    await minutes(t, 3);
    expect(t.ai.calls).toHaveLength(1);
    expect(scores(t)[0]?.level).toBe("Tốt");
  });
});

/** The group of the class's teachers, and what somebody asks for there. */
const TG = "g-gv-b2-2";
const BQL = "ql-co-mai";
function teachersGroup(t: TestBot): (zaloId: string) => { kind: "person"; zaloId: string; threadId: string } {
  const d = t.bot.services.directory;
  d.upsertGroup({ zaloId: TG, name: TG, memberCount: 3 });
  d.classifyGroup(TG, { kind: "teachers", classId: CLASS, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
  d.grantRole(BQL, "bql");
  return (zaloId) => ({ kind: "person", zaloId, threadId: TG });
}

describe("scores-capture: scores the GV types", () => {
  it("records what is clear and asks only for the rest: which Minh, or which of two scores", async () => {
    const { t, an } = await start();
    const out = await enter(t, { kind: "shadowing", scores: "Minh 95, An 80" });
    expect(out.result?.messageVi).toContain("Lê An 80");
    expect(out.result?.messageVi).toContain("Còn chỗ chưa rõ: “Minh” là bạn nào: Lê Văn Minh, Trần Minh?");
    expect(out.result?.data).toMatchObject({ ok: true, unclear: [expect.stringContaining("“Minh”")] });
    expect(scores(t).map((s) => [s.studentId, s.value])).toEqual([[an, 80]]);
    const twice = await enter(t, { kind: "shadowing", scores: "Hiền 90, Hiền 70, An 85, An 85" });
    expect(twice.result?.messageVi).toContain("Phạm Minh Hiền có hai điểm");
    expect(scores(t).map((s) => [s.studentId, s.value])).toEqual([[an, 85]]);
    expect((await enter(t, { kind: "shadowing", scores: "Minh 95" })).result?.data).toMatchObject({ ok: false, need: "chỉ những chỗ chưa rõ" });
    expect(openAsks(t)).toBe(0);
  });

  it("among colleagues one gives the list and another settles it; a number none of them wrote is asked for", async () => {
    const { t } = await start();
    const by = teachersGroup(t);
    await t.say(TG, GV, "Shadowing: Hiền 93, An 82, Thanh Lam 71");
    const first = await enter(t, { kind: "shadowing", scores: "Hiền 93, An 82, Thanh Lam 71" }, by(GV));
    expect(first.result?.messageVi).toMatch(/Phạm Minh Hiền 93, Lê An 82.*“Thanh Lam”/su);
    await t.say(TG, BQL, "bạn Lam học lớp khác từ tháng trước");
    expect((await enter(t, { kind: "shadowing", scores: "Hiền 93, An 82" }, by(BQL))).result?.messageVi).toContain("Phạm Minh Hiền 93, Lê An 82");
    expect((await enter(t, { kind: "shadowing", scores: "An 99" }, by(BQL))).result?.data).toMatchObject({ ok: false, need: "điểm của các bạn đó" });
  });

  it("numbers that stand only in the picture he was shown are taken as he read them", async () => {
    const { t } = await start();
    const by = teachersGroup(t);
    const words = "điểm Workbook của lớp trong ảnh này";
    await t.say(TG, GV, words);
    const args = { classId: CLASS, kind: "workbook", scores: "Hiền 8,5; An 7" };
    expect((await enter(t, args, by(GV))).result?.data).toMatchObject({ ok: false });
    const out = await t.bot.services.commands.run({ action: "scores.enter", args, requester: by(GV), attachments: [photo(1)], words, reason: "test" });
    expect(out.messageVi).toContain("Phạm Minh Hiền 8.5, Lê An 7");
  });

  it("takes the week they name, in their words or by its days; not named, the one whose homework can have a mark by now", async () => {
    const { t, an } = await start("auto", vnDate(2026, 12, 28, 9, 0));
    const o = { db: t.bot.services.db, clock: t.clock, emit: () => {} };
    const next = new WeekStore(o).addAssignment({ classId: CLASS, isoWeek: "2026-W53", kind: "shadowing", title: "Shadowing buổi 13", dueAt: vnDate(2027, 1, 1, 23, 59) });
    for (const week of ["tuần rồi", "Shadowing tuần 21-27/12: An 9/12 câu"]) expect((await enter(t, { kind: "shadowing", scores: "An 80", week })).messageVi, week).toContain("(tuần 21/12–27/12)");
    // Both weeks have one: on a Monday it is last week's, until somebody has handed in this week's or Friday has come.
    const given = async (scores: string) => (await enter(t, { kind: "shadowing", scores })).messageVi;
    expect(await given("An 80")).toContain("(tuần 21/12–27/12)");
    new SubmissionStore(o).record({ studentId: an, classId: CLASS, isoWeek: "2026-W53", assignmentId: next, mediaIds: ["m1"], receivedAt: t.clock.now(), sourceMsgId: "early", classifiedBy: "rule", confidence: 0.9 });
    expect(await given("An 81")).toMatch(/\(tuần 28\/12–0?3\/0?1\)/u);
    expect(await given("Hiền 80")).toContain("(tuần 21/12–27/12)");
    await t.clock.leap(vnDate(2027, 1, 1, 9, 0).getTime() - t.clock.now().getTime());
    expect(await given("Hiền 81")).toMatch(/\(tuần 28\/12–0?3\/0?1\)/u);
  });

  it("records them at once and says the full names back", async () => {
    const { t, hien, an } = await start();
    const out = await enter(t, { kind: "shadowing", scores: "Hiền 95, An 80" });
    expect(out.status).toBe("done");
    expect(openAsks(t)).toBe(0);
    expect(out.messageVi).toContain("Đã ghi: điểm Shadowing lớp B2.2 (tuần 21/12–27/12): Phạm Minh Hiền 95, Lê An 80");
    expect(scores(t).map((s) => [s.studentId, s.kind, s.value, s.source])).toEqual(
      [[hien, "shadowing", 95, "gv"], [an, "shadowing", 80, "gv"]].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
  });

  it("files Monday's typed scores under last week's assignment and replaces that week's screenshot reading", async () => {
    // Monday 28/12: the K12 being scored is last week's; this week has none yet.
    const { t, hien, k12 } = await start("auto", vnDate(2026, 12, 28, 9, 0));
    const store = new ScoreStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    store.record({ classId: CLASS, isoWeek: WEEK, studentId: hien, kind: "k12", assignmentId: k12, correct: 10, assigned: 20, source: "screenshot" });
    expect((await enter(t, { kind: "k12", scores: "Hiền 19/20" })).messageVi).toContain("điểm TAK12 lớp B2.2 (tuần 21/12–27/12): Phạm Minh Hiền 19/20");
    expect(scores(t)).toMatchObject([{ studentId: hien, assignmentId: k12, correct: 19, source: "gv" }]);
    expect(scores(t)).toHaveLength(1);
  });

  it("replaces a screenshot reading when the week has two assignments of the kind", async () => {
    const { t, hien, k12 } = await start();
    new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "k12", title: "K12 buổi 13 (23/12)", dueAt: vnDate(2026, 12, 26, 23, 59) });
    const store = new ScoreStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    store.record({ classId: CLASS, isoWeek: WEEK, studentId: hien, kind: "k12", assignmentId: k12, correct: 10, assigned: 20, source: "screenshot" });
    await enter(t, { kind: "k12", scores: "Hiền 19/20" });
    await t.flush();
    await t.say(GV, GV, "ok", { threadKind: "user" });
    await t.flush();
    expect(scores(t)).toMatchObject([{ studentId: hien, correct: 19, source: "gv" }]);
    expect(scores(t)).toHaveLength(1);
  });

  it("takes the exact typed form “K12 B2.2: …” in the control group, and only numbers the person wrote", async () => {
    const { t } = await start();
    t.ai.reply(hears(/^k12 b2\.2:/), calls("scores.enter", { classId: CLASS, kind: "k12", scores: "Trần Minh 18/20, Lê Văn Minh 9/20" }));
    await t.say("control", GV, "K12 B2.2: Trần Minh 18/20, Lê Văn Minh 9/20");
    await t.flush();
    expect(textsTo(t, "control").join("\n")).toContain("điểm TAK12 lớp B2.2 (tuần 21/12–27/12): Trần Minh 18/20, Lê Văn Minh 9/20");
    const made = await enter(t, { kind: "k12", scores: "Trần Minh 19/20" }, { kind: "person", zaloId: GV, threadId: "control" });
    expect(made.result?.data).toMatchObject({ ok: false, need: "điểm của các bạn đó" });
  });

  it("asks again for a K12 written as one number, and refuses another class's GV", async () => {
    const { t } = await start();
    const bad = await enter(t, { kind: "k12", scores: "An 18" });
    expect(bad.result?.messageVi).toContain("số câu đúng trên số câu giao");
    const other = await enter(t, { kind: "shadowing", scores: "An 80" }, { kind: "person", zaloId: "gv-other", threadId: "gv-other" });
    expect(other.status).not.toBe("done");
    expect(scores(t)).toEqual([]);
  });

  it("keeps typed scores in shadow mode too, and asks nothing", async () => {
    const { t } = await start("shadow");
    const out = await enter(t, { kind: "shadowing", scores: "Hiền 95" });
    expect(out.result?.messageVi).toContain("Đã ghi: điểm Shadowing lớp B2.2");
    expect(openAsks(t)).toBe(0);
    expect(scores(t)).toHaveLength(1);
  });
});

describe("scores-capture: reading typed scores", () => {
  it("splits names and scores, keeping decimal commas", () => {
    expect(parseEntries("Minh 95, An 80")).toEqual({ entries: [{ name: "Minh", value: 95 }, { name: "An", value: 80 }], bad: [] });
    expect(parseEntries("Lê An: 8,5; Hà 18/20\nNam - 7")).toEqual({
      entries: [{ name: "Lê An", value: 8.5 }, { name: "Hà", correct: 18, assigned: 20 }, { name: "Nam", value: 7 }],
      bad: [],
    });
    expect(parseEntries("An tám điểm").bad).toEqual(["An tám điểm"]);
    expect(parseEntries("Minh 9 đ; Hà 18 / 20 điểm.").entries).toEqual([{ name: "Minh", value: 9 }, { name: "Hà", correct: 18, assigned: 20 }]);
    expect(parseEntries("95; - 8; Minh 12345").bad).toEqual(["95", "- 8", "Minh 12345"]);
  });

  it("refuses a piece over 120 characters, and a 10,000-character line takes under 50 ms whatever its shape", () => {
    expect(parseEntries(`${"a".repeat(121)} 9`).entries).toEqual([]);
    for (const line of ["a".repeat(10_000), `Minh ${" ".repeat(10_000)}x`, "a1".repeat(5_000), `${"9".repeat(10_000)}/`, `${"a ".repeat(5_000)}9`, "đ".repeat(10_000)]) {
      const t0 = performance.now();
      const out = parseEntries(line);
      expect(performance.now() - t0, line.slice(0, 12)).toBeLessThan(50);
      expect(out.entries).toEqual([]);
    }
  });

  it("checks each score against its kind's scale without converting", () => {
    expect(scoreFor("k12", { name: "a", correct: 18, assigned: 20 })).toEqual({ ok: true, correct: 18, assigned: 20 });
    expect(scoreFor("workbook", { name: "a", value: 11 })).toEqual({ ok: false });
    expect(scoreFor("workbook", { name: "a", correct: 8, assigned: 10 })).toEqual({ ok: true, value: 8 });
    expect(scoreFor("shadowing", { name: "a", correct: 8, assigned: 10 })).toEqual({ ok: false });
    expect(scoreFor("summary", { name: "a", value: 8.5 })).toEqual({ ok: true, value: 8.5 });
    expect(scoreFor("summary", { name: "a", value: 85 })).toEqual({ ok: false });
  });

  it("finds a given name only one student has, and asks when two could be meant", () => {
    const roster = [
      { id: "s1", classId: CLASS, name: "Lê Văn Minh", row: 1, active: true },
      { id: "s2", classId: CLASS, name: "Trần Minh", row: 2, active: true },
      { id: "s3", classId: CLASS, name: "Lê An", row: 3, active: true },
    ] as unknown as Parameters<typeof resolveName>[1];
    expect(resolveName("An", roster)).toMatchObject({ ok: true, student: { id: "s3" } });
    expect(resolveName("Văn Minh", roster)).toMatchObject({ ok: true, student: { id: "s1" } });
    expect(resolveName("Minh", roster)).toMatchObject({ ok: false, options: [{ id: "s1" }, { id: "s2" }] });
    expect(resolveName("Bình", roster)).toMatchObject({ ok: false, options: [] });
  });

  it("keeps its tables additive", () => {
    for (const m of scoresCaptureMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

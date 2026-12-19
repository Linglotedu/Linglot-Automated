import { afterEach, describe, expect, it, vi } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type AiInput, type AttachmentRef, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, DigestReads, ScoreStore, StudentStore, SubmissionStore, WeekStore } from "../../src/index.js";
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

type World = { t: TestBot; hien: string; an: string; minh1: string; minh2: string; k12: string; notebook: string };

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
  const notebook = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "notebook", title: "Vở ghi buổi 12 (21/12)", dueAt: vnDate(2026, 12, 26, 23, 59) });
  return { t, hien, an, minh1, minh2, k12, notebook };
}

const scores = (t: TestBot) => new ScoreStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).forWeek(CLASS, WEEK);
const unread = (t: TestBot) => new DigestReads({ db: t.bot.services.db }).unreadScreenshots(CLASS, WEEK);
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
    expect(t.ai.calls.map((c) => [c.method, c.tier])).toEqual([["extract", "vision"]]);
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
    expect(scores(t)[0]?.level).toBe("Hoàn thành");
  });
});

describe("scores-capture: notebook pages", () => {
  it("proposes “Đầy đủ” only, and keeps a level the GV gave", async () => {
    const { t, hien, an, notebook } = await start();
    const subs = new SubmissionStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    for (const [studentId, n] of [[hien, 1], [an, 2]] as const) {
      subs.record({ studentId, classId: CLASS, isoWeek: WEEK, assignmentId: notebook, mediaIds: [`p${n}`], receivedAt: t.clock.now(), sourceMsgId: `m${n}`, classifiedBy: "rule", confidence: 0.9 });
    }
    new ScoreStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).record({ classId: CLASS, isoWeek: WEEK, studentId: an, kind: "notebook", assignmentId: notebook, level: "Cẩu thả", source: "gv" });
    await minutes(t, 2);
    const got = scores(t).filter((s) => s.kind === "notebook");
    expect(got.find((s) => s.studentId === hien)).toMatchObject({ level: "Đầy đủ", source: "bot" });
    expect(got.find((s) => s.studentId === an)).toMatchObject({ level: "Cẩu thả", source: "gv" });
    expect(t.ai.calls).toEqual([]);
  });
});

describe("scores-capture: scores the GV types", () => {
  it("asks which Minh when two students could be meant, and records nothing", async () => {
    const { t } = await start();
    const out = await enter(t, { kind: "shadowing", scores: "Minh 95, An 80" });
    expect(out.result?.messageVi).toContain("“Minh” là bạn nào: Lê Văn Minh, Trần Minh?");
    expect(out.result?.messageVi).toContain("chưa ghi gì");
    expect(openAsks(t)).toBe(0);
    expect(scores(t)).toEqual([]);
  });

  it("reads back the full names by direct message and records them after “ok”", async () => {
    const { t, hien, an } = await start();
    const out = await enter(t, { kind: "shadowing", scores: "Hiền 95, An 80" });
    expect(out.status).toBe("done");
    expect(openAsks(t)).toBe(1);
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Ghi điểm Shadowing lớp B2.2 (tuần 21/12–27/12): Phạm Minh Hiền 95, Lê An 80?");
    expect(scores(t)).toEqual([]);
    await t.say(GV, GV, "ok", { threadKind: "user" });
    await t.flush();
    expect(scores(t).map((s) => [s.studentId, s.kind, s.value, s.source])).toEqual(
      [[hien, "shadowing", 95, "gv"], [an, "shadowing", 80, "gv"]].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
  });

  it("files Monday's typed scores under last week's assignment and replaces that week's screenshot reading", async () => {
    // Monday 28/12: the K12 being scored is last week's; this week has none yet.
    const { t, hien, k12 } = await start("auto", vnDate(2026, 12, 28, 9, 0));
    const store = new ScoreStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    store.record({ classId: CLASS, isoWeek: WEEK, studentId: hien, kind: "k12", assignmentId: k12, correct: 10, assigned: 20, source: "screenshot" });
    await enter(t, { kind: "k12", scores: "Hiền 19/20" });
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Ghi điểm K12 lớp B2.2 (tuần 21/12–27/12): Phạm Minh Hiền 19/20?");
    await t.say(GV, GV, "ok", { threadKind: "user" });
    await t.flush();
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

  it("takes the exact typed form “K12 B2.2: …” in the control group, with the read-back by direct message", async () => {
    const { t } = await start();
    await t.say("control", GV, "K12 B2.2: Trần Minh 18/20, Lê Văn Minh 9/20");
    await t.flush();
    expect(textsTo(t, "control").join("\n")).toContain("tin nhắn riêng");
    expect(textsTo(t, GV).join("\n")).toContain("Ghi điểm K12 lớp B2.2 (tuần 21/12–27/12): Trần Minh 18/20, Lê Văn Minh 9/20?");
    expect(openAsks(t)).toBe(1);
  });

  it("asks again for a K12 written as one number, and refuses another class's GV", async () => {
    const { t } = await start();
    const bad = await enter(t, { kind: "k12", scores: "An 18" });
    expect(bad.result?.messageVi).toContain("số câu đúng trên số câu giao");
    const other = await enter(t, { kind: "shadowing", scores: "An 80" }, { kind: "person", zaloId: "gv-other", threadId: "gv-other" });
    expect(other.status).not.toBe("done");
    expect(scores(t)).toEqual([]);
  });

  it("changes nothing and asks nothing in shadow mode", async () => {
    const { t } = await start("shadow");
    const out = await enter(t, { kind: "shadowing", scores: "Hiền 95" });
    expect(out.result?.messageVi).toContain("(Chế độ thử: chưa ghi gì.) Ghi điểm Shadowing lớp B2.2");
    expect(openAsks(t)).toBe(0);
    expect(scores(t)).toEqual([]);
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

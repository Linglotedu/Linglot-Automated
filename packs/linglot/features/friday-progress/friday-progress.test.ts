import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, Families, StudentStore, SubmissionStore, WeekStore } from "../../src/index.js";
import { fridayProgressMigrations } from "./migrations.js";
import { looksLikeTable } from "./observers.js";

/**
 * The Friday progress table (feature architecture §4.4; scenarios §3, §4): ✅ / ❌ / – per assignment due by Saturday, only
 * kinds Vinh can see, students with everything done first, no scores; the GV approves it in confirm; shadow is a draft; a
 * class without a single main group gets one alert and no post; a table a human TA posted first is the step done by person.
 */

const FEATURE = "friday-progress";
const CLASS = "B2.2";
const WEEK = "2026-W52";
const KEY = `friday-table:${CLASS}:${WEEK}`;
const GV = "gv-co-lan";
const TA = "ta-chi-mai";
const MG = "g-mg-b2-2";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

/**
 * B2.2 with its GV, a human TA, four students and the class group; the week's plan is posted. K12 is due Thursday 24/12,
 * Workbook Friday 25/12, a test (a kind Vinh does not see) Friday, and Shadowing next Monday (not due by Saturday). An handed
 * in K12 and Workbook, Minh the Workbook; Hiền nothing; Hà nothing, paused.
 */
async function start(o: { mode?: Mode; at: Date; mainGroup?: boolean }): Promise<TestBot> {
  tb = await createTestBot({ pack: createLinglotPack(), start: o.at, modes: { [FEATURE]: o.mode ?? "confirm" }, heartbeatMs: 3_600_000 });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} }).upsert(CLASS, { gvId: GV, ta: TA, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  const [hien, an, ha, minh] = new StudentStore(db, t.clock)
    .addMany(CLASS, [
      { name: "Phạm Minh Hiền", row: 1 },
      { name: "Lê An", row: 2 },
      { name: "Trần Thu Hà", row: 3 },
      { name: "Đỗ Đức Minh", row: 4 },
    ])
    .map((s) => s.id) as [string, string, string, string];
  if (o.mainGroup !== false) {
    d.upsertGroup({ zaloId: MG, name: MG, memberCount: 30 });
    d.classifyGroup(MG, { kind: "main", classId: CLASS, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
  }
  const w = new WeekStore({ db, clock: t.clock, emit: () => {} });
  w.upsert(CLASS, WEEK, { startDate: "2026-12-21", status: "posted" }, "test");
  const k12 = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "k12", title: "K12 buổi 12", dueAt: vnDate(2026, 12, 24, 23, 59) });
  const workbook = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: "Workbook buổi 12", dueAt: vnDate(2026, 12, 25, 23, 59) });
  w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "test", title: "Kiểm tra 15 phút", dueAt: vnDate(2026, 12, 25, 20, 0) });
  w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "shadowing", title: "Shadowing buổi 13", dueAt: vnDate(2026, 12, 28, 23, 59) });
  const subs = new SubmissionStore({ db, clock: t.clock, emit: () => {} });
  const got = (studentId: string, assignmentId: string, n: number): void => {
    subs.record({ studentId, classId: CLASS, isoWeek: WEEK, assignmentId, mediaIds: [`m-${n}`], receivedAt: vnDate(2026, 12, 21, 21, 0), sourceMsgId: `msg-${n}`, classifiedBy: "rule", confidence: 0.9 });
  };
  got(an, k12, 1);
  got(an, workbook, 2);
  got(minh, workbook, 3);
  void hien;
  new Families({ db, clock: t.clock, directory: d }).pause(ha, vnDate(2026, 12, 28, 0, 0), GV, "test");
  return t;
}

async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
  await t.flush();
}
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const draftsTo = (t: TestBot, thread: string): string[] =>
  (t.bot.services.db.prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND thread_id = ? ORDER BY rowid").all(thread) as { message_json: string }[]).map(
    (r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "",
  );
const step = (t: TestBot): unknown => t.bot.services.db.prepare('SELECT state, "by" FROM f_friday_progress_steps WHERE "key" = ?').get(KEY);
const alerts = (t: TestBot): { title_vi: string }[] => t.bot.services.db.prepare("SELECT title_vi FROM alerts WHERE key LIKE ?").all("friday-progress-no-main:%") as { title_vi: string }[];

const TABLE = [
  "Tiến độ nộp bài lớp B2.2, tuần 21/12–27/12:",
  "1. Lê An: K12 ✅ · Workbook ✅",
  "2. Phạm Minh Hiền: K12 ❌ · Workbook ❌",
  "3. Trần Thu Hà: K12 – · Workbook –",
  "4. Đỗ Đức Minh: K12 ❌ · Workbook ✅",
  "✅ đã nộp · ❌ chưa nộp · – tạm nghỉ hoặc được gia hạn",
  "Bạn nào còn ❌ thì nộp bổ sung trước hạn cuối tối thứ 7 nhé.",
].join("\n");

describe("friday-progress: the Friday table", () => {
  it("(confirm) asks the GV by direct message at 19:00 and posts the approved table, with work received since marked ✅", async () => {
    const t = await start({ at: vnDate(2026, 12, 25, 18, 50) });
    await until(t, 25, 18, 59);
    expect(textsTo(t, GV)).toEqual([]);
    await until(t, 25, 19, 2);
    const ask = textsTo(t, GV).join("\n");
    expect(ask).toContain("Đăng bảng tiến độ nộp bài tuần này (không có điểm) vào nhóm chính lớp B2.2?");
    expect(ask).toContain("2. Phạm Minh Hiền: K12 ❌ · Workbook ❌");
    // Only kinds Vinh sees and only work due by Saturday: no test column, no Shadowing (due Monday).
    expect(ask).not.toContain("Kiểm tra");
    expect(ask).not.toContain("Shadowing");
    expect(textsTo(t, MG)).toEqual([]);

    // Minh hands in K12 while the approval waits: the posted table says ✅ for it, and his row moves up.
    const minh = new StudentStore(t.bot.services.db, t.clock).list(CLASS).find((s) => s.name === "Đỗ Đức Minh")?.id as string;
    const k12 = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).assignments(CLASS, WEEK).find((a) => a.kind === "k12")?.id as string;
    new SubmissionStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).record({
      studentId: minh, classId: CLASS, isoWeek: WEEK, assignmentId: k12, mediaIds: ["m-9"], receivedAt: t.clock.now(), sourceMsgId: "msg-9", classifiedBy: "rule", confidence: 0.9,
    });
    await t.say(GV, GV, "ok", { threadKind: "user" });
    await t.flush();
    const posted = textsTo(t, MG);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toContain("1. Lê An: K12 ✅ · Workbook ✅\n2. Đỗ Đức Minh: K12 ✅ · Workbook ✅\n3. Phạm Minh Hiền: K12 ❌ · Workbook ❌\n4. Trần Thu Hà: K12 – · Workbook –");
    expect(posted[0]).not.toMatch(/\d+\/10|điểm/u);
    expect(step(t)).toEqual({ state: "done", by: null });

    // A restart the same evening posts nothing more.
    await t.restart();
    await until(t, 25, 20, 30);
    expect(textsTo(t, MG)).toHaveLength(1);
  }, 240_000);

  it("(shadow) the table is a draft only: nothing reaches the class group", async () => {
    const t = await start({ mode: "shadow", at: vnDate(2026, 12, 25, 18, 58) });
    await until(t, 25, 19, 5);
    expect(textsTo(t, MG)).toEqual([]);
    expect(textsTo(t, GV)).toEqual([]);
    expect(draftsTo(t, MG)).toEqual([TABLE]);
    expect(alerts(t)).toEqual([]);
  }, 240_000);

  it("(confirm) a class with no main group gets one alert and no post", async () => {
    const t = await start({ at: vnDate(2026, 12, 25, 18, 58), mainGroup: false });
    await until(t, 25, 20, 0);
    expect(alerts(t)).toEqual([{ title_vi: "Lớp B2.2 không có đúng một nhóm chính nên Linglot không đăng được bảng tiến độ thứ 6" }]);
    expect(textsTo(t, GV)).toEqual([]);
    expect(step(t)).toEqual({ state: "failed", by: null });
  }, 240_000);

  it("a human TA's own table at 18:50 is the step done by person: no approval, no post", async () => {
    const t = await start({ at: vnDate(2026, 12, 25, 18, 45) });
    await until(t, 25, 18, 50);
    await t.say(MG, TA, "Tiến độ nộp bài tuần này:\nAn ✅ ✅\nHiền ❌ ❌\nMinh ❌ ✅");
    await until(t, 25, 19, 30);
    expect(step(t)).toEqual({ state: "by-person", by: TA });
    expect(textsTo(t, GV)).toEqual([]);
    expect(textsTo(t, MG)).toEqual([]);
  }, 240_000);
});

describe("friday-progress: pieces", () => {
  it("recognises a table by its marks or its words, not a plain chat line", () => {
    expect(looksLikeTable("An ✅ Hiền ❌ Minh ✔")).toBe(true);
    expect(looksLikeTable("Tiến độ nộp bài tuần này".normalize("NFD"))).toBe(true);
    expect(looksLikeTable("Homework progress this week")).toBe(true);
    expect(looksLikeTable("Các con nhớ nộp bài nhé ✅")).toBe(false);
  });

  it("migrations are additive and use the feature's own tables", () => {
    for (const m of fridayProgressMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

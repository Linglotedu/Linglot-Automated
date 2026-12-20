import { afterEach, describe, expect, it } from "vitest";
import { foldVi, lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, Families, ScoreStore, StudentStore, SubmissionStore, WeekStore } from "../../src/index.js";
import { FakeSheets } from "../../test/fixtures/fake-sheets.js";
import { sandboxSheet } from "../../test/fixtures/sandbox-sheet.js";
import { parseCorrection } from "./actions.js";
import { weeklyStatsIntents } from "./intents.js";
import { weeklyStatsMigrations } from "./migrations.js";
import { looksLikeStats } from "./observers.js";

/**
 * The Monday stats (feature architecture §4.5; scenarios §3 "ok / sửa …", §6 "duyệt thống kê"): the week closes on Sunday
 * 21:00; on Monday 08:00 the GV gets the THỐNG KÊ draft; approved → the main group, praise in the PG of each K12 "Rất tốt"
 * student (numbers from data), the THỐNG KÊ block with scores as numbers; a correction makes a new round and the old approval
 * counts for nothing; nothing is posted from 12:00 on, and a GV who was asked and never approved gets a fact.
 */

const FEATURE = "weekly-stats";
const CLASS = "B2.2";
const WEEK = "2026-W52";
const GV = "gv-co-lan";
const BQL = "bql-co-ha";
const CONTROL = "control";
const MG = "g-mg-b2-2";
const PG_AN = "g-pg-b2-2-an";
const PG_MINH = "g-pg-b2-2-minh";
const SHEET = "sheet-b2-2";
const SG = "g-sg-giao-vien";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

/**
 * B2.2 (GV cô Lan) with four students, the class group, a confirmed family group for An and for Minh, and the class sheet.
 * Week 21/12–27/12 is posted: K12 due Thursday, Workbook Friday, the notebook Saturday. An: K12 20/20 (screenshot), Workbook
 * 9.5 (GV), notebook pages (Vinh proposes "Đầy đủ"). Minh: K12 17/20, Workbook handed in with no score yet. Hiền: nothing.
 * Hà: nothing, paused.
 */
async function start(o: { mode?: Mode; at: Date }): Promise<{ t: TestBot; fake: FakeSheets }> {
  const fake = new FakeSheets({ [SHEET]: sandboxSheet(CLASS) });
  tb = await createTestBot({ pack: createLinglotPack({ sheets: fake }), start: o.at, enabled: [FEATURE, "classes-timetable"], modes: { [FEATURE]: o.mode ?? "confirm" }, heartbeatMs: 3_600_000 });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07", sheetId: SHEET }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  d.grantRole(BQL, "bql");
  const [hien, an, ha, minh] = new StudentStore(db, t.clock)
    .addMany(CLASS, [
      { name: "Phạm Minh Hiền", row: 1 },
      { name: "Lê An", row: 2 },
      { name: "Trần Thu Hà", row: 3 },
      { name: "Đỗ Đức Minh", row: 4 },
    ])
    .map((s) => s.id) as [string, string, string, string];
  void hien;
  const person = { source: "person" as const, detail: "test", at: t.clock.now() };
  d.upsertGroup({ zaloId: MG, name: MG, memberCount: 30 });
  d.classifyGroup(MG, { kind: "main", classId: CLASS, confidence: 1, evidence: person });
  for (const [g, id] of [[PG_AN, an], [PG_MINH, minh]] as const) {
    d.upsertGroup({ zaloId: g, name: g, memberCount: 4 });
    d.classifyGroup(g, { kind: "private", classId: CLASS, subjectId: id, confidence: 1, evidence: person });
  }
  const w = new WeekStore({ db, clock: t.clock, emit: () => {} });
  w.upsert(CLASS, WEEK, { startDate: "2026-12-21", status: "posted" }, "test");
  const k12 = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "k12", title: "K12 buổi 12", dueAt: vnDate(2026, 12, 24, 23, 59) });
  const workbook = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: "Workbook buổi 12", dueAt: vnDate(2026, 12, 25, 23, 59) });
  const notebook = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "notebook", title: "Vở ghi tuần", dueAt: vnDate(2026, 12, 26, 23, 59) });
  const scores = new ScoreStore({ db, clock: t.clock, emit: () => {} });
  scores.record({ classId: CLASS, isoWeek: WEEK, studentId: an, kind: "k12", assignmentId: k12, correct: 20, assigned: 20, source: "screenshot" });
  scores.record({ classId: CLASS, isoWeek: WEEK, studentId: an, kind: "workbook", assignmentId: workbook, value: 9.5, source: "gv" });
  scores.record({ classId: CLASS, isoWeek: WEEK, studentId: an, kind: "notebook", assignmentId: notebook, level: "Đầy đủ", source: "bot" });
  scores.record({ classId: CLASS, isoWeek: WEEK, studentId: minh, kind: "k12", assignmentId: k12, correct: 17, assigned: 20, source: "screenshot" });
  new SubmissionStore({ db, clock: t.clock, emit: () => {} }).record({
    studentId: minh, classId: CLASS, isoWeek: WEEK, assignmentId: workbook, mediaIds: ["m-1"], receivedAt: vnDate(2026, 12, 25, 20, 0), sourceMsgId: "msg-1", classifiedBy: "rule", confidence: 0.9,
  });
  new Families({ db, clock: t.clock, directory: d }).pause(ha, vnDate(2027, 1, 4, 0, 0), GV, "test");
  t.familiesOn();
  t.bot.services.settings.setOverride("classes-timetable", "writePeopleTabs", true, "test", "test");
  return { t, fake };
}

async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
  await t.flush();
}
const db = (t: TestBot) => t.bot.services.db;
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const dm = (t: TestBot, text: string, from = GV) => t.say(from, from, text, { threadKind: "user" });
const draftsTo = (t: TestBot, thread: string): string[] =>
  (db(t).prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND thread_id = ? ORDER BY rowid").all(thread) as { message_json: string }[]).map((r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "");
const codes = (t: TestBot, who: string): string[] =>
  (db(t).prepare("SELECT code FROM asks WHERE state = 'open' AND kind = 'approval' AND approver_json LIKE ? ORDER BY created_at, rowid").all(`%${who}%`) as { code: string }[]).map((r) => r.code);
const lapses = (t: TestBot) => db(t).prepare("SELECT person_id, rule, subject_key FROM p_linglot_lapses").all() as { person_id: string; rule: string; subject_key: string }[];
const run = (t: TestBot, action: string, zaloId: string, threadId: string, args: Record<string, unknown>) =>
  t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId, threadId }, reason: "test" });
const byPersonAlerts = (t: TestBot): string[] => t.bot.services.alerts.digestItems(new Date(0)).map((a) => a.key).filter((k) => k.startsWith("stats-by-person:"));
const round = (t: TestBot) => db(t).prepare("SELECT round, status FROM f_weekly_stats_rounds WHERE class_id = ? AND iso_week = ?").get(CLASS, WEEK);

const TABLE = [
  "1. Phạm Minh Hiền: Workbook chưa nộp · K12 chưa nộp · Vở ghi chưa nộp",
  "2. Lê An: Workbook 9.5 · K12 Rất tốt (20/20) · Vở ghi Đầy đủ",
  "3. Trần Thu Hà: Workbook – · K12 – · Vở ghi –",
  "4. Đỗ Đức Minh: Workbook đã nộp, chưa có điểm · K12 Hoàn thành (17/20) · Vở ghi chưa nộp",
].join("\n");

describe("weekly-stats: the Monday stats", () => {
  it("(confirm) closes the week Sunday 21:00, drafts for the GV at 08:00, and on 'ok' posts the table, praises from data and writes numbers to the sheet", async () => {
    const { t, fake } = await start({ at: vnDate(2026, 12, 27, 20, 55) });
    await until(t, 27, 21, 2);
    expect(db(t).prepare("SELECT status FROM p_linglot_weeks WHERE class_id = ? AND iso_week = ?").get(CLASS, WEEK)).toEqual({ status: "closed" });
    await t.clock.set(vnDate(2026, 12, 28, 7, 58));
    await until(t, 28, 8, 2);
    const ask = textsTo(t, GV).join("\n");
    expect(ask).toContain("Thống kê bài tập tuần 21/12–27/12 lớp B2.2");
    expect(ask).toContain("nhắn khen riêng 1 bạn đạt K12 Rất tốt");
    // Vinh's notebook proposal is marked for the GV, and the GV is told how to correct.
    expect(ask).toContain("2. Lê An: Workbook 9.5 · K12 Rất tốt (20/20) · Vở ghi Đầy đủ*");
    expect(ask).toContain("sửa K12 của An thành Hoàn thành");
    expect(textsTo(t, MG)).toEqual([]);

    await until(t, 28, 9, 0);
    await dm(t, "ok");
    await t.flush();
    const posted = textsTo(t, MG);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toContain(`THỐNG KÊ BÀI TẬP TUẦN 21/12–27/12 LỚP B2.2\n${TABLE}`);
    expect(posted[0]).toContain("Tuyên dương: Lê An (K12 20/20).");
    expect(posted[0]).toContain("Nhắc nhở: Phạm Minh Hiền (chưa nộp Workbook, K12, Vở ghi), Đỗ Đức Minh (chưa nộp Vở ghi).");
    expect(posted[0]).not.toContain("*");
    // Praise only for the K12 "Rất tốt", in the family's group, with the numbers from the score.
    expect(textsTo(t, PG_AN)).toEqual(["Chúc mừng An! Tuần 21/12–27/12 em đã hoàn thành rất tốt bài K12, đúng 20/20 câu. Em cố gắng giữ vững phong độ nhé!"]);
    expect(textsTo(t, PG_MINH)).toEqual([]);
    // The THỐNG KÊ block: scores as numbers with a number format (never text Sheets could read as a date).
    const block = fake.sheets[SHEET]?.["THỐNG KÊ BÀI TẬP"] ?? [];
    expect(block.some((r) => r[0] === "THỐNG KÊ BÀI TẬP TUẦN 16 LỚP B2.2 (21/12–27/12)")).toBe(true);
    const score = fake.writes.find((w) => w.value === 9.5);
    expect(score).toMatchObject({ value: 9.5, format: "0.0#" });
    expect(fake.writes.filter((w) => typeof w.value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(w.value))).toEqual([]);
    expect(round(t)).toEqual({ round: 1, status: "posted" });
    // The praise and stats.posted followed the outbox's confirmation that the table went out.
    expect(db(t).prepare("SELECT sent_at FROM f_weekly_stats_rounds WHERE class_id = ? AND iso_week = ?").get(CLASS, WEEK)).not.toEqual({ sent_at: null });
    expect(textsTo(t, GV).filter((x) => x.startsWith("Đã duyệt: em đã đăng thống kê"))).toHaveLength(1);

    // Later, and after a restart: nothing more; no reminder, no BQL question, no fact.
    await t.restart();
    await until(t, 28, 12, 5);
    expect(textsTo(t, MG)).toHaveLength(1);
    expect(textsTo(t, PG_AN)).toHaveLength(1);
    expect(textsTo(t, GV).some((x) => x.includes("vẫn đang chờ"))).toBe(false);
    expect(textsTo(t, CONTROL).some((x) => x.includes("chưa duyệt thống kê"))).toBe(false);
    expect(lapses(t)).toEqual([]);
  }, 240_000);

  it("a table still queued at 12:00 (Zalo down) is dropped: no praise and no posted week follow it", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 28, 7, 58) });
    await until(t, 28, 8, 2);
    const [code] = codes(t, GV);
    await until(t, 28, 11, 50);
    t.channel.disconnect();
    await dm(t, `${code ?? ""} ok`);
    await t.run(1000); // not flush(): with Zalo down it would run the clock on
    expect(round(t)).toEqual({ round: 1, status: "posted" });
    expect(textsTo(t, MG)).toEqual([]);
    // Nothing for the families waits in the outbox behind the table.
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM outbox WHERE thread_id = ?").get(PG_AN)).toEqual({ n: 0 });
    await t.clock.set(vnDate(2026, 12, 28, 12, 10));
    await t.restart();
    await t.run(60_000);
    await t.flush();
    expect(textsTo(t, MG)).toEqual([]);
    expect(textsTo(t, PG_AN)).toEqual([]);
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM outbox WHERE thread_id = ?").get(PG_AN)).toEqual({ n: 0 });
    expect(round(t)).toEqual({ round: 1, status: "skipped" });
    expect(db(t).prepare("SELECT sent_at FROM f_weekly_stats_rounds WHERE class_id = ? AND iso_week = ?").get(CLASS, WEEK)).toEqual({ sent_at: null });
  }, 240_000);

  it("'ok' at 12:00:30 posts nothing: reminded at 11:00, BQL asked at 11:45, a fact for the GV at 12:00", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 28, 7, 58) });
    await until(t, 28, 8, 2);
    const [code] = codes(t, GV);
    await until(t, 28, 11, 1);
    expect(textsTo(t, GV).filter((x) => x.includes("vẫn đang chờ cô duyệt") || x.includes("vẫn đang chờ"))).toHaveLength(1);
    expect(textsTo(t, GV).find((x) => x.includes("vẫn đang chờ"))).toContain(code);
    await until(t, 28, 11, 46);
    expect(textsTo(t, CONTROL).filter((x) => x.includes("chưa duyệt thống kê bài tập"))).toHaveLength(1);
    await until(t, 28, 12, 0);
    await t.clock.set(new Date(vnDate(2026, 12, 28, 12, 0).getTime() + 30_000));
    await dm(t, `${code ?? ""} ok`);
    await t.flush();
    expect(textsTo(t, MG)).toEqual([]);
    expect(textsTo(t, PG_AN)).toEqual([]);
    expect(textsTo(t, GV).some((x) => x.includes("Đã quá hạn đăng thống kê"))).toBe(true);
    expect(lapses(t)).toEqual([{ person_id: GV, rule: "Điều 19 b", subject_key: `stats:${CLASS}:${WEEK}` }]);
    expect(round(t)).toEqual({ round: 1, status: "skipped" });
    // BQL's late "ok" changes nothing either.
    const [bql] = codes(t, "bql");
    await t.say(CONTROL, BQL, `${bql ?? ""} ok`);
    await t.flush();
    expect(textsTo(t, MG)).toEqual([]);
  }, 240_000);

  it("a correction makes a new round: the old approval is ignored, the new one posts the corrected table", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 28, 7, 58) });
    await until(t, 28, 8, 2);
    const [first] = codes(t, GV);
    // In the direct message where the approval is, with its code and without the class (the GV has one class waiting).
    await dm(t, `${first ?? ""} sửa K12 của Minh thành Rất tốt`);
    await until(t, 28, 8, 4);
    expect(textsTo(t, GV).some((x) => x.includes("Đã sửa K12 của Đỗ Đức Minh: Hoàn thành (17/20) → Rất tốt"))).toBe(true);
    const open = codes(t, GV);
    expect(open).toHaveLength(2);
    const latest = open[1] as string;
    expect(textsTo(t, GV).some((x) => x.includes("(bản sửa, lần 2)") && x.includes("4. Đỗ Đức Minh: Workbook đã nộp, chưa có điểm · K12 Rất tốt · Vở ghi chưa nộp"))).toBe(true);
    expect(round(t)).toEqual({ round: 2, status: "drafting" });

    await dm(t, `${first ?? ""} ok`);
    await t.flush();
    expect(textsTo(t, MG)).toEqual([]);
    expect(textsTo(t, GV).some((x) => x.includes("đã được thay bằng bản sửa mới hơn"))).toBe(true);

    await dm(t, `${latest} ok`);
    await t.flush();
    const posted = textsTo(t, MG);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toContain("4. Đỗ Đức Minh: Workbook đã nộp, chưa có điểm · K12 Rất tốt · Vở ghi chưa nộp");
    expect(posted[0]).toContain("Tuyên dương: Lê An (K12 20/20), Đỗ Đức Minh (K12).");
    // Minh's praise states no number: the corrected level has none.
    expect(textsTo(t, PG_MINH)).toEqual(["Chúc mừng Minh! Tuần 21/12–27/12 em đã hoàn thành rất tốt bài K12. Em cố gắng giữ vững phong độ nhé!"]);
    // The approved correction is kept as the GV's score.
    const minh = db(t).prepare("SELECT level, source, reviewed_by FROM p_linglot_scores s JOIN p_linglot_students st ON st.id = s.student_id WHERE st.name = ? AND s.kind = 'k12'").all("Đỗ Đức Minh");
    expect(minh).toEqual([{ level: "Rất tốt", source: "gv", reviewed_by: GV }]);
  }, 240_000);

  it("stats.correct with the class (staff group), a plain direct message, a value it cannot read, and stats.status", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 28, 7, 58) });
    await until(t, 28, 8, 2);
    const out = await run(t, "stats.correct", GV, SG, { classId: CLASS, student: "Minh", kind: "workbook", value: "8,5" });
    expect(out.messageVi).toContain("Đã sửa Workbook của Đỗ Đức Minh: đã nộp, chưa có điểm → 8.5");
    expect(round(t)).toEqual({ round: 2, status: "drafting" });
    // A value it cannot read changes nothing and says what to write.
    await dm(t, "sửa K12 của An thành tốt lắm");
    await t.flush();
    expect(textsTo(t, GV).some((x) => x.includes("chưa hiểu “tốt lắm” cho cột K12"))).toBe(true);
    expect(round(t)).toEqual({ round: 2, status: "drafting" });
    // Written alone in the direct message, without code or class.
    await dm(t, "sửa vở ghi của An thành Rất tốt");
    await t.flush();
    expect(round(t)).toEqual({ round: 3, status: "drafting" });
    const status = await run(t, "stats.status", BQL, CONTROL, { classId: CLASS });
    expect(status.messageVi).toMatch(/B2\.2: đang chờ giáo viên duyệt \(#A\d+, bản sửa 2\)/u);
    // Another class's GV may not correct B2.2.
    const other = await run(t, "stats.correct", "gv-khac", SG, { classId: CLASS, student: "Minh", kind: "workbook", value: "9" });
    expect(other.status).toBe("denied");
  }, 240_000);

  it("(shadow) the post, the praise and the sheet block are drafts; the GV is never asked", async () => {
    const { t } = await start({ mode: "shadow", at: vnDate(2026, 12, 28, 7, 58) });
    await until(t, 28, 8, 5);
    expect(textsTo(t, GV)).toEqual([]);
    expect(textsTo(t, MG)).toEqual([]);
    expect(draftsTo(t, MG)).toHaveLength(1);
    expect(draftsTo(t, MG)[0]).toContain(TABLE);
    expect(draftsTo(t, PG_AN)).toHaveLength(1);
    expect(db(t).prepare("SELECT state FROM p_linglot_sheet_writes WHERE class_id = ?").all(CLASS)).toEqual([{ state: "draft" }]);
    await until(t, 28, 12, 10);
    expect(lapses(t)).toEqual([]);
  }, 240_000);

  it("a staff member's own stats in the main group on Monday morning: no approval runs, no reminder, no fact, BQL told who posted", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 28, 7, 58) });
    await until(t, 28, 8, 2);
    const [code] = codes(t, GV);
    await t.say(MG, GV, "Thống kê bài tập tuần này của lớp:\n1. Lê An: Workbook 9.5 · K12 20/20\n2. Đỗ Đức Minh: K12 17/20");
    await t.flush();
    expect(byPersonAlerts(t)).toEqual([`stats-by-person:${CLASS}:${WEEK}`]);
    // Who posted is recorded; a second table the same morning tells BQL nothing more.
    expect(t.bot.services.db.prepare('SELECT "by" FROM f_weekly_stats_by_person').all()).toEqual([{ by: GV }]);
    await t.say(MG, GV, "Thống kê bài tập tuần này (sửa):\n1. Lê An: Workbook 9.5\n2. Đỗ Đức Minh: K12 17/20");
    await t.flush();
    expect(t.bot.services.alerts.digestItems(new Date(0)).filter((a) => a.key.startsWith("stats-by-person:"))).toHaveLength(1);
    await until(t, 28, 12, 5);
    await dm(t, `${code ?? ""} ok`);
    await t.flush();
    expect(textsTo(t, MG)).toEqual([]);
    expect(textsTo(t, GV).some((x) => x.includes("vẫn đang chờ"))).toBe(false);
    expect(lapses(t)).toEqual([]);
  }, 240_000);

  it("staff talking about the stats in the main group is not the stats: the GV's 'ok' still posts them", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 28, 7, 58) });
    await until(t, 28, 8, 2);
    const [code] = codes(t, GV);
    await t.say(MG, GV, "Cô đang duyệt thống kê, các con chờ chút nhé");
    await t.say(MG, GV, "Thống kê tuần này có gì sai không các con?\nCô gửi lúc 10 giờ");
    await t.say(MG, GV, "Cô đã gửi thống kê rồi nhé");
    // A table whose rows name nobody of the class is no evidence either.
    await t.say(MG, GV, "Thống kê tuần này:\n1. Nguyễn Văn Tèo: Workbook 9\n2. Bùi Thị Na: K12 18/20");
    await t.flush();
    expect(byPersonAlerts(t)).toEqual([]);
    await dm(t, `${code ?? ""} ok`);
    await t.flush();
    expect(textsTo(t, MG)).toHaveLength(1);
    expect(round(t)).toEqual({ round: 1, status: "posted" });
  }, 240_000);
});

describe("weekly-stats: pieces", () => {
  it("reads a correction for each kind, never a value outside its scale", () => {
    expect(parseCorrection("k12", "Hoàn thành")).toEqual({ state: "score", level: "Hoàn thành" });
    expect(parseCorrection("k12", "18/20")).toEqual({ state: "score", correct: 18, assigned: 20, level: "Rất tốt" });
    expect(parseCorrection("k12", "hoan thanh".normalize("NFD"))).toEqual({ state: "score", level: "Hoàn thành" });
    expect(parseCorrection("workbook", "9,5")).toEqual({ state: "score", value: 9.5 });
    expect(parseCorrection("workbook", "95")).toBeUndefined();
    expect(parseCorrection("shadowing", "95")).toEqual({ state: "score", value: 95 });
    expect(parseCorrection("notebook", "Cẩu thả")).toEqual({ state: "score", level: "Cẩu thả" });
    expect(parseCorrection("notebook", "day du")).toEqual({ state: "score", level: "Đầy đủ" });
    expect(parseCorrection("workbook", "chưa nộp")).toEqual({ state: "missing" });
    expect(parseCorrection("k12", "tốt lắm")).toBeUndefined();
  });

  it("recognises a person's weekly stats, not Friday's interim table", () => {
    expect(looksLikeStats(`THỐNG KÊ BÀI TẬP TUẦN 16\n${TABLE}`.normalize("NFD"))).toBe(true);
    expect(looksLikeStats("Thống kê tạm thời tiến độ tuần này")).toBe(false);
    expect(looksLikeStats("Các con nhớ nộp bài nhé")).toBe(false);
    // Talk about the stats is not the table.
    expect(looksLikeStats("cô đang duyệt thống kê")).toBe(false);
    expect(looksLikeStats("em chờ thống kê nhé")).toBe(false);
    expect(looksLikeStats("Thống kê tuần này có gì sai không?\nCô gửi lúc 10 giờ")).toBe(false);
    // The table: the header and two rows (one row is enough for a 1-1 class).
    expect(looksLikeStats(`THỐNG KÊ BÀI TẬP TUẦN 21/12–27/12 LỚP B2.2\n${TABLE}`)).toBe(true);
    expect(looksLikeStats("Thống kê tuần 16\nAn - WB 9 | K12 Rất tốt\nMinh - WB 8 | K12 Hoàn thành")).toBe(true);
    expect(looksLikeStats("Thống kê tuần 16\nAn: K12 18/20", 2)).toBe(false);
    expect(looksLikeStats("Thống kê tuần 16\nAn: K12 18/20", 1)).toBe(true);
    // With the roster, each row must name a different student of the class.
    const roster = [{ id: "s1", name: "Lê An" }, { id: "s2", name: "Đỗ Đức Minh" }, { id: "s3", name: "Trần Thu Hà" }];
    expect(looksLikeStats(`THỐNG KÊ BÀI TẬP TUẦN 16\n${TABLE}`, 2, roster)).toBe(true);
    expect(looksLikeStats("Thống kê tuần 16\nAn - WB 9 | K12 Rất tốt\nĐức Minh - WB 8", 2, roster)).toBe(true);
    expect(looksLikeStats("Thống kê tuần 16\nAn - WB 9\nAn - K12 Rất tốt", 2, roster)).toBe(false);
    expect(looksLikeStats("Thống kê tuần 16\nTèo - WB 9\nNa - WB 8", 2, roster)).toBe(false);
    expect(looksLikeStats("đã gửi thống kê rồi", 1, roster)).toBe(false);
  });

  it("the typed commands read the class, the column, and the name and value word for word", () => {
    const intent = weeklyStatsIntents.find((i) => i.action === "stats.correct");
    const read = (text: string): unknown => {
      const folded = foldVi(text);
      for (const p of intent?.patterns ?? []) {
        const m = new RegExp(p.source, `${p.flags}d`).exec(folded);
        if (m) return { ...(intent?.args(m, text) as Record<string, unknown>), nonce: "n" };
      }
      return undefined;
    };
    expect(read("sửa K12 của An lớp B2.2 thành Hoàn thành")).toEqual({ classId: "B2.2", kind: "k12", student: "An", value: "Hoàn thành", nonce: "n" });
    expect(read("Sửa vở ghi của bạn Đỗ Đức Minh lớp b2.2 thành Ghi chép sơ sài.")).toEqual({ classId: "B2.2", kind: "notebook", student: "Đỗ Đức Minh", value: "Ghi chép sơ sài", nonce: "n" });
    expect(read("change Minh's workbook in B2.2 to 9.5")).toEqual({ classId: "B2.2", kind: "workbook", student: "Minh", value: "9.5", nonce: "n" });
    expect(read("sửa K12 của An thành Hoàn thành")).toBeUndefined();
  });

  it("migrations are additive and use the feature's own tables", () => {
    for (const m of weeklyStatsMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

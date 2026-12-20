import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, NoticeStore, ScoreStore, SessionCalendar, StudentStore, SubmissionStore, WeekStore, type Slot } from "../../src/index.js";
import { classInsightMigrations } from "./migrations.js";

/**
 * Staff and management insight and the pre-class brief (feature architecture §4.8; scenarios §3, §5, §6, §8.D): which classes
 * are behind and why, answered by direct message when asked in a family's group; a GV cannot see every class; the brief
 * reaches the GV 30 minutes before a lesson and never for a cancelled one; staff.remind reads back before it goes; the morning
 * message names late work with the family's reason.
 */

const FEATURE = "class-insight";
const CONTROL = "control";
const SELF = "fake-account";
const TAG = { mentions: [SELF] };
const BQL = "bql-co-ha";
const GV = "gv-co-lan";
const GV_B17 = "gv-thay-son";
const GV_C12 = "gv-co-hoa";
const PARENT = "ph-me-hien";
const PG = "g-pg-b2-2-hien";
const WEEK = "2026-W52";
const LAST = "2026-W51";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type World = { t: TestBot; b22: string[]; b17: string[] };

const stores = (t: TestBot) => {
  const db = t.bot.services.db;
  const classes = new ClassStore({ db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
  return {
    classes,
    calendar: new SessionCalendar({ db, clock: t.clock, classes, emit: () => {} }),
    students: new StudentStore(db, t.clock),
    weeks: new WeekStore({ db, clock: t.clock, emit: () => {} }),
    subs: new SubmissionStore({ db, clock: t.clock, emit: () => {} }),
    scores: new ScoreStore({ db, clock: t.clock, emit: () => {} }),
    notices: new NoticeStore({ db, emit: () => {} }),
  };
};

/**
 * December 2026. B2.2 (Cô Lan, Tuesday 20:00; its plan is posted, K12 due Thursday 24/12: 4 of 5 handed in), B1.7 (Thầy Sơn,
 * Tuesday 19:00; plan posted, Workbook due Friday 25/12: 2 of 5) and C1.2 (Cô Hoa, Wednesday 20:00; lessons, no plan this week).
 * Hiền's family group in B2.2 is confirmed; BQL Cô Hà.
 */
async function start(o: { at: Date; mode?: Mode; modes?: Record<string, Mode> }): Promise<World> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: o.at,
    modes: { ...o.modes, [FEATURE]: o.mode ?? "auto" },
    settings: { "pipeline.familyReplies": true },
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  const d = t.bot.services.directory;
  const s = stores(t);
  const slots: Record<string, [string, Slot]> = {
    "B2.2": [GV, { weekday: 2, start: "20:00", durationMin: 105 }],
    "B1.7": [GV_B17, { weekday: 2, start: "19:00", durationMin: 90 }],
    "C1.2": [GV_C12, { weekday: 3, start: "20:00", durationMin: 90 }],
  };
  for (const [id, [gv, slot]] of Object.entries(slots)) {
    s.classes.upsert(id, { gvId: gv, startDate: "2026-09-07" }, "test");
    d.grantRole(gv, "gv", { classId: id });
    s.classes.setSlots(id, [slot], "2026-09-01", "test");
    s.calendar.generate(id, "2026-12-14", 21);
  }
  d.grantRole(BQL, "bql");
  const b22 = s.students
    .addMany("B2.2", ["Phạm Minh Hiền", "Lê An", "Trần Thu Hà", "Đỗ Đức Minh", "Vũ Hoàng Nam"].map((name, i) => ({ name, row: i + 1 })))
    .map((x) => x.id);
  const b17 = s.students
    .addMany("B1.7", ["Ngô Thảo", "Bùi Khánh", "Đinh Long", "Mai Quỳnh", "Hồ Vy"].map((name, i) => ({ name, row: i + 1 })))
    .map((x) => x.id);
  s.students.addMany("C1.2", [{ name: "Lý Gia Bảo", row: 1 }, { name: "Tạ Minh Châu", row: 2 }]);

  for (const c of ["B2.2", "B1.7"]) s.weeks.upsert(c, WEEK, { startDate: "2026-12-21", status: "posted" }, "test");
  const k12 = s.weeks.addAssignment({ classId: "B2.2", isoWeek: WEEK, kind: "k12", title: "K12 buổi 12", dueAt: vnDate(2026, 12, 24, 23, 59) });
  const wb = s.weeks.addAssignment({ classId: "B1.7", isoWeek: WEEK, kind: "workbook", title: "Workbook buổi 12", dueAt: vnDate(2026, 12, 25, 23, 59) });
  let n = 0;
  const got = (classId: string, studentId: string, assignmentId: string, isoWeek = WEEK): void => {
    n += 1;
    s.subs.record({ studentId, classId, isoWeek, assignmentId, mediaIds: [`m-${n}`], receivedAt: t.clock.now(), sourceMsgId: `msg-${n}`, classifiedBy: "rule", confidence: 0.9 });
  };
  for (const id of b22.slice(1)) got("B2.2", id, k12);
  for (const id of b17.slice(0, 2)) got("B1.7", id, wb);

  const person = { source: "person" as const, detail: "test", at: t.clock.now() };
  d.upsertGroup({ zaloId: PG, name: PG, memberCount: 4 });
  d.classifyGroup(PG, { kind: "private", classId: "B2.2", subjectId: b22[0] as string, confidence: 1, evidence: person });
  d.setMemberRole(PG, PARENT, { role: "ph", confidence: 1, evidence: person });
  return { t, b22, b17 };
}

const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const dm = (t: TestBot, from: string, text: string) => t.say(from, from, text, { threadKind: "user" });
const draftsTo = (t: TestBot, thread: string): string[] =>
  (t.bot.services.db.prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND thread_id = ? ORDER BY rowid").all(thread) as { message_json: string }[]).map(
    (r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "",
  );
async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
  await t.flush();
}

describe("class-insight: which classes are behind (scenarios §6, §8.D)", () => {
  it("BQL asking in a family's group gets one line there and the answer by direct message", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    await t.say(PG, BQL, "@Linglot lớp nào đang chậm?", TAG);
    await t.flush();
    const here = textsTo(t, PG);
    expect(here).toHaveLength(1);
    expect(here[0]).not.toMatch(/B1\.7|C1\.2|%/u);
    const answer = textsTo(t, BQL).join("\n");
    expect(answer).toContain("có 2 lớp đang chậm:");
    expect(answer).toContain("- B1.7: mới 40 % bài đã nộp (Workbook 40 % (hạn 25/12))");
    expect(answer).toContain("- C1.2: chưa có kế hoạch tuần");
    expect(answer).toContain("Các lớp khác (1) ổn.");
    expect(answer).not.toContain("B2.2:");
  }, 120_000);

  it("a GV asking for every class is refused, and still sees their own class's week", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    await dm(t, GV, "lớp nào đang chậm?");
    await t.flush();
    const refused = textsTo(t, GV).join("\n");
    expect(refused).toContain("quản lý");
    expect(refused).not.toMatch(/B1\.7|C1\.2|%/u);

    await dm(t, GV, "lớp B2.2 tuần này thế nào?");
    await t.flush();
    const week = textsTo(t, GV).at(-1) ?? "";
    expect(week).toContain("Lớp B2.2, tuần 21/12–27/12 (5 học viên):");
    expect(week).toContain("- Kế hoạch tuần: đã đăng");
    expect(week).toContain("- K12 (hạn 24/12): 4/5 đã nộp; chưa nộp: Phạm Minh Hiền");
  }, 120_000);

  it("a chuyên môn scoped to one level does not see every class", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const LEAD = "lead-b2";
    t.bot.services.directory.grantRole(LEAD, "chuyen_mon", { classId: "B2" });
    await dm(t, LEAD, "lớp nào đang chậm?");
    await t.flush();
    const all = textsTo(t, LEAD).join("\n");
    expect(all).not.toMatch(/B1\.7|C1\.2/u);
  }, 120_000);

  it("week.summary gives the management the week in a few lines", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    await t.say(CONTROL, BQL, "tuần này ổn không?");
    await t.flush();
    const s = textsTo(t, CONTROL).join("\n");
    expect(s).toContain("Tuần 21/12–27/12, 3 lớp đang học:");
    expect(s).toContain("- Bài đã nộp: 60 % (6/10 lượt bài đã hoặc sắp đến hạn)");
    expect(s).toContain("- Lớp đang chậm: B1.7, C1.2");
  }, 120_000);
});

describe("class-insight: the pre-class brief (feature architecture §4.8)", () => {
  /** Last week B2.2 had a Workbook (Hiền did not hand it in) and K12 results; An's test was 4/10. Nam joined this week. */
  function lastWeek(t: TestBot, b22: string[]): void {
    const s = stores(t);
    s.weeks.upsert("B2.2", LAST, { startDate: "2026-12-14", status: "posted" }, "test");
    const wb = s.weeks.addAssignment({ classId: "B2.2", isoWeek: LAST, kind: "workbook", title: "Workbook buổi 11", dueAt: vnDate(2026, 12, 18, 23, 59) });
    b22.slice(1).forEach((id, i) => {
      s.subs.record({ studentId: id, classId: "B2.2", isoWeek: LAST, assignmentId: wb, mediaIds: [`w-${i}`], receivedAt: vnDate(2026, 12, 17, 20, 0), sourceMsgId: `w-${i}`, classifiedBy: "rule", confidence: 0.9 });
    });
    const [, an, ha] = b22 as [string, string, string];
    s.scores.record({ classId: "B2.2", isoWeek: LAST, studentId: an, kind: "k12", correct: 19, assigned: 20, source: "screenshot" });
    s.scores.record({ classId: "B2.2", isoWeek: LAST, studentId: ha, kind: "k12", correct: 12, assigned: 20, source: "screenshot" });
    s.scores.record({ classId: "B2.2", isoWeek: LAST, studentId: an, kind: "test", value: 4, source: "gv" });
  }

  it("reaches the GV 30 minutes before the lesson, and a cancelled lesson gets none", async () => {
    const { t, b22 } = await start({ at: vnDate(2026, 12, 22, 17, 0) });
    lastWeek(t, b22);
    await t.run(60_000);
    stores(t).students.addMany("B2.2", [{ name: "Vũ Bảo Ngọc", row: 6 }]);
    // B1.7's lesson tonight (19:00) is cancelled: no brief at 18:30, nor at any time.
    expect(stores(t).calendar.cancel("B1.7-2026-12-22-1900", "GV ốm", BQL)).toBe(true);
    await until(t, 22, 19, 29);
    expect(textsTo(t, GV)).toEqual([]);
    await until(t, 22, 20, 5);
    expect(textsTo(t, GV_B17)).toEqual([]);
    const brief = textsTo(t, GV);
    expect(brief).toHaveLength(1);
    const b = brief[0] as string;
    expect(b).toContain("Ghi chú trước buổi học lớp B2.2 (20:00 22/12):");
    expect(b).toContain("Thống kê tuần trước: K12 1 Rất tốt, 1 Đạt");
    expect(b).toContain("Cần khen (K12 Rất tốt): Lê An");
    expect(b).toContain("- Phạm Minh Hiền: Workbook (hạn 18/12)");
    expect(b).toContain("- Lê An: K12 tuần trước 19/20, bài kiểm tra gần nhất 4/10.");
    expect(b).toContain("Học viên mới:\n- Vũ Bảo Ngọc (từ 22/12)");
    expect(b).not.toContain("Vũ Bảo Ngọc: Workbook");
    expect(t.bot.services.db.prepare('SELECT state FROM f_class_insight_steps WHERE "key" = ?').get("brief:B1.7-2026-12-22-1900")).toBeUndefined();

    // A restart in the evening sends nothing more.
    await t.restart();
    await until(t, 22, 21, 0);
    expect(textsTo(t, GV)).toHaveLength(1);
  }, 240_000);

  it("(shadow) the brief is a draft only", async () => {
    await start({ at: vnDate(2026, 12, 22, 19, 25), mode: "shadow" });
    const t = tb as TestBot;
    await until(t, 22, 19, 35);
    expect(textsTo(t, GV)).toEqual([]);
    expect(draftsTo(t, GV)).toHaveLength(1);
    expect(draftsTo(t, GV)[0]).toContain("Ghi chú trước buổi học lớp B2.2");
  }, 120_000);

  it("brief.show gives the same brief on request", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 22, 15, 0) });
    await dm(t, GV, "brief lớp B2.2");
    await t.flush();
    expect(textsTo(t, GV).at(-1)).toContain("Ghi chú trước buổi học lớp B2.2 (20:00 22/12):");
  }, 120_000);
});

describe("class-insight: staff.remind", () => {
  it("reads back what waits, sends one direct message to the GV after 'ok', and not twice a day", async () => {
    const { t, b22 } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    t.bot.services.db
      .prepare("INSERT INTO f_handoff_waiting (msg_id, thread_id, class_id, student_id, sender_id, at, state) VALUES (?, ?, ?, ?, ?, ?, 'waiting')")
      .run("m-parent-1", PG, "B2.2", b22[0], PARENT, vnDate(2026, 12, 23, 8, 0).toISOString());
    await t.say(CONTROL, BQL, "nhắc giáo viên lớp B2.2");
    await t.flush();
    expect(textsTo(t, GV)).toEqual([]);
    expect(textsTo(t, BQL).join("\n")).toContain("nhắn riêng giáo viên lớp B2.2 nhắc: trả lời 1 tin của phụ huynh đang chờ. Đúng không ạ?");
    await dm(t, BQL, "ok");
    await t.flush();
    const sent = textsTo(t, GV);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("lớp B2.2 còn việc đang chờ");
    expect(sent[0]).toContain("trả lời 1 tin của phụ huynh đang chờ");

    await t.say(CONTROL, BQL, "nhắc giáo viên lớp B2.2");
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("lúc 10:00 hôm nay rồi");
    expect(textsTo(t, GV)).toHaveLength(1);
  }, 120_000);
});

describe("class-insight: the morning message", () => {
  it("names late work received yesterday with the reason the family gave", async () => {
    const { t, b17 } = await start({ at: vnDate(2026, 12, 27, 8, 0), modes: { "control-room": "auto" } });
    const s = stores(t);
    const wb = s.weeks.assignments("B1.7", WEEK)[0]?.id as string;
    s.notices.add({ kind: "excuse", threadId: "g-pg-b1-7-long", studentId: b17[2] as string, classId: "B1.7", text: "Em nộp muộn vì hôm qua mất mạng ạ", at: vnDate(2026, 12, 27, 8, 55) });
    s.subs.record({ studentId: b17[2] as string, classId: "B1.7", isoWeek: WEEK, assignmentId: wb, mediaIds: ["late-1"], receivedAt: vnDate(2026, 12, 27, 9, 0), sourceMsgId: "late-1", classifiedBy: "rule", confidence: 0.9 });
    // Said after the work was handed in: not the reason for it.
    s.notices.add({ kind: "absence", threadId: "g-pg-b1-7-thao", studentId: b17[0] as string, classId: "B1.7", text: "Mai em nghỉ học ạ", at: vnDate(2026, 12, 27, 10, 0) });
    await until(t, 28, 7, 40);
    const digest = textsTo(t, CONTROL).find((x) => x.includes("Tin buổi sáng")) ?? "";
    // The work handed in when the test started (Sunday 08:00) is late too, with no reason given (the later notice is not one).
    expect(digest).toContain("Bài nộp muộn hôm qua:\n- B1.7: Ngô Thảo nộp muộn Workbook (08:00 27/12); chưa có lý do");
    expect(digest).not.toContain("Mai em nghỉ học ạ");
    expect(digest).toContain("- B1.7: Đinh Long nộp muộn Workbook (09:00 27/12); lý do gia đình báo: “Em nộp muộn vì hôm qua mất mạng ạ”");
  }, 240_000);
});

describe("class-insight: pieces", () => {
  it("migrations are additive and use the feature's own tables", () => {
    for (const m of classInsightMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, ExamStore, SessionCalendar, StudentStore, TeacherTasks } from "../../src/index.js";
import { testCyclesMigrations } from "./migrations.js";

/**
 * The milestones of a course (BS-1 §12): the exam follows the plan and the teachers, 12 and 24 are only the first guess; a final in
 * the last lesson is prepared a week earlier; the fees every five days until they are in; a new course starts afresh. Invented
 * names and ids; only this feature's messages are counted.
 */

const FEATURE = "test-cycles";
const CLASS = "B1.9";
const GV = "gv-co-lan";
const BQL = "bql-co-huong";
const CONTROL = "control";
const TEACHERS = "g-gv-b1-9";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const db = (t: TestBot) => t.bot.services.db;

/** B1.9 (cô Lan), Tuesdays at 20:00; `n`: the session number of Tuesday 22/12/2026. */
async function start(at: Date, o: { n: number; length?: number; mode?: Mode }) {
  tb = await createTestBot({ pack: createLinglotPack(), start: at, enabled: [FEATURE], modes: { [FEATURE]: o.mode ?? "auto" }, heartbeatMs: 6 * 3_600_000 });
  const t = tb;
  const d = t.bot.services.directory;
  const past = { now: () => vnDate(2026, 12, 21) };
  const classes = new ClassStore({ db: db(t), clock: past, directory: d, emit: () => {} });
  classes.upsert(CLASS, { gvId: GV, startDate: "2026-12-22", cycleOffset: o.n - 1, cycleLength: o.length ?? 24 }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  d.grantRole(BQL, "bql");
  classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 105 }], "2026-12-21", "test");
  new SessionCalendar({ db: db(t), clock: past, classes, emit: () => {} }).generate(CLASS, "2026-12-21", 60);
  new StudentStore(db(t), t.clock).addMany(CLASS, [{ name: "Phạm Minh Khôi", row: 1 }]);
  d.upsertGroup({ zaloId: TEACHERS, name: `GV ${CLASS}`, memberCount: 3 });
  d.classifyGroup(TEACHERS, { kind: "teachers", classId: CLASS, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
  return { t, exams: new ExamStore({ db: db(t), clock: t.clock }), tasks: new TeacherTasks({ db: db(t), clock: t.clock }) };
}

/** This feature's own messages to a thread. */
const to = (t: TestBot, thread: string): string[] =>
  (db(t).prepare("SELECT message_json FROM outbox WHERE thread_id = ? AND state = 'sent' AND feature = ? ORDER BY seq").all(thread, FEATURE) as { message_json: string }[]).map((r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "");
const drafts = (t: TestBot): number => (db(t).prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = 'draft' AND feature = ?").get(FEATURE) as { n: number }).n;
/** Jumps to a morning without living through the nights between (nothing here happens then). */
async function at(t: TestBot, y: number, m: number, d: number, h = 8, min = 5): Promise<void> {
  const target = vnDate(y, m, d, h, min).getTime();
  if (target - t.clock.now().getTime() > 3_600_000) await t.clock.leap(target - 600_000 - t.clock.now().getTime());
  await t.run(target - t.clock.now().getTime());
  await t.flush();
}
const gvSays = async (t: TestBot, text: string): Promise<string> => {
  await t.say(TEACHERS, GV, text);
  await t.flush();
  return to(t, TEACHERS).at(-1) ?? "";
};

describe("test-cycles: the exam follows the teachers", () => {
  it("asks the Monday of the week before, tagged; 'thi luôn' fixes the date; the paper is reminded about in the exam's week", async () => {
    const { t, exams, tasks } = await start(vnDate(2026, 12, 21, 7, 50), { n: 11 });
    await at(t, 2026, 12, 21);
    expect(to(t, TEACHERS)).toEqual(["Cô (Thầy) ơi, tuần sau lớp B1.9 tới buổi 12 rồi, mình thi giữa kỳ luôn hay dời ạ?"]);
    expect(t.channel.sentLog.find((l) => l.message.threadId === TEACHERS)?.message.mentionIds).toEqual([GV]);
    expect(tasks.openTasks(CLASS)).toHaveLength(1);
    // Talk about anything else is not an answer, and "ok" may only mean "seen".
    await t.say(TEACHERS, GV, "tối nay cô dạy bình thường nhé");
    await t.say(TEACHERS, GV, "ok em");
    await t.flush();
    expect(exams.of(CLASS, 1, "midterm")).toBeUndefined();
    expect(await gvSays(t, "thi luôn em nhé")).toContain("thi giữa kỳ thứ 3 ngày 29/12 (buổi 12)");
    expect(exams.of(CLASS, 1, "midterm")).toMatchObject({ date: "2026-12-29", n: 12, source: "teacher" });
    expect(tasks.openTasks(CLASS)).toEqual([]);
    const before = to(t, TEACHERS).length;
    await t.restart();
    // The exam is on Tuesday: Monday is both its week's Monday and the day before.
    await at(t, 2026, 12, 28);
    const then = to(t, TEACHERS).slice(before);
    expect(then).toHaveLength(1);
    expect(then[0]).toContain("ngày mai (29/12) lớp B1.9 thi giữa kỳ, đề thi thầy (cô) làm xong chưa");
    expect(await gvSays(t, "xong rồi em")).toContain("ghi là đề thi giữa kỳ lớp B1.9 xong rồi");
    expect(new TeacherTasks({ db: db(t), clock: t.clock }).openTasks(CLASS)).toEqual([]);
  }, 240_000);

  it("'dời sang buổi 14' moves it: nothing more until the Monday a week before the new date; 'chưa biết' asks again next Monday", async () => {
    const { t, exams } = await start(vnDate(2026, 12, 21, 7, 50), { n: 11 });
    await at(t, 2026, 12, 21);
    expect(await gvSays(t, "chưa biết em ạ")).toContain("thứ 2 tuần sau em hỏi lại");
    await at(t, 2026, 12, 28);
    expect(to(t, TEACHERS).at(-1)).toContain("tuần này lớp B1.9 tới buổi 12 rồi, mình thi giữa kỳ luôn hay dời");
    // "Dời" alone is asked back, never guessed.
    expect(await gvSays(t, "dời em ạ")).toContain("thi giữa kỳ buổi nào, hoặc ngày nào");
    expect(await gvSays(t, "buổi 15")).toContain("dời thi giữa kỳ sang thứ 3 ngày 19/01 (buổi 15)");
    expect(exams.of(CLASS, 1, "midterm")).toMatchObject({ date: "2027-01-19", n: 15 });
    const n = to(t, TEACHERS).length;
    await at(t, 2027, 1, 4);
    expect(to(t, TEACHERS)).toHaveLength(n);
    await at(t, 2027, 1, 11);
    expect(to(t, TEACHERS).slice(n)).toEqual(["Cô (Thầy) ơi, lịch đang là tuần sau lớp B1.9 thi giữa kỳ (thứ 3 ngày 19/01), mình giữ lịch này đúng không ạ?"]);
    // Asked like that, "đúng rồi" is an answer.
    expect(await gvSays(t, "đúng rồi em")).toContain("thi giữa kỳ thứ 3 ngày 19/01");
  }, 300_000);

  it("asks nothing on a Monday the class is off, but the next day", async () => {
    const { t } = await start(vnDate(2026, 12, 21, 7, 50), { n: 11 });
    new ClassStore({ db: db(t), clock: t.clock, directory: t.bot.services.directory, emit: () => {} }).addBreak(CLASS, "2026-12-21", "2026-12-21", "nghỉ lễ", "test");
    await at(t, 2026, 12, 21);
    expect(to(t, TEACHERS)).toEqual([]);
    await at(t, 2026, 12, 22);
    expect(to(t, TEACHERS)).toEqual(["Cô (Thầy) ơi, tuần sau lớp B1.9 tới buổi 12 rồi, mình thi giữa kỳ luôn hay dời ạ?"]);
  });

  it("the plan in the class file goes before the guess", async () => {
    const { t, exams } = await start(vnDate(2026, 12, 21, 7, 50), { n: 11 });
    exams.set({ classId: CLASS, cycle: 1, kind: "midterm", date: "2027-01-12", source: "plan", by: "weekly-plan" });
    await at(t, 2026, 12, 28);
    expect(to(t, TEACHERS)).toEqual([]);
    await at(t, 2027, 1, 4);
    expect(to(t, TEACHERS)).toHaveLength(1);
    expect(to(t, TEACHERS)[0]).toContain("tuần sau lớp B1.9 thi giữa kỳ (thứ 3 ngày 12/01)");
  }, 240_000);
});

describe("test-cycles: the end of the course", () => {
  it("a final in the last lesson is prepared a week earlier; fees from the last session but one, every five days, until they are in", async () => {
    const { t } = await start(vnDate(2026, 12, 21, 7, 50), { n: 23 });
    await at(t, 2026, 12, 21);
    expect(to(t, TEACHERS)).toHaveLength(1);
    expect(to(t, TEACHERS)[0]).toContain("tới buổi 24 rồi, mình thi cuối kỳ luôn hay dời ạ? Nếu đúng lịch thì thầy (cô) chuẩn bị đề giúp em từ tuần này nhé.");
    expect(to(t, CONTROL)).toEqual([]);
    await at(t, 2026, 12, 22);
    expect(to(t, CONTROL)).toHaveLength(1);
    expect(to(t, CONTROL)[0]).toContain("lớp B1.9 (tới buổi 23/24 rồi)");
    await at(t, 2026, 12, 26);
    expect(to(t, CONTROL)).toHaveLength(1);
    await at(t, 2026, 12, 27);
    expect(to(t, CONTROL)).toHaveLength(2);
    // A week after the reminder, the day before the exam: is the paper ready?
    await at(t, 2026, 12, 28);
    expect(to(t, TEACHERS).at(-1)).toContain("ngày mai (29/12) lớp B1.9 thi cuối kỳ");
    t.ai.reply(hears(/b1\.9 da thu xong/), calls("fees.collected", { classId: "B1.9" }));
    await t.say(CONTROL, GV, "B1.9 đã thu xong");
    await t.flush();
    await t.say(CONTROL, BQL, "B1.9 đã thu xong");
    await t.flush();
    expect(t.channel.sentLog.filter((l) => l.message.threadId === CONTROL).at(-1)?.message.text).toContain("lớp B1.9 thu xong rồi");
    const n = to(t, CONTROL).filter((x) => x.includes("đợt tiếp theo")).length;
    await at(t, 2027, 1, 12);
    expect(to(t, CONTROL).filter((x) => x.includes("đợt tiếp theo"))).toHaveLength(n);
    // Nothing about fees leaves the operations group.
    expect(t.channel.sentLog.filter((l) => l.message.threadId !== CONTROL && /học phí|thu xong/u.test(l.message.text ?? ""))).toEqual([]);
  }, 400_000);

  it("the fees go to the one the management named, alone, from the lesson they said; back to the operations group once that one has left the management", async () => {
    const { t } = await start(vnDate(2026, 12, 21, 7, 50), { n: 22 });
    const { settings, directory } = t.bot.services;
    settings.setOverride(FEATURE, "feesAt", 22, "test", "test", CLASS);
    settings.setOverride(FEATURE, "feesTo", BQL, "test", "test");
    settings.setOverride("persona", `titles.${BQL}`, "cô", "test", "test");
    await at(t, 2026, 12, 22);
    expect(to(t, CONTROL)).toEqual([]);
    expect(to(t, BQL)).toEqual(["Cô ơi, lớp B1.9 (tới buổi 22/24 rồi), cô thu học phí đợt tiếp theo giúp em nhé.\nThu xong cô nhắn “B1.9 đã thu xong” để em thôi nhắc ạ."]);
    directory.revokeRole(BQL, "bql");
    await at(t, 2026, 12, 27);
    expect(to(t, BQL)).toHaveLength(1);
    expect(to(t, CONTROL)).toHaveLength(1);
    expect(to(t, CONTROL)[0]).toContain("Cô Hà ơi, lớp B1.9");
  }, 300_000);

  it("a new course starts its milestones afresh, and a course of 20 lessons has its own", async () => {
    const { t } = await start(vnDate(2027, 1, 4, 7, 50), { n: 20, length: 20 });
    // 05/01 is session 2 of the new course of 20: nothing is due.
    await at(t, 2027, 1, 5);
    expect(to(t, TEACHERS)).toEqual([]);
    expect(to(t, CONTROL)).toEqual([]);
    await at(t, 2027, 2, 22);
    expect(to(t, TEACHERS).filter((x) => x.includes("mình thi"))).toEqual(["Cô (Thầy) ơi, tuần sau lớp B1.9 tới buổi 10 rồi, mình thi giữa kỳ luôn hay dời ạ?"]);
  }, 600_000);

  it("(trial mode) everything is a draft and no answer is recorded", async () => {
    const { t, exams } = await start(vnDate(2026, 12, 21, 7, 50), { n: 23, mode: "shadow" });
    await at(t, 2026, 12, 22);
    await t.say(TEACHERS, GV, "thi cuối kỳ luôn em");
    await t.flush();
    expect(drafts(t)).toBe(2);
    expect([...to(t, TEACHERS), ...to(t, CONTROL)]).toEqual([]);
    expect(exams.of(CLASS, 1, "final")).toBeUndefined();
  }, 120_000);
});

describe("test-cycles: pieces", () => {
  it("migrations are additive and use the feature's own tables", () => {
    for (const m of testCyclesMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

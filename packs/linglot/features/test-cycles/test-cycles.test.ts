import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, ScoreStore, SessionCalendar, StudentStore } from "../../src/index.js";
import { statusText, type Ctx } from "./engine.js";
import { testCyclesMigrations } from "./migrations.js";

/**
 * Test cycles (Phase 4 plan, Task 4): in a course of 20 sessions the GV is told at sessions 8 and 18 (two before the midterm
 * at 10 and the final at 20), a cancelled session shifts the count as the calendar does, once even across a restart; 14 of 15
 * test scores entered gives one reminder; the cycle's line for BQL is written once; shadow sends and stores nothing.
 * Invented names and ids.
 */

const FEATURE = "test-cycles";
const CLASS = "B2.2";
const GV = "gv-co-lan";
const CONTROL = "control";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const ctxOf = (t: TestBot): Ctx => t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx;
const db = (t: TestBot) => t.bot.services.db;

/** B2.2 (cô Lan): a course of 20 sessions on Tuesdays at 20:00 from 03/11 (session 8 is 22/12, 10 is 05/01/2027, 18 is 02/03, 20 is 16/03). */
async function start(at: Date, o: { students?: number; mode?: Mode } = {}) {
  tb = await createTestBot({ pack: createLinglotPack(), start: at, modes: { [FEATURE]: o.mode ?? "auto" }, heartbeatMs: 3_600_000 });
  const t = tb;
  const classes = new ClassStore({ db: db(t), clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
  classes.upsert(CLASS, { gvId: GV, startDate: "2026-11-03", cycleLength: 20 }, "test");
  t.bot.services.directory.grantRole(GV, "gv", { classId: CLASS });
  classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 105 }], "2026-11-01", "test");
  const calendar = new SessionCalendar({ db: db(t), clock: t.clock, classes, emit: () => {} });
  calendar.generate(CLASS, "2026-11-01", 160);
  const names = Array.from({ length: o.students ?? 15 }, (_, i) => (i === 14 ? "Phạm Minh Hiền" : `Học sinh ${String(i + 1).padStart(2, "0")}`));
  const ids = new StudentStore(db(t), t.clock).addMany(CLASS, names.map((name, i) => ({ name, row: i + 1 }))).map((s) => s.id);
  const scores = new ScoreStore({ db: db(t), clock: t.clock, emit: () => {} });
  return { t, ids, calendar, scores, classes };
}

const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
async function until(t: TestBot, at: Date): Promise<void> {
  await t.run(at.getTime() - t.clock.now().getTime());
  await t.flush();
}
const cyclesWritten = (t: TestBot): number => (db(t).prepare("SELECT COUNT(*) AS n FROM p_linglot_test_cycles").get() as { n: number }).n;

describe("test-cycles: told before a test", () => {
  it("a cancelled session shifts the count; the GV is told once at session 8, even after a restart", async () => {
    const { t, classes } = await start(vnDate(2026, 12, 29, 18, 50));
    // Cancelled the week before (a calendar never changes a session that has started): 29/12 becomes session 8.
    const weekBefore = { now: () => vnDate(2026, 12, 22, 18, 0) };
    new SessionCalendar({ db: db(t), clock: weekBefore, classes, emit: () => {} }).cancel(`${CLASS}-2026-12-22-2000`, "GV ốm", "test");
    await until(t, vnDate(2026, 12, 29, 19, 10));
    await t.restart();
    await until(t, vnDate(2026, 12, 29, 21, 30));
    const msgs = textsTo(t, GV);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain("Buổi 8");
    expect(msgs[0]).toContain("giữa kỳ");
    expect(msgs[0]).toContain("12/01");
  }, 120_000);

  it("says nothing before the session that was cancelled", async () => {
    const { t, calendar } = await start(vnDate(2026, 12, 22, 18, 50));
    calendar.cancel(`${CLASS}-2026-12-22-2000`, "GV ốm", "test");
    await until(t, vnDate(2026, 12, 22, 19, 10));
    expect(textsTo(t, GV)).toEqual([]);
  }, 120_000);

  it("is told again at session 18 for the final (session 20)", async () => {
    const { t } = await start(vnDate(2027, 3, 2, 18, 50));
    await until(t, vnDate(2027, 3, 2, 19, 10));
    const msgs = textsTo(t, GV);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain("Buổi 18");
    expect(msgs[0]).toContain("cuối kỳ");
    expect(msgs[0]).toContain("16/03");
  }, 120_000);
});

describe("test-cycles: scores missing after a test", () => {
  it("14 of 15 scores entered three days after the midterm gives one reminder naming the one missing", async () => {
    const { t, ids, scores } = await start(vnDate(2027, 1, 8, 8, 50));
    ids.slice(0, 14).forEach((id, i) => scores.record({ classId: CLASS, isoWeek: "2027-W01", studentId: id, kind: "test", value: 6 + (i % 4), remark: "Làm bài ổn", source: "gv" }));
    await until(t, vnDate(2027, 1, 8, 9, 10));
    await t.restart();
    await until(t, vnDate(2027, 1, 8, 12, 0));
    const msgs = textsTo(t, GV);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain("14/15");
    expect(msgs[0]).toContain("Phạm Minh Hiền");
    const status = statusText(ctxOf(t), [CLASS], true);
    expect(status.vi).toContain("chưa có điểm: Phạm Minh Hiền");
    expect(status.en).toContain("midterm");
  }, 240_000);
});

describe("test-cycles: the end of the course", () => {
  it("one line for BQL a week after the final, written once even after a restart", async () => {
    const { t, ids, scores } = await start(vnDate(2027, 3, 23, 8, 50), { students: 3 });
    for (const week of ["2027-W01", "2027-W11"]) for (const id of ids) scores.record({ classId: CLASS, isoWeek: week, studentId: id, kind: "test", value: 7, remark: "Tiến bộ", source: "gv" });
    await until(t, vnDate(2027, 3, 23, 9, 10));
    await t.restart();
    await until(t, vnDate(2027, 3, 23, 11, 0));
    const lines = textsTo(t, CONTROL);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("Hết khóa 1");
    expect(lines[0]).toContain("2/2");
    expect(lines[0]).toContain("đủ điểm và nhận xét");
    expect(textsTo(t, GV)).toEqual([]);
    expect(cyclesWritten(t)).toBe(1);
  }, 240_000);

  it("(shadow) the line is a draft and the cycle is not stored", async () => {
    const { t } = await start(vnDate(2027, 3, 23, 8, 50), { students: 3, mode: "shadow" });
    await until(t, vnDate(2027, 3, 23, 9, 10));
    expect(textsTo(t, CONTROL)).toEqual([]);
    expect(cyclesWritten(t)).toBe(0);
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

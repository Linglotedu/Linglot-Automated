import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { GradingStore } from "../../src/domain/gradings.js";
import { RotationStore } from "../../src/domain/rotation.js";
import { scoreOf, type Graded } from "../../src/domain/scoring.js";
import { ClassStore, createLinglotPack, Families, SessionCalendar, StudentStore, SubmissionStore, type LinglotEvents } from "../../src/index.js";
import { newStudentsOf, type Ctx } from "./engine.js";
import { classWatchMigrations } from "./migrations.js";

/**
 * Class watch (Phase 4 plan, Task 3): Monday 08:00 the GV is told the week's student to grade by hand, once even across a
 * restart at 08:00:30; that student's draft grading is held out of the batch; the GV's own score marks the turn done; a turn
 * not done when the week closes is one fact for BQL, and none when the student handed in nothing; the new-student line goes
 * on a day with new students only and stops after the first two weeks. Invented names and ids.
 */

const FEATURE = "class-watch";
const CLASS = "B2.2";
const GV = "gv-co-lan";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type Bus = { emit<K extends keyof LinglotEvents>(name: K, e: LinglotEvents[K]): Promise<void> };
const bus = (t: TestBot): Bus => t.bot.services.events as unknown as Bus;
const ctxOf = (t: TestBot): Ctx => t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx;
const db = (t: TestBot) => t.bot.services.db;
const rotation = (t: TestBot) => {
  const students = new StudentStore(db(t), t.clock);
  return new RotationStore({ db: db(t), clock: t.clock, students, families: new Families({ db: db(t), clock: t.clock, directory: t.bot.services.directory }) });
};

type World = { t: TestBot; ids: string[] };

/** B2.2 (cô Lan) meets on Tuesdays at 20:00; five students from the first list. */
async function start(at: Date, mode: Mode = "auto"): Promise<World> {
  tb = await createTestBot({ pack: createLinglotPack(), start: at, modes: { [FEATURE]: mode }, heartbeatMs: 3_600_000 });
  const t = tb;
  const classes = new ClassStore({ db: db(t), clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
  classes.upsert(CLASS, { gvId: GV, startDate: "2026-11-03" }, "test");
  t.bot.services.directory.grantRole(GV, "gv", { classId: CLASS });
  classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 105 }], "2026-11-01", "test");
  new SessionCalendar({ db: db(t), clock: t.clock, classes, emit: () => {} }).generate(CLASS, "2026-11-01", 90);
  const ids = new StudentStore(db(t), t.clock).addMany(CLASS, ["Lê An", "Đỗ Đức Minh", "Trần Thu Hà", "Vũ Hoàng Nam", "Phạm Minh Hiền"].map((name, i) => ({ name, row: i + 1 }))).map((s) => s.id);
  return { t, ids };
}

const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
async function until(t: TestBot, d: number, h: number, m: number, s = 0): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() + s * 1000 - t.clock.now().getTime());
  await t.flush();
}
const lapses = (t: TestBot) => db(t).prepare("SELECT person_id, rule, kind, subject_key FROM p_linglot_lapses ORDER BY observed_at").all() as { person_id: string; rule: string; kind: string; subject_key: string }[];

describe("class-watch: the rotation turn (Điều 7.4)", () => {
  it("tells the GV once on Monday 08:00, even after a restart at 08:00:30; the student's grading is held; a GV score marks it done", async () => {
    const { t, ids } = await start(vnDate(2026, 12, 21, 7, 58));
    await until(t, 21, 8, 0, 30);
    await t.restart();
    await until(t, 21, 8, 10);
    const msgs = textsTo(t, GV);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain("Lê An");
    expect(msgs[0]).toContain("Điều 7.4");
    expect(rotation(t).studentOf(CLASS, "2026-W52")).toBe(ids[0]);

    // The bot's draft of An's work is held out of the GV's batch.
    const items: Graded[] = [{ exercise: "1", item: "1", answer: "went", verdict: "right" }];
    const g = new GradingStore({ db: db(t), clock: t.clock, emit: () => {} }).draft({
      submissionId: "sub-an-1",
      studentId: ids[0] as string,
      classId: CLASS,
      isoWeek: "2026-W52",
      pages: [{ page: 24, hash: "h-1", path: "media/p1.png", items }],
      score: scoreOf(items).score,
      comment: { vi: "Tốt lắm.", en: "Well done." },
      keyVersions: ["key-24-v1"],
    });
    await bus(t).emit("grading.drafted", { gradingId: g.id, submissionId: "sub-an-1", studentId: ids[0] as string, classId: CLASS, isoWeek: "2026-W52" });
    await t.flush();
    expect((db(t).prepare("SELECT state FROM p_linglot_gradings WHERE id = ?").get(g.id) as { state: string }).state).toBe("held");

    await bus(t).emit("score.recorded", { classId: CLASS, isoWeek: "2026-W52", studentId: ids[0] as string, kind: "workbook", source: "gv", value: 8 });
    await t.flush();
    expect(rotation(t).turnOf(CLASS, "2026-W52")?.doneAt).toBeDefined();
  }, 120_000);

  it("a turn not done at the week's close is one fact for BQL, and none when the student handed in nothing", async () => {
    const { t, ids } = await start(vnDate(2026, 12, 27, 21, 5));
    const r = rotation(t);
    r.set(CLASS, "2026-W52", ids[1] as string, "bot");
    r.set(CLASS, "2026-W51", ids[2] as string, "bot");
    new SubmissionStore({ db: db(t), clock: t.clock, emit: () => {} }).record({
      studentId: ids[1] as string,
      classId: CLASS,
      isoWeek: "2026-W52",
      mediaIds: ["m-1"],
      receivedAt: vnDate(2026, 12, 23, 19, 0),
      sourceMsgId: "m-1",
      classifiedBy: "rule",
      confidence: 0.9,
    });
    for (let i = 0; i < 2; i++) await bus(t).emit("week.closed", { classId: CLASS, isoWeek: "2026-W52", at: t.clock.now() });
    await bus(t).emit("week.closed", { classId: CLASS, isoWeek: "2026-W51", at: t.clock.now() });
    await t.flush();
    expect(lapses(t)).toEqual([{ person_id: GV, rule: "Điều 7.4: Chưa chấm tay bài của học viên theo lượt", kind: "rotation-missed", subject_key: `rotation:${CLASS}:2026-W52` }]);
  }, 120_000);

  it("(shadow) the message is a draft and no turn is stored", async () => {
    const { t } = await start(vnDate(2026, 12, 21, 7, 58), "shadow");
    await until(t, 21, 8, 5);
    expect(textsTo(t, GV)).toEqual([]);
    expect(rotation(t).studentOf(CLASS, "2026-W52")).toBeUndefined();
  }, 120_000);
});

describe("class-watch: new students (Điều 7.5, 12.3)", () => {
  it("nothing on a day with no new student; one line on a day with one; none after the first two weeks", async () => {
    const { t } = await start(vnDate(2026, 12, 21, 19, 50));
    await until(t, 21, 20, 10);
    expect(textsTo(t, GV)).toEqual([]);
    await until(t, 22, 9, 0);
    const [ngoc] = new StudentStore(db(t), t.clock).addMany(CLASS, [{ name: "Vũ Bảo Ngọc", row: 6 }]).map((s) => s.id);
    await until(t, 22, 20, 10);
    const lines = textsTo(t, GV);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("Vũ Bảo Ngọc (vào lớp 22/12, ngày thứ 1)");
    expect(lines[0]).toContain("chưa nộp bài");
    // Day 14 still counts; from day 15 the student is no longer new.
    expect(newStudentsOf(ctxOf(t), CLASS, vnDate(2027, 1, 4, 20, 0), 14).map((n) => n.studentId)).toEqual([ngoc]);
    expect(newStudentsOf(ctxOf(t), CLASS, vnDate(2027, 1, 5, 20, 0), 14)).toEqual([]);
  }, 240_000);
});

describe("class-watch: pieces", () => {
  it("migrations are additive and use the feature's own tables", () => {
    for (const m of classWatchMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

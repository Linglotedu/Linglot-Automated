import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type CommandOutcome, type Mode, type Requester } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { WeekStore } from "../../src/domain/weeks.js";
import { ClassStore, createLinglotPack, Families, SessionCalendar, StudentStore, SubmissionStore, type LinglotEvents } from "../../src/index.js";
import type { Ctx } from "./engine.js";
import { TeacherTasks } from "../../src/domain/teacher-tasks.js";
import { handMarkedMigrations } from "./migrations.js";

/**
 * Hand marking (Điều 7.4): on Monday 08:00 the class's teacher group is told, tagging the main teacher, which student they mark by
 * hand this week, once even across a restart; the students go round (new ones first, paused ones skipped); the teacher or the
 * management changes the choice by saying so and the group is told again; the teacher's score or marked picture makes it done and
 * ends the reminders; a week that closes with it undone is one fact for the management; grading leaves that Workbook alone; trial
 * mode stores nothing. Invented names and ids.
 */

const FEATURE = "hand-marked";
const CLASS = "B1.9";
const GV = "gv-co-lan";
const BQL = "bql-co-ha";
const TEACHERS = "g-gv-b1-9";
const WEEK = "2026-W52";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type Bus = { emit<K extends keyof LinglotEvents>(name: K, e: LinglotEvents[K]): Promise<void> };
const bus = (t: TestBot): Bus => t.bot.services.events as unknown as Bus;
const db = (t: TestBot) => t.bot.services.db;
const ctxOf = (t: TestBot): Ctx => t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx;
const handMarked = (t: TestBot) => ctxOf(t).pack.handMarked;
const person = (id: string): Requester => ({ kind: "person", zaloId: id, threadId: id });
const say = (t: TestBot, who: string, action: string, args: Record<string, unknown>): Promise<CommandOutcome> =>
  t.bot.services.commands.run({ action, args, requester: person(who), reason: "conversation, message m-1" });
const turns = (t: TestBot, week = WEEK) => db(t).prepare("SELECT student_id, set_by, announced_at, done_at FROM f_hand_marked_turns WHERE class_id = ? AND iso_week = ? ORDER BY set_at, rowid").all(CLASS, week) as { student_id: string; set_by: string; announced_at: string | null; done_at: string | null }[];
const tasks = (t: TestBot): string[] => new TeacherTasks({ db: db(t), clock: t.clock }).openTasks(CLASS).map((x) => x.text.vi);
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
async function until(t: TestBot, d: number, h: number, m: number, s = 0): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() + s * 1000 - t.clock.now().getTime());
  await t.flush();
}
const lapses = (t: TestBot) => db(t).prepare("SELECT person_id, rule, kind, subject_key FROM p_linglot_lapses ORDER BY observed_at").all() as { person_id: string; rule: string; kind: string; subject_key: string }[];

type World = { t: TestBot; ids: string[] };

/** B1.9 (cô Lan) meets on Tuesdays at 20:00 and has a confirmed teacher group; five students. `enabled`: only these features. */
async function start(at: Date, o: { mode?: Mode; enabled?: string[]; grading?: boolean } = {}): Promise<World> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: at,
    ...(o.enabled ? { enabled: o.enabled } : {}),
    modes: { [FEATURE]: o.mode ?? "auto", ...(o.grading ? { grading: "auto" } : {}) },
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  const d = t.bot.services.directory;
  const classes = new ClassStore({ db: db(t), clock: t.clock, directory: d, emit: () => {} });
  classes.upsert(CLASS, { gvId: GV, startDate: "2026-11-03" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  d.grantRole(BQL, "bql");
  classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 105 }], "2026-11-01", "test");
  new SessionCalendar({ db: db(t), clock: t.clock, classes, emit: () => {} }).generate(CLASS, "2026-11-01", 90);
  const evidence = { source: "person" as const, detail: "test", at: t.clock.now() };
  d.upsertGroup({ zaloId: TEACHERS, name: TEACHERS, memberCount: 4 });
  d.classifyGroup(TEACHERS, { kind: "teachers", classId: CLASS, confidence: 1, evidence });
  const ids = new StudentStore(db(t), t.clock).addMany(CLASS, ["Lê An", "Đỗ Đức Minh", "Trần Thu Hà", "Vũ Hoàng Nam", "Phạm Minh Hiền"].map((name, i) => ({ name, row: i + 1 }))).map((s) => s.id);
  return { t, ids };
}

describe("hand-marked: Monday's message", () => {
  it("tells the teacher group once at 08:00, tagging the main teacher, even after a restart; the student is stored, and nobody is reminded of it", async () => {
    const { t, ids } = await start(vnDate(2026, 12, 21, 7, 58));
    await until(t, 21, 8, 0, 30);
    await t.restart();
    await until(t, 21, 8, 10);
    const sent = t.channel.sent.filter((m) => m.threadId === TEACHERS);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("Lê An");
    expect(sent[0]?.text).toContain("Điều 7.4");
    expect(sent[0]?.mentionIds).toEqual([GV]);
    expect(turns(t)).toMatchObject([{ student_id: ids[0], set_by: "bot" }]);
    expect(turns(t)[0]?.announced_at).not.toBeNull();
    // The homework is not even in: no "did you get it?", no reminder, nothing for the management.
    await until(t, 21, 21, 0);
    expect(tasks(t)).toEqual([]);
    expect(t.channel.sent.filter((m) => (m.text ?? "").includes("chấm tay"))).toHaveLength(1);
  }, 120_000);

  it("a class with no lesson that week is not told; nobody is told before 08:00", async () => {
    const { t } = await start(vnDate(2026, 12, 21, 7, 0));
    new ClassStore({ db: db(t), clock: t.clock, directory: t.bot.services.directory, emit: () => {} }).upsert("B1.8", { gvId: "gv-b18", startDate: "2026-11-03" }, "test");
    await until(t, 21, 7, 59);
    expect(textsTo(t, TEACHERS)).toEqual([]);
    await until(t, 21, 9, 0);
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
    expect(textsTo(t, "gv-b18")).toEqual([]);
  }, 120_000);

  it("a class that is off on Monday hears it on its first day back", async () => {
    const { t } = await start(vnDate(2026, 12, 21, 7, 58));
    new ClassStore({ db: db(t), clock: t.clock, directory: t.bot.services.directory, emit: () => {} }).addBreak(CLASS, "2026-12-19", "2026-12-21", "nghỉ lễ", "test");
    await until(t, 22, 7, 59);
    expect(textsTo(t, TEACHERS)).toEqual([]);
    await until(t, 22, 8, 5);
    expect(textsTo(t, TEACHERS)).toEqual([expect.stringContaining("Lê An")]);
  }, 120_000);

  it("(trial mode) the message is a draft and nothing is stored", async () => {
    const { t } = await start(vnDate(2026, 12, 21, 7, 58), { mode: "shadow" });
    await until(t, 21, 8, 5);
    expect(turns(t)).toEqual([]);
    expect(tasks(t)).toEqual([]);
    expect(textsTo(t, TEACHERS)).toEqual([]);
  }, 120_000);
});

describe("hand-marked: the rotation", () => {
  it("everyone has a turn before anyone has a second; a new student goes first; a paused one is skipped", async () => {
    const { t, ids } = await start(vnDate(2026, 12, 21, 7, 0));
    const hm = handMarked(t);
    // Four weeks of turns already went to the first four students.
    for (let i = 0; i < 4; i++) hm.replace(CLASS, `2026-W4${i + 1}`, [ids[i] as string], "bot");
    expect(hm.pick(CLASS, WEEK, 1)).toEqual([ids[4]]);
    expect(hm.pick(CLASS, WEEK, 2)).toEqual([ids[4], ids[0]]);
    // A student who joined lately is picked before older ones with as few turns.
    await t.run(60_000);
    const [fresh] = new StudentStore(db(t), t.clock).addMany(CLASS, [{ name: "Vũ Bảo Ngọc", row: 6 }]).map((s) => s.id);
    expect(hm.pick(CLASS, WEEK, 2)).toEqual([fresh, ids[4]]);
    // A paused student is left out.
    new Families({ db: db(t), clock: t.clock, directory: t.bot.services.directory, emit: () => {} }).pause(fresh as string, new Date(t.clock.now().getTime() + 7 * 86_400_000), "test", "test");
    expect(hm.pick(CLASS, WEEK, 1)).toEqual([ids[4]]);
  }, 120_000);
});

describe("hand-marked: changing it by saying so", () => {
  it("the teacher sets two students; the group is told again, once", async () => {
    const { t, ids } = await start(vnDate(2026, 12, 21, 7, 58));
    await until(t, 21, 8, 10);
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
    const o = await say(t, GV, "handmarked.set", { classId: CLASS, students: ["Minh", "Hà"] });
    expect(o.status).toBe("done");
    expect(o.messageVi).toContain("Đỗ Đức Minh và Trần Thu Hà");
    expect(turns(t).map((x) => x.student_id)).toEqual([ids[1], ids[2]]);
    await until(t, 21, 8, 20);
    const told = textsTo(t, TEACHERS);
    expect(told).toHaveLength(2);
    expect(told[1]).toContain("Đỗ Đức Minh và Trần Thu Hà");
    // Saying the same again changes nothing and tells nobody.
    const again = await say(t, GV, "handmarked.set", { classId: CLASS, students: ["Minh", "Hà"] });
    expect(again.messageVi).toContain("đã là");
    await until(t, 21, 8, 40);
    expect(textsTo(t, TEACHERS)).toHaveLength(2);
  }, 120_000);

  it("the management may change it; a teacher of another class may not; a name nobody has is asked, nothing changed", async () => {
    const { t, ids } = await start(vnDate(2026, 12, 21, 8, 30));
    await until(t, 21, 8, 40);
    const boss = await say(t, BQL, "handmarked.set", { classId: CLASS, students: ["Hiền"] });
    expect(boss.status).toBe("done");
    expect(turns(t).map((x) => x.student_id)).toEqual([ids[4]]);
    t.bot.services.directory.grantRole("gv-other", "gv", { classId: "B2.2" });
    const other = await say(t, "gv-other", "handmarked.set", { classId: CLASS, students: ["An"] });
    expect(JSON.stringify(other)).not.toContain("Lê An");
    expect(turns(t).map((x) => x.student_id)).toEqual([ids[4]]);
    const nobody = await say(t, BQL, "handmarked.set", { classId: CLASS, students: ["Tuấn"] });
    expect(nobody.messageVi).toContain("Tuấn");
    expect(turns(t).map((x) => x.student_id)).toEqual([ids[4]]);
  }, 120_000);
});

describe("hand-marked: done", () => {
  it("the teacher's Workbook score makes it done", async () => {
    const { t, ids } = await start(vnDate(2026, 12, 21, 7, 58));
    await until(t, 21, 8, 10);
    // A score from the bot, or for another student, does not count.
    await bus(t).emit("score.recorded", { classId: CLASS, isoWeek: WEEK, studentId: ids[0] as string, kind: "workbook", source: "bot", value: 8 });
    await bus(t).emit("score.recorded", { classId: CLASS, isoWeek: WEEK, studentId: ids[1] as string, kind: "workbook", source: "gv", value: 8 });
    await t.flush();
    expect(turns(t)[0]?.done_at).toBeNull();
    await bus(t).emit("score.recorded", { classId: CLASS, isoWeek: WEEK, studentId: ids[0] as string, kind: "workbook", source: "gv", value: 8 });
    await t.flush();
    expect(turns(t)[0]?.done_at).not.toBeNull();
  }, 120_000);

  it("the teacher's marked picture in the student's private group makes it done, once the week's Workbook is in; the teacher can also say so", async () => {
    const { t, ids } = await start(vnDate(2026, 12, 21, 7, 58));
    const d = t.bot.services.directory;
    d.upsertGroup({ zaloId: "g-pg-an", name: "B1.9 Lê An", memberCount: 3 });
    d.classifyGroup("g-pg-an", { kind: "private", classId: CLASS, subjectId: ids[0] as string, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    await until(t, 21, 8, 10);
    const passOn = async (n: number): Promise<void> => {
      await t.say("g-pg-an", GV, "bài đã chấm của An đây ạ", { attachments: [{ kind: "photo", refId: `p${n}`, url: `https://photo.example.test/p${n}.jpg` }] });
      await t.flush();
    };
    const given = { studentId: ids[0] as string, classId: CLASS, mediaIds: ["m-1"], classifiedBy: "rule" as const, confidence: 0.9 };
    // On Monday that is last week's work, given back.
    await passOn(1);
    expect(turns(t)[0]?.done_at).toBeNull();
    const workbook = new WeekStore({ db: db(t), clock: t.clock, emit: () => {} }).addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: "Workbook trang 24", dueAt: vnDate(2026, 12, 25, 23, 59) });
    new SubmissionStore({ db: db(t), clock: t.clock, emit: () => {} }).record({ ...given, isoWeek: WEEK, assignmentId: workbook, receivedAt: t.clock.now(), sourceMsgId: "m-1" });
    await t.run(60_000);
    await passOn(2);
    expect(turns(t)[0]?.done_at).not.toBeNull();

    // By saying so: with two students, the one named is done and the other is still asked for.
    await say(t, GV, "handmarked.set", { classId: CLASS, students: ["Minh", "Hà"] });
    const o = await say(t, GV, "handmarked.done", { classId: CLASS, student: "Hà" });
    expect(o.messageVi).toBe("Dạ {{me}} ghi là Trần Thu Hà lớp B1.9 đã được chấm tay xong ạ, dù {{me}} chưa thấy bạn ấy nộp Workbook tuần này.");
    expect(turns(t).map((x) => x.done_at !== null)).toEqual([true, false, true]);
    const left = await say(t, GV, "handmarked.done", { classId: CLASS });
    expect(left.messageVi).toContain("Đỗ Đức Minh");
  }, 120_000);
});

describe("hand-marked: the week closes", () => {
  it("a student not marked is one fact for the management, and none when the student handed in nothing", async () => {
    const { t, ids } = await start(vnDate(2026, 12, 27, 21, 5));
    const hm = handMarked(t);
    hm.replace(CLASS, WEEK, [ids[1] as string, ids[2] as string], "bot");
    new SubmissionStore({ db: db(t), clock: t.clock, emit: () => {} }).record({
      studentId: ids[1] as string,
      classId: CLASS,
      isoWeek: WEEK,
      mediaIds: ["m-1"],
      receivedAt: vnDate(2026, 12, 23, 19, 0),
      sourceMsgId: "m-1",
      classifiedBy: "rule",
      confidence: 0.9,
    });
    const close = () => bus(t).emit("week.closed", { classId: CLASS, isoWeek: WEEK, at: t.clock.now() });
    await close();
    await t.flush();
    expect(lapses(t)).toEqual([]); // it touches pay: only when the management switched it on
    t.bot.services.settings.setOverride(FEATURE, "lapse", true, "test", "test");
    for (let i = 0; i < 2; i++) await close();
    await t.flush();
    expect(lapses(t)).toEqual([{ person_id: GV, rule: "Điều 7.4: Chưa chấm tay bài của học viên theo lượt", kind: "rotation-missed", subject_key: `hand-marked:${CLASS}:${WEEK}:${ids[1]}` }]);
  }, 120_000);
});

describe("hand-marked: grading", () => {
  it("leaves the Workbook of the student the teacher marks by hand, and marks everyone else's", async () => {
    const { t, ids } = await start(vnDate(2026, 12, 22, 10, 0), { enabled: ["submissions", "grading", FEATURE], grading: true });
    const workbook = new WeekStore({ db: db(t), clock: t.clock, emit: () => {} }).addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: "Workbook trang 24", dueAt: vnDate(2026, 12, 25, 23, 59) });
    handMarked(t).replace(CLASS, WEEK, [ids[0] as string], "bot");
    const subs = new SubmissionStore({ db: db(t), clock: t.clock, emit: () => {} });
    const at = t.clock.now();
    for (const [i, studentId] of [ids[0], ids[1]].entries()) {
      const s = subs.record({ studentId: studentId as string, classId: CLASS, isoWeek: WEEK, assignmentId: workbook, mediaIds: [`p${i}`], receivedAt: at, sourceMsgId: `msg-${i}`, classifiedBy: "person", confidence: 1 });
      await bus(t).emit("submission.recorded", { id: s.id, studentId: studentId as string, classId: CLASS, isoWeek: WEEK, assignmentId: workbook, late: false, classifiedBy: "person" });
    }
    await t.run(10 * 60_000);
    await t.flush();
    const state = (id: string): string | undefined => (db(t).prepare("SELECT state FROM f_grading_queue WHERE student_id = ?").get(id) as { state: string } | undefined)?.state;
    expect(state(ids[0] as string)).toBe("pending");
    expect(state(ids[1] as string)).toBe("waiting");
    // Changed to the other student: the first one's work is marked at the next tick.
    handMarked(t).replace(CLASS, WEEK, [ids[1] as string], "bot");
    await t.run(5 * 60_000);
    await t.flush();
    expect(state(ids[0] as string)).toBe("waiting");
    // The second student, now held, is no longer looked at: it stays as it was.
    expect(state(ids[1] as string)).toBe("waiting");
  }, 120_000);
});

describe("hand-marked: pieces", () => {
  it("migrations are additive and use the feature's own tables", () => {
    for (const m of handMarkedMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

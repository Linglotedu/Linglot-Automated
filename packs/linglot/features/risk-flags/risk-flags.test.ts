import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { calls, createTestBot, hears, says, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, ScoreStore, SessionCalendar, StudentStore, SubmissionStore, WeekStore, type LinglotEvents } from "../../src/index.js";
import { riskFlagsMigrations } from "./migrations.js";

/**
 * Risk flags (BS-1 §12): three absences of the last four → one flag, told once to the operations group and to nobody else; a paused
 * week is not missing work; a fall of three weeks is a flag and a flat week is not; nothing handed in is no message to the family
 * (the Monday note is the weekly table's); the own-work question goes to the teacher group only, with what was seen and no
 * verdict, at a good moment (BS-8); shadow stores shadow flags and sends nothing. Invented names and ids.
 */

const FEATURE = "risk-flags";
const CLASS = "B2.2";
const CONTROL = "control";
const SELF = "fake-account";
const TAG = { mentions: [SELF] };
const GV = "gv-co-lan";
const BQL = "bql-co-ha";
const PARENT = "ph-me-ha";
const PG_HA = "g-pg-b2-2-ha";
const TEACHERS = "g-gv-b2-2";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type Bus = { emit<K extends keyof LinglotEvents>(name: K, e: LinglotEvents[K]): Promise<void> };
const bus = (t: TestBot): Bus => t.bot.services.events as unknown as Bus;

type World = { t: TestBot; minh: string; an: string; ha: string };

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
  };
};

/** Monday 21/12/2026 10:00. B2.2 (cô Lan) meets on Tuesdays at 20:00 since 03/11; Hà's private group is confirmed. */
async function start(o: { mode?: Mode } = {}): Promise<World> {
  tb = await createTestBot({ pack: createLinglotPack(), start: vnDate(2026, 12, 21, 10, 0), modes: { [FEATURE]: o.mode ?? "auto" }, heartbeatMs: 3_600_000 });
  const t = tb;
  const d = t.bot.services.directory;
  const s = stores(t);
  s.classes.upsert(CLASS, { gvId: GV, startDate: "2026-11-03" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  d.grantRole(BQL, "bql");
  s.classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 105 }], "2026-11-01", "test");
  s.calendar.generate(CLASS, "2026-11-01", 70);
  // The class has been with him since the course began.
  const [minh, an, ha] = new StudentStore(t.bot.services.db, { now: () => vnDate(2026, 11, 1, 8, 0) }).addMany(CLASS, ["Đỗ Đức Minh", "Lê An", "Trần Thu Hà"].map((name, i) => ({ name, row: i + 1 }))).map((x) => x.id) as [string, string, string];
  const person = { source: "person" as const, detail: "test", at: t.clock.now() };
  d.upsertGroup({ zaloId: PG_HA, name: PG_HA, memberCount: 3 });
  d.classifyGroup(PG_HA, { kind: "private", classId: CLASS, subjectId: ha, confidence: 1, evidence: person });
  d.setMemberRole(PG_HA, PARENT, { role: "ph", confidence: 1, evidence: person });
  d.upsertGroup({ zaloId: TEACHERS, name: `GV ${CLASS}`, memberCount: 3 });
  d.classifyGroup(TEACHERS, { kind: "teachers", classId: CLASS, confidence: 1, evidence: person });
  t.familiesOn();
  return { t, minh, an, ha };
}

const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const dm = (t: TestBot, from: string, text: string) => t.say(from, from, text, { threadKind: "user" });
const flagsOf = (t: TestBot) => t.bot.services.db.prepare("SELECT student_id, type, state, shadow FROM p_linglot_flags ORDER BY raised_at, rowid").all() as { student_id: string; type: string; state: string; shadow: number }[];
async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
  await t.flush();
}

/** A held lesson with its report (absentees as the GV wrote them), and the event the rules run on. */
async function report(t: TestBot, date: string, absentees: string[]): Promise<void> {
  const id = `${CLASS}-${date}-2000`;
  stores(t).calendar.recordReport(id, { receivedAt: new Date(`${date}T15:30:00Z`), fields: {}, ratings: [], absentees, unparsed: [] });
  await bus(t).emit("report.received", { sessionId: id, classId: CLASS, by: GV, at: new Date(`${date}T15:30:00Z`) });
  await t.flush();
}

const closeWeek = async (t: TestBot, isoWeek: string): Promise<void> => {
  await bus(t).emit("week.closed", { classId: CLASS, isoWeek, at: t.clock.now() });
  await t.flush();
};

describe("risk-flags: absences (Điều 12.2)", () => {
  it("absent from three of the last four sessions: one flag, told once to the operations group; the GV's 'đã nhắc' is noted at once", async () => {
    const { t, minh } = await start();
    await report(t, "2026-11-24", ["Đức Minh"]);
    await report(t, "2026-12-01", []);
    await report(t, "2026-12-08", ["Đức Minh"]);
    expect(flagsOf(t)).toEqual([]);
    await report(t, "2026-12-15", ["Đỗ Đức Minh"]);
    expect(flagsOf(t)).toEqual([{ student_id: minh, type: "absent", state: "open", shadow: 0 }]);
    const told = textsTo(t, CONTROL).filter((x) => x.includes("Đỗ Đức Minh"));
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("vắng 3/4 buổi gần nhất");
    expect(told[0]).not.toMatch(/kém|lười/u);
    expect([...textsTo(t, GV), ...textsTo(t, TEACHERS)]).toEqual([]);

    // The same report again changes nothing.
    await bus(t).emit("report.received", { sessionId: `${CLASS}-2026-12-15-2000`, classId: CLASS, by: GV, at: t.clock.now() });
    await t.flush();
    expect(textsTo(t, CONTROL).filter((x) => x.includes("Đỗ Đức Minh"))).toHaveLength(1);
    expect(flagsOf(t)).toHaveLength(1);

    t.ai.reply(hears(/da nhac minh/), calls("flag.reminded", { student: "Minh" }));
    await dm(t, GV, "đã nhắc Minh rồi");
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("đã nhắc Đỗ Đức Minh");
    expect(flagsOf(t)[0]?.state).toBe("reminded");
  }, 120_000);

  it("(shadow) the flag is stored as shadow and nothing reaches the GV or the control group", async () => {
    const { t, minh } = await start({ mode: "shadow" });
    await report(t, "2026-11-24", ["Đỗ Đức Minh"]);
    await report(t, "2026-12-01", ["Đỗ Đức Minh"]);
    await report(t, "2026-12-15", ["Đỗ Đức Minh"]);
    expect(flagsOf(t)).toEqual([{ student_id: minh, type: "absent", state: "open", shadow: 1 }]);
    expect(textsTo(t, GV)).toEqual([]);
    expect(textsTo(t, CONTROL).filter((x) => x.includes("Đỗ Đức Minh"))).toEqual([]);
  }, 120_000);
});

describe("risk-flags: the weeks (Điều 7.1, 11.5)", () => {
  /** Workbook in the weeks of 07/12 and 14/12: An hands in both, Minh nothing, Hà nothing (paused in the first week). */
  async function twoWeeks(): Promise<World> {
    const w = await start();
    const s = stores(w.t);
    const wb50 = s.weeks.addAssignment({ classId: CLASS, isoWeek: "2026-W50", kind: "workbook", title: "Workbook buổi 6", dueAt: vnDate(2026, 12, 12, 23, 59) });
    const wb51 = s.weeks.addAssignment({ classId: CLASS, isoWeek: "2026-W51", kind: "workbook", title: "Workbook buổi 7", dueAt: vnDate(2026, 12, 19, 23, 59) });
    s.subs.record({ studentId: w.an, classId: CLASS, isoWeek: "2026-W50", assignmentId: wb50, mediaIds: ["m1"], receivedAt: vnDate(2026, 12, 10, 20, 0), sourceMsgId: "m1", classifiedBy: "rule", confidence: 0.9 });
    s.subs.record({ studentId: w.an, classId: CLASS, isoWeek: "2026-W51", assignmentId: wb51, mediaIds: ["m2"], receivedAt: vnDate(2026, 12, 17, 20, 0), sourceMsgId: "m2", classifiedBy: "rule", confidence: 0.9 });
    w.t.bot.services.db
      .prepare("INSERT INTO p_linglot_pauses (student_id, until, paused_by, reason, paused_at) VALUES (?, ?, ?, ?, ?)")
      .run(w.ha, vnDate(2026, 12, 13, 12, 0).toISOString(), GV, "ốm", vnDate(2026, 12, 7, 9, 0).toISOString());
    return w;
  }

  it("two weeks missing is a flag, a paused week is not; nothing handed in is told to the management, never to the family", async () => {
    const { t, minh, ha } = await twoWeeks();
    await closeWeek(t, "2026-W51");
    const flags = flagsOf(t);
    expect(flags.filter((f) => f.student_id === minh).map((f) => f.type).sort()).toEqual(["missing-work", "no-homework"]);
    // Hà's first week was paused: one week missing is no flag; the week with nothing still gets the 11.5 step.
    expect(flags.filter((f) => f.student_id === ha).map((f) => f.type)).toEqual(["no-homework"]);

    await until(t, 21, 21, 0);
    expect(textsTo(t, PG_HA)).toEqual([]);
    expect(textsTo(t, CONTROL).filter((x) => x.includes("Trần Thu Hà"))).toHaveLength(1);
  }, 240_000);

  it("scores 9, 8, 6.5 are a fall, 9, 8.5, 8.5 are not; homework far above the test is a question to the teacher group only", async () => {
    const { t, minh, an, ha } = await start();
    const s = stores(t);
    const mark = (studentId: string, isoWeek: string, value: number, kind: "workbook" | "test" = "workbook") => s.scores.record({ classId: CLASS, isoWeek, studentId, kind, value, source: "gv" });
    [9, 8, 6.5].forEach((v, i) => mark(an, `2026-W${49 + i}`, v));
    [9, 8.5, 8.5].forEach((v, i) => mark(minh, `2026-W${49 + i}`, v));
    mark(ha, "2026-W51", 9.5);
    mark(ha, "2026-W51", 5, "test");
    await closeWeek(t, "2026-W51");
    await t.run(60_000);
    await t.flush();
    const flags = flagsOf(t);
    expect(flags.filter((f) => f.student_id === an).map((f) => f.type)).toEqual(["falling"]);
    expect(flags.filter((f) => f.student_id === minh)).toEqual([]);
    expect(flags.filter((f) => f.student_id === ha).map((f) => f.type)).toEqual(["check-own-work"]);

    const asked = textsTo(t, TEACHERS);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("Workbook 9,5/10");
    expect(asked[0]).toContain("có tự làm không");
    expect(asked[0]).toContain("chưa kết luận gì");
    expect(t.channel.sent.find((m) => m.threadId === TEACHERS)?.mentionIds).toEqual([GV]);
    expect(textsTo(t, GV)).toEqual([]);
    const control = textsTo(t, CONTROL).join("\n");
    expect(control).toContain("Workbook tuần 30/11: 9; Workbook tuần 07/12: 8; Workbook tuần 14/12: 6,5");
    expect(control).not.toContain("Trần Thu Hà");
    expect(textsTo(t, PG_HA)).toEqual([]);
  }, 120_000);
});

describe("risk-flags: the question about own work waits for a good moment (BS-8)", () => {
  /** Homework 9.2 and a test of 5 for each, raised when the week is closed now. */
  async function raise(t: TestBot, ...students: string[]): Promise<void> {
    for (const studentId of students) {
      for (const [kind, value] of [["workbook", 9.2], ["test", 5]] as const) stores(t).scores.record({ classId: CLASS, isoWeek: "2026-W51", studentId, kind, value, source: "gv" });
    }
    await closeWeek(t, "2026-W51");
  }
  /** Cô Lan writes to him in the teachers' group, and he answers there. */
  async function greet(t: TestBot): Promise<void> {
    t.ai.reply(hears(/chao em/), says("Dạ em chào cô ạ."));
    await t.say(TEACHERS, GV, "chào em", TAG);
    await t.flush();
    expect(textsTo(t, TEACHERS).at(-1)).toBe("Dạ em chào cô ạ.");
  }
  const questions = (t: TestBot) => textsTo(t, TEACHERS).filter((x) => x.includes("có tự làm không"));

  it("raised at 03:44 right after another message: asked at 07:00, the second of the class an hour later, marks with a comma", async () => {
    const { t, minh, ha } = await start();
    await until(t, 22, 3, 43);
    await greet(t);
    await until(t, 22, 3, 44);
    await raise(t, ha, minh);
    await until(t, 22, 6, 59);
    expect(questions(t)).toEqual([]);
    await until(t, 22, 7, 1);
    expect(questions(t)).toEqual([expect.stringContaining("Workbook 9,2/10")]);
    await until(t, 22, 7, 59);
    expect(questions(t)).toHaveLength(1);
    await until(t, 22, 8, 2);
    expect(questions(t)).toHaveLength(2);
  }, 240_000);

  it("something else was just sent when the hours end: an hour after that", async () => {
    const { t, ha } = await start();
    await until(t, 22, 3, 44);
    await raise(t, ha);
    await until(t, 22, 6, 59);
    await greet(t);
    await until(t, 22, 7, 58);
    expect(questions(t)).toEqual([]);
    await until(t, 22, 8, 1);
    expect(questions(t)).toHaveLength(1);
  }, 240_000);

  it("on a quiet afternoon it is asked within a minute, and not again after a restart", async () => {
    const { t, ha } = await start();
    await until(t, 21, 15, 0);
    await raise(t, ha);
    await until(t, 21, 15, 1);
    expect(questions(t)).toHaveLength(1);
    await t.restart();
    await until(t, 21, 17, 0);
    expect(questions(t)).toHaveLength(1);
  }, 240_000);

  it("a flag closed while it waits is not asked about", async () => {
    const { t, ha } = await start();
    await until(t, 22, 3, 44);
    await raise(t, ha);
    expect(flagsOf(t)).toHaveLength(1);
    t.bot.services.db.prepare("UPDATE p_linglot_flags SET state = 'closed', closed_at = ?").run(t.clock.now().toISOString());
    await until(t, 22, 9, 0);
    expect(questions(t)).toEqual([]);
  }, 240_000);
});

describe("risk-flags: who may see flags", () => {
  it("BQL asking in a family's group gets the list by direct message; nothing of it in the family's group", async () => {
    const { t } = await start();
    await report(t, "2026-11-24", ["Đỗ Đức Minh"]);
    await report(t, "2026-12-01", ["Đỗ Đức Minh"]);
    await report(t, "2026-12-15", ["Đỗ Đức Minh"]);
    t.ai.reply(hears(/theo doi lop/), calls("flags.list", { classId: CLASS }));
    await t.say(PG_HA, BQL, "@Linglot bạn nào đang theo dõi lớp B2.2?", TAG);
    await t.flush();
    expect(textsTo(t, PG_HA).join("\n")).not.toContain("Đỗ Đức Minh");
    expect(textsTo(t, BQL).join("\n")).toContain("Đỗ Đức Minh");

    await t.say(PG_HA, PARENT, "@Linglot bạn nào đang theo dõi lớp B2.2?", TAG);
    await t.flush();
    expect(textsTo(t, PG_HA).join("\n")).not.toContain("Đỗ Đức Minh");
  }, 120_000);
});

describe("risk-flags: pieces", () => {
  it("migrations are additive and use the feature's own tables", () => {
    for (const m of riskFlagsMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

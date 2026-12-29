import { afterEach, describe, expect, it } from "vitest";
import { isoWeekVn, lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { calls, createTestBot, hears, says, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, ScoreStore, SessionCalendar, StudentStore, SubmissionStore, WeekStore, type LinglotEvents } from "../../src/index.js";
import { riskFlagsMigrations } from "./migrations.js";

/**
 * Risk flags (BS-1 §12): three absences of the last four → one flag, told once to the operations group and to nobody else; what comes
 * up together, in every class, is one message; a paused week is not missing work; a fall of three weeks is a flag and a flat week is
 * not; nothing handed in is no message to the family (the Monday note is the weekly table's); the own-work question goes to the
 * teacher group only, with what was seen and no verdict, at a good moment (BS-8); shadow stores shadow flags and only drafts. Invented
 * names and ids.
 */

const FEATURE = "risk-flags";
const CLASS = "B2.2";
const OTHER = "B1.7";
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
async function start(o: { mode?: Mode; /** More features than the flags and the control room. */ extra?: string[] } = {}): Promise<World> {
  tb = await createTestBot({ pack: createLinglotPack(), start: vnDate(2026, 12, 21, 10, 0), enabled: [FEATURE, "control-room", ...(o.extra ?? [])], modes: { [FEATURE]: o.mode ?? "auto" }, heartbeatMs: 3_600_000 });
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
/** He tells the operations group two minutes after the last thing came up: three minutes on, what is there now has been told. */
async function later(t: TestBot): Promise<void> {
  await t.run(3 * 60_000);
  await t.flush();
}
/** What this feature wrote into the operations group; `draft`: what it only drafted. */
const told = (t: TestBot, state: "sent" | "draft" = "sent"): string[] =>
  (t.bot.services.db.prepare("SELECT message_json FROM outbox WHERE thread_id = ? AND feature = ? AND state = ? ORDER BY seq").all(CONTROL, FEATURE, state) as { message_json: string }[]).map((r) =>
    ((JSON.parse(r.message_json) as { text?: string }).text ?? "").trim(),
  );

/** A Workbook set for the week that starts on this Monday of December, and handed in by these students. */
function homework(t: TestBot, monday: number, handedIn: string[], classId = CLASS): void {
  const s = stores(t);
  const isoWeek = isoWeekVn(vnDate(2026, 12, monday));
  const assignmentId = s.weeks.addAssignment({ classId, isoWeek, kind: "workbook", title: "Workbook", dueAt: vnDate(2026, 12, monday + 5, 23, 59) });
  for (const studentId of handedIn) {
    s.subs.record({ studentId, classId, isoWeek, assignmentId, mediaIds: ["m1"], receivedAt: vnDate(2026, 12, monday + 3, 20, 0), sourceMsgId: `${isoWeek}:${studentId}`, classifiedBy: "rule", confidence: 0.9 });
  }
}

/** A held lesson with its report (absentees as the GV wrote them), and the event the rules run on. */
async function report(t: TestBot, date: string, absentees: string[]): Promise<void> {
  const id = `${CLASS}-${date}-2000`;
  stores(t).calendar.recordReport(id, { receivedAt: new Date(`${date}T15:30:00Z`), fields: {}, ratings: [], absentees, unparsed: [] });
  await bus(t).emit("report.received", { sessionId: id, classId: CLASS, by: GV, at: new Date(`${date}T15:30:00Z`) });
  await t.flush();
}

const closeWeek = async (t: TestBot, isoWeek: string, classId = CLASS): Promise<void> => {
  await bus(t).emit("week.closed", { classId, isoWeek, at: t.clock.now() });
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
    await later(t);
    expect(told(t)).toEqual([expect.stringContaining("Lớp B2.2, bạn Đỗ Đức Minh vắng nhiều buổi gần đây (vắng 3/4 buổi gần nhất; ")]);
    expect(told(t)[0]).not.toMatch(/kém|lười/u);
    expect([...textsTo(t, GV), ...textsTo(t, TEACHERS)]).toEqual([]);

    // The same report again changes nothing.
    await bus(t).emit("report.received", { sessionId: `${CLASS}-2026-12-15-2000`, classId: CLASS, by: GV, at: t.clock.now() });
    await later(t);
    expect(told(t)).toHaveLength(1);
    expect(flagsOf(t)).toHaveLength(1);

    t.ai.reply(hears(/da nhac minh/), calls("flag.reminded", { student: "Minh" }));
    await dm(t, GV, "đã nhắc Minh rồi");
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("đã nhắc Đỗ Đức Minh");
    expect(flagsOf(t)[0]?.state).toBe("reminded");
  }, 120_000);

  it("(shadow) the flag is stored as shadow and its message is a draft; nothing reaches the GV or the control group, also once he works for real", async () => {
    const { t, minh } = await start({ mode: "shadow" });
    await report(t, "2026-11-24", ["Đỗ Đức Minh"]);
    await report(t, "2026-12-01", ["Đỗ Đức Minh"]);
    await report(t, "2026-12-15", ["Đỗ Đức Minh"]);
    expect(flagsOf(t)).toEqual([{ student_id: minh, type: "absent", state: "open", shadow: 1 }]);
    await later(t);
    expect(told(t, "draft")).toEqual([expect.stringContaining("Đỗ Đức Minh")]);
    t.bot.services.modes.set(FEATURE, "auto", { kind: "admin-page" }, "test");
    await later(t);
    expect(textsTo(t, GV)).toEqual([]);
    expect(textsTo(t, CONTROL).filter((x) => x.includes("Đỗ Đức Minh"))).toEqual([]);
  }, 120_000);
});

describe("risk-flags: the weeks (Điều 7.1, 11.5)", () => {
  /** Workbook in the weeks of 07/12 and 14/12: An hands in both, Minh nothing, Hà nothing (paused in the first week). */
  async function twoWeeks(): Promise<World> {
    const w = await start();
    homework(w.t, 7, [w.an]);
    homework(w.t, 14, [w.an]);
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
    expect(told(t)).toEqual([
      "Em báo mấy bạn cần để ý ạ.\nTuần 14/12 không nộp bài nào:\n- B2.2: Đỗ Đức Minh, Trần Thu Hà\nViệc khác:\n- B2.2, Đỗ Đức Minh: thiếu bài nhiều tuần (tuần 07/12 thiếu Workbook; tuần 14/12 thiếu Workbook)",
    ]);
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
    await later(t);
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

describe("risk-flags: what came up together is one message", () => {
  /** B1.7 beside B2.2, its list not in the order of the alphabet; in the week of 14/12 only An of B2.2 handed in the Workbook. */
  async function twoClasses(): Promise<World> {
    const w = await start();
    stores(w.t).classes.upsert(OTHER, { startDate: "2026-11-03" }, "test");
    new StudentStore(w.t.bot.services.db, { now: () => vnDate(2026, 11, 1, 8, 0) }).addMany(OTHER, [{ name: "Trần Thu Hà", row: 1 }, { name: "Lê An", row: 2 }]);
    homework(w.t, 14, [w.an]);
    homework(w.t, 14, [], OTHER);
    return w;
  }
  const nothingIn = (week: string, ...classes: string[]): string => ["Em báo mấy bạn cần để ý ạ.", `Tuần ${week} không nộp bài nào:`, ...classes.map((x) => `- ${x}`)].join("\n");

  it("weeks that close one after the other: the classes by code, the children as on the list; a restart neither loses it nor brings it again", async () => {
    const { t } = await twoClasses();
    await closeWeek(t, "2026-W51");
    await t.run(60_000);
    await closeWeek(t, "2026-W51", OTHER);
    // The first marks are two minutes old now, the last ones only one: he waits.
    await t.run(60_000);
    await t.flush();
    expect(told(t)).toEqual([]);
    await t.restart();
    await later(t);
    const message = nothingIn("14/12", "B1.7: Trần Thu Hà, Lê An", "B2.2: Đỗ Đức Minh, Trần Thu Hà");
    expect(told(t)).toEqual([message]);
    await t.restart();
    await later(t);
    expect(told(t)).toEqual([message]);
  }, 120_000);

  it("a mark a person closes within the two minutes is not told; one child alone is told in a sentence, and once more after a second empty week", async () => {
    const { t, minh, an } = await start();
    homework(t, 7, [an]);
    homework(t, 14, [an, minh]);
    await closeWeek(t, "2026-W50");
    expect(flagsOf(t).filter((f) => f.student_id === minh)).toHaveLength(1);
    t.bot.services.db.prepare("UPDATE p_linglot_flags SET state = 'closed', closed_at = ? WHERE student_id = ?").run(t.clock.now().toISOString(), minh);
    await later(t);
    const first = "Lớp B2.2, bạn Trần Thu Hà thiếu bài nhiều tuần (tuần 07/12 thiếu Workbook; tuần 14/12 thiếu Workbook) và tuần 07/12 không nộp bài nào (1 bài được giao). Em báo để mọi người để ý bạn ạ.";
    expect(told(t)).toEqual([first]);
    await closeWeek(t, "2026-W51");
    await later(t);
    expect(told(t)).toEqual([first, "Lớp B2.2, bạn Trần Thu Hà tuần 14/12 vẫn không nộp bài nào, tuần trước đó cũng vậy. Mọi người xem có cần gọi cho gia đình không ạ."]);
  }, 120_000);

  it("after a second empty week they are told once more, together and without the missing work this says already; a mark that closes by itself is told to nobody", async () => {
    const { t, an } = await start();
    homework(t, 7, []);
    await closeWeek(t, "2026-W50");
    await later(t);
    const first = nothingIn("07/12", "B2.2: Đỗ Đức Minh, Lê An, Trần Thu Hà");
    expect(told(t)).toEqual([first]);
    homework(t, 14, [an]);
    await closeWeek(t, "2026-W51");
    await later(t);
    await later(t);
    expect(told(t)).toEqual([first, "Em báo mấy bạn cần để ý ạ.\nHai tuần liền không nộp, mọi người xem có cần gọi cho gia đình không ạ:\n- B2.2: Đỗ Đức Minh, Trần Thu Hà"]);
    expect(flagsOf(t).filter((f) => f.type === "missing-work")).toHaveLength(2);
    expect(flagsOf(t).filter((f) => f.student_id === an)).toEqual([{ student_id: an, type: "no-homework", state: "closed", shadow: 0 }]);
  }, 120_000);

  it("a class he has not started with: a draft of its own, and nothing of it is told once he starts there", async () => {
    const { t } = await twoClasses();
    t.bot.services.settings.setOverride("outbox", "classes", [OTHER], "test", "test");
    await closeWeek(t, "2026-W51");
    await closeWeek(t, "2026-W51", OTHER);
    await later(t);
    const message = nothingIn("14/12", "B1.7: Trần Thu Hà, Lê An");
    expect(told(t)).toEqual([message]);
    expect(told(t, "draft")).toEqual([nothingIn("14/12", "B2.2: Đỗ Đức Minh, Trần Thu Hà")]);
    t.bot.services.settings.clearOverride("outbox", "classes");
    await later(t);
    expect(told(t)).toEqual([message]);
  }, 120_000);

  it("the update that brings the table tells nothing of the marks that were there before", async () => {
    const { t, an } = await start();
    homework(t, 7, [an]);
    homework(t, 14, [an]);
    await closeWeek(t, "2026-W50");
    await closeWeek(t, "2026-W51");
    // As the version before left them: two children with two marks each, one of them told a second time.
    t.bot.services.db.exec("DROP TABLE f_risk_flags_told; DELETE FROM _migrations WHERE owner = 'risk-flags' AND id = '002_told'");
    await t.restart();
    await later(t);
    expect(told(t)).toEqual([]);
    expect(t.bot.services.db.prepare("SELECT what, COUNT(*) AS n FROM f_risk_flags_told GROUP BY what ORDER BY what").all()).toEqual([{ what: "again", n: 2 }, { what: "new", n: 4 }]);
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

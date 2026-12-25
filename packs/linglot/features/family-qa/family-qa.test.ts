import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { NoteStore } from "../../src/domain/notes.js";
import { ClassStore, createLinglotPack, ScoreStore, SessionCalendar, StudentStore, SubmissionStore, WeekStore, type LinglotEvents } from "../../src/index.js";
import { familyQaMigrations } from "./migrations.js";

/**
 * Answers to families (scenarios §1, §2, §7, §11.5–11.6): the child comes from the confirmed family group, never from
 * the words; one child's facts never reach the class group or another family; replies are composed from facts and fall
 * back to the template when the writer invents.
 */

const FEATURE = "family-qa";
const CLASS = "B2.2";
const GV = "gv-co-lan";
const PARENT_HIEN = "ph-me-hien";
const PARENT_AN = "ph-bo-an";
const PG_HIEN = "g-pg-b2-2-hien";
const PG_AN = "g-pg-b2-2-an";
const MG = "g-mg-b2-2";
const WEEK = "2026-W52";
const SELF = "fake-account";
const TAG = { mentions: [SELF] };

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type World = { t: TestBot; hien: string; an: string; k12: string; workbook: string };

/** Tuesday 22/12/2026 10:00. B2.2 with two students, both families' groups confirmed; K12 due Thursday, Workbook Friday; Hiền handed in the Workbook. */
async function start(mode: Mode = "auto"): Promise<World> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: vnDate(2026, 12, 22, 10, 0),
    modes: { [FEATURE]: mode },
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  const [hien, an] = new StudentStore(db, t.clock).addMany(CLASS, [{ name: "Phạm Minh Hiền", row: 1 }, { name: "Lê An", row: 2 }]).map((s) => s.id) as [string, string];
  const at = t.clock.now();
  const person = { source: "person" as const, detail: "test", at };
  const group = (id: string, kind: "private" | "main", subjectId?: string): void => {
    d.upsertGroup({ zaloId: id, name: id, memberCount: 4 });
    d.classifyGroup(id, { kind, classId: CLASS, ...(subjectId ? { subjectId } : {}), confidence: 1, evidence: person });
  };
  group(PG_HIEN, "private", hien);
  group(PG_AN, "private", an);
  group(MG, "main");
  d.setMemberRole(PG_HIEN, PARENT_HIEN, { role: "ph", confidence: 1, evidence: person });
  d.setMemberRole(MG, PARENT_HIEN, { role: "ph", confidence: 1, evidence: person });
  d.setMemberRole(PG_AN, PARENT_AN, { role: "ph", confidence: 1, evidence: person });
  const w = new WeekStore({ db, clock: t.clock, emit: () => {} });
  const k12 = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "k12", title: "K12 buổi 12", dueAt: vnDate(2026, 12, 24, 23, 59) });
  const workbook = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: "Workbook buổi 12", dueAt: vnDate(2026, 12, 25, 23, 59) });
  new SubmissionStore({ db, clock: t.clock, emit: () => {} }).record({
    studentId: hien, classId: CLASS, isoWeek: WEEK, assignmentId: workbook, mediaIds: ["p1"], receivedAt: t.clock.now(), sourceMsgId: "m-wb", classifiedBy: "rule", confidence: 0.9,
  });
  t.familiesOn();
  return { t, hien, an, k12, workbook };
}

const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const ask = (t: TestBot, action: string, zaloId: string, threadId: string, args: Record<string, unknown> = {}) =>
  t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId, threadId }, reason: "test" });

/** What stood open before him when he read the family's message. */
const opened = (t: TestBot): string[] => t.ai.calls.map((c) => c.input.text ?? "").filter((x) => x.includes("HỒ SƠ ĐANG MỞ"));

describe("child.open: the record of the family's own child, open before he answers", () => {
  it("gives each family its own child's homework, whoever is named, and nothing of the others", async () => {
    const { t } = await start();
    t.ai.reply(hears(/thieu bai/), { reply: "Dạ con còn thiếu K12, hạn thứ 5 (24/12) ạ." });
    await t.say(PG_HIEN, PARENT_HIEN, "@Linglot con em tuần này còn thiếu bài gì không ạ", TAG);
    await t.flush();
    expect(textsTo(t, PG_HIEN)).toEqual(["Dạ con còn thiếu K12, hạn thứ 5 (24/12) ạ."]);
    expect(t.ai.calls).toHaveLength(1);
    expect(opened(t)[0]).toMatch(/Hiền/u);
    expect(opened(t)[0]).toMatch(/Workbook: đã nộp lúc/u);
    expect(opened(t)[0]).toMatch(/K12 \(TAK12\): chưa thấy nộp, hạn 23:59 thứ 5 24\/12/u);
    expect(opened(t)[0]).not.toContain("Lê An");
  });

  it("leaves out a sentence with a date nobody showed him, and says the rest", async () => {
    const { t } = await start();
    t.ai.reply(hears(/thieu bai/), { reply: "Dạ con còn thiếu K12 ạ. Hạn là 26/12 nhé ạ." });
    await t.say(PG_HIEN, PARENT_HIEN, "@Linglot con em tuần này còn thiếu bài gì không ạ", TAG);
    await t.flush();
    expect(textsTo(t, PG_HIEN)).toEqual(["Dạ con còn thiếu K12 ạ."]);
  });

  it("opens nothing in the class group", async () => {
    const { t } = await start();
    expect((await ask(t, "child.open", PARENT_HIEN, MG)).result?.data).toBeUndefined();
  });

  it("tells only marks of weeks whose table was posted", async () => {
    const { t, hien } = await start();
    new ScoreStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).record({ classId: CLASS, isoWeek: "2026-W51", studentId: hien, kind: "k12", correct: 15, assigned: 20, source: "gv" });
    const record = async (): Promise<string> => JSON.stringify((await ask(t, "child.open", PARENT_HIEN, PG_HIEN)).result?.data);
    expect(await record()).not.toContain("15/20");
    const bus = t.bot.services.events as unknown as { emit(name: "stats.posted", e: LinglotEvents["stats.posted"]): Promise<void> };
    await bus.emit("stats.posted", { classId: CLASS, isoWeek: "2026-W51", by: GV, at: t.clock.now() });
    await t.flush();
    expect(await record()).toContain("15/20");
  });

  it("gives the week's plan only once it was posted", async () => {
    const { t } = await start();
    const weeks = new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    const record = async (): Promise<string> => JSON.stringify((await ask(t, "child.open", PARENT_HIEN, PG_HIEN)).result?.data);
    weeks.upsert(CLASS, WEEK, { planText: "Thứ 2: Unit 5." }, "test");
    expect(await record()).not.toContain("Unit 5");
    weeks.upsert(CLASS, WEEK, { planPostedAt: t.clock.now().toISOString(), status: "posted" }, "test");
    expect(await record()).toContain("Unit 5");
  });

  it("knows the lessons, the room link of today and a class whose list is not in yet", async () => {
    const { t } = await start();
    const db = t.bot.services.db;
    const classes = new ClassStore({ db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
    classes.setSlots(CLASS, [{ weekday: 3, start: "19:00", durationMin: 90 }, { weekday: 4, start: "20:00", durationMin: 90 }], "2026-12-21", "test");
    // Which day tomorrow is, and what it holds, is never left to him to count.
    const lessons = async (): Promise<unknown> => ((await ask(t, "child.open", PARENT_AN, PG_AN)).result?.data as { class: unknown }).class;
    expect(await lessons()).toMatchObject({ today: "thứ 3 22/12: không có buổi học", tomorrow: "thứ 4 23/12: học 19:00", nextLesson: "thứ 4 23/12 19:00 (theo lịch thường)" });
    const calendar = new SessionCalendar({ db, clock: t.clock, classes, emit: () => {} });
    calendar.generate(CLASS, "2026-12-21", 3); // dated up to Wednesday only
    expect(await lessons()).toMatchObject({ nextLesson: "thứ 4 23/12 19:00" });
    calendar.cancel(calendar.list(CLASS, t.clock.now(), vnDate(2026, 12, 23, 23, 0))[0]!.id, "cô ốm", "test");
    expect(await lessons()).toMatchObject({ tomorrow: "thứ 4 23/12: không có buổi học", nextLesson: "thứ 5 24/12 20:00 (theo lịch thường)" });
    calendar.generate(CLASS, "2026-12-21", 30);
    expect(await lessons()).toMatchObject({ nextLesson: "thứ 5 24/12 20:00" });
    expect(JSON.stringify(await lessons())).toContain("thứ 5 24/12 20:00-21:30");
    const d = t.bot.services.directory;
    const person = { source: "person" as const, detail: "test", at: t.clock.now() };
    d.upsertGroup({ zaloId: "g-moi", name: "C2.9 Khoa", memberCount: 3 });
    d.classifyGroup("g-moi", { kind: "private", classId: "C2.9", confidence: 1, evidence: person });
    d.setMemberRole("g-moi", "ph-khoa", { role: "ph", confidence: 1, evidence: person });
    expect(JSON.stringify((await ask(t, "child.open", "ph-khoa", "g-moi")).result?.data)).toContain("chưa biết hôm nào học");
  });

  it("holds the centre's notes for families of that level, never a fee note", async () => {
    const { t } = await start();
    const notes = new NoteStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    notes.add({ text: "Khối B1 nghỉ Tết từ 1/2 đến 8/2", scope: { level: "B1" }, audience: "family", by: "bql-co-ha" });
    notes.add({ text: "Khối B2 nghỉ Tết từ 25/1 đến 5/2", scope: { level: "B2" }, audience: "family", by: "bql-co-ha" });
    notes.add({ text: "Học phí kỳ sau đóng trước 10/1", scope: {}, audience: "family", by: "bql-co-ha" });
    expect((await ask(t, "child.open", PARENT_HIEN, PG_HIEN)).result?.data).toMatchObject({ centreSays: ["Khối B2 nghỉ Tết từ 25/1 đến 5/2"] });
  });
});

describe("the how-to", () => {
  it("knows how work is handed in without asking anyone: the management's text, else a photo in this group", async () => {
    const { t } = await start();
    const how = async (): Promise<unknown> => ((await ask(t, "child.open", PARENT_HIEN, PG_HIEN, {})).result?.data as { howToHandIn?: string } | undefined)?.howToHandIn;
    expect(await how()).toContain("gửi thẳng vào nhóm này");
    expect((await ask(t, "howto", PARENT_HIEN, PG_HIEN, { about: "hand-in" })).messageVi).toContain("gửi thẳng vào nhóm này");
    t.bot.services.settings.setOverride(FEATURE, "howto.B2", "Chụp từng trang, gửi vào nhóm riêng.", "test", "test");
    expect(await how()).toBe("Chụp từng trang, gửi vào nhóm riêng.");
  });

  it("howto passes the management's text on word for word, and with nothing set asks a person once", async () => {
    const { t } = await start();
    const alerts: string[] = [];
    t.bot.services.events.on("alert.raised", (a) => void alerts.push(a.key));
    const none = await ask(t, "howto", PARENT_HIEN, PG_HIEN, { about: "files" });
    expect(none.messageVi).toBe("Dạ {{me}} đã nhờ cô phụ trách gửi tài liệu cho {{you}} ạ.");
    await t.flush();
    expect(alerts).toEqual(["family-qa:howto-missing:B2"]);
    t.bot.services.settings.setOverride(FEATURE, "howto.B2", "Chụp từng trang, gửi vào nhóm riêng. File sách: https://example.test/b2", "test", "test");
    const set = await ask(t, "howto", PARENT_HIEN, PG_HIEN, { about: "files" });
    expect(set.messageVi).toBe("Chụp từng trang, gửi vào nhóm riêng. File sách: https://example.test/b2");
    expect(t.ai.calls).toEqual([]);
  });
});

describe("family-qa migrations", () => {
  it("are additive and stay in the feature's own tables", () => {
    for (const m of familyQaMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

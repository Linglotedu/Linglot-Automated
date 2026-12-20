import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type AiInput, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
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
    settings: { "pipeline.familyReplies": true },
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
  return { t, hien, an, k12, workbook };
}

const folded = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase();
const isCompose = (input: AiInput): boolean => (input.text ?? "").startsWith("FACTS:");
const says = (re: RegExp) => (input: AiInput): boolean => !isCompose(input) && re.test(folded(input.text ?? ""));
const pick = (id: string, args: Record<string, unknown> = {}) => ({ kind: "action", addressed: true, action: id, args, confidence: 0.95, reason: "test" });
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const ask = (t: TestBot, action: string, zaloId: string, threadId: string, args: Record<string, unknown> = {}) =>
  t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId, threadId }, reason: "test" });

const HIEN_STATUS = "Dạ tuần 21/12–27/12, Hiền đã nộp Workbook; còn thiếu K12 (hạn thứ 5, 24/12) ạ.";
const AN_STATUS = "Dạ tuần 21/12–27/12, An còn thiếu K12 (hạn thứ 5, 24/12), Workbook (hạn thứ 6, 25/12) ạ.";

describe("homework.status: the child comes from the family's group", () => {
  it("answers each family about its own child, whatever names or class the model put in the arguments", async () => {
    const { t } = await start();
    // The writer invents a date: the template rendered from the same facts is sent instead.
    t.ai.reply(isCompose, { vi: "Dạ cháu còn thiếu K12, hạn 26/12 ạ.", en: "K12 is still missing, due 26/12." });
    t.ai.reply(says(/thieu bai/), pick("homework.status", { classId: "B1.7", student: "An" }));
    await t.say(PG_HIEN, PARENT_HIEN, "@Linglot con em tuần này còn thiếu bài gì không ạ", TAG);
    await t.say(PG_AN, PARENT_AN, "@Linglot con em tuần này còn thiếu bài gì không ạ", TAG);
    await t.flush();
    expect(textsTo(t, PG_HIEN)).toEqual([HIEN_STATUS]);
    expect(textsTo(t, PG_AN)).toEqual([AN_STATUS]);
    expect(textsTo(t, PG_HIEN).join(" ")).not.toContain("An ");
    expect(t.ai.calls.filter((c) => c.tier === "writer")).toHaveLength(2);
  });

  it("sends the writer's reply when every fact in it is in the facts", async () => {
    const { t } = await start();
    const reply = { vi: "Dạ Hiền nộp Workbook rồi ạ, còn K12 hạn thứ 5 (24/12) thôi ạ.", en: "Hiền has handed in the Workbook; only K12 is left, due Thursday 24/12." };
    t.ai.reply(isCompose, reply);
    t.ai.reply(says(/thieu bai/), pick("homework.status"));
    await t.say(PG_HIEN, PARENT_HIEN, "@Linglot con em tuần này còn thiếu bài gì không ạ", TAG);
    await t.flush();
    expect(textsTo(t, PG_HIEN)).toEqual([reply.vi]);
  });

  it("answers a question about one child asked in the class group in that child's own group", async () => {
    const { t } = await start();
    t.ai.reply(isCompose, { vi: "Dạ Hiền còn thiếu K12 ạ.", en: "Hiền still has to hand in K12." });
    t.ai.reply(says(/thieu bai/), pick("homework.status"));
    await t.say(MG, PARENT_HIEN, "@Linglot con em còn thiếu bài gì không ạ", TAG);
    await t.flush();
    expect(textsTo(t, MG)).toEqual(["Dạ em trả lời anh/chị trong nhóm riêng của gia đình ạ."]);
    expect(textsTo(t, PG_HIEN)).toEqual(["Dạ Hiền còn thiếu K12 ạ."]);
    expect(textsTo(t, PG_AN)).toEqual([]);
  });

  it("in trial mode drafts both the class-group line and the family's answer", async () => {
    const { t } = await start("shadow");
    t.ai.reply(isCompose, { vi: "Dạ Hiền còn thiếu K12 ạ.", en: "Hiền still has to hand in K12." });
    t.ai.reply(says(/thieu bai/), pick("homework.status"));
    await t.say(MG, PARENT_HIEN, "@Linglot con em còn thiếu bài gì không ạ", TAG);
    await t.flush();
    expect(t.channel.sent).toEqual([]);
    expect(t.bot.services.drafts.list({ feature: FEATURE }).map((x) => x.threadId).sort()).toEqual([MG, PG_HIEN].sort());
  });

  it("tells a member of the class group with no confirmed family group only that it is answered privately", async () => {
    const { t } = await start();
    const out = await ask(t, "homework.status", "ph-unknown", MG);
    expect(out.messageVi).toBe("Dạ thông tin của từng bạn {{me}} chỉ gửi riêng trong nhóm riêng của gia đình ạ.");
    expect(t.bot.services.drafts.list({ feature: FEATURE })).toEqual([]);
  });

  it("gives staff the same facts by class and name, with the full name", async () => {
    const { t } = await start();
    const out = await ask(t, "homework.status.staff", GV, GV, { classId: CLASS, student: "Lê An" });
    expect(out.messageVi).toBe("Dạ tuần 21/12–27/12, Lê An còn thiếu K12 (hạn thứ 5, 24/12), Workbook (hạn thứ 6, 25/12) ạ.");
  });
});

describe("the other family reads", () => {
  it("scores.mine tells only scores of weeks whose stats were posted", async () => {
    const { t, hien } = await start();
    const db = t.bot.services.db;
    new ScoreStore({ db, clock: t.clock, emit: () => {} }).record({ classId: CLASS, isoWeek: "2026-W51", studentId: hien, kind: "k12", correct: 15, assigned: 20, source: "gv" });
    const before = await ask(t, "scores.mine", PARENT_HIEN, PG_HIEN);
    expect(before.messageVi).toBe("Dạ thống kê điểm của lớp B2.2 chưa được gửi lên nhóm lớp ạ; khi cô duyệt xong, thống kê sẽ có trên nhóm lớp.");
    // The pack's events ride on the platform's bus, typed there with the core's events only.
    const bus = t.bot.services.events as unknown as { emit(name: "stats.posted", e: LinglotEvents["stats.posted"]): Promise<void> };
    await bus.emit("stats.posted", { classId: CLASS, isoWeek: "2026-W51", by: GV, at: t.clock.now() });
    await t.flush();
    // The writer is not set up in this test: the template is the reply.
    const after = await ask(t, "scores.mine", PARENT_HIEN, PG_HIEN);
    expect(after.messageVi).toBe("Dạ điểm của Hiền: tuần 14/12–20/12: K12 Hoàn thành (15/20) ạ.");
  });

  it("week.plan gives the plan only once it was posted", async () => {
    const { t } = await start();
    const notYet = await ask(t, "week.plan", PARENT_HIEN, MG);
    expect(notYet.messageVi).toBe("Dạ kế hoạch tuần 21/12–27/12 của lớp B2.2 cô sẽ gửi lên nhóm lớp sớm ạ.");
    new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).upsert(CLASS, WEEK, { planText: "Thứ 2: Unit 5.", planPostedAt: t.clock.now().toISOString(), status: "posted" }, "test");
    const posted = await ask(t, "week.plan", PARENT_HIEN, PG_HIEN);
    expect(posted.messageVi).toBe("Dạ kế hoạch tuần 21/12–27/12 của lớp B2.2 ạ:\nThứ 2: Unit 5.");
  });

  it("howto passes the management's text on word for word, and with nothing set asks a person once", async () => {
    const { t } = await start();
    const alerts: string[] = [];
    t.bot.services.events.on("alert.raised", (a) => void alerts.push(a.key));
    const none = await ask(t, "howto", PARENT_HIEN, PG_HIEN);
    expect(none.messageVi).toBe("Dạ {{me}} đã nhờ cô phụ trách gửi hướng dẫn cho {{you}} ạ.");
    await t.flush();
    expect(alerts).toEqual(["family-qa:howto-missing:B2"]);
    t.bot.services.settings.setOverride(FEATURE, "howto.B2", "Chụp từng trang, gửi vào nhóm riêng. File sách: https://example.test/b2", "test", "test");
    const set = await ask(t, "howto", PARENT_HIEN, PG_HIEN);
    expect(set.messageVi).toBe("Chụp từng trang, gửi vào nhóm riêng. File sách: https://example.test/b2");
    expect(t.ai.calls).toEqual([]);
  });

  it("schedule.next lists the coming lessons of the family's class, from the class group too", async () => {
    const { t } = await start();
    const db = t.bot.services.db;
    const classes = new ClassStore({ db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
    classes.setSlots(CLASS, [{ weekday: 4, start: "20:00", durationMin: 90 }], "2026-12-21", "test");
    new SessionCalendar({ db, clock: t.clock, classes, emit: () => {} }).generate(CLASS, "2026-12-21", 30);
    for (const [who, where] of [[PARENT_HIEN, MG], [PARENT_AN, PG_AN]] as const) {
      const out = await ask(t, "schedule.next", who, where);
      expect(out.messageVi).toBe("Dạ lớp B2.2 học thứ 5, 24/12 lúc 20:00 ạ.");
    }
  });
});

describe("answers from the management's notes (Phase 4)", () => {
  it("answers a class question from a note of the class's level only, never another level's or a fee note, and drops a reply that adds a date", async () => {
    const { t } = await start();
    const notes = new NoteStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
    notes.add({ text: "Khối B1 nghỉ Tết từ 1/2 đến 8/2", scope: { level: "B1" }, audience: "family", by: "bql-co-ha" });
    notes.add({ text: "Khối B2 nghỉ Tết từ 25/1 đến 5/2", scope: { level: "B2" }, audience: "family", by: "bql-co-ha" });
    notes.add({ text: "Học phí kỳ sau đóng trước 10/1", scope: {}, audience: "family", by: "bql-co-ha" });
    t.ai.reply((i) => (i.text ?? "").startsWith("NOTES:"), { choice: "1", confidence: 0.95 });
    // The writer adds an end date the note does not hold: the template quoting the note is sent instead.
    t.ai.reply(isCompose, { vi: "Dạ khối B2 nghỉ Tết từ 25/1 đến 6/2 ạ.", en: "B2 classes are off for Tết from 25/1 to 6/2." });
    const out = await ask(t, "schedule.next", PARENT_HIEN, PG_HIEN, { question: "Tết các con nghỉ đến bao giờ ạ?" });
    expect(out.messageVi).toBe("Dạ {{me}} gửi {{you}} thông tin của trung tâm: “Khối B2 nghỉ Tết từ 25/1 đến 5/2” ạ.");
    const offered = t.ai.calls.find((c) => (c.input.text ?? "").startsWith("NOTES:"))?.input.text ?? "";
    expect(offered).toContain("1. Khối B2 nghỉ Tết");
    expect(offered).not.toContain("Khối B1");
    expect(offered).not.toContain("Học phí");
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

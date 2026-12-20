import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { workingMinutesBetween } from "../../src/conversation/handoff.js";
import { ClassStore, createLinglotPack, DigestReads, Families, StudentStore, type LinglotEvents } from "../../src/index.js";
import { needsAnswer } from "./engine.js";
import { handoffMigrations } from "./migrations.js";

/**
 * Handing family messages to people (scenarios §1, §7, §8.A, §8.E; feature architecture §4.6–§4.7): the person's words
 * reach the family unchanged, a question someone answered in time is left alone, an unanswered one reaches the management
 * once, and nothing Vinh starts reaches a family in quiet hours.
 */

const FEATURE = "handoff";
const CLASS = "B2.2";
const GV = "gv-co-lan";
const BQL = "bql-co-ha";
const PARENT = "ph-me-hien";
const PG = "g-pg-b2-2-hien";
const MG = "g-mg-b2-2";
const HOUR = 3_600_000;
const MIN = 60_000;

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type World = { t: TestBot; hien: string };

/** Tuesday 22/12/2026 (default 10:00). B2.2 with its GV, one BQL, Hiền's confirmed private group and the class group. */
async function start(o: { mode?: Mode; at?: Date; settings?: Record<string, unknown>; modes?: Record<string, Mode> } = {}): Promise<World> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: o.at ?? vnDate(2026, 12, 22, 10, 0),
    modes: { ...o.modes, [FEATURE]: o.mode ?? "auto" },
    // The hours these scenarios were written for: quiet 21:30–07:00, staff working 08:00–21:30.
    settings: { "pipeline.familyReplies": true, "outbox.quietStart": "21:30", "outbox.quietEnd": "07:00", "staff.defaultHours": { from: "08:00", to: "21:30" }, ...o.settings },
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  d.grantRole(BQL, "bql");
  const [hien] = new StudentStore(db, t.clock).addMany(CLASS, [{ name: "Phạm Minh Hiền", row: 1 }]).map((s) => s.id) as [string];
  const person = { source: "person" as const, detail: "test", at: t.clock.now() };
  d.upsertGroup({ zaloId: PG, name: PG, memberCount: 4 });
  d.classifyGroup(PG, { kind: "private", classId: CLASS, subjectId: hien, confidence: 1, evidence: person });
  d.upsertGroup({ zaloId: MG, name: MG, memberCount: 30 });
  d.classifyGroup(MG, { kind: "main", classId: CLASS, confidence: 1, evidence: person });
  d.setMemberRole(PG, PARENT, { role: "ph", confidence: 1, evidence: person });
  d.setMemberRole(MG, PARENT, { role: "ph", confidence: 1, evidence: person });
  return { t, hien };
}

const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const run = (t: TestBot, action: string, zaloId: string, threadId: string, args: Record<string, unknown>) =>
  t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId, threadId }, reason: "test" });
const dm = (t: TestBot, from: string, text: string) => t.say(from, from, text, { threadKind: "user" });
const QUESTION = "Thứ 6 này cô có dạy bù buổi nghỉ không ạ?";

describe("a routed question and its answer (scenarios §8.E)", () => {
  it("asks the GV with a code and relays the GV's words to the family exactly", async () => {
    const { t } = await start();
    const out = await run(t, "family.notice", PARENT, PG, { kind: "question", text: QUESTION });
    expect(out.messageVi).toBe("Dạ {{me}} đã hỏi thầy cô phụ trách, có câu trả lời {{me}} báo lại {{you}} ngay ạ.");
    await t.flush();
    const ask = textsTo(t, GV).join("\n");
    expect(ask).toContain("#H1");
    expect(ask).toContain(`“${QUESTION}”`);
    expect(ask).toContain("nhóm riêng của Phạm Minh Hiền (lớp B2.2)");

    const words = "Có nhé, thứ 6 lớp học bù lúc 20h, các con nhớ chuẩn bị Unit 5!";
    await dm(t, GV, `#H1 ${words}`);
    await t.flush();
    const relayed = textsTo(t, PG);
    expect(relayed).toHaveLength(1);
    expect(relayed[0]).toContain(`“${words}”`);
    expect(relayed[0]).toMatch(/^Dạ thầy cô lớp B2\.2 nhắn /u);
    expect(textsTo(t, GV).at(-1)).toContain("đã gửi lời");

    // Answered once: a second answer is not relayed.
    await dm(t, GV, "#H1 À quên, 20h30 nhé");
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(1);
    expect(textsTo(t, GV).at(-1)).toContain("đã được trả lời");
  });

  it("offers only the person who answered, once, to keep the answer for the class; their 'ok' stores a family note for 90 days", async () => {
    const { t } = await start({ modes: { "knowledge-notes": "auto" } });
    await run(t, "family.notice", PARENT, PG, { kind: "question", text: QUESTION });
    await t.flush();
    const words = "Có nhé, thứ 6 lớp học bù lúc 20h";
    await dm(t, GV, `#H1 ${words}`);
    await t.flush();
    const offers = (who: string): string[] => textsTo(t, who).filter((x) => x.includes("lưu câu này"));
    expect(offers(GV)).toHaveLength(1);
    expect(offers(GV)[0]).toContain(`“${QUESTION}” → “${words}”`);
    expect(offers(BQL)).toEqual([]);
    expect(textsTo(t, PG).join("\n")).not.toContain("lưu câu này");
    await dm(t, GV, "ok");
    await t.flush();
    const notes = t.bot.services.db.prepare("SELECT text, class_id, audience, expires_at FROM p_linglot_notes").all();
    expect(notes).toEqual([{ text: `${QUESTION} → ${words}`, class_id: CLASS, audience: "family", expires_at: vnDate(2027, 3, 23, 0, 0).toISOString() }]);
    // A second answer to the same code is not relayed, and nothing is offered again.
    await dm(t, GV, "#H1 À quên, 20h30 nhé");
    await t.flush();
    expect(offers(GV)).toHaveLength(1);
  });

  it("refuses an answer from a GV who no longer teaches the class, and asks the new GV instead", async () => {
    const { t } = await start();
    await run(t, "family.notice", PARENT, PG, { kind: "question", text: QUESTION });
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("#H1");
    // The GV leaves the class: the class record and the role go, and the class's open case goes to the new GV.
    const s = t.bot.services;
    const classes = new ClassStore({ db: s.db, clock: t.clock, directory: s.directory, emit: () => {} });
    classes.upsert(CLASS, { gvId: "gv-new" }, "test");
    s.directory.grantRole(GV, "gv", { classId: "B1.7" }); // still a GV, of another class
    // Checked again at the answer, before any re-routing: the former GV's answer is refused.
    await dm(t, GV, "#H1 Không có đâu");
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
    expect(textsTo(t, GV).at(-1)).toContain("gửi cho người khác");
    const bus = s.events as unknown as { emit(name: "class.changed", e: LinglotEvents["class.changed"]): Promise<void> };
    await bus.emit("class.changed", { classId: CLASS, fields: ["gvId"], by: "test" });
    await t.flush();
    expect(textsTo(t, "gv-new").join("\n")).toContain("#H1");
    await dm(t, "gv-new", "#H1 Có nhé, thứ 6 lúc 20h");
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(1);
  });

  it("refuses an answer from someone who was not asked", async () => {
    const { t } = await start();
    t.bot.services.directory.grantRole("gv-other", "gv", { classId: "B1.7" });
    await run(t, "family.notice", PARENT, PG, { kind: "question", text: QUESTION });
    await dm(t, "gv-other", "#H1 Không có đâu");
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
    expect(textsTo(t, "gv-other").at(-1)).toContain("gửi cho người khác");
  });

  it("holds a relay written after 21:30 until 07:00", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 22, 21, 0) });
    await run(t, "family.notice", PARENT, PG, { kind: "question", text: QUESTION });
    await t.flush();
    await t.run(45 * MIN);
    await dm(t, GV, "#H1 Có, thứ 6 20h.");
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
    expect(textsTo(t, GV).at(-1)).toContain("07:00 23/12");
    await t.run(9 * HOUR);
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
    await t.run(20 * MIN);
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(1);
    expect(textsTo(t, PG)[0]).toContain("“Có, thứ 6 20h.”");
  });

  it("asks the management once when nobody answered within 2 working hours", async () => {
    const { t } = await start();
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
    await t.flush();
    await t.run(HOUR + 50 * MIN);
    await t.flush();
    expect(textsTo(t, BQL)).toEqual([]);
    await t.run(15 * MIN);
    await t.flush();
    expect(textsTo(t, BQL)).toHaveLength(1);
    expect(textsTo(t, BQL)[0]).toContain("Chưa có ai trả lời #H1");
    await t.run(5 * HOUR);
    await t.flush();
    expect(textsTo(t, BQL)).toHaveLength(1);
    // The management may answer it too.
    await dm(t, BQL, "#H1 Dạ có ạ, thứ 6 lúc 20h.");
    await t.flush();
    expect(textsTo(t, PG).at(-1)).toMatch(/^Dạ cô phụ trách nhắn .*“Dạ có ạ, thứ 6 lúc 20h\.”$/u);
  });

  it("closes a case the GV answered in the family's group: no 'nobody answered' to BQL, no second relay", async () => {
    const { t } = await start();
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("#H1");
    const before = textsTo(t, PG).length;
    // The GV answers straight in the family's group ten minutes later.
    await t.run(10 * MIN);
    await t.say(PG, GV, "Có chị nhé, thứ 6 lúc 20h ạ.");
    await t.run(3 * HOUR);
    await t.flush();
    expect(textsTo(t, BQL)).toEqual([]);
    // Then BQL (or the GV, out of habit) types an answer to the code: it is not relayed, and they are told why.
    await dm(t, BQL, "#H1 Dạ không có buổi bù ạ.");
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(before);
    expect(textsTo(t, BQL).at(-1)).toContain("đã có người trả lời trực tiếp");
  });

  it("closes a case on the account holder's own message in the thread when the code is answered", async () => {
    const { t } = await start();
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
    await t.flush();
    const before = textsTo(t, PG).length;
    await t.run(5 * MIN);
    await t.say(PG, "fake-account", "Dạ có chị ạ, thứ 6 20h.", { fromSelf: true });
    await t.run(MIN);
    await dm(t, GV, "#H1 Có nhé, thứ 6 lúc 20h");
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(before);
    expect(textsTo(t, GV).at(-1)).toContain("đã có người trả lời trực tiếp");
    // Asked again: still the same answer, still nothing relayed.
    await dm(t, GV, "#H1 Có nhé");
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(before);
    expect(textsTo(t, GV).at(-1)).toContain("đã có người trả lời trực tiếp");
  });

  it("in trial mode only drafts the asks and the relay", async () => {
    const { t } = await start({ mode: "shadow" });
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
    await t.flush();
    expect(t.channel.sent).toEqual([]);
    expect(t.bot.services.drafts.list({ feature: FEATURE }).map((x) => x.threadId)).toEqual([GV]);
  });
});

describe("family.notice", () => {
  it("records an absence, tells the GV and pauses the child's nudges for 48 hours", async () => {
    const { t, hien } = await start();
    const out = await run(t, "family.notice", PARENT, PG, { kind: "absence", text: "Tối nay cháu ốm, xin nghỉ buổi học ạ." });
    expect(out.messageVi).toBe("Dạ {{me}} đã báo thầy cô của lớp rồi ạ.");
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("“Tối nay cháu ốm, xin nghỉ buổi học ạ.”");
    const families = new Families({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory });
    expect(families.pausedUntil(hien)?.toISOString()).toBe(vnDate(2026, 12, 24, 10, 0).toISOString());
  });

  it("never pauses anything in trial mode", async () => {
    const { t, hien } = await start({ mode: "shadow" });
    await run(t, "family.notice", PARENT, PG, { kind: "excuse", text: "Hôm qua nhà mất mạng nên cháu nộp muộn ạ." });
    const families = new Families({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory });
    expect(families.pausedUntil(hien)).toBeUndefined();
  });

  /** B1.1 with no GV and no TA, and one family's confirmed private group. */
  function classWithoutTeachers(t: TestBot): string {
    const db = t.bot.services.db;
    const d = t.bot.services.directory;
    new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} }).upsert("B1.1", { startDate: "2026-09-07" }, "test");
    const [kid] = new StudentStore(db, t.clock).addMany("B1.1", [{ name: "Trần Bảo An", row: 1 }]).map((s) => s.id) as [string];
    const person = { source: "person" as const, detail: "test", at: t.clock.now() };
    d.upsertGroup({ zaloId: "g-pg-b1-1-an", name: "g-pg-b1-1-an", memberCount: 3 });
    d.classifyGroup("g-pg-b1-1-an", { kind: "private", classId: "B1.1", subjectId: kid, confidence: 1, evidence: person });
    d.setMemberRole("g-pg-b1-1-an", PARENT, { role: "ph", confidence: 1, evidence: person });
    return "g-pg-b1-1-an";
  }

  it("tells the management and raises an alert when the class has no GV or TA, and says so to the family", async () => {
    const { t } = await start();
    const alerts: string[] = [];
    t.bot.services.events.on("alert.raised", (e) => void alerts.push(e.key));
    const pg = classWithoutTeachers(t);
    const out = await run(t, "family.notice", PARENT, pg, { kind: "absence", text: "Tối nay cháu ốm, xin nghỉ buổi học ạ." });
    expect(out.messageVi).toBe("Dạ {{me}} đã ghi lại và báo ban quản lý trung tâm rồi ạ.");
    await t.flush();
    expect(textsTo(t, BQL).join("\n")).toContain("“Tối nay cháu ốm, xin nghỉ buổi học ạ.”");
    expect(alerts).toContain("handoff:nobody:B1.1");
  });

  it("never claims anyone was told when there is nobody at all to tell", async () => {
    const { t } = await start();
    t.bot.services.directory.revokeRole(BQL, "bql");
    const alerts: string[] = [];
    t.bot.services.events.on("alert.raised", (e) => void alerts.push(e.key));
    const pg = classWithoutTeachers(t);
    const out = await run(t, "family.notice", PARENT, pg, { kind: "excuse", text: "Hôm qua nhà mất mạng nên cháu nộp muộn ạ." });
    expect(out.messageVi).toBe("Dạ {{me}} đã ghi lại rồi ạ.");
    expect(out.messageEn).toBe("I have noted it.");
    expect(alerts).toContain("handoff:nobody:B1.1");
  });

  it("says nothing and records nothing outside the family's own group", async () => {
    const { t } = await start();
    const out = await run(t, "family.notice", PARENT, MG, { kind: "absence", text: "Cháu nghỉ ạ" });
    expect(out.messageVi).toBeUndefined();
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM p_linglot_notices").get()).toEqual({ n: 0 });
  });
});

describe("the parent-response watch (§4.7)", () => {
  it("leaves alone a question a teacher answered at 1h50", async () => {
    const { t } = await start();
    await t.say(PG, PARENT, QUESTION);
    await t.run(HOUR + 50 * MIN);
    await t.say(PG, GV, "Có chị nhé, thứ 6 20h ạ.");
    await t.run(2 * HOUR);
    await t.flush();
    expect(textsTo(t, GV)).toEqual([]);
    expect(textsTo(t, PG)).toEqual([]);
  });

  it("does not take a reminder or an announcement in the same group for an answer", async () => {
    const { t } = await start({ modes: { reminders: "auto", submissions: "auto" } });
    await t.say(PG, PARENT, QUESTION);
    await t.run(30 * MIN);
    // Another feature's sends to the thread that answer nobody: a reminder and a homework nudge.
    t.bot.services.outbox.enqueue({ threadId: PG, threadKind: "group", text: "Nhắc lịch học tối nay 19h30" }, { priority: 2, idempotencyKey: "rem-1", feature: "reminders", correlationId: "job:rem-1" });
    t.bot.services.outbox.enqueue({ threadId: PG, threadKind: "group", text: "Con nhớ nộp bài tuần này nhé" }, { priority: 2, idempotencyKey: "nudge-1", feature: "submissions", correlationId: "job:nudge-1" });
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(2);
    await t.run(HOUR + 35 * MIN);
    await t.flush();
    expect(textsTo(t, GV)).toHaveLength(1);
    expect(textsTo(t, GV)[0]).toContain("#H1");
  });

  it("takes Vinh's own answer to the question for an answer", async () => {
    const { t } = await start({ modes: { "family-qa": "auto" } });
    await t.say(PG, PARENT, QUESTION);
    await t.run(30 * MIN);
    const msgId = (t.bot.services.db.prepare("SELECT msg_id FROM messages WHERE thread_id = ? AND direction = 'in' ORDER BY at DESC LIMIT 1").get(PG) as { msg_id: string }).msg_id;
    t.bot.services.outbox.enqueue({ threadId: PG, threadKind: "group", text: "Dạ thứ 6 lớp học bù lúc 20h ạ." }, { priority: 1, idempotencyKey: `family-answer:${msgId}`, feature: "family-qa", correlationId: `msg:${msgId}` });
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(1);
    await t.run(2 * HOUR);
    await t.flush();
    expect(textsTo(t, GV)).toEqual([]);
  });

  it("hands an unanswered question to the GV after 2 working hours, with the holding line, and counts it for the morning message", async () => {
    const { t } = await start();
    await t.say(PG, PARENT, QUESTION);
    await t.say(PG, PARENT, "Dạ em cảm ơn ạ");
    await t.run(HOUR + 55 * MIN);
    await t.flush();
    expect(textsTo(t, GV)).toEqual([]);
    await t.run(6 * MIN);
    await t.flush();
    expect(textsTo(t, GV)).toHaveLength(1);
    expect(textsTo(t, GV)[0]).toContain("#H1");
    expect(textsTo(t, GV)[0]).toContain("10:00 22/12");
    expect(textsTo(t, PG)).toEqual(["Dạ em đã hỏi thầy cô phụ trách, có câu trả lời em báo lại anh/chị ngay ạ."]);
    const reads = new DigestReads({ db: t.bot.services.db });
    expect(reads.unansweredBetween(vnDate(2026, 12, 22), vnDate(2026, 12, 23))).toEqual([{ classId: CLASS, gvId: GV, count: 1 }]);
    const list = await run(t, "watch.unanswered", GV, GV, { classId: CLASS });
    expect(list.messageVi).toContain("#H1 đã hỏi lúc 12:00 22/12");
    // Typed without a class: the GV's own classes; a parent gets nothing.
    await dm(t, GV, "tin phụ huynh nào chưa được trả lời");
    await t.flush();
    expect(textsTo(t, GV).at(-1)).toContain("#H1 đã hỏi lúc 12:00 22/12");
    const parent = await run(t, "watch.unanswered.typed", PARENT, PARENT, {});
    expect(parent.messageVi).toBeUndefined();
  });

  it("does not hand off again a family notice Vinh already answered and passed to the GV", async () => {
    const { t } = await start();
    const dispute = "Cháu nộp bài rồi mà sao vẫn báo thiếu ạ?";
    t.ai.reply((input) => (input.text ?? "") === dispute, { kind: "action", addressed: true, action: "family.notice", args: { kind: "dispute", text: dispute }, confidence: 0.95, reason: "test" });
    await t.say(PG, PARENT, dispute);
    await t.run(15 * MIN);
    await t.flush();
    expect(textsTo(t, PG)).toEqual(["Dạ em nhờ thầy cô của lớp kiểm tra lại ngay và sẽ báo lại anh/chị ạ."]);
    const told = textsTo(t, GV).length;
    expect(told).toBe(1);
    await t.run(3 * HOUR);
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(1);
    expect(textsTo(t, GV)).toHaveLength(told);
  });

  it("keeps watching across a restart and hands a question off once", async () => {
    const { t } = await start();
    await t.say(PG, PARENT, QUESTION);
    await t.run(HOUR);
    await t.restart();
    await t.run(HOUR + 5 * MIN);
    await t.flush();
    await t.restart();
    await t.run(30 * MIN);
    await t.flush();
    expect(textsTo(t, GV)).toHaveLength(1);
    expect(textsTo(t, PG)).toHaveLength(1);
  });

  it("counts only working time: a question at 21:00 is handed off the next morning", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 22, 21, 0) });
    await t.say(MG, PARENT, "Cô ơi tuần sau lớp mình học mấy giờ ạ?");
    // 30 minutes that evening, then 08:00–09:30 the next morning.
    await t.run(12 * HOUR + 20 * MIN);
    await t.flush();
    expect(textsTo(t, GV)).toEqual([]);
    await t.run(15 * MIN);
    await t.flush();
    expect(textsTo(t, GV)).toHaveLength(1);
    // No holding line in the class group.
    expect(textsTo(t, MG)).toEqual([]);
  }, 120_000);
});

describe("family.relay", () => {
  it("sends the GV's words unchanged to the family's confirmed group, and finds nobody it cannot name", async () => {
    const { t } = await start();
    const words = "Tuần này Hiền làm bài rất tốt, chị khen con giúp cô nhé!";
    const out = await run(t, "family.relay", GV, "g-sg", { classId: CLASS, student: "Phạm Minh Hiền", text: words });
    expect(out.status).toBe("done");
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(1);
    expect(textsTo(t, PG)[0]).toContain(`“${words}”`);
    const unknown = await run(t, "family.relay", GV, "g-sg", { classId: CLASS, student: "Trần Bảo", text: "Chào chị" });
    expect(unknown.messageVi).toContain("chưa có gì được gửi");
    const other = await run(t, "family.relay", "gv-other", "g-sg", { classId: CLASS, student: "Hiền", text: "Chào chị" });
    expect(other.status).toBe("denied");
  });
});

describe("lead.notice (§7)", () => {
  it("is silent while the setting is off", async () => {
    const { t } = await start();
    await dm(t, "stranger-1", "Cho em hỏi lớp IELTS học phí bao nhiêu?");
    await t.flush();
    expect(textsTo(t, "stranger-1")).toEqual([]);
  });

  it("answers a stranger once in working hours and leaves links alone", async () => {
    const { t } = await start({ settings: { "handoff.leads": true } });
    await dm(t, "stranger-1", "Cho em hỏi lớp IELTS học phí bao nhiêu?");
    await dm(t, "stranger-1", "Trung tâm ở đâu ạ?");
    await dm(t, "stranger-2", "Xem ngay khuyến mãi tại http://spam.example");
    await t.flush();
    expect(textsTo(t, "stranger-1")).toEqual(["Dạ em chào anh/chị, em chuyển cô tư vấn liên hệ anh/chị sớm ạ."]);
    expect(textsTo(t, "stranger-2")).toEqual([]);
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM p_linglot_notices WHERE kind = 'lead'").get()).toEqual({ n: 2 });
  });
});

describe("helpers", () => {
  it("counts working minutes only inside the hours", () => {
    const hours = { from: "08:00", to: "21:30" };
    expect(workingMinutesBetween(vnDate(2026, 12, 22, 10, 0), vnDate(2026, 12, 22, 12, 0), hours)).toBe(120);
    expect(workingMinutesBetween(vnDate(2026, 12, 22, 21, 0), vnDate(2026, 12, 23, 9, 0), hours)).toBe(90);
    expect(workingMinutesBetween(vnDate(2026, 12, 22, 23, 0), vnDate(2026, 12, 23, 7, 0), hours)).toBe(0);
  });

  it("treats questions and requests as needing an answer, never thanks", () => {
    expect(needsAnswer(QUESTION)).toBe(true);
    expect(needsAnswer("Cho em hỏi lịch thi cuối khóa")).toBe(true);
    expect(needsAnswer("Dạ em cảm ơn cô ạ")).toBe(false);
    expect(needsAnswer("ok ạ")).toBe(false);
    expect(needsAnswer("Cháu đang làm bài")).toBe(false);
  });

  it("keeps its migrations additive and inside its own tables", () => {
    for (const m of handoffMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type AiInput, type Mode } from "@linglot/core";
import { calls, createTestBot, hears, isTurn, messageOf, resultsOf, type TestBot } from "@linglot/testkit/test-bot";
import { workingMinutesBetween } from "../../src/conversation/handoff.js";
import { ClassStore, createLinglotPack, FeatureReads, Families, NO_END, SessionCalendar, StudentStore, type LinglotEvents } from "../../src/index.js";
import { vnDay, weekdayOf } from "../../src/domain/calendar.js";
import { needsAnswer, type Ctx } from "./engine.js";
import { handoffMigrations } from "./migrations.js";

/**
 * Handing family messages to people (scenarios §1, §7, §8.A, §8.E; feature architecture §4.6–§4.7): the person's words
 * reach the family unchanged, a question someone answered in time is left alone, of an unanswered one the teacher is reminded
 * and then the management asked, each once, and nothing Vinh starts reaches a family in quiet hours.
 */

// Whole days pass here minute by minute.
vi.setConfig({ testTimeout: 120_000 });

const FEATURE = "handoff";
const CLASS = "B2.2";
const GV = "gv-co-lan";
const BQL = "bql-co-ha";
const CONTROL = "control";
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
async function start(o: { mode?: Mode; at?: Date; settings?: Record<string, unknown>; modes?: Record<string, Mode>; /** More features than these, for a test about them meeting. */ extra?: string[] } = {}): Promise<World> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: o.at ?? vnDate(2026, 12, 22, 10, 0),
    enabled: [FEATURE, "control-room", "staff", ...Object.keys(o.modes ?? {}), ...(o.extra ?? [])],
    modes: { ...o.modes, [FEATURE]: o.mode ?? "auto" },
    // The hours these scenarios were written for: quiet 21:30–07:00, staff working 08:00–21:30.
    // Answers to families are on here; "without an answer of his" is how the centre has it.
    settings: { "qa.answers": true, "qa.pgAnswerAfterMinutes": 0, "outbox.quietStart": "21:30", "outbox.quietEnd": "07:00", "staff.defaultHours": { from: "08:00", to: "21:30" }, ...o.settings },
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
  t.familiesOn();
  return { t, hien };
}

const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
/** What the management was told of questions nobody answered. */
const passedOn = (t: TestBot): string[] => textsTo(t, CONTROL).filter((x) => x.includes("chưa ai trả lời"));
const run = (t: TestBot, action: string, zaloId: string, threadId: string, args: Record<string, unknown>) =>
  t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId, threadId }, reason: "test" });
const dm = (t: TestBot, from: string, text: string) => t.say(from, from, text, { threadKind: "user" });
/** Says `text` in a direct message; the scripted AI picks `action` with `args` and says what the tool answered, whether it did the thing or refused. */
async function told(t: TestBot, from: string, text: string, action: string, args: Record<string, unknown>): Promise<void> {
  t.ai.reply((i) => isTurn(i) && messageOf(i).includes(text), (i: AiInput) => {
    const last = resultsOf(i).filter((r) => r.action === action).at(-1);
    return last === undefined ? { tools: [{ action, args }] } : { reply: last.text };
  });
  await dm(t, from, text);
}
/** "#H1 …": the answer to a routed question, which the AI turns into `handoff.answer`. */
async function answerCase(t: TestBot, from: string, code: number, words: string): Promise<void> {
  await told(t, from, `#H${code} ${words}`, "handoff.answer", { code, text: words });
  await t.flush();
  await dm(t, from, "ok"); // free words are read back first
}
const QUESTION = "Thứ 6 này cô có dạy bù buổi nghỉ không ạ?";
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

describe("a routed question and its answer (scenarios §8.E)", () => {
  it("asks the GV with a code and relays the GV's words to the family exactly", async () => {
    const { t } = await start();
    const out = await run(t, "family.notice", PARENT, PG, { kind: "question", text: QUESTION });
    expect(out.messageVi).toBe("Dạ {{me}} hỏi thầy cô phụ trách, có câu trả lời {{me}} báo lại {{you}} ngay ạ.");
    await t.flush();
    const ask = textsTo(t, GV).join("\n");
    expect(ask).toContain("trả lời thẳng tin này");
    expect(ask).toContain(`“${QUESTION}”`);
    expect(ask).toContain("nhóm riêng của Phạm Minh Hiền (lớp B2.2)");

    const words = "Có nhé, thứ 6 lớp học bù lúc 20h, các con nhớ chuẩn bị Unit 5!";
    await answerCase(t, GV, 1, words);
    await t.flush();
    const relayed = textsTo(t, PG);
    // The teacher's words alone: no "the teachers of B2.2 write", no quotation marks.
    expect(relayed).toEqual([words]);
    expect(textsTo(t, GV).at(-1)).toContain("đã gửi lời");

    // Answered once: a second answer is not relayed. (The offer to keep the first answer is declined first: it waits for its own yes.)
    await t.say(GV, GV, "không", { threadKind: "user" });
    await t.flush();
    await answerCase(t, GV, 1, "À quên, 20h30 nhé");
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(1);
    expect(textsTo(t, GV).at(-1)).toContain("đã được trả lời");
  });

  it("lets late work with a good reason pass: nobody is asked, the teachers hear once, the child is left alone until Saturday evening", async () => {
    const { t } = await start();
    await run(t, "family.notice", PARENT, PG, { kind: "extension", text: "Tuần này em ôn thi, cuối tuần em nộp ạ", goodReason: true });
    await run(t, "family.notice", PARENT, PG, { kind: "excuse", text: "Trường em đang thi cuối kỳ ạ", goodReason: true });
    // Once excused, saying it again asks nobody; a mere promise never does.
    await run(t, "family.notice", PARENT, PG, { kind: "extension", text: "Cuối tuần em nộp nhé thầy" });
    await run(t, "family.notice", PARENT, PG, { kind: "promise", text: "Tối nay em nộp ạ" });
    await t.flush();
    const told = t.channel.sent.filter((m) => (m.text ?? "").includes("tối thứ 7 mới nhắc"));
    expect(told).toHaveLength(1);
    expect(t.bot.services.db.prepare("SELECT count(*) AS n FROM f_handoff_cases").get()).toEqual({ n: 0 });
    expect(t.bot.services.db.prepare("SELECT reason FROM p_linglot_pauses").all()).toEqual([{ reason: "excused" }]);
    // Why homework is late is no word about a lesson, whatever it was called.
    expect(t.bot.services.db.prepare("SELECT DISTINCT kind FROM p_linglot_notices").all()).toEqual([{ kind: "extension" }]);
  });

  it("needs no code: the name in the message replied to says which question it is; the same words again reach nobody twice", async () => {
    const { t } = await start();
    const late = { kind: "extension", text: "Bài tóm tắt em xin cuối tuần nộp ạ" };
    await run(t, "family.notice", PARENT, PG, late);
    await run(t, "family.notice", PARENT, PG, late);
    await run(t, "family.notice", PARENT, PG, { kind: "absence", text: "Mai em nghỉ ạ" });
    await run(t, "family.notice", PARENT, PG, { kind: "absence", text: "Mai em nghỉ ạ" });
    await t.flush();
    const asked = textsTo(t, GV);
    expect(asked).toHaveLength(2);
    expect(asked.join("\n")).not.toContain("#H");
    for (const [who, student] of [[GV, "Bảo"], [GV, "ền"], ["gv-lop-khac", "Minh Hiền"]] as const) {
      const wrong = await run(t, "handoff.answer", who, who, { student, text: "Được em nhé" });
      expect(wrong.messageVi).toContain("không có câu hỏi nào đang chờ");
      // The teacher of the class is told which questions wait; one of another class is not.
      expect(JSON.stringify(wrong.result?.data ?? {}).includes("cuối tuần nộp")).toBe(who === GV);
    }
    await run(t, "handoff.answer", GV, GV, { student: "Minh Hiền", text: "Được em nhé" });
    await t.flush();
    expect(textsTo(t, PG).filter((x) => x === "Được em nhé")).toHaveLength(1);
  });

  it("offers only the person who answered, once, to keep the answer for the class; their 'ok' stores a family note for 90 days", async () => {
    const { t } = await start({ modes: { notebook: "auto" } });
    await run(t, "family.notice", PARENT, PG, { kind: "question", text: QUESTION });
    await t.flush();
    const words = "Có nhé, thứ 6 lớp học bù lúc 20h";
    await answerCase(t, GV, 1, words);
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
    await answerCase(t, GV, 1, "À quên, 20h30 nhé");
    await t.flush();
    expect(offers(GV)).toHaveLength(1);
  });

  it("refuses an answer from a GV who no longer teaches the class, and asks the new GV instead", async () => {
    const { t } = await start();
    await run(t, "family.notice", PARENT, PG, { kind: "question", text: QUESTION });
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("trả lời thẳng tin này");
    // The GV leaves the class: the class record and the role go, and the class's open case goes to the new GV.
    const s = t.bot.services;
    const classes = new ClassStore({ db: s.db, clock: t.clock, directory: s.directory, emit: () => {} });
    classes.upsert(CLASS, { gvId: "gv-new" }, "test");
    s.directory.grantRole(GV, "gv", { classId: "B1.7" }); // still a GV, of another class
    // Checked again at the answer, before any re-routing: the former GV's answer is refused.
    await answerCase(t, GV, 1, "Không có đâu");
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
    expect(textsTo(t, GV).at(-1)).toContain("gửi cho người khác");
    const bus = s.events as unknown as { emit(name: "class.changed", e: LinglotEvents["class.changed"]): Promise<void> };
    await bus.emit("class.changed", { classId: CLASS, fields: ["gvId"], by: "test" });
    await t.flush();
    expect(textsTo(t, "gv-new").join("\n")).toContain("trả lời thẳng tin này");
    await answerCase(t, "gv-new", 1, "Có nhé, thứ 6 lúc 20h");
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(1);
  });

  describe("lines a family writes one after another", () => {
    const WAIT = { settings: { "qa.pgAnswerAfterMinutes": 5 } };
    const says = async (t: TestBot, text: string): Promise<void> => {
      await run(t, "family.notice", PARENT, PG, { kind: "dispute", text });
      await t.flush();
    };
    const cases = (t: TestBot) => t.bot.services.db.prepare("SELECT n, state, text FROM f_handoff_cases ORDER BY n").all();

    it("reach the teachers as one message five minutes after the first; what comes after is one short line more, and one answer closes it all", async () => {
      const { t } = await start(WAIT);
      await says(t, "bài 2 câu 1 em làm đúng mà");
      await t.run(2 * MIN);
      await says(t, "xem lại cả câu 3 nữa ạ");
      await t.run(2 * MIN);
      expect(textsTo(t, GV)).toEqual([]);
      await t.run(2 * MIN);
      expect(textsTo(t, GV)).toEqual([expect.stringContaining("“bài 2 câu 1 em làm đúng mà\nxem lại cả câu 3 nữa ạ”") as string]);

      await t.run(15 * MIN);
      await says(t, "với câu 5 ạ");
      await says(t, "hết rồi ạ");
      await t.run(6 * MIN);
      expect(textsTo(t, GV).slice(1)).toEqual(["Dạ nhóm riêng của Phạm Minh Hiền (lớp B2.2) nhắn thêm ạ: “với câu 5 ạ\nhết rồi ạ”"]);
      expect(cases(t)).toEqual([{ n: 1, state: "open", text: "bài 2 câu 1 em làm đúng mà\nxem lại cả câu 3 nữa ạ\nvới câu 5 ạ\nhết rồi ạ" }]);
      await answerCase(t, GV, 1, "Cô xem lại rồi, em đúng nhé");
      await t.flush();
      expect(cases(t)).toMatchObject([{ state: "answered" }]);
    });

    it("reach nobody when a teacher answers in the family's group meanwhile", async () => {
      const { t } = await start(WAIT);
      await says(t, "bài 2 câu 1 em làm đúng mà");
      await t.run(3 * MIN);
      await t.say(PG, GV, "Ừ cô chấm nhầm, em đúng nhé");
      await t.run(10 * MIN);
      expect(textsTo(t, GV)).toEqual([]);
      expect(cases(t)).toMatchObject([{ state: "answered" }]);
    });

    it("are asked about on their own when they come while a teacher is answering", async () => {
      const { t } = await start(WAIT);
      await says(t, "bài 2 câu 1 em làm đúng mà");
      await t.run(6 * MIN);
      await says(t, "tuần sau có học bù không ạ");
      await answerCase(t, GV, 1, "Em đúng nhé");
      await t.run(6 * MIN);
      expect(textsTo(t, GV).at(-1)).toContain("“tuần sau có học bù không ạ”");
      expect(cases(t)).toMatchObject([{ n: 1, state: "answered" }, { n: 2, state: "open", text: "tuần sau có học bù không ạ" }]);
    });

    it("are passed on at once when it is a complaint, with what was waiting; what is added to it waits", async () => {
      const { t } = await start(WAIT);
      const asks = async (topic: "fees" | "complaint" | "heat", text: string): Promise<void> => {
        await t.bot.services.events.emit("family.needs-person", { threadId: PG, msgId: text, senderId: PARENT, topic, text, at: t.clock.now() });
        await t.flush();
      };
      await asks("fees", "học phí tháng này bao nhiêu ạ");
      expect(textsTo(t, CONTROL)).toEqual([]);
      await asks("complaint", "cô giáo mắng con tôi trước lớp");
      expect(textsTo(t, CONTROL)).toEqual([expect.stringContaining("“học phí tháng này bao nhiêu ạ\ncô giáo mắng con tôi trước lớp”") as string]);
      await asks("heat", "tôi rất không hài lòng");
      expect(textsTo(t, CONTROL)).toHaveLength(1);
      await t.run(6 * MIN);
      expect(textsTo(t, CONTROL)[1]).toContain("nhắn thêm ạ: “tôi rất không hài lòng”");
    });

    it("are passed on at once while a lesson is on", async () => {
      const { t } = await start(WAIT);
      const { classes, calendar } = (t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx).pack;
      classes.setSlots(CLASS, [{ weekday: 2, start: "09:30", durationMin: 90 }], "2026-12-21", "test");
      calendar.generate(CLASS, "2026-12-21", 7);
      await says(t, "em không vào được lớp ạ");
      expect(textsTo(t, GV)).toEqual([expect.stringContaining("em không vào được lớp ạ") as string]);
    });
  });

  it("refuses an answer from someone who was not asked", async () => {
    const { t } = await start();
    t.bot.services.directory.grantRole("gv-other", "gv", { classId: "B1.7" });
    await run(t, "family.notice", PARENT, PG, { kind: "question", text: QUESTION });
    await answerCase(t, "gv-other", 1, "Không có đâu");
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
    expect(textsTo(t, "gv-other").at(-1)).toContain("gửi cho người khác");
  });

  it("holds a relay written after 21:30 until 07:00", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 22, 21, 0) });
    await run(t, "family.notice", PARENT, PG, { kind: "question", text: QUESTION });
    await t.flush();
    await t.run(45 * MIN);
    await answerCase(t, GV, 1, "Có, thứ 6 20h.");
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
    expect(textsTo(t, GV).at(-1)).toContain("07:00 23/12");
    await t.run(9 * HOUR);
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
    await t.run(20 * MIN);
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(1);
    expect(textsTo(t, PG)[0]).toBe("Có, thứ 6 20h.");
  });

  it("asks the management once when nobody answered within 2 working hours of the reminder", async () => {
    const { t } = await start();
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
    await t.flush();
    // The teacher is reminded at 13:00.
    await t.run(4 * HOUR + 50 * MIN);
    await t.flush();
    expect([textsTo(t, GV).length, textsTo(t, CONTROL)]).toEqual([2, []]);
    await t.run(15 * MIN);
    await t.flush();
    expect(textsTo(t, CONTROL)).toHaveLength(1);
    expect(textsTo(t, CONTROL)[0]).toContain("tin này chưa ai trả lời");
    await t.run(3 * HOUR);
    await t.flush();
    expect(textsTo(t, CONTROL)).toHaveLength(1);
    // The management may answer it too.
    await answerCase(t, BQL, 1, "Dạ có ạ, thứ 6 lúc 20h.");
    await t.flush();
    expect(textsTo(t, PG).at(-1)).toBe("Dạ có ạ, thứ 6 lúc 20h.");
  });

  it("reminds the class's main teacher once, by tag, when nobody answered within 3 working hours; the answer to the reminder goes to the family", async () => {
    const { t } = await start();
    const TEACHERS = "g-gv-b2-2";
    const d = t.bot.services.directory;
    d.upsertGroup({ zaloId: TEACHERS, name: TEACHERS, memberCount: 3 });
    d.classifyGroup(TEACHERS, { kind: "teachers", classId: CLASS, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    const there = () => t.channel.sent.filter((m) => m.threadId === TEACHERS);
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
    await t.run(2 * HOUR + 58 * MIN);
    await t.flush();
    expect(there()).toHaveLength(1);
    await t.run(4 * MIN);
    await t.flush();
    expect(there().slice(1)).toMatchObject([
      {
        mentionIds: [GV],
        text: `Cô (Thầy) ơi, nhóm riêng của Phạm Minh Hiền (lớp B2.2) nhắn lúc 10:00 22/12 mà em chưa thấy ai trả lời ạ:\n“${QUESTION}”\nThầy (cô) trả lời thẳng tin này giúp em nhé, em chuyển nguyên văn vào nhóm của gia đình.`,
      },
    ]);
    await t.run(8 * HOUR);
    await t.flush();
    expect(there()).toHaveLength(2);
    expect(textsTo(t, CONTROL)).toHaveLength(1);
    await run(t, "handoff.answer", GV, TEACHERS, { student: "Minh Hiền", text: "Có nhé, thứ 6 lúc 20h" });
    await t.flush();
    expect(textsTo(t, PG).at(-1)).toBe("Có nhé, thứ 6 lúc 20h");
  });

  it("a question that is settled is closed: nothing goes to the family, and nobody is reminded of it", async () => {
    const { t } = await start();
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
    await t.flush();
    const before = [textsTo(t, PG).length, textsTo(t, GV).length];
    expect((await run(t, "handoff.settled", "gv-lop-khac", "gv-lop-khac", { code: 1 })).messageVi).toContain("không có câu hỏi nào như vậy");
    const done = await run(t, "handoff.settled", GV, GV, { student: "Minh Hiền" });
    expect([done.messageVi, done.result?.quiet]).toEqual(["Dạ câu hỏi đó xong rồi, {{me}} không nhắc nữa ạ.", true]);
    expect((await run(t, "handoff.settled", GV, GV, { student: "Minh Hiền" })).messageVi).toContain("không có câu hỏi nào đang chờ");
    await t.run(8 * HOUR);
    await t.flush();
    expect([textsTo(t, PG).length, textsTo(t, GV).length]).toEqual(before);
    expect(textsTo(t, CONTROL)).toEqual([]);
  });

  it("reminds no teacher at night: what falls due then comes in the morning", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 22, 19, 45), settings: { "staff.defaultHours": { from: "06:00", to: "23:30" } } });
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
    // Due at 22:45; teachers are left alone from 22:30 to 07:00.
    await t.run(11 * HOUR);
    await t.flush();
    expect(textsTo(t, GV)).toHaveLength(1);
    await t.run(20 * MIN);
    await t.flush();
    expect(textsTo(t, GV)).toHaveLength(2);
    expect(textsTo(t, GV)[1]).toContain("chưa thấy ai trả lời");
  });

  it("on a day the class is off a question still reaches its teacher, who is reminded only when it is over, and the management after that", async () => {
    const { t } = await start();
    const { db, directory } = t.bot.services;
    new ClassStore({ db, clock: t.clock, directory, emit: () => {} }).addBreak(CLASS, "2026-12-22", "2026-12-22", "nghỉ lễ", "test");
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
    await t.run(12 * HOUR);
    await t.flush();
    expect([textsTo(t, GV).length, passedOn(t)]).toEqual([1, []]);
    // Reminded at 08:00, when work begins.
    await t.run(10 * HOUR);
    await t.flush();
    expect(textsTo(t, GV)).toHaveLength(2);
    expect(textsTo(t, GV)[1]).toContain("chưa thấy ai trả lời");
    expect(passedOn(t)).toEqual([]);
    await t.run(2 * HOUR + MIN);
    await t.flush();
    expect(passedOn(t)).toHaveLength(1);
  });

  it("asks the management when the reminder was due where there is nobody to remind", async () => {
    const { t } = await start();
    // The class has no teacher: a teaching matter is asked of the BQL alone.
    await run(t, "family.notice", PARENT, classWithoutTeachers(t), { kind: "question", topic: "teaching", text: QUESTION });
    await t.run(2 * HOUR + 58 * MIN);
    expect([textsTo(t, BQL).length, passedOn(t)]).toEqual([1, []]);
    await t.run(4 * MIN);
    expect(passedOn(t)).toEqual([expect.stringContaining(`“${QUESTION}”`) as string]);
  });

  describe("several questions nobody answered", () => {
    const IN_MAIN = "Tuần sau lớp mình học mấy giờ ạ?";
    const LONG = "Cô ơi cho em hỏi\nbài Workbook tuần này em làm đến trang 45 rồi nhưng bài 3 em chưa hiểu đề, em làm tiếp bài 4 trước rồi mai hỏi cô có được không ạ?";
    /** At 10:00: Hiền's family (1) and a parent in the class group (2) of B2.2, and An's family (3) in B1.1, which has a teacher of its own. */
    async function ask(t: TestBot): Promise<void> {
      const { db, directory, events } = t.bot.services;
      const an = classWithoutTeachers(t);
      new ClassStore({ db, clock: t.clock, directory, emit: () => {} }).upsert("B1.1", { gvId: "gv-new" }, "test");
      await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
      await events.emit("family.needs-person", { threadId: MG, msgId: "m1", senderId: PARENT, topic: "unread", text: IN_MAIN, at: t.clock.now() });
      await run(t, "family.notice", PARENT, an, { kind: "question", topic: "homework", text: LONG });
    }

    it("make one reminder a class and, two hours later, one message to the operations group with all of them", async () => {
      const { t } = await start();
      await ask(t);
      // He kept no text of the one in the class group.
      t.bot.services.db.prepare("UPDATE f_handoff_cases SET text = NULL WHERE n = 2").run();
      await t.run(3 * HOUR + MIN);
      expect(textsTo(t, GV).slice(2)).toEqual([
        `Cô (Thầy) ơi, em chưa thấy ai trả lời mấy tin này của gia đình ạ:\n- Phạm Minh Hiền, 10:00 22/12: “${QUESTION}”\n- nhóm lớp B2.2, 10:00 22/12: (thầy (cô) xem trong nhóm giúp em)\nThầy (cô) trả lời kèm tên bạn giúp em nhé, em chuyển nguyên văn vào nhóm của bạn ấy.`,
      ]);
      expect([textsTo(t, "gv-new").length, passedOn(t)]).toEqual([2, []]);
      await t.run(2 * HOUR);
      const all = `Thầy cô ơi, mấy tin này của gia đình chưa ai trả lời nên em hỏi thầy cô ạ:\n- Phạm Minh Hiền (B2.2), 10:00 22/12: “${QUESTION}”\n- nhóm lớp B2.2, 10:00 22/12: (thầy cô xem trong nhóm giúp em)\n- Trần Bảo An (B1.1), 10:00 22/12: “Cô ơi cho em hỏi bài Workbook tuần này em làm đến trang 45 rồi nhưng bài 3 em chưa hiểu đề, em làm tiếp bài 4 trước rồi…”\nThầy cô trả lời kèm tên bạn giúp em nhé, em chuyển nguyên văn vào nhóm của bạn ấy.`;
      expect(passedOn(t)).toEqual([all]);
      await t.run(4 * HOUR);
      expect([textsTo(t, GV).length, textsTo(t, "gv-new").length, passedOn(t).length]).toEqual([3, 2, 1]);
    });

    it("leave out one somebody answered in the family's group meanwhile, and one of a class he only drafts for by then", async () => {
      const { t } = await start();
      await ask(t);
      await t.run(HOUR);
      await t.say(PG, GV, "Có chị nhé, thứ 6 lúc 20h ạ.");
      await t.run(2 * HOUR + MIN);
      expect(textsTo(t, GV).slice(2)).toEqual([expect.stringContaining("nhóm lớp B2.2 nhắn lúc 10:00 22/12") as string]);
      t.bot.services.settings.setOverride("outbox", "classes", [CLASS], "test", "test");
      await t.run(2 * HOUR);
      expect(passedOn(t)).toEqual([expect.stringContaining("ở nhóm lớp B2.2, lúc 10:00 22/12") as string]);
      expect(t.bot.services.drafts.list({ feature: FEATURE }).map((x) => [x.threadId, x.idempotencyKey])).toEqual([[CONTROL, "operations:handoff:escalate:B1.1:3"]]);
      expect([...textsTo(t, GV).slice(2), ...passedOn(t)].join("\n")).not.toContain(QUESTION);
    });
  });

  it("closes a question a colleague answers in the family's group after the management was asked: it waits for nobody any more", async () => {
    const { t } = await start();
    const states = () => t.bot.services.db.prepare("SELECT state FROM f_handoff_cases").all();
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
    await t.run(5 * HOUR + 5 * MIN);
    await t.flush();
    expect(textsTo(t, CONTROL)).toHaveLength(1);
    expect(states()).toEqual([{ state: "open" }]);
    await t.say(PG, GV, "Có chị nhé, thứ 6 lúc 20h ạ.");
    await t.run(2 * MIN);
    expect(states()).toEqual([{ state: "answered" }]);
    expect(textsTo(t, CONTROL)).toHaveLength(1);
  });

  it("closes a case the GV answered in the family's group: no 'nobody answered' to BQL, no second relay", async () => {
    const { t } = await start();
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("trả lời thẳng tin này");
    const before = textsTo(t, PG).length;
    // The GV answers straight in the family's group ten minutes later.
    await t.run(10 * MIN);
    await t.say(PG, GV, "Có chị nhé, thứ 6 lúc 20h ạ.");
    await t.run(5 * HOUR);
    await t.flush();
    expect([textsTo(t, CONTROL), textsTo(t, BQL), textsTo(t, GV).length]).toEqual([[], [], 1]);
    // Then BQL (or the GV, out of habit) types an answer to the code: it is not relayed, and they are told why.
    await answerCase(t, BQL, 1, "Dạ không có buổi bù ạ.");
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
    await answerCase(t, GV, 1, "Có nhé, thứ 6 lúc 20h");
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(before);
    expect(textsTo(t, GV).at(-1)).toContain("đã có người trả lời trực tiếp");
    // Asked again: still the same answer, still nothing relayed.
    await answerCase(t, GV, 1, "Có nhé");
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

  it.each([false, true])("what he asked on trial is asked for real once he works in the class, and the waiting begins anew (drafts taken away at night: %s)", async (night) => {
    const { t } = await start({ mode: "shadow" });
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
    await t.run(5 * HOUR);
    expect(t.channel.sent).toEqual([]);
    if (night) expect(t.bot.services.db.prepare("DELETE FROM outbox WHERE state = 'draft'").run().changes).toBeGreaterThan(0);
    t.bot.services.modes.set(FEATURE, "auto", { kind: "admin-page" }, "test");
    await t.run(2 * MIN);
    expect(textsTo(t, GV)).toHaveLength(1);
    expect(textsTo(t, GV)[0]).toContain(QUESTION);
    expect(textsTo(t, CONTROL)).toEqual([]);
    await t.run(4 * HOUR);
    expect([textsTo(t, GV).length, textsTo(t, CONTROL)]).toEqual([2, []]);
    await t.run(2 * HOUR);
    expect([textsTo(t, GV).length, textsTo(t, CONTROL).length]).toEqual([2, 1]);
  });

  it("is not asked again when somebody of the centre answered in the family's group meanwhile, nor days later", async () => {
    const { t } = await start({ mode: "shadow" });
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: QUESTION });
    await t.run(HOUR);
    await t.say(PG, GV, "Bài 3 nhé con");
    t.bot.services.modes.set(FEATURE, "auto", { kind: "admin-page" }, "test");
    await t.run(5 * MIN);
    expect(textsTo(t, GV)).toEqual([]);
    t.bot.services.modes.set(FEATURE, "shadow", { kind: "admin-page" }, "test");
    await run(t, "family.notice", PARENT, PG, { kind: "question", topic: "homework", text: "Con xin hỏi thứ mấy nộp bài ạ?" });
    await t.run(HOUR);
    await t.clock.leap(4 * 24 * HOUR);
    t.bot.services.modes.set(FEATURE, "auto", { kind: "admin-page" }, "test");
    await t.run(5 * MIN);
    expect(textsTo(t, GV)).toEqual([]);
  });
});

describe("family.notice", () => {
  it("a sick child is wished well, the GV is told, and the reminders stop until the child is back", async () => {
    const { t, hien } = await start();
    const out = await run(t, "family.notice", PARENT, PG, { kind: "absence", text: "Tối nay cháu ốm, xin nghỉ buổi học ạ." });
    expect(out.messageVi).toBe("Dạ {{me}} báo thầy cô của lớp rồi ạ. Hiền nghỉ ngơi cho nhanh khỏe nhé, bài tập để khi nào khỏe hẳn rồi làm tiếp.");
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("“Tối nay cháu ốm, xin nghỉ buổi học ạ.”");
    const families = new Families({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory });
    expect(families.pausedUntil(hien)).toEqual(NO_END);
    expect(textsTo(t, GV).join("\n")).toContain("“Phạm Minh Hiền lớp B2.2 đi học lại rồi”");
  });

  it("an absence for another reason is passed on and pauses nothing", async () => {
    const { t, hien } = await start();
    const out = await run(t, "family.notice", PARENT, PG, { kind: "absence", text: "Tối nay nhà có việc, cháu xin nghỉ ạ." });
    expect(out.messageVi).toBe("Dạ {{me}} đã báo thầy cô của lớp rồi ạ.");
    expect(new Families({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory }).pausedUntil(hien)).toBeUndefined();
  });

  it("an absence on a day without a lesson is passed on with that said", async () => {
    const { t } = await start();
    const { db } = t.bot.services;
    const today = vnDay(t.clock.now());
    const classes = new ClassStore({ db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
    const other = ((weekdayOf(today) % 7) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
    classes.setSlots(CLASS, [{ weekday: other, start: "20:00", durationMin: 105 }], today, "test");
    new SessionCalendar({ db, clock: t.clock, classes, emit: () => {} }).generate(CLASS, today, 14);
    await run(t, "family.notice", PARENT, PG, { kind: "absence", text: "Nay cháu được nghỉ ở nhà ạ." });
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("(hôm đó lớp không có buổi học):");
  });

  it("where he answers no family, an absence is passed on and only liked", async () => {
    const { t } = await start({ settings: { "qa.answers": false } });
    const words = "Tối nay nhà có việc, cháu xin nghỉ ạ.";
    t.ai.reply(hears(/xin nghi/), calls("family.notice", { kind: "absence", text: words }));
    await t.say(PG, PARENT, words);
    await t.run(15 * MIN);
    await t.flush();
    expect(textsTo(t, GV).join(" ")).toContain(`“${words}”`);
    expect(textsTo(t, PG)).toEqual([]);
    expect(t.channel.reactions).toHaveLength(1);
  });

  it("never pauses anything in trial mode", async () => {
    const { t, hien } = await start({ mode: "shadow" });
    await run(t, "family.notice", PARENT, PG, { kind: "excuse", text: "Cháu sốt từ hôm qua nên nộp muộn ạ." });
    const families = new Families({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory });
    expect(families.pausedUntil(hien)).toBeUndefined();
  });

  it("tells the management and raises an alert when the class has no GV or TA, and says so to the family", async () => {
    const { t } = await start();
    const alerts: string[] = [];
    t.bot.services.events.on("alert.raised", (e) => void alerts.push(e.key));
    const pg = classWithoutTeachers(t);
    const out = await run(t, "family.notice", PARENT, pg, { kind: "absence", text: "Tối nay cháu ốm, xin nghỉ buổi học ạ." });
    expect(out.messageVi).toBe("Dạ {{me}} báo ban quản lý trung tâm rồi ạ. An nghỉ ngơi cho nhanh khỏe nhé, bài tập để khi nào khỏe hẳn rồi làm tiếp.");
    await t.flush();
    expect(textsTo(t, CONTROL).join("\n")).toContain("“Tối nay cháu ốm, xin nghỉ buổi học ạ.”");
    expect(alerts).toContain("handoff:nobody:B1.1");
  });

  it("reminds no teacher of a question the management had from the start, because the class had none then", async () => {
    const { t } = await start();
    const s = t.bot.services;
    await run(t, "family.notice", PARENT, classWithoutTeachers(t), { kind: "question", topic: "homework", text: QUESTION });
    await t.run(4 * HOUR);
    new ClassStore({ db: s.db, clock: t.clock, directory: s.directory, emit: () => {} }).upsert("B1.1", { gvId: GV }, "test");
    await (s.events as unknown as { emit(name: "class.changed", e: LinglotEvents["class.changed"]): Promise<void> }).emit("class.changed", { classId: "B1.1", fields: ["gvId"], by: "test" });
    await t.run(4 * HOUR);
    await t.flush();
    // The new teacher is asked, as before, and that is all.
    expect(textsTo(t, GV)).toEqual([expect.stringContaining("trả lời thẳng tin này") as string]);
  });

  it("passes a family's words on by the class of their group when the class's list is not in, and says what is missing without a class", async () => {
    const { t } = await start();
    const d = t.bot.services.directory;
    const person = { source: "person" as const, detail: "test", at: t.clock.now() };
    for (const [g, classId] of [["g-no-list", CLASS], ["g-no-class", undefined]] as const) {
      d.upsertGroup({ zaloId: g, name: g, memberCount: 3 });
      d.classifyGroup(g, { kind: "private", ...(classId !== undefined ? { classId } : {}), confidence: 1, evidence: person });
      d.setMemberRole(g, PARENT, { role: "ph", confidence: 1, evidence: person });
    }
    const text = "Tuần này con thi học kì chắc không làm hết bài được ạ.";
    expect((await run(t, "family.notice", PARENT, "g-no-list", { kind: "excuse", text })).messageVi).toContain("thầy cô");
    expect((await run(t, "family.notice", PARENT, "g-no-list", { kind: "absence", text: "Con ốm, tối nay xin nghỉ ạ.", sick: true })).messageVi).toContain("Con nghỉ ngơi");
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain(text);
    expect((await run(t, "family.notice", PARENT, "g-no-class", { kind: "excuse", text })).result?.data).toMatchObject({ ok: false });
  });

  it("tells the operations group when nobody holds a role yet", async () => {
    const { t } = await start();
    t.bot.services.directory.revokeRole(BQL, "bql");
    const alerts: string[] = [];
    t.bot.services.events.on("alert.raised", (e) => void alerts.push(e.key));
    const pg = classWithoutTeachers(t);
    const out = await run(t, "family.notice", PARENT, pg, { kind: "excuse", text: "Hôm qua nhà mất mạng nên cháu nộp muộn ạ." });
    expect(out.messageVi).toBe("Dạ {{me}} đã ghi lại và báo ban quản lý trung tâm rồi ạ.");
    await t.flush();
    expect(textsTo(t, CONTROL).join("\n")).toContain("nhà mất mạng");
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
    expect(textsTo(t, GV)[0]).toContain("trả lời thẳng tin này");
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

  it("hands an unanswered question to the GV after 2 working hours, with the holding line, and counts it for the monthly report", async () => {
    const { t } = await start();
    await t.say(PG, PARENT, QUESTION);
    await t.say(PG, PARENT, "Dạ em cảm ơn ạ");
    await t.run(HOUR + 55 * MIN);
    await t.flush();
    expect(textsTo(t, GV)).toEqual([]);
    await t.run(6 * MIN);
    await t.flush();
    expect(textsTo(t, GV)).toHaveLength(1);
    expect(textsTo(t, GV)[0]).toContain("trả lời thẳng tin này");
    expect(textsTo(t, GV)[0]).toContain("10:00 22/12");
    expect(textsTo(t, PG)).toEqual(["Dạ thầy hỏi thầy cô phụ trách, có câu trả lời thầy báo lại gia đình ngay ạ."]);
    const reads = new FeatureReads({ db: t.bot.services.db });
    expect(reads.unansweredBetween(vnDate(2026, 12, 22), vnDate(2026, 12, 23))).toEqual([{ classId: CLASS, gvId: GV, count: 1 }]);
    const list = await run(t, "watch.unanswered", GV, GV, { classId: CLASS });
    expect(list.messageVi).toContain("#H1 đã hỏi lúc 12:00 22/12");
    expect((await run(t, "watch.unanswered", PARENT, PARENT, { classId: CLASS })).status).toBe("denied");
  });

  it("where he answers no family, a question is passed to the GV at once and liked, and not passed on again; keeping the answer is not offered", async () => {
    const { t } = await start({ settings: { "qa.answers": false }, modes: { notebook: "auto" } });
    t.ai.reply((i) => isTurn(i) && messageOf(i).includes(QUESTION), calls("family.notice", { kind: "question", text: QUESTION }));
    await t.say(PG, PARENT, QUESTION);
    await t.run(15 * MIN);
    await t.flush();
    expect(textsTo(t, GV)).toEqual([expect.stringContaining(`“${QUESTION}”`)]);
    expect([textsTo(t, PG), t.channel.reactions.length]).toEqual([[], 1]);
    await t.run(HOUR + 40 * MIN);
    await t.flush();
    expect(textsTo(t, GV)).toHaveLength(1);
    await answerCase(t, GV, 1, "Có nhé, thứ 6 lớp học bù lúc 20h");
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(1);
    // A kept answer is for answering families himself, which he does not do here.
    expect(textsTo(t, GV).join("\n")).not.toContain("lưu câu này");
  });

  it("where he answers no family, a question he only liked, or passed over, still goes to the GV after 2 working hours, without a word in the family's group; the GV's answer is sent there", async () => {
    const { t } = await start({ settings: { "qa.answers": false } });
    t.ai.reply((i) => isTurn(i) && messageOf(i).includes(QUESTION), calls("just_like"));
    await t.say(PG, PARENT, QUESTION);
    await t.run(2 * HOUR + MIN);
    await t.flush();
    expect(textsTo(t, GV)).toHaveLength(1);
    expect(textsTo(t, GV)[0]).toContain("trả lời thẳng tin này");
    expect(textsTo(t, PG)).toEqual([]);
    await answerCase(t, GV, 1, "Có nhé, thứ 6 lớp học bù lúc 20h.");
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(1);
    expect(textsTo(t, PG)[0]).toBe("Có nhé, thứ 6 lớp học bù lúc 20h.");
  });

  it("while the AI is away, a request for time off reaches the GV after the usual few minutes, once, and thanks reach nobody", async () => {
    const { t } = await start({ settings: { "qa.answers": false, "qa.pgAnswerAfterMinutes": 5 }, modes: { "family-qa": "auto" } });
    t.ai.failWith(Object.assign(new Error("HTTP 402"), { name: "AiUnavailableError", called: true, away: true }));
    await t.say(PG, PARENT, "Tối nay nhà có việc, cho cháu nghỉ một buổi nhé");
    await t.say(PG, PARENT, "Em cảm ơn thầy cô ạ");
    await t.run(4 * MIN);
    await t.flush();
    expect(textsTo(t, GV)).toEqual([]);
    await t.run(2 * MIN);
    await t.flush();
    expect(textsTo(t, GV)).toEqual([expect.stringContaining("cho cháu nghỉ một buổi")]);
    await t.run(HOUR);
    await t.flush();
    expect(textsTo(t, GV)).toHaveLength(1);
    expect(textsTo(t, PG)).toEqual([]);
  });

  it("does not hand off again a family notice Vinh already answered and passed to the GV", async () => {
    const { t } = await start();
    const dispute = "Cháu nộp bài rồi mà sao vẫn báo thiếu ạ?";
    t.ai.reply(hears(/van bao thieu/), calls("family.notice", { kind: "dispute", text: dispute }));
    await t.say(PG, PARENT, dispute);
    await t.run(15 * MIN);
    await t.flush();
    expect(textsTo(t, PG)).toEqual(["Dạ thầy nhờ thầy cô của lớp kiểm tra lại ngay và sẽ báo lại gia đình ạ."]);
    const told = textsTo(t, GV).length;
    expect(told).toBe(1);
    await t.run(2 * HOUR + 30 * MIN);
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
  it("sends the message the GV agreed to, and nothing around it, to the family's confirmed group; finds nobody it cannot name", async () => {
    const { t } = await start({ extra: ["notebook"] });
    const words = "Tuần này Hiền làm bài rất tốt, chị khen con giúp cô nhé!";
    const out = await run(t, "family.relay", GV, "g-sg", { classId: CLASS, student: "Phạm Minh Hiền", text: words });
    expect(out.status).toBe("done");
    await t.flush();
    expect(textsTo(t, PG)).toEqual([words]);
    const unknown = await run(t, "family.relay", GV, "g-sg", { classId: CLASS, student: "Trần Bảo", text: "Chào chị" });
    expect(unknown.messageVi).toContain("chưa có bạn nào tên “Trần Bảo”");
    expect(unknown.result?.data).toMatchObject({ ok: false, noted: true });
    const other = await run(t, "family.relay", "gv-other", "g-sg", { classId: CLASS, student: "Hiền", text: "Chào chị" });
    expect(other.status).toBe("denied");
  });

  it("is words only: a message without any is refused before anybody is asked to agree to it", async () => {
    const { t } = await start();
    for (const text of ["", "  "]) expect((await run(t, "family.relay", GV, "g-sg", { classId: CLASS, student: "Hiền", text })).status).toBe("invalid");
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
    expect(needsAnswer("Tối nay nhà có việc, cho cháu nghỉ một buổi nhé")).toBe(true);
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

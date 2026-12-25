import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { defineAction, vnDate } from "@linglot/core";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { createLinglotPack } from "../src/index.js";

/**
 * The family layer of the access table (docs/conduct.md): family tools run for
 * parents in their own confirmed groups, untagged questions there are answered after `qa.pgAnswerAfterMinutes` unless
 * staff answer first, the holding line, and a teacher's quiet request in their own class's thread.
 */

const CONTROL = "control";
const PG = "g-pg-b2-2-minh";
const PG_OTHER = "g-pg-b1-7-an";
const MG = "g-mg-b2-2";
const PARENT = "ph-minh";
const PARENT_OTHER = "ph-an";
const GV = "gv-lan";
const SELF = "fake-account";
const TAG = { mentions: [SELF] };
const FEATURE = "reminders";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

/** `answers`: he answers families here, which the centre leaves to the teachers unless a class is switched on. */
async function start(settings: Record<string, unknown> = {}, mode: "auto" | "shadow" = "auto", answers = true): Promise<TestBot> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: vnDate(2026, 12, 21, 10, 0),
    modes: { [FEATURE]: mode, "family-qa": "auto" },
    settings: { ...(answers ? { "qa.answers": true } : {}), ...settings },
  });
  const d = tb.bot.services.directory;
  const at = tb.clock.now();
  const person = { source: "person" as const, detail: "test", at };
  for (const [id, name, kind, classId] of [
    [PG, "B2.2 Minh riêng", "private", "b2-2"], [PG_OTHER, "B1.7 An riêng", "private", "b1-7"], [MG, "B2.2 NHÓM CHÍNH", "main", "b2-2"],
  ] as const) {
    d.upsertGroup({ zaloId: id, name, memberCount: 4 });
    d.classifyGroup(id, { kind, classId, confidence: 1, evidence: person });
  }
  d.setMemberRole(PG, PARENT, { role: "ph", confidence: 1, evidence: person });
  d.setMemberRole(MG, PARENT, { role: "ph", confidence: 1, evidence: person });
  d.setMemberRole(PG_OTHER, PARENT_OTHER, { role: "ph", confidence: 1, evidence: person });
  d.grantRole(GV, "gv", { classId: "b2-2" });
  const bus = tb.bot.services.commands;
  bus.register(defineAction({
    id: "fam.status", feature: FEATURE, args: z.object({}), permission: ["everyone"], family: "read", readOnly: true, noConfirm: true,
    description: { vi: "Con còn thiếu bài gì", en: "What the child is missing" }, idempotencyKey: () => `s:${Math.random()}`,
    run: () => Promise.resolve({ messageVi: "Dạ tuần này cháu đã nộp Workbook ạ.", messageEn: "This week the child handed in the Workbook." }),
  }));
  bus.register(defineAction({
    id: "fam.week", feature: FEATURE, args: z.object({}), permission: ["everyone"], family: "read", classWide: true, readOnly: true, noConfirm: true,
    description: { vi: "Tuần này lớp học gì", en: "What the class does this week" }, idempotencyKey: () => `w:${Math.random()}`,
    run: () => Promise.resolve({ messageVi: "Dạ tuần này lớp học Unit 5 ạ.", messageEn: "This week the class does Unit 5." }),
  }));
  bus.register(defineAction({
    id: "x.anyone", feature: FEATURE, args: z.object({}), permission: ["everyone"], readOnly: true, noConfirm: true,
    description: { vi: "Một câu trả lời chung", en: "A general reply" }, idempotencyKey: () => `a:${Math.random()}`,
    run: () => Promise.resolve({ messageVi: "Câu trả lời chung." }),
  }));
  bus.register(defineAction({
    id: "gv.remindStudent", feature: FEATURE, args: z.object({}), permission: ["role:gv(own-class)"], scope: () => "b2-2", reach: "thread", quietInThread: true,
    description: { vi: "Nhắc bạn trong nhóm này nộp bài", en: "Remind the student of this thread" }, idempotencyKey: () => `r:${Math.random()}`,
    run: () => Promise.resolve({ messageVi: "Minh ơi, em còn thiếu K12 tuần này nhé.", messageEn: "Minh, K12 is still missing this week." }),
  }));
  tb.familiesOn();
  return tb;
}

const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");

describe("family tools in a family's private group", () => {
  it("answer a tagged question at once, and an untagged one only after 5 minutes", async () => {
    const t = await start();
    t.ai.reply(hears(/thieu bai/), calls("fam.status"));
    await t.say(PG, PARENT, "@Linglot con em tuần này còn thiếu bài gì không ạ", TAG);
    await t.flush();
    expect(textsTo(t, PG)).toEqual(["Dạ tuần này cháu đã nộp Workbook ạ."]);

    await t.run(6 * 60_000); // no longer the same talk
    await t.say(PG, PARENT, "Con em tuần này còn thiếu bài gì không ạ?");
    await t.flush();
    expect(textsTo(t, PG)).toHaveLength(1);
    await t.run(5 * 60_000);
    await t.flush();
    expect(textsTo(t, PG)).toEqual(["Dạ tuần này cháu đã nộp Workbook ạ.", "Dạ tuần này cháu đã nộp Workbook ạ."]);
  });

  it("give one answer to several messages in a row, and only a like to one that asks nothing", async () => {
    const t = await start();
    t.ai.reply(hears(/thieu bai/), { reply: "Con còn thiếu vở ghi thôi ạ." }).reply(hears(/con vo ghi/), { reply: "Con nộp vở ghi, thầy xem ngay ạ." }).reply(hears(/se nop bai/), calls("just_like"));
    await t.say(PG, PARENT, "Con em còn thiếu bài gì không ạ?");
    await t.run(40_000);
    await t.say(PG, PARENT, "Còn vở ghi thì nộp ở đâu ạ?");
    await t.run(40_000);
    await t.say(PG, PARENT, "Cuối tuần em sẽ nộp bài đầy đủ ạ");
    await t.run(15 * 60_000);
    await t.flush();
    expect(textsTo(t, PG).filter((x) => x !== "")).toEqual(["Con nộp vở ghi, thầy xem ngay ạ."]);
    expect(t.bot.services.db.prepare("SELECT state FROM outbox WHERE idempotency_key LIKE 'like:%'").all()).toEqual([{ state: "sent" }]);
  });

  it("withdraw the queued answer when a staff member writes in the thread first", async () => {
    const t = await start();
    t.ai.reply(hears(/thieu bai/), calls("fam.status"));
    await t.say(PG, PARENT, "Con em tuần này còn thiếu bài gì không ạ?");
    await t.run(4 * 60_000);
    await t.say(PG, GV, "Để cô xem rồi báo chị nhé.");
    await t.run(15 * 60_000);
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
  });

  it("withdraw the queued answer when the person on the account answers by hand first", async () => {
    const t = await start();
    t.ai.reply(hears(/thieu bai/), calls("fam.status"));
    await t.say(PG, PARENT, "Con em tuần này còn thiếu bài gì không ạ?");
    await t.run(3 * 60_000);
    await t.say(PG, SELF, "Dạ để em kiểm tra rồi báo chị ạ.", { fromSelf: true });
    await t.run(15 * 60_000);
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
    const queued = t.bot.services.db.prepare("SELECT state FROM outbox WHERE idempotency_key LIKE 'family-answer:%'").all();
    expect(queued).toEqual([{ state: "cancelled" }]);
  });

  it("keep the queued answer when the account's own message is an echo of an outbox send", async () => {
    const t = await start();
    t.ai.reply(hears(/thieu bai/), calls("fam.status"));
    await t.say(PG, PARENT, "Con em tuần này còn thiếu bài gì không ạ?");
    await t.run(60_000);
    // Another message to this thread is being handed to the channel: the account's own message that arrives now is its echo.
    const other = t.bot.services.outbox.enqueue(
      { threadId: PG, threadKind: "group", text: "Tin nhắc của trung tâm." },
      { priority: 2, idempotencyKey: "other:echo", notBefore: new Date(t.clock.now().getTime() + 3_600_000), feature: FEATURE, correlationId: "c-echo" },
    );
    t.bot.services.db.prepare("UPDATE outbox SET state = 'sending' WHERE id = ?").run(other.id);
    await t.say(PG, SELF, "Tin nhắc của trung tâm.", { fromSelf: true });
    const queued = t.bot.services.db.prepare("SELECT state FROM outbox WHERE idempotency_key LIKE 'family-answer:%'").all();
    expect(queued).toEqual([{ state: "queued" }]);
  });

  it("are the only tools a family has: nothing else is offered or run", async () => {
    const t = await start();
    t.ai.reply(hears(/gi do/), calls("x.anyone"));
    await t.say(PG, PARENT, "@Linglot cho em hỏi gì đó", TAG);
    await t.flush();
    expect(textsTo(t, PG).join()).not.toContain("Câu trả lời chung.");
    expect(t.ai.calls.every((c) => !(c.input.system ?? "").includes("x.anyone"))).toBe(true);
  });

  it("are not there for a parent who writes in the control group", async () => {
    const t = await start();
    t.ai.reply(hears(/thieu bai/), calls("fam.status"));
    await t.say(CONTROL, PARENT, "@Linglot con em tuần này còn thiếu bài gì không ạ", TAG);
    await t.flush();
    const said = textsTo(t, CONTROL);
    expect(said.some((x) => x.includes("Workbook"))).toBe(false);
  });

  it("stay quiet while the family switch is off", async () => {
    const t = await start();
    t.bot.services.directory.setVoice(PG, false, "test");
    t.ai.reply(hears(/thieu bai/), calls("fam.status"));
    await t.say(PG, PARENT, "@Linglot con em tuần này còn thiếu bài gì không ạ", TAG);
    await t.run(15 * 60_000);
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
  });

  it("follow the action's feature mode: a draft in trial mode", async () => {
    const t = await start({}, "shadow");
    t.ai.reply(hears(/thieu bai/), calls("fam.status"));
    await t.say(PG, PARENT, "@Linglot con em tuần này còn thiếu bài gì không ạ", TAG);
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
    const drafts = t.bot.services.db.prepare("SELECT feature FROM outbox WHERE state = 'draft' AND thread_id = ?").all(PG);
    expect(drafts).toEqual([{ feature: FEATURE }]);

    await t.run(6 * 60_000);
    // A drafted answer to an untagged question is withdrawn as well when staff answer first.
    await t.say(PG, PARENT, "Con em tuần này còn thiếu bài gì không ạ?");
    await t.say(PG, GV, "Để cô xem nhé.");
    const queued = t.bot.services.db.prepare("SELECT state FROM outbox WHERE idempotency_key LIKE 'family-answer:%'").all();
    expect(queued).toEqual([{ state: "cancelled" }]);
  });
});

describe("family tools in a class main group", () => {
  it("answer nothing: posts there are the management's to approve", async () => {
    const t = await start();
    t.ai.reply(hears(/hoc gi/), calls("fam.week"));
    t.ai.reply(hears(/thieu bai/), calls("fam.status"));
    await t.say(MG, PARENT, "@Linglot tuần này các con học gì ạ", TAG);
    await t.say(MG, PARENT, "@Linglot con em còn thiếu bài gì không", TAG);
    await t.say(MG, PARENT, "tuần này các con học gì ạ");
    await t.run(15 * 60_000);
    await t.flush();
    expect(textsTo(t, MG)).toEqual([]);
  });
});

describe("as the centre has it: he only sends and likes (`qa.answers` off)", () => {
  it("answers no question, tagged or not, says no holding line, asks for no photo, and likes what he was told once it is recorded", async () => {
    const t = await start({}, "auto", false);
    const bus = t.bot.services.commands;
    const told = (id: string, result: Record<string, unknown>): void => bus.register(defineAction({
      id, feature: FEATURE, args: z.object({}), permission: ["everyone"], family: "notice", reach: "thread", noConfirm: true,
      description: { vi: "Gia đình báo một việc", en: "A family tells something" }, idempotencyKey: () => `${id}:${Math.random()}`,
      run: () => Promise.resolve({ messageVi: "Dạ thầy ghi nhận rồi ạ.", ...result }),
    }));
    told("fam.absent", {});
    told("fam.done", { messageVi: "Thầy chưa thấy ảnh vở ghi, em chụp gửi vào nhóm này giúp thầy nhé.", unlessPhotoWithin: 3 });
    t.ai.reply(hears(/thieu bai/), calls("fam.status")).reply(hears(/xin nghi/), calls("fam.absent")).reply(hears(/nop vo ghi roi/), calls("fam.done")).reply(hears(/cuoi tuan/), calls("just_like"));
    const hearts = (): number => t.channel.reactions.length;
    await t.say(PG, PARENT, "@Linglot con em tuần này còn thiếu bài gì không ạ", TAG);
    await t.say(PG, PARENT, "Con em còn thiếu bài gì không ạ?");
    await t.say(PG, PARENT, "Học phí tháng này bao nhiêu ạ?");
    await t.run(10 * 60_000);
    await t.flush();
    // Nothing recorded, nothing passed on: no like either.
    expect([textsTo(t, PG), hearts()]).toEqual([[], 0]);
    await t.say(PG, PARENT, "tối nay cho con xin nghỉ ạ");
    await t.run(10 * 60_000);
    await t.flush();
    expect([textsTo(t, PG), hearts()]).toEqual([[], 1]);
    await t.say(PG, PARENT, "em nộp vở ghi rồi mà thầy");
    await t.run(10 * 60_000);
    await t.say(PG, PARENT, "cuối tuần em nộp nốt ạ");
    await t.run(10 * 60_000);
    await t.flush();
    expect([textsTo(t, PG), hearts()]).toEqual([[], 3]);
    // In a class where he is told to answer he does, and what a colleague asks him to send is sent.
    t.bot.services.settings.setOverride("qa", "answers", true, "test", "test", "b1-7");
    await t.say(PG_OTHER, PARENT_OTHER, "Học phí tháng này bao nhiêu ạ?");
    t.ai.reply(hears(/nhac ban/), calls("gv.remindStudent"));
    await t.say(PG, GV, "@Linglot nhờ nhắc bạn làm bài với", TAG);
    await t.flush();
    expect(textsTo(t, PG_OTHER)).toEqual([HOLDING]);
    expect(textsTo(t, PG).at(-1)).toBe("Minh ơi, em còn thiếu K12 tuần này nhé.");
  });
});

const HOLDING = "Dạ thầy nhận được tin rồi ạ, thầy đã báo cô phụ trách và cô sẽ trả lời gia đình trực tiếp.";

describe("the holding line", () => {
  it("answers heat with one line when the account spoke in the thread in the last 30 minutes, else silence", async () => {
    const t = await start();
    const alerts: string[] = [];
    t.bot.services.events.on("alert.raised", (a) => void alerts.push(a.key));
    t.ai.reply(hears(/thieu bai/), calls("fam.status"));
    await t.say(PG, PARENT, "@Linglot con em tuần này còn thiếu bài gì không ạ", TAG);
    await t.flush();
    await t.say(PG, PARENT, "Tuần nào cũng báo thiếu, trung tâm làm ăn kiểu gì vậy?");
    await t.say(PG_OTHER, PARENT_OTHER, "Tuần nào cũng báo thiếu, trung tâm làm ăn kiểu gì vậy?");
    await t.say(MG, PARENT, "Trung tâm làm ăn kiểu gì vậy?");
    await t.flush();
    expect(textsTo(t, PG).at(-1)).toBe(HOLDING);
    expect(textsTo(t, PG)).toHaveLength(2);
    expect(textsTo(t, PG_OTHER)).toEqual([]);
    expect(textsTo(t, MG)).toEqual([]);
    expect(alerts.filter((k) => k.startsWith("needs-person:")).sort()).toEqual([`needs-person:${MG}`, `needs-person:${PG}`, `needs-person:${PG_OTHER}`].sort());
  });

  it("is said for fees without an earlier reply, once a day", async () => {
    const t = await start();
    await t.say(PG_OTHER, PARENT_OTHER, "Học phí tháng này bao nhiêu ạ?");
    await t.say(PG_OTHER, PARENT_OTHER, "Học phí sao chưa thấy báo ạ?");
    await t.flush();
    expect(textsTo(t, PG_OTHER)).toEqual([HOLDING]);
  });

  it("is not said when switched off", async () => {
    const t = await start({ "qa.holdingLine": false });
    await t.say(PG_OTHER, PARENT_OTHER, "Học phí tháng này bao nhiêu ạ?");
    await t.flush();
    expect(textsTo(t, PG_OTHER)).toEqual([]);
  });
});

describe("a teacher's thread request", () => {
  it("runs at once with no read-back in their own class's private group, and is sent to the shared group elsewhere", async () => {
    const t = await start();
    t.ai.reply(hears(/nhac ban/), calls("gv.remindStudent"));
    // Not the typed "nhắc bạn nộp bài" of the nudges feature: this exercises the access table with the stub above.
    await t.say(PG, GV, "@Linglot nhờ nhắc bạn làm bài với", TAG);
    await t.say(PG_OTHER, GV, "@Linglot nhờ nhắc bạn làm bài với", TAG);
    await t.flush();
    expect(textsTo(t, PG)).toEqual(["Minh ơi, em còn thiếu K12 tuần này nhé."]);
    expect(textsTo(t, PG_OTHER).join("\n")).toContain("nhóm chung");
    expect(textsTo(t, PG_OTHER).join("\n")).not.toContain("K12");
  });
});

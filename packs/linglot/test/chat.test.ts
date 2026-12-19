import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type AiInput } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { createLinglotPack } from "../src/index.js";

/** Casual conversation with Vinh on the whole bot, with the (fake) fast tier deciding and the writer tier replying. */

const CONTROL = "control";
const BQL = "bql-lan";
const GV = "gv-minh";
const SELF = "fake-account";
const TAG = { mentions: [SELF] };

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

async function start(settings: Record<string, unknown> = {}): Promise<TestBot> {
  tb = await createTestBot({ pack: createLinglotPack(), start: vnDate(2026, 12, 21, 10, 0), modes: { "control-room": "auto" }, settings });
  tb.channel.groups = [
    { id: CONTROL, name: "Điều hành thử", memberCount: 3 },
    { id: "test", name: "Nhóm thử", memberCount: 2 },
  ];
  tb.bot.services.directory.grantRole(BQL, "bql");
  tb.bot.services.directory.grantRole(GV, "gv");
  await tb.run(10 * 60_000);
  return tb;
}

const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase();
/** The intent step (fast tier) for a message matching `re`. */
const intentFor = (re: RegExp) => (i: AiInput): boolean => (i.system ?? "").includes("Actions (choose only") && re.test(fold(i.text ?? ""));
/** The chat writer (writer tier). */
const writer = (i: AiInput): boolean => (i.system ?? "").startsWith("Conversation with");
const chat = (extra: Record<string, unknown> = {}) => ({ kind: "chat", addressed: true, confidence: 0.95, reason: "test", ...extra });
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");

describe("chatting with Vinh", () => {
  it("answers a staff member's thanks with one short line, once per cooldown", async () => {
    const t = await start();
    t.ai.reply(intentFor(/cam on vinh/), chat()).reply(writer, "Dạ không có gì đâu ạ, em đang dở mấy báo cáo buổi học, xong em ăn sau 😄");
    await t.say(CONTROL, GV, "cảm ơn Vinh nhé");
    await t.flush();
    expect(textsTo(t, CONTROL)).toEqual(["Dạ không có gì đâu ạ, em đang dở mấy báo cáo buổi học, xong em ăn sau 😄"]);
    await t.say(CONTROL, BQL, "cảm ơn Vinh nhé");
    await t.flush();
    expect(textsTo(t, CONTROL)).toHaveLength(1); // the 2-minute cooldown in this thread
    expect(t.bot.services.db.prepare("SELECT kind, outcome FROM intent_log").all()).toEqual([{ kind: "chat", outcome: "chat" }, { kind: "chat", outcome: "chat" }]);
  });

  it("says nothing to untagged chatter between two staff members", async () => {
    const t = await start();
    t.ai.reply(intentFor(/an trua/), { kind: "none", addressed: false, confidence: 0.95 }).reply(intentFor(/di thoi/), { ...chat(), addressed: false });
    await t.say(CONTROL, BQL, "trưa nay ăn trưa ở đâu mọi người");
    await t.say(CONTROL, GV, "đi thôi chị ơi");
    await t.flush();
    expect(t.channel.sent).toEqual([]);
    expect(t.ai.calls.every((c) => c.method === "extract")).toBe(true);
  });

  it("says nothing to a tagged greeting while sending is stopped", async () => {
    const t = await start({ "outbox.paused": true });
    t.ai.reply(intentFor(/chao em/), chat()).reply(writer, "Dạ em chào chị ạ");
    await t.say(CONTROL, BQL, "@Linglot chào em", TAG);
    await t.flush();
    expect(t.channel.sent).toEqual([]);
  });

  it("is silent when the AI is down, and commands keep working", async () => {
    const t = await start();
    t.ai.failWith(Object.assign(new Error("no key"), { name: "AiUnavailableError" }));
    await t.say(CONTROL, BQL, "@Linglot cảm ơn em nhé", TAG);
    await t.say(CONTROL, BQL, "Linglot trạng thái");
    await t.flush();
    const replies = textsTo(t, CONTROL);
    expect(replies).toHaveLength(1);
    expect(replies[0]).toContain("phiên bản");
  });

  it("answers a question that needs facts with “I'll check” and alerts a person, whatever the writer would say", async () => {
    const t = await start();
    t.ai.reply(intentFor(/mai lop/), chat({ facts: true })).reply(writer, "Mai lớp vẫn học lúc 18:00 nhé");
    await t.say(CONTROL, GV, "Vinh ơi mai lớp B1.1 có học không");
    await t.flush();
    expect(textsTo(t, CONTROL)[0]).toContain("kiểm tra rồi báo lại");
    expect(t.channel.sent.map((m) => m.text ?? "").join("\n")).not.toContain("18:00");
    expect(t.ai.calls.some((c) => c.method === "write")).toBe(false);
    const keys = (t.bot.services.db.prepare("SELECT key FROM alerts WHERE key LIKE 'chat-check:%'").all() as { key: string }[]).map((r) => r.key);
    expect(keys).toHaveLength(1);
  });

  it("chats with a parent in their own group only when the family switch is on and they tag Vinh, up to qa.chatPerDay a day", async () => {
    const PG = "g-pg-b2-2-hien";
    const PARENT = "me-hien";
    const family = async (on: boolean): Promise<TestBot> => {
      const t = await start({ "pipeline.familyReplies": on, "chat.cooldownSeconds": 0, "qa.chatPerDay": 2 });
      const d = t.bot.services.directory;
      const evidence = { source: "person" as const, detail: "test", at: t.clock.now() };
      d.upsertGroup({ zaloId: PG, name: PG, memberCount: 4 });
      d.classifyGroup(PG, { kind: "private", classId: "B2.2", confidence: 1, evidence });
      d.setMemberRole(PG, PARENT, { role: "ph", confidence: 1, evidence });
      t.ai.reply(intentFor(/chao|cam on/), chat()).reply(writer, "Dạ em chào chị ạ");
      return t;
    };
    const off = await family(false);
    await off.say(PG, PARENT, "@Linglot chào em", TAG);
    await off.flush();
    expect(textsTo(off, PG)).toEqual([]);
    await off.close();
    tb = undefined;

    const t = await family(true);
    await t.say(PG, PARENT, "cảm ơn ạ"); // untagged: talk in the family's group is never chatted with
    await t.flush();
    expect(textsTo(t, PG)).toEqual([]);
    for (const n of [1, 2, 3]) {
      await t.say(PG, PARENT, `@Linglot chào em ${n}`, TAG);
      await t.flush();
    }
    expect(textsTo(t, PG)).toEqual(["Dạ em chào chị ạ", "Dạ em chào chị ạ"]); // qa.chatPerDay
  });
});

import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type AiInput } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { createLinglotPack } from "../src/index.js";

/**
 * Natural-language commands on the whole bot: the rules first, then the (fake) fast AI tier, with the same safety as a
 * typed command. The fake AI answers by the message text, the way a real model would be scripted in an eval.
 */

const CONTROL = "control";
const MAIN = "g-b1-1";
const BQL = "bql-lan";
const BQL2 = "bql-hoa";
const BODY = "Mai cả lớp nghỉ học nhé";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

async function start(o: { mode?: "auto" | "shadow"; settings?: Record<string, unknown> } = {}): Promise<TestBot> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: vnDate(2026, 12, 21, 10, 0),
    modes: { "control-room": o.mode ?? "auto" },
    settings: { "control-room.broadcastTargets": "main-groups", ...o.settings },
  });
  tb.channel.groups = [
    { id: CONTROL, name: "Điều hành thử", memberCount: 3 },
    { id: "test", name: "Nhóm thử", memberCount: 2 },
    { id: MAIN, name: "B1.1 NHÓM CHÍNH", memberCount: 25 },
    { id: "g-b1-2", name: "B1.2 NHÓM CHÍNH", memberCount: 25 },
  ];
  tb.bot.services.directory.grantRole(BQL, "bql");
  tb.bot.services.directory.grantRole(BQL2, "bql");
  await tb.run(10 * 60_000); // the registry's first sync classifies the groups
  return tb;
}

const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const count = (t: TestBot, sql: string): number => (t.bot.services.db.prepare(sql).get() as { n: number }).n;
const action = (id: string, confidence: number, args: Record<string, unknown> = {}) => ({ kind: "action", action: id, args, confidence, reason: "test" });
/** Matches the message the fake AI is given, ignoring accents and case. */
const says = (re: RegExp) => (input: AiInput): boolean => re.test((input.text ?? "").normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase());

describe("natural language: read-only commands", () => {
  it("answers Vietnamese with and without accents, and English, like the typed command", async () => {
    const t = await start();
    t.ai.reply(says(/gui may tin/), action("control.sentToday", 0.93)).reply(says(/how'?s the bot/), action("control.status", 0.95));
    await t.say(CONTROL, BQL, "bot ơi hôm nay gửi mấy tin rồi");
    await t.say(CONTROL, BQL, "bot oi hom nay gui may tin roi");
    await t.say(BQL, BQL, "how's the bot doing", { threadKind: "user" });
    await t.flush();
    expect(textsTo(t, CONTROL).filter((x) => x.startsWith("Hôm nay"))).toHaveLength(2);
    expect(textsTo(t, BQL).some((x) => x.includes("phiên bản"))).toBe(true);
    expect(t.ai.calls).toHaveLength(3);
  });

  it("never asks the AI when a rule already understood the message", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "bot trạng thái");
    await t.say(CONTROL, BQL, "bot trangj thais");
    await t.flush();
    expect(textsTo(t, CONTROL).filter((x) => x.includes("phiên bản"))).toHaveLength(2);
    expect(t.ai.calls).toEqual([]);
  });

  it("asks “Did you mean…?” when the AI is only fairly sure, and runs it on that person's 'đúng'", async () => {
    const t = await start();
    t.ai.reply(says(/may con bot on khong/), action("control.status", 0.7));
    await t.say(CONTROL, BQL, "bot ơi mấy con bot ổn không");
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("Ý cô là “Trạng thái”? Trả lời 'đúng'.");
    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("phiên bản");
  });
});

describe("natural language: commands that change something", () => {
  it("reads a broadcast back word for word, and runs it only after the same person's 'đúng', still behind its #A approval", async () => {
    const t = await start();
    t.ai.reply(says(/nhan lop/), action("control.broadcast", 0.96, { targets: "B1.1, B1.2", text: BODY }));
    await t.say(CONTROL, BQL, `bot ơi nhắn lớp B1.1 với B1.2 là ${BODY}`);
    await t.flush();
    const readBack = textsTo(t, CONTROL).at(-1) ?? "";
    expect(readBack).toContain(`Cô muốn:\ngửi các nhóm B1.1, B1.2: ${BODY}\nTrả lời 'đúng' để làm.`);
    expect(readBack).toContain(`You want:\nsend to groups B1.1, B1.2: ${BODY}\nReply 'correct' to do it.`);
    expect(count(t, "SELECT COUNT(*) AS n FROM asks")).toBe(0);

    // Someone else's yes does nothing.
    await t.say(CONTROL, BQL2, "đúng");
    await t.flush();
    expect(count(t, "SELECT COUNT(*) AS n FROM asks")).toBe(0);
    expect(textsTo(t, CONTROL).some((x) => x.includes("Xem trước"))).toBe(false);

    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Xem trước")) ?? "";
    expect(preview).toContain(BODY);
    expect(preview).toMatch(/#A\d+/);
    expect(count(t, "SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    expect(textsTo(t, MAIN)).toEqual([]);

    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(10 * 60_000);
    expect(textsTo(t, MAIN)).toEqual([BODY]);
  });

  it("stops sending only after 'đúng', and the AI's certainty does not change that", async () => {
    const t = await start();
    t.ai.reply(says(/tam dung het/), action("control.stopSending", 1));
    await t.say(CONTROL, BQL, "bot tạm dừng hết đi");
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("Cô muốn:\ndừng gửi\nTrả lời 'đúng' để làm.");
    expect(textsTo(t, CONTROL).some((x) => x.startsWith("Đã dừng gửi"))).toBe(false);
    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.startsWith("Đã dừng gửi"))).toBe(true);
  });

  it("keeps the trial mode: a confirmed broadcast in shadow only shows a draft", async () => {
    const t = await start({ mode: "shadow" });
    t.ai.reply(says(/nhan lop/), action("control.broadcast", 0.96, { targets: "B1.1", text: BODY }));
    await t.say(CONTROL, BQL, `bot nhắn lớp B1.1 là ${BODY}`);
    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    const drafts = t.bot.services.db.prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND feature = 'control-room'").all() as { message_json: string }[];
    expect(drafts.some((d) => d.message_json.includes("Xem trước") && d.message_json.includes(BODY))).toBe(true);
    expect(count(t, "SELECT COUNT(*) AS n FROM asks")).toBe(0);
    await t.run(10 * 60_000);
    expect(textsTo(t, MAIN)).toEqual([]);
  });

  it("shows the exact command to type when the AI rewrote the words to send", async () => {
    const t = await start();
    t.ai.reply(says(/nhan lop/), action("control.broadcast", 0.96, { targets: "B1.1", text: "Tomorrow the class is off." }));
    await t.say(CONTROL, BQL, `bot nhắn lớp B1.1 là ${BODY}`);
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("Ý cô là “Gửi thông báo tới các nhóm”? Lệnh này cần gõ đúng mẫu");
    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Xem trước"))).toBe(false);
  });

  it("never offers a command the person may not use", async () => {
    const t = await start();
    t.bot.services.directory.grantRole("tro-giang", "staff");
    await t.say("tro-giang", "tro-giang", "bot ơi tạm dừng hết đi", { threadKind: "user" });
    await t.flush();
    const offered = t.ai.calls.map((c) => c.input.system ?? "").join("\n");
    expect(offered).toContain("registry.sync");
    expect(offered).not.toContain("control.stopSending");
    expect(offered).not.toContain("control.broadcast");
  });
});

describe("natural language: when the AI is not asked or not there", () => {
  it("never sends ordinary group chat to the AI", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "hôm nay trời đẹp quá");
    await t.say(MAIN, "phu-huynh", "bot ơi cho hỏi mai lớp có học không");
    await t.say(BQL, "nguoi-la", "bot ơi tình hình sao", { threadKind: "user" });
    await t.flush();
    expect(t.ai.calls).toEqual([]);
    expect(t.channel.sent).toEqual([]);
  });

  it("asks the AI about control-room talk that names the bot, and stays quiet when it finds no command", async () => {
    const t = await start();
    t.ai.reply(says(/hom nay bot gui/), action("control.sentToday", 0.9)).reply(says(/con bot nay/), { kind: "none", confidence: 0.9 });
    await t.say(CONTROL, BQL, "hôm nay bot gửi mấy tin rồi");
    await t.say(CONTROL, BQL, "con bot này dễ thương ghê");
    await t.flush();
    expect(t.ai.calls).toHaveLength(2);
    expect(textsTo(t, CONTROL)).toHaveLength(1);
    expect(textsTo(t, CONTROL)[0]).toMatch(/^Hôm nay/);
  });

  it("keeps the rules' behaviour when the AI fails, with no error shown", async () => {
    const t = await start();
    t.ai.failWith(new Error("503 from the provider"));
    await t.say(CONTROL, BQL, "bot trạng thái");
    await t.say(CONTROL, BQL, "bot ơi kể chuyện cười đi");
    await t.flush();
    const replies = textsTo(t, CONTROL);
    expect(replies).toHaveLength(2);
    expect(replies[0]).toContain("phiên bản");
    expect(replies[1]).toMatch(/^(Mình chưa hiểu|Mình là trợ lý)/);
    expect(replies.join("\n")).not.toMatch(/503|provider|lỗi/i);
    expect(t.bot.services.db.prepare("SELECT kind, outcome FROM intent_log").all()).toEqual([{ kind: "failed", outcome: "Error" }]);
  });

  it("does not call the AI when natural language is switched off", async () => {
    const t = await start({ settings: { "commands.naturalLanguage": false } });
    await t.say(CONTROL, BQL, "bot ơi hôm nay gửi mấy tin rồi");
    await t.flush();
    expect(t.ai.calls).toEqual([]);
  });

  it("answers an out-of-scope request the way it answers any message it does not understand", async () => {
    const t = await start();
    t.ai.reply(says(/tra sua/), { kind: "none", confidence: 0.97 });
    await t.say(CONTROL, BQL, "bot ơi đặt giùm cô ly trà sữa");
    await t.flush();
    expect(textsTo(t, CONTROL)).toHaveLength(1);
    expect(count(t, "SELECT COUNT(*) AS n FROM asks")).toBe(0);
    expect(t.bot.services.db.prepare("SELECT kind, action, outcome FROM intent_log").all()).toEqual([{ kind: "none", action: null, outcome: "none" }]);
  });
});

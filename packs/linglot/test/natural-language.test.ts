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
/** The account itself: a tag (@Linglot) is a mention of this id. */
const SELF = "fake-account";
const TAG = { mentions: [SELF] };

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

async function start(o: { mode?: "auto" | "shadow"; settings?: Record<string, unknown>; at?: Date } = {}): Promise<TestBot> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: o.at ?? vnDate(2026, 12, 21, 10, 0),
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
const action = (id: string, confidence: number, args: Record<string, unknown> = {}) => ({ kind: "action", addressed: true, action: id, args, confidence, reason: "test" });
/** Matches the message the fake AI is given, ignoring accents and case. */
const says = (re: RegExp) => (input: AiInput): boolean => re.test((input.text ?? "").normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase());

describe("natural language: read-only commands", () => {
  it("answers Vietnamese with and without accents, and English, like the typed command", async () => {
    const t = await start();
    t.ai.reply(says(/gui may tin/), action("control.sentToday", 0.93)).reply(says(/how'?s everything/), action("control.status", 0.95));
    await t.say(CONTROL, BQL, "@Linglot hôm nay gửi mấy tin rồi", TAG);
    await t.say(CONTROL, BQL, "vinh oi hom nay gui may tin roi");
    await t.say(BQL, BQL, "how's everything running?", { threadKind: "user" });
    await t.flush();
    expect(textsTo(t, CONTROL).filter((x) => x.startsWith("Hôm nay"))).toHaveLength(2);
    expect(textsTo(t, BQL).some((x) => x.includes("phiên bản"))).toBe(true);
    expect(t.ai.calls).toHaveLength(3);
  });

  it("never asks the AI when a rule already understood the message", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot trạng thái");
    await t.say(CONTROL, BQL, "@Linglot trangj thais", TAG);
    await t.flush();
    expect(textsTo(t, CONTROL).filter((x) => x.includes("phiên bản"))).toHaveLength(2);
    expect(t.ai.calls).toEqual([]);
  });

  it("asks “Did you mean…?” when the AI is only fairly sure, and runs it on that person's 'đúng'", async () => {
    const t = await start();
    t.ai.reply(says(/may tinh on khong/), action("control.status", 0.7));
    await t.say(CONTROL, BQL, "@Linglot máy tính ổn không em", TAG);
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
    await t.say(CONTROL, BQL, `@Linglot nhắn lớp B1.1 với B1.2 là ${BODY}`, TAG);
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
    await t.say(CONTROL, BQL, "Vinh tạm dừng hết đi");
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
    await t.say(CONTROL, BQL, `Linglot nhắn lớp B1.1 là ${BODY}`);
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
    await t.say(CONTROL, BQL, `Linglot nhắn lớp B1.1 là ${BODY}`);
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("Ý cô là “Gửi thông báo tới các nhóm”? Lệnh này cần gõ đúng mẫu");
    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Xem trước"))).toBe(false);
  });

  it("never offers a command the person may not use", async () => {
    const t = await start();
    t.bot.services.directory.grantRole("tro-giang", "staff");
    await t.say("tro-giang", "tro-giang", "tạm dừng hết đi em", { threadKind: "user" });
    await t.flush();
    const offered = t.ai.calls.map((c) => c.input.system ?? "").join("\n");
    expect(offered).toContain("registry.sync");
    expect(offered).not.toContain("control.stopSending");
    expect(offered).not.toContain("control.broadcast");
  });
});

describe("natural language: when the AI is not asked or not there", () => {
  it("never sends chat outside the control and test groups to the AI, nor a stranger's message", async () => {
    const t = await start();
    await t.say(MAIN, "phu-huynh", "Vinh ơi cho hỏi mai lớp có học không");
    await t.say(BQL, "nguoi-la", "Vinh ơi tình hình sao", { threadKind: "user" });
    await t.say(CONTROL, "nguoi-la", "tình hình sao rồi mọi người");
    await t.flush();
    expect(t.ai.calls).toEqual([]);
    expect(t.channel.sent).toEqual([]);
  });

  it("reads untagged control-group talk, answers only a plain command and stays quiet otherwise", async () => {
    const t = await start();
    t.ai
      .reply(says(/hom nay gui may tin/), action("control.sentToday", 0.9))
      .reply(says(/troi dep/), { kind: "none", addressed: false, confidence: 0.95 })
      .reply(says(/on khong/), action("control.status", 0.7))
      .reply(says(/dung gui chac/), action("control.stopSending", 0.7))
      .reply(says(/lam cai do/), { kind: "clarify", addressed: true, confidence: 0.3 });
    await t.say(CONTROL, BQL, "hôm nay gửi mấy tin rồi em");
    await t.say(CONTROL, BQL, "hôm nay trời đẹp quá");
    await t.say(CONTROL, BQL, "máy chạy ổn không");
    await t.say(CONTROL, BQL, "dừng gửi chắc không cần đâu");
    await t.say(CONTROL, BQL, "làm cái đó đi");
    await t.flush();
    expect(t.ai.calls).toHaveLength(5);
    expect(textsTo(t, CONTROL)).toHaveLength(1);
    expect(textsTo(t, CONTROL)[0]).toMatch(/^Hôm nay/);
  });

  it("no longer takes “bot …” as an address: only Vinh's or Linglot's name, a tag, a reply or a DM", async () => {
    const t = await start();
    t.ai.reply(says(/^bot oi/), { kind: "clarify", addressed: false, confidence: 0.3 }).reply(says(/tinh hinh sao/), { kind: "clarify", addressed: true, confidence: 0.3 });
    await t.say(CONTROL, BQL, "bot ơi tình hình sao");
    await t.flush();
    expect(t.channel.sent).toEqual([]);
    await t.say(CONTROL, BQL, "Vinh ơi tình hình sao");
    await t.flush();
    expect(textsTo(t, CONTROL)).toHaveLength(1);
  });

  it("keeps the rules' behaviour when the AI fails, with no error shown", async () => {
    const t = await start();
    t.ai.failWith(new Error("503 from the provider"));
    await t.say(CONTROL, BQL, "Linglot trạng thái");
    await t.say(CONTROL, BQL, "@Linglot kể chuyện cười đi", TAG);
    await t.flush();
    const replies = textsTo(t, CONTROL);
    expect(replies).toHaveLength(2);
    expect(replies[0]).toContain("phiên bản");
    expect(replies[1]).toMatch(/^(Em chưa hiểu|Em là Vinh)/);
    expect(replies.join("\n")).not.toMatch(/503|provider|lỗi/i);
    expect(t.bot.services.db.prepare("SELECT kind, outcome FROM intent_log").all()).toEqual([{ kind: "failed", outcome: "Error" }]);
  });

  it("does not call the AI when natural language is switched off", async () => {
    const t = await start({ settings: { "commands.naturalLanguage": false } });
    await t.say(CONTROL, BQL, "@Linglot hôm nay gửi mấy tin rồi", TAG);
    await t.flush();
    expect(t.ai.calls).toEqual([]);
  });

  it("answers an out-of-scope request the way it answers any message it does not understand", async () => {
    const t = await start();
    t.ai.reply(says(/tra sua/), { kind: "none", confidence: 0.97 });
    await t.say(CONTROL, BQL, "@Linglot đặt giùm cô ly trà sữa", TAG);
    await t.flush();
    expect(textsTo(t, CONTROL)).toHaveLength(1);
    expect(count(t, "SELECT COUNT(*) AS n FROM asks")).toBe(0);
    expect(t.bot.services.db.prepare("SELECT kind, action, outcome FROM intent_log").all()).toEqual([{ kind: "none", action: null, outcome: "none" }]);
  });
});

describe("the typing bubble", () => {
  it("shows while Linglot answers someone who addressed it, and not for untagged talk or scheduled posts", async () => {
    const t = await start({ at: vnDate(2026, 12, 21, 7, 0) });
    t.ai.reply(says(/hom nay gui may tin/), action("control.sentToday", 0.9)).reply(says(/troi dep/), { kind: "none", addressed: false, confidence: 0.95 });
    t.channel.typings = [];
    await t.say(CONTROL, BQL, "@Linglot hôm nay gửi mấy tin rồi", TAG);
    await t.say(BQL, BQL, "trạng thái", { threadKind: "user" });
    expect(t.channel.typings.map((x) => [x.threadId, x.threadKind])).toEqual([[CONTROL, "group"], [BQL, "user"]]);
    await t.say(CONTROL, BQL2, "hôm nay trời đẹp quá");
    await t.run(25 * 60_000); // the morning message at 07:30 is a scheduled post
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.startsWith("Tin buổi sáng"))).toBe(true);
    expect(t.channel.typings).toHaveLength(2);
  });

  it("is never shown while sending is stopped, and its failure never stops the reply", async () => {
    const t = await start();
    t.channel.typingError = new Error("Zalo refused the typing event");
    await t.say(CONTROL, BQL, "Linglot trạng thái");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("phiên bản"))).toBe(true);
    t.channel.typingError = undefined;
    await t.say(CONTROL, BQL, "dừng gửi");
    await t.flush();
    t.channel.typings = [];
    await t.run(10_000);
    await t.say(CONTROL, BQL, "Linglot trạng thái");
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("phiên bản");
    expect(t.channel.typings).toEqual([]);
  });

  it("is not counted as a send", async () => {
    const t = await start();
    const before = count(t, "SELECT COUNT(*) AS n FROM outbox");
    t.channel.typings = [];
    await t.say(CONTROL, BQL, "Linglot trạng thái");
    await t.flush();
    expect(t.channel.typings).toHaveLength(1);
    expect(count(t, "SELECT COUNT(*) AS n FROM outbox") - before).toBe(1); // the reply only
  });
});

describe("Vinh: the person the account answers for", () => {
  it("answers a message that speaks to Vinh wherever his name stands, and leaves the city alone", async () => {
    const t = await start();
    t.ai
      .reply(says(/mua to/), { kind: "none", addressed: false, confidence: 0.95 })
      .reply(says(/o vinh hay online/), { kind: "none", addressed: false, confidence: 0.95 })
      .reply(says(/nho vinh check/), action("control.sentToday", 0.92))
      .reply(says(/nhe vinh/), action("control.status", 0.9));
    await t.say(CONTROL, BQL, "Vinh hôm nay mưa to quá");
    await t.say(CONTROL, BQL2, "lớp ở Vinh hay online vậy chị");
    await t.flush();
    expect(t.channel.sent).toEqual([]);
    await t.say(CONTROL, BQL, "cô nhờ Vinh check hôm nay gửi mấy tin rồi");
    await t.say(CONTROL, BQL, "kiểm tra máy giúp cô nhé Vinh");
    await t.flush();
    expect(textsTo(t, CONTROL)).toHaveLength(2);
    expect(textsTo(t, CONTROL)[0]).toMatch(/^Hôm nay/);
    expect(textsTo(t, CONTROL)[1]).toContain("phiên bản");
    expect(t.ai.calls.every((c) => (c.input.system ?? "").includes("Account speaks as: Vinh"))).toBe(true);
  });

  it("speaks as Vinh: “em” by default, and as the persona set on the dashboard", async () => {
    const t = await start();
    t.ai.failWith(new Error("AI off"));
    await t.say(CONTROL, BQL, "@Linglot kể chuyện cười đi", TAG);
    await t.flush();
    const help = textsTo(t, CONTROL).at(-1) ?? "";
    expect(help).toMatch(/^Em (chưa hiểu|là Vinh)/);
    expect(help).not.toMatch(/\bbot\b|\{\{/i);
    t.bot.services.settings.setOverride("persona", "selfPronoun", "mình", "admin-page", "test");
    t.bot.services.settings.setOverride("persona", "name", "Nam", "admin-page", "test");
    await t.say(CONTROL, BQL, "@Linglot kể chuyện cười đi", TAG);
    await t.say(CONTROL, "thanh-vien", "@Linglot giúp", TAG);
    await t.flush();
    expect(textsTo(t, CONTROL).at(-2)).toMatch(/^Mình chưa hiểu/);
    expect(textsTo(t, CONTROL).at(-1)).toMatch(/^Mình là Nam ở Linglot/);
    // The persona's name addresses the account too.
    await t.say(CONTROL, BQL, "Nam trạng thái");
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("phiên bản");
  });

  it("never answers “are you a bot?”: silence in the thread and an alert for the person to answer", async () => {
    const t = await start();
    // A message with only the name goes to the model, which judges it a sincere question.
    t.ai.reply(says(/em la bot/), { kind: "human", addressed: true, confidence: 0.9 });
    await t.say(CONTROL, BQL, "Vinh ơi em là bot à?");
    await t.say(BQL, BQL, "is this an automated account? máy trả lời hả", { threadKind: "user" });
    await t.flush();
    expect(t.channel.sent).toEqual([]);
    const alerts = t.bot.services.db.prepare("SELECT key, title_vi, detail_vi FROM alerts WHERE key LIKE 'persona-question:%' ORDER BY key").all() as { key: string; title_vi: string; detail_vi: string }[];
    expect(alerts.map((a) => a.key)).toEqual([`persona-question:${BQL}`, `persona-question:${CONTROL}`]);
    expect(alerts[1]!.detail_vi).toBe("Nhờ anh Vinh trả lời trực tiếp: Điều hành thử.");
    // "Who are you" is not about automation: it is answered as Vinh.
    t.ai.failWith(new Error("AI off"));
    await t.say(CONTROL, BQL, "@Linglot em là ai vậy", TAG);
    await t.flush();
    expect(textsTo(t, CONTROL)).toHaveLength(1);
  });

  it("keeps out of a thread for ten minutes after Vinh typed there himself, except read-only commands in the control group", async () => {
    const t = await start();
    t.ai.reply(says(/tam dung/), action("control.stopSending", 0.95));
    await t.say(BQL, SELF, "Dạ em xem ngay ạ", { threadKind: "user", fromSelf: true });
    await t.say(CONTROL, SELF, "Để em kiểm tra", { fromSelf: true });
    await t.say(BQL, BQL, "trạng thái", { threadKind: "user" });
    await t.say(CONTROL, BQL, "Vinh tạm dừng hết đi");
    await t.say(CONTROL, BQL, "trạng thái");
    await t.flush();
    expect(textsTo(t, BQL)).toEqual([]);
    expect(textsTo(t, CONTROL)).toHaveLength(1);
    expect(textsTo(t, CONTROL)[0]).toContain("phiên bản");
    await t.run(11 * 60_000);
    await t.say(BQL, BQL, "trạng thái", { threadKind: "user" });
    await t.flush();
    expect(textsTo(t, BQL).at(-1)).toContain("phiên bản");
  });
});

describe("review fixes", () => {
  it("never reads back a side effect from untagged talk, and a conversational yes never runs one", async () => {
    const t = await start();
    t.ai.reply(says(/tin hen gio/), action("control.cancelHeld", 0.95)).reply(says(/tam dung/), action("control.stopSending", 0.95));
    await t.say(CONTROL, BQL, "mấy tin hẹn giờ tối nay hủy hết đi em");
    await t.say(CONTROL, BQL, "tạm dừng hết đi em");
    await t.say(CONTROL, BQL, "phải rồi em");
    await t.flush();
    expect(t.ai.calls).toHaveLength(2);
    expect(t.channel.sent).toEqual([]);
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action IN ('control.cancelHeld', 'control.stopSending')").get()).toEqual({ n: 0 });
  });

  it("runs a read-back of a side effect only on 'đúng' / 'correct', not on 'phải rồi'", async () => {
    const t = await start();
    t.ai.reply(says(/tam dung/), action("control.stopSending", 0.95));
    await t.say(CONTROL, BQL, "Vinh tạm dừng hết đi");
    await t.say(CONTROL, BQL, "phải rồi em");
    await t.flush();
    expect(textsTo(t, CONTROL)).toHaveLength(1);
    expect(textsTo(t, CONTROL).some((x) => x.startsWith("Đã dừng gửi"))).toBe(false);
    await t.say(CONTROL, BQL, "Vinh tạm dừng hết đi");
    await t.say(CONTROL, BQL, "dạ đúng ạ");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.startsWith("Đã dừng gửi"))).toBe(true);
  });

  it("does not stand back after the account's own reaction", async () => {
    const t = await start();
    await t.say(BQL, SELF, "", { threadKind: "user", fromSelf: true, kind: "reaction", reaction: { emoji: "👍", targetMsgId: "x1" } });
    await t.say(BQL, BQL, "trạng thái", { threadKind: "user" });
    await t.flush();
    expect(textsTo(t, BQL).at(-1)).toContain("phiên bản");
  });

  it("leaves a message that only names Vinh to the model: no regex verdict, no typing before silence", async () => {
    const t = await start();
    t.ai.reply(says(/tin tu dong/), { kind: "none", addressed: false, confidence: 0.9 });
    t.channel.typings = [];
    await t.say(CONTROL, BQL, "Vinh ơi tin kia là tin tự động à");
    await t.say(CONTROL, BQL, "@Linglot em là bot à?", TAG);
    await t.flush();
    expect(t.ai.calls).toHaveLength(1);
    const keys = (t.bot.services.db.prepare("SELECT key FROM alerts WHERE key LIKE 'persona-question:%'").all() as { key: string }[]).map((r) => r.key);
    expect(keys).toEqual([`persona-question:${CONTROL}`]);
    expect(t.channel.typings).toEqual([]);
    expect(t.channel.sent).toEqual([]);
  });

  it("with the AI down, a message starting with “Vinh” gets no typo guess and no “Did you mean…?”; exact commands still run", async () => {
    const t = await start();
    t.ai.failWith(new Error("AI off"));
    await t.say(CONTROL, BQL, "Vinh trangj thais");
    await t.say(CONTROL, BQL, "Vinh hôm nay mưa to quá");
    await t.flush();
    expect(t.channel.sent).toEqual([]);
    await t.say(CONTROL, BQL, "Vinh trạng thái");
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("phiên bản");
  });

  it("forgets the old name when the persona's name changes", async () => {
    const t = await start();
    t.ai.failWith(new Error("AI off"));
    t.bot.services.settings.setOverride("persona", "name", "Nam", "admin-page", "test");
    await t.say(CONTROL, BQL, "Vinh trạng thái");
    await t.flush();
    expect(t.channel.sent).toEqual([]);
    await t.say(CONTROL, BQL, "Nam trạng thái");
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("phiên bản");
  });
});

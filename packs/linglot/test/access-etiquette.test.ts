import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { defineAction, vnDate } from "@linglot/core";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack } from "../src/index.js";

/**
 * The access layers and place etiquette on the whole bot (docs/design/2026-12-19-vinh-conduct.md): management commands
 * anywhere, details by DM in front of families; staff are sent to the shared group; impostors and families get nothing.
 */

const CONTROL = "control";
const MAIN = "g-b1-1";
const BQL = "bql-lan";
const GV = "gv-an";
const SELF = "fake-account";
const TAG = { mentions: [SELF] };
const DM = { threadKind: "user" as const };

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

async function start(settings: Record<string, unknown> = {}): Promise<TestBot> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: vnDate(2026, 12, 21, 10, 0),
    modes: { "control-room": "auto" },
    settings: { "control-room.broadcastTargets": "main-groups", ...settings },
  });
  tb.channel.groups = [
    { id: CONTROL, name: "Điều hành thử", memberCount: 3 },
    { id: "test", name: "Nhóm thử", memberCount: 2 },
    { id: MAIN, name: "B1.1 NHÓM CHÍNH", memberCount: 25 },
  ];
  tb.bot.services.directory.grantRole(BQL, "bql");
  tb.bot.services.directory.grantRole(GV, "gv");
  await tb.run(10 * 60_000);
  tb.confirmGroups();
  return tb;
}

const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");

describe("management in a class group", () => {
  it("is carried out: a typed command runs, the result goes by DM, and nothing is said in front of the families", async () => {
    const t = await start();
    t.ai.reply(hears(/dung gui/), calls("control.stopSending"));
    await t.say(MAIN, BQL, "@Linglot dừng gửi", TAG);
    await t.flush();
    expect(textsTo(t, MAIN)).toEqual([]);
    expect(textsTo(t, BQL).some((x) => x.startsWith("Đã dừng gửi"))).toBe(true);
  });

  it("in natural words: nothing is said in the class group, the read-back comes by DM (with the manager's own title), and one yes there is enough", async () => {
    const t = await start({ "persona.titles": { [BQL]: "cô" } });
    t.ai.reply(hears(/nhan lop/), calls("control.broadcast", { targets: "B1.1", text: "Mai cả lớp nghỉ học nhé" }));
    await t.say(MAIN, BQL, "Vinh ơi nhắn lớp B1.1 là Mai cả lớp nghỉ học nhé");
    await t.flush();
    expect(textsTo(t, MAIN)).toEqual([]);
    const readBack = textsTo(t, BQL).at(-1) ?? "";
    expect(readBack).toContain("Dạ cô vừa nhắn trong nhóm B1.1 NHÓM CHÍNH:");
    expect(readBack).toContain("Cô nhắn “ok” ở đây để em làm nhé.");

    await t.say(BQL, BQL, "đúng", DM);
    await t.flush();
    await t.run(10 * 60_000);
    expect([CONTROL, BQL, MAIN].flatMap((x) => textsTo(t, x)).some((x) => /#A\d+/.test(x))).toBe(false); // nobody is asked twice
    expect(textsTo(t, MAIN)).toEqual(["Mai cả lớp nghỉ học nhé"]);
  });
});

describe("staff and others", () => {
  it("reads back a teacher's change to one class asked by DM (scenarios §3), and waits for 'đúng'", async () => {
    const t = await start();
    t.bot.services.commands.register(defineAction({
      id: "x.remindClass", feature: "control-room", args: z.object({}), permission: ["role:gv"], reach: "class",
      description: { vi: "Nhắc lớp", en: "Remind a class" }, idempotencyKey: () => "r", run: () => Promise.resolve({ messageVi: "Đã nhắc." }),
    }));
    t.ai.reply(hears(/nhac lop/), calls("x.remindClass"));
    await t.say(GV, GV, "Vinh nhắc lớp B1.1 làm bài nhé", DM);
    await t.flush();
    const said = textsTo(t, GV);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("Nhắc lớp");
    expect(said[0]).not.toContain("nhóm chung");
  });

  it("sends a staff change wider than one class asked by DM to the shared group, as a colleague would", async () => {
    const t = await start();
    t.bot.services.directory.grantRole("cm-b", "chuyen_mon");
    t.bot.services.commands.register(defineAction({
      id: "x.remindAll", feature: "control-room", args: z.object({}), permission: ["role:chuyen_mon"], reach: "multi",
      description: { vi: "Nhắc mọi lớp", en: "Remind every class" }, idempotencyKey: () => "r", run: () => Promise.resolve({ messageVi: "Đã nhắc." }),
    }));
    t.ai.reply(hears(/nhac moi lop/), calls("x.remindAll"));
    await t.say("cm-b", "cm-b", "Vinh nhắc mọi lớp làm bài nhé", DM);
    await t.flush();
    const said = textsTo(t, "cm-b");
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("Dạ thầy cô nhắn việc này trong nhóm chung giúp em nhé, để mọi người cùng nắm ạ.");
  });

  it("gives a renamed impostor nothing: identity is the Zalo id, never the display name", async () => {
    const t = await start();
    t.ai.reply(hears(/dung gui/), calls("control.stopSending"));
    await t.say(CONTROL, "stranger", "@Linglot dừng gửi", { ...TAG, senderName: "Thu Hà" });
    await t.say(MAIN, "stranger", "@Linglot dừng gửi", { ...TAG, senderName: "Thu Hà" });
    await t.flush();
    const direct = await t.bot.services.commands.run({ action: "control.stopSending", args: {}, requester: { kind: "person", zaloId: "stranger", threadId: CONTROL }, reason: "test" });
    expect(direct.status).toBe("denied");
    expect(textsTo(t, MAIN)).toEqual([]);
    expect(t.channel.sent.some((m) => (m.text ?? "").startsWith("Đã dừng gửi"))).toBe(false);
  });

  it("never posts an approval code in a family group, even when an action aims one there", async () => {
    const t = await start();
    t.bot.services.asks.openApproval({
      approver: { threadId: MAIN }, textVi: "Duyệt việc thử?", textEn: "Approve the test?",
      continuation: { action: "control.status", args: {}, requester: { kind: "admin-page" }, reason: "test" },
    });
    await t.flush();
    expect(textsTo(t, MAIN)).toEqual([]);
    expect(textsTo(t, CONTROL).some((x) => x.includes("Duyệt việc thử?"))).toBe(true);
  });
});

describe("the guide", () => {
  it("gives an overview of what this person can do, and the details of one task", async () => {
    const t = await start();
    t.ai.reply(hears(/^huong dan$/), calls("control.help")).reply(hears(/huong dan dung gui/), calls("control.help", { topic: "dừng gửi" }));
    await t.say(CONTROL, BQL, "hướng dẫn");
    await t.say(CONTROL, BQL, "hướng dẫn dừng gửi");
    await t.flush();
    const [overview, topic] = textsTo(t, CONTROL).slice(-2);
    expect(overview).toContain("Em giúp thầy cô được những việc này:");
    expect(overview).toContain("- Thêm nhóm của một lớp: “thêm nhóm lớp B1.9”");
    expect(topic).toContain("Cách gõ: “dừng gửi”");
    expect(topic).toContain("Vinh tạm dừng hết đi");
    expect(topic).toContain("Dùng được ở: nhắn riêng, nhóm điều hành");
  });

  it("never lists what the person may not use", async () => {
    const t = await start();
    await t.say(GV, GV, "hướng dẫn", DM);
    await t.flush();
    const text = textsTo(t, GV).at(-1) ?? "";
    expect(text).not.toContain("Dừng gửi");
    expect(text).not.toContain("Gửi các nhóm");
  });
});

describe("a GV by direct message, with a role in one class only (scenarios §3)", () => {
  const LAN = "gv-lan";
  async function gvStart(): Promise<TestBot> {
    tb = await createTestBot({
      pack: createLinglotPack(),
      start: vnDate(2026, 12, 22, 10, 0),
      modes: { "control-room": "auto", handoff: "auto", "class-insight": "auto" },
      settings: {},
    });
    const s = tb.bot.services;
    new ClassStore({ db: s.db, clock: tb.clock, directory: s.directory, emit: () => {} }).upsert("B2.2", { gvId: LAN, startDate: "2026-09-07" }, "test");
    s.directory.grantRole(LAN, "gv", { classId: "B2.2" });
    await tb.run(10 * 60_000);
    return tb;
  }
  const refused = (texts: string[]): boolean => texts.some((x) => x.startsWith("Dạ việc này") || x.includes("nhóm chung"));

  it("answers “Hướng dẫn” with the guide, not a refusal", async () => {
    const t = await gvStart();
    t.ai.reply(hears(/huong dan/), calls("control.help"));
    await t.say(LAN, LAN, "Hướng dẫn", DM);
    await t.flush();
    const said = textsTo(t, LAN);
    expect(said.length).toBeGreaterThan(0);
    expect(refused(said), said.join("\n")).toBe(false);
  });

  it("answers “Phụ huynh nào đang chờ trả lời?” for her class, named nowhere", async () => {
    const t = await gvStart();
    t.ai.reply(hears(/phu huynh nao/), calls("watch.unanswered"));
    await t.say(LAN, LAN, "Phụ huynh nào đang chờ trả lời?", DM);
    await t.flush();
    const said = textsTo(t, LAN);
    expect(said.join("\n")).toContain("Hiện không có tin nào của gia đình đang chờ trả lời.");
  });

  it("answers “Lớp mình tuần này thế nào?” about her class, and reads back a change to it", async () => {
    const t = await gvStart();
    t.ai.reply(hears(/lop minh/), { reply: "Lớp B2.2 tuần này chưa có bài nào giao ạ." });
    await t.say(LAN, LAN, "Lớp mình tuần này thế nào?", DM);
    await t.flush();
    let said = textsTo(t, LAN);
    expect(said.length).toBeGreaterThan(0);
    expect(refused(said), said.join("\n")).toBe(false);
    expect(said.join("\n")).toContain("B2.2");
    const before = said.length;
    t.ai.reply(hears(/nhac lop/), calls("homework.remindClass"));
    await t.say(LAN, LAN, "Vinh nhắc lớp nộp bài giúp chị", DM);
    await t.flush();
    said = textsTo(t, LAN).slice(before);
    expect(said).toHaveLength(1);
    expect(refused(said), said.join("\n")).toBe(false);
    expect(said[0]).toContain("B2.2");
  });
});

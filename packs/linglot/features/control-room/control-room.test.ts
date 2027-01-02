import { fileURLToPath } from "node:url";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ChannelSendError, lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type MachineConfig, type Mode } from "@linglot/core";
import { calls, createTestBot, isTurn, messageOf, says, type TestBot } from "@linglot/testkit/test-bot";
import { createLinglotPack } from "../../src/index.js";
import { packMigrations } from "../../src/migrations.js";
import { controlRoomMigrations } from "./migrations.js";
import { CONTROL_ROOM_DEFAULTS } from "./settings.js";

const CONTROL = "control";
const TEST = "test";
const BQL = "bql-lan";
const ADMIN = "tri-admin";
const OUTSIDER = "khach-nam";
const SELF = "fake-account";
const FEATURE = "control-room";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

/** Monday 21 December 2026, 10:00 in Vietnam: family threads may be written to. */
const MORNING = vnDate(2026, 12, 21, 10, 0);

const mainGroups = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `g-b1-${i + 1}`, name: `B1.${i + 1} NHÓM CHÍNH`, memberCount: 25 }));
const ROOMS = [{ id: CONTROL, name: "Điều hành thử", memberCount: 3 }, { id: TEST, name: "Nhóm thử", memberCount: 2 }];

type StartOptions = {
  /** "default": set no mode, as on a new install. */
  mode?: Mode | "default";
  groups?: number;
  start?: Date;
  machine?: Partial<MachineConfig>;
  settings?: Record<string, unknown>;
  /** Give the first roles by hand (default). The first-roles test turns it off. */
  roles?: boolean;
  classify?: boolean;
  /** More features than the control room and the registry. */
  extra?: string[];
};

async function start(o: StartOptions = {}): Promise<TestBot> {
  tb = await createTestBot({
    bilingual: true,
    pack: createLinglotPack(),
    start: o.start ?? MORNING,
    enabled: [FEATURE, "control-room", "group-registry", ...(o.extra ?? [])],
    modes: o.mode === "default" ? {} : { [FEATURE]: o.mode ?? "auto" },
    machine: { admins: [ADMIN], ...o.machine },
    heartbeatMs: 3_600_000,
    ...(o.settings ? { settings: o.settings } : {}),
  });
  tb.channel.groups = [...ROOMS, ...mainGroups(o.groups ?? 2)];
  if (o.roles !== false) tb.bot.services.directory.grantRole(BQL, "bql");
  // The registry's own sync classifies the groups (it runs by itself soon after start).
  if (o.classify !== false) await tb.run(10 * 60_000);
  tb.confirmGroups();
  return tb;
}

/** A command run for someone straight through the command service (what the AI's tool call does underneath). */
const run = (t: TestBot, who: string, action: string, args: Record<string, unknown> = {}, threadId = CONTROL) =>
  t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId: who, threadId }, reason: "test" });

/** Says `text` the way a person types it; the scripted AI picks `action` for it, as the real one would. */
async function ask(t: TestBot, text: string, action: string, args: Record<string, unknown> = {}, o: { thread?: string; who?: string; dm?: boolean; tag?: boolean } = {}): Promise<void> {
  t.ai.reply((i) => isTurn(i) && messageOf(i).includes(text), calls(action, args));
  const who = o.who ?? BQL;
  await t.say(o.thread ?? (o.dm ? who : CONTROL), who, text, o.dm ? { threadKind: "user" } : o.tag ? { mentions: [SELF] } : undefined);
}
const status = (t: TestBot, text = "trạng thái", o: Parameters<typeof ask>[4] = {}) => ask(t, text, "control.status", {}, o);
/** The command itself, without the read-back the conversation puts in front of it: its preview (and #A code) goes to the control room. */
const broadcast = (t: TestBot, targets: string, text: string, o: { thread?: string; who?: string; dm?: boolean } = {}) => {
  const who = o.who ?? BQL;
  return run(t, who, "control.broadcast", { targets, text }, o.dm ? who : (o.thread ?? CONTROL));
};

const db = () => (tb as TestBot).bot.services.db;
const dir = () => (tb as TestBot).bot.services.directory;
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const countRows = (sql: string, ...args: unknown[]): number => (db().prepare(sql).get(...args) as { n: number }).n;
const sentBroadcastItems = () =>
  db().prepare("SELECT thread_id, sent_at, message_json FROM outbox WHERE idempotency_key LIKE 'broadcast:%' AND state = 'sent' ORDER BY sent_at, seq").all() as { thread_id: string; sent_at: string; message_json: string }[];

describe("control-room: who may ask, and where", () => {
  it("holds its answer in both languages, each only in its own", async () => {
    const t = await start();
    const out = await run(t, BQL, "control.status");
    expect(out.status).toBe("done");
    expect(out.messageVi).toContain("Hàng đợi:");
    expect(out.messageVi).not.toContain("Queue:");
    expect(out.messageEn).toContain("Queue:");
    expect(out.messageEn).not.toMatch(/Hàng đợi|phiên bản/);
    expect(out.messageEn).toMatch(/^System is running normally \(version /);
  });

  it("gives the guide to every staff member whatever class or level their role names, and never to a stranger", async () => {
    const t = await start();
    dir().grantRole("gv-b17", "gv", { classId: "B1.7" });
    dir().grantRole("ta-b22", "ta", { classId: "B2.2" });
    dir().grantRole("cm-b2", "chuyen_mon", { classId: "B2" });
    dir().grantRole("staff-b11", "staff", { classId: "B1.1" });
    const help = (zaloId: string) => t.bot.services.commands.run({ action: "control.help", args: {}, requester: { kind: "person", zaloId, threadId: zaloId }, reason: "test" });
    for (const who of ["gv-b17", "ta-b22", "cm-b2", "staff-b11"]) expect((await help(who)).status, who).toBe("done");
    expect((await help(OUTSIDER)).status).toBe("denied");
  });

  it("asked when he sends something, the guide holds the times as they are set now, those of the question first, a class's own too", async () => {
    const t = await start({ extra: ["nudges"] });
    const { settings } = t.bot.services;
    settings.setOverride("nudges", "sunday.at", "10:15", "test", "test");
    settings.setOverride("nudges", "sunday.at", "09:30", "test", "test", "B1.1");
    const times = async (topic?: string): Promise<string[] | undefined> => ((await run(t, BQL, "control.help", topic === undefined ? {} : { topic })).result?.data as { timesSetNow?: string[] } | undefined)?.timesSetNow;
    const sunday = await times("giờ nhắc bài sáng chủ nhật");
    expect(sunday?.slice(0, 2).join(" ")).toMatch(/sáng chủ nhật[^:]*: giờ bắt đầu nhắn: 10:15; riêng lớp B1\.1: 09:30/u);
    expect(sunday?.length).toBeLessThanOrEqual(8);
    expect(await times()).toBeUndefined();
  });

  it("asked what he does by himself, the guide holds his own jobs as they run, the nearest in full; what only the management reads stays with them", async () => {
    const t = await start({ extra: ["nudges", "lapses-ledger"] });
    t.bot.services.modes.set("nudges", "auto", { kind: "admin-page" }, "test");
    const mine = async (who: string, topic?: string, threadId = who): Promise<{ iDoByMyself?: string[]; myOtherJobs: string[] }> =>
      (await run(t, who, "control.help", topic === undefined ? {} : { topic }, threadId)).result?.data as { iDoByMyself?: string[]; myOtherJobs: string[] };
    const asked = await mine(BQL, "em nhắc học sinh nộp bài lúc nào", CONTROL);
    expect(asked.iDoByMyself?.[0]).toMatch(/^Nhắc học viên nộp bài: .*19:30/u);
    const all = await mine(BQL, undefined, CONTROL);
    expect(all.iDoByMyself).toBeUndefined();
    // Each of them with how it begins, and no longer.
    expect(all.myOtherJobs.find((x) => x.startsWith("Nhắc học viên nộp bài: "))).toMatch(/^.{60,280}…$/u);
    expect(all.myOtherJobs.join()).toContain("Sổ việc chưa làm đúng quy chế");
    dir().grantRole("gv-b11", "gv", { classId: "B1.1" });
    expect((await mine("gv-b11", "việc chưa làm đúng quy chế")).iDoByMyself?.join() ?? "").not.toContain("quy chế");
    // A job that only drafts is none he does.
    t.bot.services.modes.set("nudges", "shadow", { kind: "admin-page" }, "test");
    expect((await mine(BQL, undefined, CONTROL)).myOtherJobs.join()).not.toContain("Nhắc học viên nộp bài");
  });

  it("gives someone who is not BQL none of the management tools, and nothing is queued", async () => {
    const t = await start();
    dir().grantRole(OUTSIDER, "staff");
    const hidden = t.bot.services.commands.summaries({ kind: "person", zaloId: OUTSIDER, threadId: CONTROL }).map((a) => a.id);
    for (const id of ["control.status", "control.broadcast", "control.sentToday", "ai.spend", "control.stopSending", "control.cancelHeld"]) expect(hidden, id).not.toContain(id);
    for (const [action, args] of [["control.status", {}], ["control.broadcast", { targets: "B1.1", text: "Họp phụ huynh lúc chín giờ" }], ["ai.spend", {}]] as const) {
      expect((await run(t, OUTSIDER, action, args)).status, action).toBe("denied");
    }
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    expect(countRows("SELECT COUNT(*) AS n FROM asks")).toBe(0);
  });

  it("stays quiet for ordinary talk and for strangers' direct messages", async () => {
    const t = await start();
    await t.say(CONTROL, OUTSIDER, "hôm nay trời đẹp quá");
    await t.say(OUTSIDER, OUTSIDER, "trạng thái", { threadKind: "user" });
    await t.flush();
    expect(t.channel.sent).toHaveLength(0);
  });

  it("answers a BQL member's direct message, and an admin from machine.yaml in the control group", async () => {
    const t = await start();
    await status(t, "tình hình bot", { dm: true });
    await status(t, "trạng thái", { who: ADMIN });
    await t.flush();
    expect(textsTo(t, BQL).some((x) => x.includes("phiên bản"))).toBe(true);
    expect(textsTo(t, CONTROL).some((x) => x.includes("phiên bản"))).toBe(true);
  });

  it("gives the admin role to the ids in machine.yaml and to nobody else", async () => {
    await start();
    expect(dir().hasRole(ADMIN, "admin")).toBe(true);
    expect(dir().hasRole(BQL, "admin")).toBe(false);
  });
});

describe("control-room: what was sent today", () => {
  it("counts today's sends, overall and for one class", async () => {
    const t = await start({ settings: { "control-room.broadcastTargets": "main-groups" } });
    await broadcast(t, "B1.1", "Mai nghỉ học");
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(5 * 60_000);
    await ask(t, "Bot đã gửi gì hôm nay", "control.sentToday");
    await ask(t, "đã gửi gì hôm nay lớp b1.1", "control.sentToday", { classId: "B1.1" });
    await ask(t, "đã gửi gì hôm nay lớp B1.2", "control.sentToday", { classId: "B1.2" });
    await t.flush();
    const replies = textsTo(t, CONTROL);
    expect(replies.some((x) => /Hôm nay \(21\/12\) em đã gửi \d+ tin:/.test(x))).toBe(true);
    expect(replies.some((x) => x.includes("các nhóm lớp B1.1 nhận 1 tin") && x.includes("B1.1 NHÓM CHÍNH: 1 tin"))).toBe(true);
    expect(replies.some((x) => x.includes("chưa có tin nào gửi tới các nhóm lớp B1.2"))).toBe(true);
  });
});

describe("control-room: AI spending", () => {
  it("answers 'chi phí AI tháng này?' with the month against the cap, today and each feature, largest first", async () => {
    const t = await start();
    t.ai.setSpend({ monthUsd: 7.4, capUsd: 30, dayUsd: 0.62, byFeature: { "core-chat": 2.3, submissions: 5.1 } });
    await ask(t, "chi phí AI tháng này?", "ai.spend");
    await ask(t, "AI spending this month", "ai.spend", {}, { dm: true });
    await t.flush();
    const reply = textsTo(t, CONTROL).at(-1) ?? "";
    expect(reply).toContain("Chi phí AI tháng 12/2026: 7.40 trong 30.00 USD (25%). Hôm nay: 0.62 USD.");
    expect(reply.indexOf("submissions: 5.10 USD")).toBeLessThan(reply.indexOf("core-chat: 2.30 USD"));
    expect((await run(t, BQL, "ai.spend")).messageEn).toContain("AI spending in 12/2026: 7.40 of 30.00 USD (25%).");
    expect(textsTo(t, BQL).at(-1)).toContain("Chi phí AI tháng 12/2026");
  });

  it("tells whoever looks after him, and nobody else, when the AI's money is gone: once a day that the second account carries him, once that he has stopped", async () => {
    const t = await start();
    // As the gateway raises them: an account named in the key means that somebody else still answers.
    const alert = (key: string) => t.bot.services.events.emit("alert.raised", { level: key.includes(":") ? "warn" : "critical", key, titleVi: "Tài khoản AI “gemini” cần thanh toán", detailVi: "x", titleEn: "The AI account “gemini” needs a payment", detailEn: "x" });
    const told = () => t.channel.sent.filter((m) => m.threadKind === "user").map((m) => [m.threadId, m.text]);
    const reserve = [ADMIN, expect.stringMatching(/^Tài khoản AI “gemini” cần thanh toán ạ\. Em vẫn làm việc bằng tài khoản dự phòng, đắt hơn\./u)];
    const stopped = [ADMIN, expect.stringMatching(/^Tài khoản AI “gemini” cần thanh toán ạ, nên em đang chưa trả lời tin/u)];
    // In the morning the first account is empty, in the evening the second one too.
    for (const key of ["ai-refused:gemini", "ai-gone:gemini", "ai-unpaid:gemini", "ai-unpaid:other"]) await alert(key);
    await t.run(5 * 60_000);
    expect(told()).toEqual([reserve]);
    for (const key of ["ai-unpaid", "ai-unpaid", "ai-unpaid:gemini"]) await alert(key);
    await t.run(5 * 60_000);
    expect(told()).toEqual([reserve, stopped]);
    await t.clock.leap(24 * 3_600_000);
    await alert("ai-unpaid:gemini");
    await t.run(5 * 60_000);
    expect(told()).toEqual([reserve, stopped, reserve]);
  });

  it("tells whoever looks after him that his usual AI account does not answer, what that means, and when it is back: each once a day", async () => {
    const t = await start();
    const alert = (key: string, titleVi: string) => t.bot.services.events.emit("alert.raised", { level: "warn", key, titleVi, detailVi: "x", titleEn: titleVi, detailEn: "x" });
    const told = () => t.channel.sent.filter((m) => m.threadKind === "user").map((m) => [m.threadId, m.text]);
    const down = "AI “OpenRouter” không trả lời (HTTP 503), Vinh đang chạy bằng “Google AI Studio”";
    for (let n = 0; n < 2; n++) await alert("ai-away:OpenRouter", down);
    await alert("ai-back:OpenRouter", "AI “OpenRouter” chạy lại rồi");
    await alert("ai-away", "Không AI nào trả lời (HTTP 503)");
    await alert("ai-odd:muse", "AI “muse” (nói chuyện) đang trục trặc");
    await t.run(5 * 60_000);
    expect(told()).toEqual([
      [ADMIN, expect.stringMatching(/^AI “OpenRouter” không trả lời \(HTTP 503\), em đang chạy bằng “Google AI Studio” ạ\. Tài khoản này đắt hơn/u)],
      [ADMIN, expect.stringMatching(/^AI “OpenRouter” chạy lại rồi ạ\. Em quay về dùng nó\./u)],
      [ADMIN, expect.stringMatching(/^Không AI nào trả lời \(HTTP 503\) ạ\. Em đang chưa trả lời tin/u)],
      [ADMIN, expect.stringMatching(/^AI “muse” \(nói chuyện\) đang trục trặc ạ\. x/u)],
    ]);
  });

  it("refuses someone who is not BQL", async () => {
    const t = await start();
    dir().grantRole(OUTSIDER, "staff");
    const out = await run(t, OUTSIDER, "ai.spend");
    expect(out.status).toBe("denied");
    expect(JSON.stringify(out)).not.toContain("USD");
  });
});

describe("control-room: broadcast", () => {
  const BODY = "Mai cả lớp nghỉ học, thứ Tư học bù nhé.";

  it("shows a preview with a #A code and queues nothing before approval", async () => {
    const t = await start({ settings: { "control-room.broadcastTargets": "main-groups" } });
    await broadcast(t, "B1.1, B1.2", BODY);
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Xem trước"));
    expect(preview).toBeDefined();
    expect(preview).toMatch(/#A\d+/);
    expect(preview).toContain("tới 2 nhóm");
    expect(preview).toContain("B1.1 NHÓM CHÍNH");
    expect(preview).toContain("B1.2 NHÓM CHÍNH");
    expect(preview).toContain(BODY);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    expect(countRows("SELECT COUNT(*) AS n FROM outbox WHERE thread_id LIKE 'g-b1-%'")).toBe(0);
  });

  it("sends the approved text with its diacritics, one group at a time, at least the configured gap apart", async () => {
    const t = await start({ settings: { "control-room.broadcastTargets": "main-groups" } });
    await broadcast(t, "B1.1, B1.2", BODY);
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(10 * 60_000);
    const items = sentBroadcastItems();
    expect(items.map((i) => i.thread_id).sort()).toEqual(["g-b1-1", "g-b1-2"]);
    expect(t.channel.sent.filter((m) => m.threadId.startsWith("g-b1-")).map((m) => m.text)).toEqual([BODY, BODY]);
    const gapMin = t.bot.services.settings.effective<{ broadcastGapMinSeconds: number }>("outbox").broadcastGapMinSeconds;
    const [first, second] = items as [(typeof items)[number], (typeof items)[number]];
    expect(new Date(second.sent_at).getTime() - new Date(first.sent_at).getTime()).toBeGreaterThanOrEqual(gapMin * 1000);
  });

  it("reports progress at half way and at the end, two replies and no more", async () => {
    const t = await start({ groups: 4, settings: { "control-room.broadcastTargets": "main-groups" } });
    await broadcast(t, "B1.1, B1.2, B1.3, B1.4", BODY);
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(30 * 60_000);
    const progress = textsTo(t, CONTROL).filter((x) => x.includes("nhóm, đang gửi tiếp") || x.includes("Gửi xong"));
    expect(progress).toHaveLength(2);
    expect(progress[0]).toMatch(/Đã xử lý [2-3]\/4 nhóm/);
    expect(progress[1]).toContain("Gửi xong: 4/4 nhóm đã nhận tin.");
  });

  it("knows the main group of a class whichever way round it is said", async () => {
    const t = await start({ groups: 2, settings: { "control-room.broadcastTargets": "main-groups" } });
    await broadcast(t, "B1.1 NHÓM CHÍNH", BODY);
    await t.flush();
    expect(textsTo(t, CONTROL).find((x) => x.includes("Xem trước"))).toContain(BODY);
  });

  it("previews 'tất cả nhóm chính' for 15 groups and needs the approval before anything is queued", async () => {
    const t = await start({ groups: 15, settings: { "control-room.broadcastTargets": "main-groups" } });
    await broadcast(t, "tất cả nhóm chính", BODY);
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Xem trước"));
    expect(preview).toContain("tới 15 nhóm");
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(2000);
    // more than five groups: the approval is the BQL confirmation, so the broadcast runs
    expect(db().prepare("SELECT state FROM broadcasts").all()).toEqual([{ state: "running" }]);
    await t.run(60 * 60_000);
    expect(sentBroadcastItems()).toHaveLength(15);
  });

  it("starts in auto on a new install: answers at once, yet a broadcast still waits for #A", async () => {
    const t = await start({ mode: "default" });
    const modes = t.bot.services.modes;
    expect([modes.get(FEATURE), modes.get("group-registry"), modes.get("core-maintenance")]).toEqual(["auto", "auto", "auto"]);
    await status(t);
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Hàng đợi:"))).toBe(true);
    await broadcast(t, "B1.1", BODY);
    await t.flush();
    expect(textsTo(t, CONTROL).find((x) => x.includes("Xem trước"))).toMatch(/#A\d+/);
    expect(countRows("SELECT COUNT(*) AS n FROM outbox WHERE thread_id LIKE 'g-b1-%'")).toBe(0);
    await t.say(CONTROL, BQL, "#A1 không");
    await t.run(60 * 60_000);
    expect(t.channel.sent.some((m) => m.threadId.startsWith("g-b1-"))).toBe(false);
  });

  it("limited to the test group, shows the preview but refuses at approval: only the test group", async () => {
    const t = await start({ groups: 15, settings: { "control-room.broadcastTargets": "test-only" } });
    await broadcast(t, "tất cả nhóm chính", BODY);
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Xem trước"));
    expect(preview).toContain("tới 15 nhóm");
    expect(preview).toContain("Giai đoạn thử");
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(60 * 60_000);
    expect(textsTo(t, CONTROL).some((x) => x.includes("Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm"))).toBe(true);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    expect(t.channel.sent.some((m) => m.threadId.startsWith("g-b1-"))).toBe(false);
  });

  it("sends to the test group in the trial phase", async () => {
    const t = await start();
    await broadcast(t, "thử nghiệm", BODY);
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Xem trước")) ?? "";
    expect(preview).toContain("tới 1 nhóm");
    expect(preview).not.toContain("Giai đoạn thử");
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(5 * 60_000);
    expect(textsTo(t, TEST)).toContain(BODY);
  });

  it("answers a command given in the test group, with the approval in the control room", async () => {
    const t = await start();
    const out = await broadcast(t, "thử nghiệm", BODY, { thread: TEST });
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Xem trước") && /#A\d+/.test(x))).toBe(true);
    expect(out.messageVi).toContain("chờ duyệt");
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(5 * 60_000);
    expect(textsTo(t, TEST)).toContain(BODY);
  });

  it("does not guess: an unknown class or an unreadable target stops before any approval", async () => {
    const t = await start({ settings: { "control-room.broadcastTargets": "main-groups" } });
    const unknown = await broadcast(t, "B2.9", BODY);
    const unreadable = await broadcast(t, "lớp nào đó", BODY);
    await t.flush();
    expect(unknown.messageVi).toContain("chưa thấy nhóm chính của lớp B2.9");
    expect(unreadable.messageVi).toContain("muốn gửi vào nhóm nào");
    expect(textsTo(t, CONTROL).some((x) => /#A\d+/.test(x))).toBe(false);
    expect(countRows("SELECT COUNT(*) AS n FROM asks")).toBe(0);
  });

  it("survives a restart between the preview and the approval, and runs once", async () => {
    const t = await start({ settings: { "control-room.broadcastTargets": "main-groups" } });
    await broadcast(t, "B1.1, B1.2", BODY);
    await t.flush();
    await t.restart();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(10 * 60_000);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(1);
    expect(sentBroadcastItems()).toHaveLength(2);
  });

  it("does not run when the preview is approved by someone who is not BQL", async () => {
    const t = await start({ settings: { "control-room.broadcastTargets": "main-groups" } });
    await broadcast(t, "B1.1", BODY);
    await t.flush();
    await t.say(CONTROL, OUTSIDER, "#A1 ok");
    await t.run(5 * 60_000);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
  });
});

describe("control-room: shadow mode", () => {
  it("makes its replies drafts: nothing is said, nothing is asked, nothing is queued", async () => {
    const t = await start({ mode: "shadow" });
    await status(t);
    await broadcast(t, "B1.1", "Mai nghỉ học");
    await t.flush();
    // The feature itself only drafts; whatever the conversation says by itself is not its answer.
    expect(t.channel.sent.some((m) => /phiên bản|Xem trước/.test(m.text ?? ""))).toBe(false);
    const drafts = db().prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND feature = ?").all(FEATURE) as { message_json: string }[];
    expect(drafts.length).toBe(2);
    expect(drafts.some((d) => d.message_json.includes("Xem trước"))).toBe(true);
    expect(countRows("SELECT COUNT(*) AS n FROM asks")).toBe(0);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
  });

  it("answers for real once switched to auto, with the same command", async () => {
    const t = await start({ mode: "shadow" });
    await status(t);
    t.bot.services.modes.set(FEATURE, "auto", { kind: "admin-page" }, "after the first check");
    await status(t);
    await t.flush();
    expect(textsTo(t, CONTROL).filter((x) => x.includes("phiên bản"))).toHaveLength(1);
  });
});

describe("control-room: first roles", () => {
  const members = [
    { id: SELF, displayName: "Linglot", isSelf: true },
    { id: "lan-bql", displayName: "Cô Lan", isSelf: false },
    { id: "mai-bql", displayName: "Cô Mai", isSelf: false },
  ];

  it("gives nobody a role for being in the control group (the owner ticks the management on the page); admin goes to machine.yaml's ids", async () => {
    const t = await start({ roles: false, classify: false });
    t.channel.members.set(CONTROL, members);
    await t.run(30 * 60_000);
    expect(dir().hasRole("lan-bql", "bql")).toBe(false);
    expect(dir().hasRole("mai-bql", "bql")).toBe(false);
    expect(dir().hasRole(SELF, "bql")).toBe(false);
    expect(dir().hasRole(ADMIN, "admin")).toBe(true);
    t.channel.members.set(CONTROL, [...members, { id: "hanh-moi", displayName: "Cô Hạnh", isSelf: false }]);
    t.channel.deliver({ kind: "group", threadId: CONTROL, senderId: "", groupEvent: { type: "member_joined", memberIds: ["hanh-moi"] } });
    await t.run(30 * 60_000);
    expect(dir().hasRole("hanh-moi", "bql")).toBe(false);
    expect(dir().hasRole("hanh-moi", "admin")).toBe(false);
  });

  it("never grants by the group's name: a group that only looks like the control room gives no roles", async () => {
    const t = await start({ roles: false, classify: false, machine: { controlGroupId: undefined } });
    t.channel.groups = [{ id: "g-lookalike", name: "XÂY ZALO LÀM VIỆC", memberCount: 3 }];
    t.channel.members.set("g-lookalike", members);
    await t.run(60 * 60_000);
    expect(dir().group("g-lookalike")?.kind).toBe("control");
    expect(dir().hasRole("lan-bql", "bql")).toBe(false);
    expect(dir().hasRole("mai-bql", "bql")).toBe(false);
  });
});

describe("control-room: what is wrong with the machine", () => {
  it("is told privately to whoever looks after him: serious alerts and some warnings, each once a day", async () => {
    const t = await start();
    const raise = (level: "info" | "warn" | "critical", key: string) => t.bot.services.alerts.raise({ level, key, titleVi: `Báo ${key}`, detailVi: "Chi tiết.", titleEn: key, detailEn: "Detail." });
    for (const key of ["backup.offsite.failed", "disk.low", "clock.drift", "feature-failed:x", "job-paused:x/tick"]) raise("warn", key);
    for (const key of ["db.integrity", "ai-gone", "ai-unpaid", "channel.down:x"]) raise("critical", key);
    raise("warn", "send-failures");
    raise("info", "k-info");
    const told = () => t.channel.sent.filter((m) => m.threadKind === "user").map((m) => [m.threadId, /^Báo (\S+) ạ\. Chi tiết\./u.exec(m.text ?? "")?.[1]]);
    await t.run(10 * 60_000);
    const once = ["backup.offsite.failed", "disk.low", "clock.drift", "feature-failed:x", "job-paused:x/tick", "db.integrity", "ai-gone"].map((key) => [ADMIN, key]);
    expect(told()).toEqual(expect.arrayContaining(once));
    expect(told()).toHaveLength(once.length);
    // Raised again some hours later, the same day.
    await t.clock.leap(2 * 3_600_000);
    raise("warn", "disk.low");
    await t.run(10 * 60_000);
    expect(told()).toHaveLength(once.length);
  });

  it("does not bring up what was wrong some hours ago when it starts again", async () => {
    const t = await start();
    t.bot.services.alerts.raise({ level: "critical", key: "ai-refused", titleVi: "Báo cũ", detailVi: "Chi tiết.", titleEn: "Old", detailEn: "Detail." });
    await t.clock.leap(2 * 3_600_000);
    await t.run(10 * 60_000);
    expect(t.channel.sent.filter((m) => m.threadKind === "user")).toEqual([]);
  });
});

describe("control-room: shipped files", () => {
  it("has YAML defaults equal to the code defaults", () => {
    const yaml = loadDefaultsYaml(fileURLToPath(new URL("../../config/defaults.yaml", import.meta.url)));
    expect(yaml.values[FEATURE]).toEqual(CONTROL_ROOM_DEFAULTS);
  });

  it("lets approved broadcasts reach the main groups", () => {
    expect(CONTROL_ROOM_DEFAULTS).toEqual({ broadcastTargets: "main-groups" });
  });

  it("has additive migrations whose tables carry the right prefix", () => {
    for (const m of packMigrations) expect(lintAdditive(m.sql)).toEqual([]);
    for (const m of controlRoomMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

describe("control-room: fix round 1", () => {
  const BODY = "Mai cả lớp nghỉ học, thứ Tư học bù nhé.";
  const MAIN = { settings: { "control-room.broadcastTargets": "main-groups" } };

  it("builds the approval text from the groups that will run, and keeps the second step out of reach", async () => {
    const t = await start(MAIN);
    const who = { kind: "person" as const, zaloId: BQL, threadId: CONTROL };
    expect(t.bot.services.commands.summaries(who).map((a) => a.id)).not.toContain("control.broadcastSend");
    const out = await t.bot.services.commands.run({ action: "control.broadcastSend", args: { threadIds: ["g-b1-2"], text: BODY, nonce: "n1" }, requester: who, reason: "test" });
    expect(out.status).toBe("awaiting_confirmation");
    await t.flush();
    const ask = textsTo(t, CONTROL).find((x) => x.includes("Xem trước")) ?? "";
    expect(ask).toContain("tới 1 nhóm");
    expect(ask).toContain("B1.2 NHÓM CHÍNH");
    expect(ask).not.toContain("B1.1 NHÓM CHÍNH");
    expect(ask).toContain(BODY);
  });

  it("checks the place again when the second step runs", async () => {
    const t = await start(MAIN);
    const out = await t.bot.services.commands.run({
      action: "control.broadcastSend", args: { threadIds: ["g-b1-1"], text: BODY, nonce: "n2" }, requester: { kind: "person", zaloId: BQL, threadId: "g-b1-2" }, reason: "test",
    });
    expect(out.status).toBe("awaiting_confirmation");
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(10 * 60_000);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
  });

  it("tells a direct message a broadcast's progress and refusal as a direct message", async () => {
    const t = await start({ groups: 2, ...MAIN });
    await broadcast(t, "B1.1, B1.2", BODY, { dm: true });
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(10 * 60_000);
    const dm = t.channel.sent.filter((m) => m.threadId === BQL);
    expect(dm.some((m) => (m.text ?? "").includes("Gửi xong"))).toBe(true);
    expect(dm.every((m) => m.threadKind === "user")).toBe(true);
    expect(t.channel.sent.filter((m) => m.threadId === CONTROL).every((m) => m.threadKind === "group")).toBe(true);
  });

  it("refuses to a direct message as a direct message in the trial phase", async () => {
    const t = await start({ settings: { "control-room.broadcastTargets": "test-only" } });
    await broadcast(t, "B1.1", BODY, { dm: true });
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(5 * 60_000);
    const dm = t.channel.sent.filter((m) => m.threadId === BQL);
    expect(dm.some((m) => (m.text ?? "").includes("Giai đoạn thử"))).toBe(true);
    expect(dm.every((m) => m.threadKind === "user")).toBe(true);
  });

  it("never makes a second broadcast: a failure while writing the nonce undoes the whole start", async () => {
    const t = await start(MAIN);
    await broadcast(t, "B1.1, B1.2", BODY);
    await t.flush();
    db().exec("CREATE TRIGGER boom BEFORE INSERT ON f_control_room_broadcasts BEGIN SELECT RAISE(ABORT, 'boom'); END");
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(60_000);
    // nothing half done: no broadcast, no queued items
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    expect(countRows("SELECT COUNT(*) AS n FROM outbox WHERE thread_id LIKE 'g-b1-%'")).toBe(0);
    // the same command, run again once the fault is gone, makes exactly one
    db().exec("DROP TRIGGER boom");
    await broadcast(t, "B1.1, B1.2", BODY);
    await t.flush();
    await t.say(CONTROL, BQL, "#A2 ok");
    await t.run(10 * 60_000);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(1);
    expect(sentBroadcastItems()).toHaveLength(2);
  });

  it("holds an approved broadcast that can no longer finish before quiet hours until 07:00, and says so", async () => {
    const t = await start({ groups: 15, start: vnDate(2026, 12, 21, 20, 0), classify: false, ...MAIN });
    t.bot.services.settings.setOverride("outbox", "quietStart", "21:30", "test", "test");
    t.bot.services.settings.setOverride("outbox", "quietEnd", "07:00", "test", "test");
    t.channel.groups = [...ROOMS, ...mainGroups(15)];
    await t.run(10 * 60_000);
    t.confirmGroups();
    await broadcast(t, "tất cả nhóm chính", BODY);
    await t.flush();
    expect(textsTo(t, CONTROL).find((x) => x.includes("Xem trước"))).not.toContain("không gửi xong trước 21:30");
    await t.run(75 * 60_000); // 21:25: too late now
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("giữ tin đã duyệt"))).toBe(true);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    await t.run(9 * 3_600_000);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    await t.run(40 * 60_000);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(1);
    await t.run(30 * 60_000);
    expect(sentBroadcastItems()).toHaveLength(15);
    expect(sentBroadcastItems().every((i) => new Date(i.sent_at).getTime() >= vnDate(2026, 12, 22, 7, 0).getTime())).toBe(true);
  }, 60_000);

  it("warns in the preview when the broadcast cannot finish before 21:30", async () => {
    const t = await start({ groups: 15, start: vnDate(2026, 12, 21, 21, 20), classify: false, ...MAIN });
    t.bot.services.settings.setOverride("outbox", "quietStart", "21:30", "test", "test");
    t.bot.services.settings.setOverride("outbox", "quietEnd", "07:00", "test", "test");
    t.channel.groups = [...ROOMS, ...mainGroups(15)];
    await t.run(10 * 60_000);
    t.confirmGroups();
    await broadcast(t, "tất cả nhóm chính", BODY);
    await t.flush();
    expect(textsTo(t, CONTROL).find((x) => x.includes("Xem trước"))).toContain("không gửi xong trước 21:30");
  });

  it("takes the admin role back from an id removed from machine.yaml, but not one given on the admin page", async () => {
    const t = await start({ machine: { admins: [ADMIN, "tri-two"] } });
    dir().grantRole("trang-admin", "admin");
    expect(dir().hasRole("tri-two", "admin")).toBe(true);
    writeFileSync(join(t.dir, "config", "machine.yaml"), JSON.stringify({ host: "dev", controlGroupId: CONTROL, testGroupId: TEST, testMode: false, admins: [ADMIN] }));
    await t.restart();
    expect(dir().hasRole(ADMIN, "admin")).toBe(true);
    expect(dir().hasRole("tri-two", "admin")).toBe(false);
    expect(dir().hasRole("trang-admin", "admin")).toBe(true);
  });

  it("does not take an admin role away that someone already had before machine.yaml named them", async () => {
    const t = await start({ machine: { admins: [ADMIN] }, roles: false });
    dir().grantRole("khac-admin", "admin");
    writeFileSync(join(t.dir, "config", "machine.yaml"), JSON.stringify({ host: "dev", controlGroupId: CONTROL, testGroupId: TEST, testMode: false, admins: [ADMIN, "khac-admin"] }));
    await t.restart();
    writeFileSync(join(t.dir, "config", "machine.yaml"), JSON.stringify({ host: "dev", controlGroupId: CONTROL, testGroupId: TEST, testMode: false, admins: [ADMIN] }));
    await t.restart();
    expect(dir().hasRole("khac-admin", "admin")).toBe(true);
  });

  it("in confirm mode answers status, sent today and help at once, and a broadcast needs a single approval", async () => {
    const t = await start({ mode: "confirm", ...MAIN });
    await status(t);
    await ask(t, "bot đã gửi gì hôm nay", "control.sentToday");
    await ask(t, "hướng dẫn", "control.help");
    await broadcast(t, "B1.1", BODY);
    await t.flush();
    const replies = textsTo(t, CONTROL);
    expect(replies.some((x) => x.includes("phiên bản"))).toBe(true);
    expect(replies.some((x) => x.includes("Em giúp thầy cô được những việc này"))).toBe(true);
    expect(countRows("SELECT COUNT(*) AS n FROM asks")).toBe(1);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(5 * 60_000);
    expect(sentBroadcastItems()).toHaveLength(1);
  });

  it("shows the trial phase in the status, and not after the setting is opened", async () => {
    const t = await start({ settings: { "control-room.broadcastTargets": "test-only" } });
    await status(t);
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm."))).toBe(true);
    const t2 = textsTo(t, CONTROL).length;
    t.bot.services.settings.setOverride("control-room", "broadcastTargets", "main-groups", "test", "test");
    await status(t);
    await t.flush();
    expect(textsTo(t, CONTROL).slice(t2).some((x) => x.includes("Giai đoạn thử"))).toBe(false);
  });

  it("records the approver, not the requester, as the one who confirmed a large broadcast", async () => {
    const t = await start({ groups: 7, ...MAIN });
    t.bot.services.directory.grantRole("bql-mai", "bql");
    await broadcast(t, "tất cả nhóm chính", BODY);
    await t.flush();
    await t.say(CONTROL, "bql-mai", "#A1 ok");
    await t.run(2000);
    expect(db().prepare("SELECT requested_by, confirmed_by FROM broadcasts").all()).toEqual([{ requested_by: BQL, confirmed_by: "bql-mai" }]);
  });

  it("confirms only broadcasts the control room made", async () => {
    const t = await start();
    const ctx = t.bot.services.plugins.ctxOf(FEATURE) as unknown as { pack: { confirmBroadcast(id: string, by: string): void } };
    const other = t.bot.services.broadcasts.create({ threadIds: ["a", "b", "c", "d", "e", "f"], message: { text: "x" }, requestedBy: "x", feature: "group-registry" });
    expect(() => ctx.pack.confirmBroadcast(other.id, BQL)).toThrow(/control room/);
  });

  it("stops following a broadcast it cannot read after ten tries, with a warning", async () => {
    const t = await start();
    db().prepare("INSERT INTO f_control_room_broadcasts (broadcast_id, nonce, reply_threads, created_at) VALUES ('gone', 'n-gone', '[]', ?)").run(t.clock.now().toISOString());
    await t.run(12 * 60_000);
    expect(db().prepare("SELECT done_sent FROM f_control_room_broadcasts WHERE broadcast_id = 'gone'").get()).toEqual({ done_sent: 1 });
    expect(t.bot.services.alerts.since(new Date(0)).some((a) => a.key === "control-room-progress:gone")).toBe(true);
  });
});

describe("control-room: fix round 2", () => {
  const BODY = "Mai cả lớp nghỉ học, thứ Tư học bù nhé.";
  const MAIN = { settings: { "control-room.broadcastTargets": "main-groups" } };

  /** A broadcast held for the morning, due in one minute (made directly so the tests need not wait for the night). */
  function hold(t: TestBot, over: Record<string, unknown> = {}, minutesFromNow = 1, nonce = "held-1"): void {
    const job = { threadIds: ["g-b1-1", "g-b1-2"], text: BODY, nonce, by: BQL, approver: BQL, where: [{ threadId: CONTROL, threadKind: "group" }], ...over };
    db()
      .prepare("INSERT INTO f_control_room_held (nonce, payload, release_at, created_at) VALUES (?, ?, ?, ?)")
      .run(nonce, JSON.stringify(job), new Date(t.clock.now().getTime() + minutesFromNow * 60_000).toISOString(), t.clock.now().toISOString());
  }
  const heldCount = () => countRows("SELECT COUNT(*) AS n FROM f_control_room_held");

  it("after a restore, drops a held broadcast that was due before it (it may have gone out already) and says so", async () => {
    const t = await start(MAIN);
    hold(t, {}, -10, "held-due");
    hold(t, {}, 120, "held-later");
    writeFileSync(join(t.dir, "RESTORED.json"), JSON.stringify({ restoredAt: t.clock.now().toISOString() }));
    await t.restart();
    await t.run(5 * 60_000);
    expect(db().prepare("SELECT nonce FROM f_control_room_held").all()).toEqual([{ nonce: "held-later" }]);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    expect(textsTo(t, CONTROL).some((x) => x.includes("bắt đầu gửi tin đã duyệt trước đó"))).toBe(false);
    expect(textsTo(t, CONTROL).some((x) => x.includes("khôi phục"))).toBe(true);
    const alert = db().prepare("SELECT detail_vi, detail_en FROM alerts WHERE key LIKE 'restore.settled:%'").get() as { detail_vi: string; detail_en: string };
    expect(alert.detail_vi).toContain("1 tin hẹn giờ đã tới giờ bị bỏ");
    expect(alert.detail_en).toContain("1 held messages that were due were dropped");
  });

  it("starts a held broadcast when every gate still holds", async () => {
    const t = await start(MAIN);
    hold(t);
    await t.run(10 * 60_000);
    expect(heldCount()).toBe(0);
    expect(sentBroadcastItems()).toHaveLength(2);
    expect(textsTo(t, CONTROL).some((x) => x.includes("bắt đầu gửi tin đã duyệt trước đó"))).toBe(true);
  });

  it("drops a held broadcast, with a draft saying why, when the feature went back to shadow", async () => {
    const t = await start(MAIN);
    hold(t);
    t.bot.services.modes.set(FEATURE, "shadow", { kind: "admin-page" }, "test");
    await t.run(5 * 60_000);
    expect(heldCount()).toBe(0);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    const draft = db().prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND idempotency_key LIKE 'control-held-drop:%'").get() as { message_json: string };
    expect(draft.message_json).toContain("tính năng đang ở chế độ thử");
  });

  it("keeps a held broadcast while the feature is off, and drops it once it is stale", async () => {
    const t = await start(MAIN);
    hold(t);
    t.bot.services.modes.set(FEATURE, "off", { kind: "admin-page" }, "test");
    await t.run(60 * 60_000);
    expect(heldCount()).toBe(1);
    await t.run(3 * 3_600_000);
    expect(heldCount()).toBe(0);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
  });

  it("drops a held broadcast that is more than three hours late, and tells the group", async () => {
    const t = await start(MAIN);
    hold(t, {}, -4 * 60);
    await t.run(2 * 60_000);
    expect(heldCount()).toBe(0);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    expect(textsTo(t, CONTROL).some((x) => x.includes("Em không gửi tin đang giữ") && x.includes("quá hạn"))).toBe(true);
  });

  it("drops a held broadcast when the setting went back to the trial phase", async () => {
    const t = await start(MAIN);
    hold(t);
    t.bot.services.settings.setOverride("control-room", "broadcastTargets", "test-only", "test", "test");
    await t.run(5 * 60_000);
    expect(heldCount()).toBe(0);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    expect(textsTo(t, CONTROL).some((x) => x.includes("giai đoạn thử"))).toBe(true);
  });

  it("drops a held broadcast whose requester or approver lost the role", async () => {
    const t = await start(MAIN);
    dir().grantRole("bql-mai", "bql");
    hold(t, { approver: "bql-mai" }, 1, "h-a");
    dir().revokeRole("bql-mai", "bql");
    await t.run(5 * 60_000);
    expect(heldCount()).toBe(0);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    expect(textsTo(t, CONTROL).some((x) => x.includes("không còn quyền"))).toBe(true);
    hold(t, {}, 1, "h-b");
    dir().revokeRole(BQL, "bql");
    await t.run(5 * 60_000);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
  });

  it("cancels the held broadcasts on 'hủy tin giữ' and says how many", async () => {
    const t = await start(MAIN);
    hold(t, {}, 600, "c-1");
    hold(t, {}, 600, "c-2");
    expect((await run(t, BQL, "control.cancelHeld")).messageVi).toContain("Đã hủy 2 tin đang giữ");
    expect((await run(t, BQL, "control.cancelHeld")).messageVi).toContain("Không có tin nào đang được giữ");
    expect(heldCount()).toBe(0);
  });

  it("does not cancel for someone without the role, and a shadow cancel changes nothing", async () => {
    const t = await start({ mode: "shadow", ...MAIN });
    dir().grantRole(OUTSIDER, "staff");
    hold(t, {}, 600);
    await ask(t, "hủy tin giữ", "control.cancelHeld", {}, { who: OUTSIDER });
    await ask(t, "hủy tin giữ", "control.cancelHeld");
    await t.flush();
    expect(heldCount()).toBe(1);
  });

  it("gives an unaddressed chat line from a member with no role no refusal, but an addressed one gets it", async () => {
    const t = await start();
    await status(t, "trạng thái", { who: OUTSIDER });
    await t.flush();
    expect(t.channel.sent).toHaveLength(0);
    await t.say(CONTROL, OUTSIDER, "Linglot trạng thái");
    await t.flush();
    expect(textsTo(t, CONTROL)).toHaveLength(1);
  });
});

describe("control-room: English commands and forgiving typing", () => {
  const BODY = "Mai cả lớp nghỉ học, thứ Tư học bù nhé.";

  it("has its answers in English too: status, what was sent today, help, cancel held", async () => {
    const t = await start();
    const en = async (action: string): Promise<string> => (await run(t, BQL, action)).messageEn ?? "";
    expect(await en("control.status")).toContain("Queue:");
    expect(await en("control.sentToday")).toMatch(/Today \(\d\d\/\d\d\) I /u);
    expect(await en("control.help")).toContain("Here is what I can do for you");
    expect(await en("control.cancelHeld")).toContain("No message is being held.");
  });

  it("broadcasts with 'send to groups …:' and keeps the text exactly as typed (M21)", async () => {
    const t = await start();
    await broadcast(t, "test group", BODY);
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Xem trước")) ?? "";
    expect(preview).toContain(`Preview of the message to 1 group(s):`);
    await t.say(CONTROL, BQL, "#A1 yes");
    await t.run(5 * 60_000);
    expect(textsTo(t, TEST)).toContain(BODY);
  });
});

describe("control-room: stop and resume sending", () => {
  const BODY = "Mai cả lớp nghỉ học, thứ Tư học bù nhé.";
  const MAIN = { groups: 4, settings: { "control-room.broadcastTargets": "main-groups" } };
  const familyQueued = (t: TestBot, key: string) =>
    t.bot.services.outbox.enqueue({ threadId: "g-b1-4", threadKind: "group", text: "Nhắc lịch học" }, { priority: 2, idempotencyKey: key, feature: "core-ask", correlationId: key, cleared: "lesson-reminder" });

  it("'dừng gửi' stops a running broadcast at once, holds every send except the control room, and needs no approval", async () => {
    const t = await start(MAIN);
    await broadcast(t, "B1.1, B1.2, B1.3, B1.4", BODY);
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    for (let i = 0; i < 60 && sentBroadcastItems().length < 1; i++) await t.run(5_000);
    expect(sentBroadcastItems()).toHaveLength(1);
    await ask(t, "Dừng gửi", "control.stopSending");
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.startsWith("Đã dừng gửi")) ?? "";
    expect(reply).toContain("1/4");
    expect(reply).toContain("Khi nào gửi lại được");
    familyQueued(t, "family-1");
    await t.run(15 * 60_000);
    expect(sentBroadcastItems()).toHaveLength(1);
    expect(t.channel.sent.some((m) => m.threadId === "g-b1-4")).toBe(false);
    expect(db().prepare("SELECT state FROM broadcasts").all()).toEqual([{ state: "cancelled" }]);
    // The control room still hears from the bot, and the status says sending is stopped.
    await status(t);
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("Đang dừng gửi");
  });

  it("'tiếp tục gửi' needs an approval, then what was held goes out", async () => {
    const t = await start(MAIN);
    await ask(t, "dừng gửi", "control.stopSending");
    await t.flush();
    familyQueued(t, "family-2");
    await t.run(10 * 60_000);
    expect(t.channel.sent.some((m) => m.threadId === "g-b1-4")).toBe(false);
    await run(t, BQL, "control.resumeSending");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => /#A\d+/.test(x) && x.includes("gửi tin trở lại"))).toBe(true);
    await t.run(10 * 60_000);
    expect(t.channel.sent.some((m) => m.threadId === "g-b1-4")).toBe(false);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(10 * 60_000);
    expect(t.channel.sent.some((m) => m.threadId === "g-b1-4")).toBe(true);
    await status(t);
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).not.toContain("Đang dừng gửi");
  });

  it("'tiếp tục gửi' with its approval also lifts the hold set when Zalo refused the account", async () => {
    const t = await start(MAIN);
    const realSend = t.channel.send.bind(t.channel);
    t.channel.send = () => Promise.reject(new ChannelSendError("Zalo refused (code 221)", false, { refused: true }));
    for (const g of ["g-b1-1", "g-b1-2", "g-b1-3"]) {
      t.bot.services.outbox.enqueue({ threadId: g, threadKind: "group", text: "Nhắc lịch học" }, { priority: 2, idempotencyKey: `held-${g}`, feature: "core-ask", correlationId: g, cleared: "lesson-reminder" });
    }
    await t.run(3 * 60_000);
    expect(t.bot.services.dispatcher.sendHoldReason()).toBeDefined();
    t.channel.send = realSend;
    await run(t, BQL, "control.resumeSending");
    await t.flush();
    const code = (db().prepare("SELECT code FROM asks WHERE state = 'open' AND kind = 'approval'").get() as { code: string } | undefined)?.code;
    expect(code).toBeDefined();
    await t.say(CONTROL, BQL, `${code} ok`);
    await t.run(10 * 60_000);
    expect(t.bot.services.dispatcher.sendHoldReason()).toBeUndefined();
    expect(textsTo(t, CONTROL).some((x) => x.startsWith("Em gửi tin trở lại"))).toBe(true);
  });

  it("refuses a new broadcast while sending is stopped, and says how to resume", async () => {
    const t = await start(MAIN);
    await ask(t, "stop sending", "control.stopSending");
    const out = await broadcast(t, "B1.1", BODY);
    expect(out.messageVi).toContain("gửi trở lại không");
    expect(countRows("SELECT COUNT(*) AS n FROM asks")).toBe(0);
  });

  it("'tiếp tục gửi' when nothing is stopped asks nothing", async () => {
    const t = await start(MAIN);
    expect((await run(t, BQL, "control.resumeSending")).messageVi).toContain("không dừng gửi");
    expect(countRows("SELECT COUNT(*) AS n FROM asks")).toBe(0);
  });

  it("changes nothing for someone without the role", async () => {
    const t = await start(MAIN);
    dir().grantRole(OUTSIDER, "staff");
    await ask(t, "dừng gửi", "control.stopSending", {}, { who: OUTSIDER });
    await t.flush();
    expect(t.bot.services.settings.effective<{ paused: boolean }>("outbox").paused).toBe(false);
  });

  it("stops for real, and says so aloud, while the control room itself is in trial mode (another feature may be sending)", async () => {
    const t = await start({ ...MAIN, mode: "shadow" });
    await ask(t, "dừng gửi", "control.stopSending");
    await t.flush();
    expect(t.bot.services.settings.effective<{ paused: boolean }>("outbox").paused).toBe(true);
    expect(textsTo(t, CONTROL).some((x) => x.startsWith("Đã dừng gửi"))).toBe(true);
    familyQueued(t, "family-shadow");
    await t.run(15 * 60_000);
    expect(t.channel.sent.some((m) => m.threadId === "g-b1-4")).toBe(false);
    // Sending again needs an approval, which a trial feature cannot ask: it says how instead, and changes nothing.
    expect((await run(t, BQL, "control.resumeSending")).messageVi).toContain("chuyển “Phòng điều khiển” sang “Tự động”");
    expect(t.bot.services.settings.effective<{ paused: boolean }>("outbox").paused).toBe(true);
  });

  it("'dừng gửi' drops a broadcast held for the morning and names it, so 'tiếp tục gửi' never starts it", async () => {
    const t = await start(MAIN);
    const job = { threadIds: ["g-b1-1", "g-b1-2"], text: BODY, nonce: "held-stop", by: BQL, approver: BQL, where: [{ threadId: CONTROL, threadKind: "group" }] };
    db().prepare("INSERT INTO f_control_room_held (nonce, payload, release_at, created_at) VALUES (?, ?, ?, ?)")
      .run("held-stop", JSON.stringify(job), new Date(t.clock.now().getTime() + 30 * 60_000).toISOString(), t.clock.now().toISOString());
    await ask(t, "dừng gửi", "control.stopSending");
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.startsWith("Đã dừng gửi")) ?? "";
    expect(reply).toContain("Đã bỏ tin gửi hàng loạt đang giữ");
    expect(reply).toContain("2 nhóm");
    expect(countRows("SELECT COUNT(*) AS n FROM f_control_room_held")).toBe(0);
    await t.run(60 * 60_000); // the release time passes while sending is stopped
    await run(t, BQL, "control.resumeSending");
    await t.flush();
    const code = (db().prepare("SELECT code FROM asks WHERE state = 'open' AND kind = 'approval'").get() as { code: string }).code;
    await t.say(CONTROL, BQL, `${code} ok`);
    await t.run(30 * 60_000);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    expect(textsTo(t, CONTROL).some((x) => x.includes("bắt đầu gửi tin đã duyệt trước đó"))).toBe(false);
  });
});

describe("control-room: status shows what is waiting", () => {
  const BODY = "Mai cả lớp nghỉ học, thứ Tư học bù nhé.";
  const MAIN = { groups: 4, settings: { "control-room.broadcastTargets": "main-groups" } };
  const statusOf = async (t: TestBot): Promise<string> => {
    await status(t);
    await t.flush();
    return textsTo(t, CONTROL).filter((x) => x.includes("phiên bản")).at(-1) ?? "";
  };

  it("lists the open approvals by code", async () => {
    const t = await start(MAIN);
    await broadcast(t, "B1.1", BODY);
    await t.flush();
    // Read from the tool itself: said back word for word, "Đang chờ duyệt: #A1" is taken for a claim of an approval (see the report).
    expect((await run(t, BQL, "control.status")).messageVi).toContain("Đang chờ duyệt: #A1.");
  });

  it("lists a broadcast held for the morning, with its time and number of groups", async () => {
    const t = await start(MAIN);
    const job = { threadIds: ["g-b1-1", "g-b1-2"], text: BODY, nonce: "h-1", by: BQL, approver: BQL, where: [{ threadId: CONTROL, threadKind: "group" }] };
    db().prepare("INSERT INTO f_control_room_held (nonce, payload, release_at, created_at) VALUES (?, ?, ?, ?)")
      .run("h-1", JSON.stringify(job), vnDate(2026, 12, 22, 7, 0).toISOString(), t.clock.now().toISOString());
    expect(await statusOf(t)).toContain("Đang giữ 1 tin gửi hàng loạt tới sáng: 2 nhóm, gửi lúc 07:00 22/12.");
  });

  it("lists a broadcast in progress with how many groups it has reached", async () => {
    const t = await start(MAIN);
    await broadcast(t, "B1.1, B1.2, B1.3, B1.4", BODY);
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    for (let i = 0; i < 120 && sentBroadcastItems().length < 1; i++) await t.run(5_000);
    expect(await statusOf(t)).toMatch(/Đang gửi hàng loạt: 1\/4 nhóm đã nhận/);
  });

  it("says nothing extra when nothing waits", async () => {
    const t = await start(MAIN);
    const s = await statusOf(t);
    expect(s).not.toContain("Đang chờ duyệt");
    expect(s).not.toContain("Đang giữ");
    expect(s).not.toContain("Đang gửi hàng loạt");
  });
});

describe("control-room: times of a held broadcast", () => {
  it("the held-broadcast notice and the preview give the real morning and quiet-hour times", async () => {
    const t = await start({ groups: 15, start: vnDate(2026, 12, 21, 20, 0), classify: false, settings: { "control-room.broadcastTargets": "main-groups" } });
    t.channel.groups = [...ROOMS, ...mainGroups(15)];
    t.bot.services.settings.setOverride("outbox", "quietStart", "22:00", "test", "test");
    t.bot.services.settings.setOverride("outbox", "quietEnd", "06:30", "test", "test");
    await t.run(10 * 60_000);
    await t.run(100 * 60_000); // 21:50: a message to 15 groups cannot finish before 22:00
    await broadcast(t, "tất cả nhóm chính", "Mai cả lớp nghỉ học.");
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Xem trước")) ?? "";
    expect(preview).toContain("không gửi xong trước 22:00");
    expect(preview).toContain("finish before 22:00");
    expect(preview).not.toContain("21:30");
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    const held = textsTo(t, CONTROL).find((x) => x.includes("giữ tin đã duyệt")) ?? "";
    expect(held).toContain("trước 22:00");
    expect(held).toContain("lúc 06:30");
    expect(held).toContain("before 22:00");
    expect(held).toContain("at 06:30");
    expect(held).not.toMatch(/21:30|07:00/);
  }, 60_000);
});

describe("control-room: asked to stop what has gone out", () => {
  const wentOut = async (t: TestBot): Promise<string[] | undefined> => ((await run(t, BQL, "control.cancelHeld")).result?.data as { wentOut?: string[] } | undefined)?.wentOut;

  it("a broadcast: approved and sent, a “không” is left to the conversation, which is given the post; so is the tool", async () => {
    const t = await start();
    expect(await wentOut(t)).toBeUndefined();
    await broadcast(t, "B1.1", "Mai lớp nghỉ nhé");
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(5 * 60_000);
    t.ai.reply(isTurn, says("Dạ tin đó em gửi rồi ạ, cô muốn em thu hồi không?"));
    await t.say(CONTROL, BQL, "#A1 không");
    await t.flush();
    expect(t.ai.calls.filter((c) => isTurn(c.input)).at(-1)?.input.text).toMatch(/Hôm nay em đã đăng ở nhóm chính: 10:\d\d 21\/12, nhóm "B1\.1 NHÓM CHÍNH": «Mai lớp nghỉ nhé/u);
    expect(textsTo(t, CONTROL).at(-1)).toBe("Dạ tin đó em gửi rồi ạ, cô muốn em thu hồi không?");
    expect((await wentOut(t))?.[0]).toMatch(/^10:\d\d, nhóm "B1\.1 NHÓM CHÍNH": Mai lớp nghỉ nhé/u);
  });

  it("a reminder he sent by himself is told the same way; a held message is cancelled as before", async () => {
    const t = await start();
    const main = dir().activeGroups().find((g) => g.name === "B1.2 NHÓM CHÍNH")!.zaloId;
    t.bot.services.outbox.enqueue({ threadId: main, threadKind: "group", text: "19:30 hôm nay lớp mình học nhé" }, { priority: 1, idempotencyKey: "r1", feature: "control-room", correlationId: "r1", cleared: "lesson-reminder" });
    await t.flush();
    expect(await wentOut(t)).toEqual([expect.stringMatching(/^10:\d\d, nhóm "B1\.2 NHÓM CHÍNH": 19:30 hôm nay lớp mình học nhé$/u)]);
  });
});

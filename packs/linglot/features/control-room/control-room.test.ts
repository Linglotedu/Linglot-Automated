import { fileURLToPath } from "node:url";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ChannelSendError, lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type AlertEvent, type MachineConfig, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, LapseLog, SessionCalendar, WeekStore } from "../../src/index.js";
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
/** Half an hour before the morning message. */
const EARLY = vnDate(2026, 12, 21, 7, 0);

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
};

async function start(o: StartOptions = {}): Promise<TestBot> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: o.start ?? MORNING,
    modes: o.mode === "default" ? {} : { [FEATURE]: o.mode ?? "auto" },
    machine: { admins: [ADMIN], ...o.machine },
    ...(o.settings ? { settings: o.settings } : {}),
  });
  tb.channel.groups = [...ROOMS, ...mainGroups(o.groups ?? 2)];
  if (o.roles !== false) tb.bot.services.directory.grantRole(BQL, "bql");
  // The registry's own sync classifies the groups (it runs by itself soon after start).
  if (o.classify !== false) await tb.run(10 * 60_000);
  return tb;
}

const db = () => (tb as TestBot).bot.services.db;
const dir = () => (tb as TestBot).bot.services.directory;
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const countRows = (sql: string, ...args: unknown[]): number => (db().prepare(sql).get(...args) as { n: number }).n;
const sentBroadcastItems = () =>
  db().prepare("SELECT thread_id, sent_at, message_json FROM outbox WHERE idempotency_key LIKE 'broadcast:%' AND state = 'sent' ORDER BY sent_at, seq").all() as { thread_id: string; sent_at: string; message_json: string }[];

describe("control-room: who may ask, and where", () => {
  it("answers 'Trạng thái' (decomposed letters) from a BQL member in the control group", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "Trạng thái".normalize("NFD"));
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.includes("phiên bản"));
    expect(reply).toBeDefined();
    expect(reply).toContain("Zalo: đã kết nối");
    expect(reply).toContain("Hàng đợi:");
  });

  it("answers in Vietnamese, a blank line, then English by default, and in English only when the control room's language is English", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "trạng thái");
    await t.flush();
    const both = textsTo(t, CONTROL).find((x) => x.includes("phiên bản")) ?? "";
    const [vi, en] = both.split("\n\n");
    expect(vi).toContain("Hàng đợi:");
    expect(en).toContain("Queue:");
    expect(en).not.toMatch(/Hàng đợi|phiên bản/);
    t.bot.services.settings.setOverride("language", "control", "en", "admin-page", "test");
    await t.say(CONTROL, BQL, "tình hình bot");
    await t.flush();
    const english = textsTo(t, CONTROL).filter((x) => x.includes("Queue:")).at(-1) ?? "";
    expect(english).toMatch(/^System is running normally \(version /);
    expect(english).not.toContain("Hàng đợi");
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

  it("refuses politely someone who is not BQL, without repeating what they asked", async () => {
    const t = await start();
    dir().grantRole(OUTSIDER, "staff");
    await t.say(CONTROL, OUTSIDER, "Trạng thái");
    await t.say(CONTROL, OUTSIDER, "gửi các nhóm B1.1: Họp phụ huynh lúc chín giờ");
    await t.flush();
    const replies = textsTo(t, CONTROL);
    expect(replies).toHaveLength(2);
    for (const r of replies) {
      expect(r).toContain("anh chị quản lý");
      expect(r.toLowerCase()).not.toContain("trạng thái");
      expect(r).not.toContain("Họp");
      expect(r).not.toContain("B1.1");
    }
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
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
    await t.say(BQL, BQL, "tình hình bot", { threadKind: "user" });
    await t.say(CONTROL, ADMIN, "trạng thái");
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
    await t.say(CONTROL, BQL, "gửi các nhóm B1.1: Mai nghỉ học");
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(5 * 60_000);
    await t.say(CONTROL, BQL, "Bot đã gửi gì hôm nay");
    await t.say(CONTROL, BQL, "đã gửi gì hôm nay lớp b1.1");
    await t.say(CONTROL, BQL, "đã gửi gì hôm nay lớp B1.2");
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
    t.ai.setSpend({ monthUsd: 7.4, capUsd: 30, dayUsd: 0.62, byFeature: { "core-chat": 2.3, grading: 5.1 } });
    await t.say(CONTROL, BQL, "chi phí AI tháng này?");
    await t.say(BQL, BQL, "AI spending this month", { threadKind: "user" });
    await t.flush();
    const reply = textsTo(t, CONTROL).at(-1) ?? "";
    expect(reply).toContain("Chi phí AI tháng 12/2026: 7.40 trong 30.00 USD (25%). Hôm nay: 0.62 USD.");
    expect(reply.indexOf("chấm bài: 5.10 USD")).toBeLessThan(reply.indexOf("core-chat: 2.30 USD"));
    expect(reply).toContain("AI spending in 12/2026: 7.40 of 30.00 USD (25%).");
    expect(textsTo(t, BQL).at(-1)).toContain("Chi phí AI tháng 12/2026");
    expect(t.ai.calls).toHaveLength(0);
  });

  it("refuses someone who is not BQL", async () => {
    const t = await start();
    dir().grantRole(OUTSIDER, "staff");
    await t.say(CONTROL, OUTSIDER, "chi phí AI tháng này");
    await t.flush();
    const replies = textsTo(t, CONTROL);
    expect(replies).toHaveLength(1);
    expect(replies[0]).not.toContain("USD");
  });
});

describe("control-room: broadcast", () => {
  const BODY = "Mai cả lớp nghỉ học, thứ Tư học bù nhé.";

  it("shows a preview with a #A code and queues nothing before approval", async () => {
    const t = await start({ settings: { "control-room.broadcastTargets": "main-groups" } });
    await t.say(CONTROL, BQL, `gửi các nhóm B1.1, B1.2: ${BODY}`);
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
    await t.say(CONTROL, BQL, `gửi các nhóm B1.1, B1.2: ${BODY}`);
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
    await t.say(CONTROL, BQL, `gửi các nhóm B1.1, B1.2, B1.3, B1.4: ${BODY}`);
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(30 * 60_000);
    const progress = textsTo(t, CONTROL).filter((x) => x.includes("nhóm, đang gửi tiếp") || x.includes("Gửi xong"));
    expect(progress).toHaveLength(2);
    expect(progress[0]).toMatch(/Đã xử lý [2-3]\/4 nhóm/);
    expect(progress[1]).toContain("Gửi xong: 4/4 nhóm đã nhận tin.");
  });

  it("previews 'tất cả nhóm chính' for 15 groups and needs the approval before anything is queued", async () => {
    const t = await start({ groups: 15, settings: { "control-room.broadcastTargets": "main-groups" } });
    await t.say(CONTROL, BQL, `gửi các nhóm tất cả nhóm chính: ${BODY}`);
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

  it("starts in auto on a new install: answers at once, yet a broadcast still waits for #A and keeps to the test group", async () => {
    const t = await start({ mode: "default" });
    const modes = t.bot.services.modes;
    expect([modes.get(FEATURE), modes.get("group-registry"), modes.get("core-maintenance")]).toEqual(["auto", "auto", "auto"]);
    await t.say(CONTROL, BQL, "trạng thái");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Hàng đợi:"))).toBe(true);
    await t.say(CONTROL, BQL, `gửi các nhóm B1.1: ${BODY}`);
    await t.flush();
    expect(textsTo(t, CONTROL).find((x) => x.includes("Xem trước"))).toMatch(/#A\d+/);
    expect(countRows("SELECT COUNT(*) AS n FROM outbox WHERE thread_id LIKE 'g-b1-%'")).toBe(0);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(60 * 60_000);
    expect(textsTo(t, CONTROL).some((x) => x.includes("Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm"))).toBe(true);
    expect(t.channel.sent.some((m) => m.threadId.startsWith("g-b1-"))).toBe(false);
  });

  it("in the trial phase (default) shows the preview but refuses at approval: only the test group", async () => {
    const t = await start({ groups: 15 });
    await t.say(CONTROL, BQL, `gửi các nhóm tất cả nhóm chính: ${BODY}`);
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
    await t.say(CONTROL, BQL, `Gửi các nhóm thử nghiệm: ${BODY}`);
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
    await t.say(TEST, BQL, `gửi các nhóm thử nghiệm: ${BODY}`);
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Xem trước") && /#A\d+/.test(x))).toBe(true);
    expect(textsTo(t, TEST).some((x) => x.includes("chờ duyệt"))).toBe(true);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(5 * 60_000);
    expect(textsTo(t, TEST)).toContain(BODY);
  });

  it("does not guess: an unknown class or an unreadable target stops before any approval", async () => {
    const t = await start({ settings: { "control-room.broadcastTargets": "main-groups" } });
    await t.say(CONTROL, BQL, `gửi các nhóm B2.9: ${BODY}`);
    await t.say(CONTROL, BQL, `gửi các nhóm lớp nào đó: ${BODY}`);
    await t.flush();
    const replies = textsTo(t, CONTROL);
    expect(replies.some((x) => x.includes("chưa thấy nhóm chính của lớp B2.9"))).toBe(true);
    expect(replies.some((x) => x.includes("chưa hiểu bạn muốn gửi vào nhóm nào"))).toBe(true);
    expect(replies.some((x) => /#A\d+/.test(x))).toBe(false);
  });

  it("survives a restart between the preview and the approval, and runs once", async () => {
    const t = await start({ settings: { "control-room.broadcastTargets": "main-groups" } });
    await t.say(CONTROL, BQL, `gửi các nhóm B1.1, B1.2: ${BODY}`);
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
    await t.say(CONTROL, BQL, `gửi các nhóm B1.1: ${BODY}`);
    await t.flush();
    await t.say(CONTROL, OUTSIDER, "#A1 ok");
    await t.run(5 * 60_000);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
  });
});

describe("control-room: shadow mode", () => {
  it("makes its replies drafts: nothing is said, nothing is asked, nothing is queued", async () => {
    const t = await start({ mode: "shadow" });
    dir().grantRole(OUTSIDER, "staff");
    await t.say(CONTROL, BQL, "trạng thái");
    await t.say(CONTROL, BQL, "gửi các nhóm B1.1: Mai nghỉ học");
    await t.say(CONTROL, OUTSIDER, "trạng thái");
    await t.flush();
    expect(t.channel.sent).toHaveLength(0);
    const drafts = db().prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND feature = ?").all(FEATURE) as { message_json: string }[];
    expect(drafts.length).toBe(3);
    expect(drafts.some((d) => d.message_json.includes("Xem trước"))).toBe(true);
    expect(countRows("SELECT COUNT(*) AS n FROM asks")).toBe(0);
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
  });

  it("answers for real once switched to auto, with the same command", async () => {
    const t = await start({ mode: "shadow" });
    await t.say(CONTROL, BQL, "trạng thái");
    t.bot.services.modes.set(FEATURE, "auto", { kind: "admin-page" }, "after the first check");
    await t.say(CONTROL, BQL, "trạng thái");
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

  it("names a later joiner in the morning message, and grants nothing", async () => {
    const t = await start({ roles: false, classify: false, start: EARLY });
    t.channel.members.set(CONTROL, members);
    await t.run(10 * 60_000);
    t.channel.members.set(CONTROL, [...members, { id: "hanh-moi", displayName: "Cô Hạnh", isSelf: false }]);
    t.channel.deliver({ kind: "group", threadId: CONTROL, senderId: "", groupEvent: { type: "member_joined", memberIds: ["hanh-moi"] } });
    await t.run(31 * 60_000);
    const digest = textsTo(t, CONTROL).find((x) => x.includes("Tin buổi sáng"));
    expect(digest).toContain("Thành viên mới trong phòng điều khiển");
    expect(digest).toContain("Cô Hạnh");
    expect(dir().hasRole("hanh-moi", "bql")).toBe(false);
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

describe("control-room: the morning message", () => {
  it("is one message at 07:30 even with 30 drafts, and reports what it should", async () => {
    const t = await start({ start: EARLY, classify: false });
    const alerts: AlertEvent[] = [];
    t.bot.services.events.on("alert.raised", (e) => void alerts.push(e));
    for (let i = 0; i < 30; i++) {
      t.bot.services.outbox.enqueue(
        { threadId: "g-b1-1", threadKind: "group", text: `nháp ${i}` },
        { priority: 1, idempotencyKey: `draft-${i}`, feature: "group-registry", correlationId: "digest-test", forceDraft: true },
      );
    }
    t.bot.services.alerts.raise({ level: "info", key: "k-info", titleVi: "Đã đồng bộ lại danh sách nhóm", detailVi: "x", titleEn: "Alert", detailEn: "x" });
    t.bot.services.alerts.raise({ level: "warn", key: "k-warn", titleVi: "Đồng hồ máy bị lệch", detailVi: "x", titleEn: "Alert", detailEn: "x" });
    t.bot.services.alerts.raise({ level: "critical", key: "k-crit", titleVi: "Cơ sở dữ liệu lỗi", detailVi: "x", titleEn: "Alert", detailEn: "x" });
    // the drafts were made yesterday
    db().prepare("UPDATE outbox SET created_at = ? WHERE state = 'draft'").run(vnDate(2026, 12, 20, 12, 0).toISOString());
    await t.run(29 * 60_000);
    expect(textsTo(t, CONTROL).filter((x) => x.includes("Tin buổi sáng"))).toHaveLength(0);
    await t.run(2 * 60_000);
    await t.flush();
    const digests = textsTo(t, CONTROL).filter((x) => x.includes("Tin buổi sáng"));
    expect(digests).toHaveLength(1);
    const text = digests[0] as string;
    expect(text).toContain("Tin nháp hôm qua: 30");
    expect(text).toContain("sổ nhóm Zalo: 30 tin");
    expect(text).toContain("Đã đồng bộ lại danh sách nhóm");
    expect(text).toContain("Đồng hồ máy bị lệch");
    // The critical one is there too, first and marked serious: cô Hà reads Zalo, not Tri's Telegram.
    expect(text).toContain("Nghiêm trọng: Cơ sở dữ liệu lỗi");
    expect(text.indexOf("Nghiêm trọng: Cơ sở dữ liệu lỗi")).toBeLessThan(text.indexOf("Đã đồng bộ lại danh sách nhóm"));
    expect(text).toContain("Hôm qua đã gửi");
    expect(text).toContain("Máy chạy bình thường");
    expect(text).not.toMatch(/GitHub/i);
    // every alert is reported once
    expect(t.bot.services.alerts.digestItems(new Date(0))).toEqual([]);
  });

  it("is a draft in shadow mode and leaves the alerts for the real one", async () => {
    const t = await start({ mode: "shadow", start: EARLY, classify: false });
    t.bot.services.alerts.raise({ level: "info", key: "k-info", titleVi: "Đã đồng bộ lại danh sách nhóm", detailVi: "x", titleEn: "Alert", detailEn: "x" });
    await t.run(40 * 60_000);
    expect(textsTo(t, CONTROL).some((x) => x.includes("Tin buổi sáng"))).toBe(false);
    expect(countRows("SELECT COUNT(*) AS n FROM outbox WHERE state = 'draft' AND idempotency_key LIKE 'control-digest:%'")).toBe(1);
    expect(t.bot.services.alerts.digestItems(new Date(0)).map((a) => a.key)).toContain("k-info");
  });

  it("is held, with a warning, while no control room is pinned", async () => {
    const t = await start({ start: EARLY, classify: false, roles: false, machine: { controlGroupId: undefined } });
    await t.run(40 * 60_000);
    expect(t.channel.sent.some((m) => (m.text ?? "").includes("Tin buổi sáng"))).toBe(false);
    expect(t.bot.services.alerts.digestItems(new Date(0)).some((a) => a.key === "control-room-no-control-room")).toBe(true);
  });
});

describe("control-room: shipped files", () => {
  it("has YAML defaults equal to the code defaults", () => {
    const yaml = loadDefaultsYaml(fileURLToPath(new URL("../../config/defaults.yaml", import.meta.url)));
    expect(yaml.values[FEATURE]).toEqual(CONTROL_ROOM_DEFAULTS);
  });

  it("defaults to the trial phase: broadcasts only to the test group, the morning message at 07:30", () => {
    expect(CONTROL_ROOM_DEFAULTS).toEqual({ digestAt: "07:30", broadcastTargets: "test-only" });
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

  it("answers an addressed question it does not understand with the closest commands, never the second step or the refusal", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "linglot, bạn làm được gì");
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.includes("Em chưa hiểu tin này")) ?? "";
    const [vi, en] = reply.split("\n\n");
    expect(vi?.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(3);
    expect(en).toMatch(/^I did not understand this message\. Did you mean:\n- /u);
    expect(reply).not.toMatch(/broadcastSend|refuse|Em là Vinh/u);
  });

  it("tells a direct message a broadcast's progress and refusal as a direct message", async () => {
    const t = await start({ groups: 2, ...MAIN });
    await t.say(BQL, BQL, `gửi các nhóm B1.1, B1.2: ${BODY}`, { threadKind: "user" });
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(10 * 60_000);
    const dm = t.channel.sent.filter((m) => m.threadId === BQL);
    expect(dm.some((m) => (m.text ?? "").includes("Gửi xong"))).toBe(true);
    expect(dm.every((m) => m.threadKind === "user")).toBe(true);
    expect(t.channel.sent.filter((m) => m.threadId === CONTROL).every((m) => m.threadKind === "group")).toBe(true);
  });

  it("refuses to a direct message as a direct message in the trial phase", async () => {
    const t = await start();
    await t.say(BQL, BQL, `gửi các nhóm B1.1: ${BODY}`, { threadKind: "user" });
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(5 * 60_000);
    const dm = t.channel.sent.filter((m) => m.threadId === BQL);
    expect(dm.some((m) => (m.text ?? "").includes("Giai đoạn thử"))).toBe(true);
    expect(dm.every((m) => m.threadKind === "user")).toBe(true);
  });

  it("never makes a second broadcast: a failure while writing the nonce undoes the whole start", async () => {
    const t = await start(MAIN);
    await t.say(CONTROL, BQL, `gửi các nhóm B1.1, B1.2: ${BODY}`);
    await t.flush();
    db().exec("CREATE TRIGGER boom BEFORE INSERT ON f_control_room_broadcasts BEGIN SELECT RAISE(ABORT, 'boom'); END");
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(60_000);
    // nothing half done: no broadcast, no queued items
    expect(countRows("SELECT COUNT(*) AS n FROM broadcasts")).toBe(0);
    expect(countRows("SELECT COUNT(*) AS n FROM outbox WHERE thread_id LIKE 'g-b1-%'")).toBe(0);
    // the same command, run again once the fault is gone, makes exactly one
    db().exec("DROP TRIGGER boom");
    await t.say(CONTROL, BQL, `gửi các nhóm B1.1, B1.2: ${BODY}`);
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
    await t.say(CONTROL, BQL, `gửi các nhóm tất cả nhóm chính: ${BODY}`);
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
    await t.say(CONTROL, BQL, `gửi các nhóm tất cả nhóm chính: ${BODY}`);
    await t.flush();
    expect(textsTo(t, CONTROL).find((x) => x.includes("Xem trước"))).toContain("không gửi xong trước 21:30");
  });

  it("gives an addressed command from a non-BQL member exactly one reply, the refusal, unquoted", async () => {
    const t = await start();
    await t.say(CONTROL, OUTSIDER, "Linglot, trạng thái");
    await t.flush();
    const replies = t.channel.sent.filter((m) => m.threadId === CONTROL);
    expect(replies).toHaveLength(1);
    expect(replies[0]?.text).toContain("anh chị quản lý");
    expect(replies[0]?.quote).toBeUndefined();
  });

  it("gives an ordinary member asking 'Linglot giúp' the generic help, not the refusal", async () => {
    const t = await start();
    await t.say(CONTROL, OUTSIDER, "Linglot help");
    await t.flush();
    const replies = textsTo(t, CONTROL);
    expect(replies).toHaveLength(1);
    expect(replies[0]).toContain("Em là Vinh ở Linglot");
  });

  it("keeps the morning message to one short message with many joiners and long alert titles", async () => {
    const t = await start({ start: EARLY, classify: false });
    const joiners = Array.from({ length: 200 }, (_, i) => ({ id: `j${i}`, name: `Người mới số ${i} ${"x".repeat(80)}` }));
    db().prepare("INSERT INTO f_control_room_state (key, value) VALUES ('new_members', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(joiners));
    for (let i = 0; i < 200; i++) t.bot.services.alerts.raise({ level: "warn", key: `k${i}`, titleVi: `Cảnh báo ${i} ${"dài ".repeat(60)}`, detailVi: "x", titleEn: "Alert", detailEn: "x" });
    await t.run(40 * 60_000);
    await t.flush();
    const digests = t.channel.sent.filter((m) => m.threadId === CONTROL && (m.text ?? "").includes("Tin buổi sáng"));
    expect(digests).toHaveLength(1);
    expect((digests[0]?.text ?? "").length).toBeLessThan(1800);
    expect(digests[0]?.text).toContain("và 192 người khác");
    expect(digests[0]?.text).toContain("cảnh báo khác");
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
    await t.say(CONTROL, BQL, "trạng thái");
    await t.say(CONTROL, BQL, "bot đã gửi gì hôm nay");
    await t.say(CONTROL, BQL, "hướng dẫn");
    await t.say(CONTROL, BQL, `gửi các nhóm B1.1: ${BODY}`);
    await t.flush();
    const replies = textsTo(t, CONTROL);
    expect(replies.some((x) => x.includes("phiên bản"))).toBe(true);
    expect(replies.some((x) => x.includes("Em giúp anh/chị được những việc này"))).toBe(true);
    expect(countRows("SELECT COUNT(*) AS n FROM asks")).toBe(1);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(5 * 60_000);
    expect(sentBroadcastItems()).toHaveLength(1);
  });

  it("shows the trial phase in the status, and not after the setting is opened", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "trạng thái");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Giai đoạn thử: chỉ gửi vào nhóm thử nghiệm."))).toBe(true);
    const t2 = textsTo(t, CONTROL).length;
    t.bot.services.settings.setOverride("control-room", "broadcastTargets", "main-groups", "test", "test");
    await t.say(CONTROL, BQL, "trạng thái");
    await t.flush();
    expect(textsTo(t, CONTROL).slice(t2).some((x) => x.includes("Giai đoạn thử"))).toBe(false);
  });

  it("records the approver, not the requester, as the one who confirmed a large broadcast", async () => {
    const t = await start({ groups: 7, ...MAIN });
    t.bot.services.directory.grantRole("bql-mai", "bql");
    await t.say(CONTROL, BQL, `gửi các nhóm tất cả nhóm chính: ${BODY}`);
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
    expect(t.bot.services.alerts.digestItems(new Date(0)).some((a) => a.key === "control-room-progress:gone")).toBe(true);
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
    await t.say(CONTROL, BQL, "Hủy tin giữ");
    await t.say(CONTROL, BQL, "huy tin giu");
    await t.flush();
    const replies = textsTo(t, CONTROL);
    expect(replies.some((x) => x.includes("Đã hủy 2 tin đang giữ"))).toBe(true);
    expect(replies.some((x) => x.includes("Không có tin nào đang được giữ"))).toBe(true);
    expect(heldCount()).toBe(0);
  });

  it("does not cancel for someone without the role, and a shadow cancel changes nothing", async () => {
    const t = await start({ mode: "shadow", ...MAIN });
    dir().grantRole(OUTSIDER, "staff");
    hold(t, {}, 600);
    await t.say(CONTROL, OUTSIDER, "hủy tin giữ");
    await t.say(CONTROL, BQL, "hủy tin giữ");
    await t.flush();
    expect(heldCount()).toBe(1);
  });

  it("gives an unaddressed chat line from a member with no role no refusal, but an addressed one gets it", async () => {
    const t = await start();
    await t.say(CONTROL, OUTSIDER, "trạng thái");
    await t.flush();
    expect(t.channel.sent).toHaveLength(0);
    await t.say(CONTROL, OUTSIDER, "Linglot trạng thái");
    await t.flush();
    expect(textsTo(t, CONTROL)).toHaveLength(1);
  });
});

describe("control-room: English commands and forgiving typing", () => {
  const BODY = "Mai cả lớp nghỉ học, thứ Tư học bù nhé.";
  const statusReplies = (t: TestBot): string[] => textsTo(t, CONTROL).filter((x) => x.includes("phiên bản"));
  const latest = (t: TestBot): string => textsTo(t, CONTROL).at(-1) ?? "";

  it("takes every command in English too: status, what was sent today, help, cancel held", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "bot status");
    await t.say(CONTROL, BQL, "what was sent today");
    await t.say(CONTROL, BQL, "help");
    await t.say(CONTROL, BQL, "cancel held");
    await t.flush();
    const sent = textsTo(t, CONTROL);
    expect(sent.some((x) => x.includes("Queue:"))).toBe(true);
    expect(sent.some((x) => /Today \(\d\d\/\d\d\) I /u.test(x))).toBe(true);
    expect(sent.some((x) => x.includes("Here is what I can do for you"))).toBe(true);
    expect(sent.some((x) => x.includes("No message is being held."))).toBe(true);
  });

  it("broadcasts with 'send to groups …:' and keeps the text exactly as typed (M21)", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, `send to groups test group: ${BODY}`);
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Xem trước")) ?? "";
    expect(preview).toContain(`Preview of the message to 1 group(s):`);
    await t.say(CONTROL, BQL, "#A1 yes");
    await t.run(5 * 60_000);
    expect(textsTo(t, TEST)).toContain(BODY);
  });

  it("runs a read-only command addressed with Telex or VNI residue, missing accents, an English typo or swapped words", async () => {
    const t = await start();
    for (const typed of ["trangj thais", "tra5ng tha1i", "trang thai", "staus", "thái trạng"]) await t.say(CONTROL, BQL, `Linglot ${typed}`);
    await t.flush();
    expect(statusReplies(t)).toHaveLength(5);
  });

  it("asks 'Did you mean…?' when unsure, runs the command on 'đúng', and forgets the question after 10 minutes", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.flush();
    expect(latest(t)).toBe("Ý cô là “Trạng thái”? Trả lời 'đúng'.\n\nDid you mean “Status”? Reply 'correct'.");
    expect(statusReplies(t)).toHaveLength(0);
    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    expect(statusReplies(t)).toHaveLength(1);
    // A second "đúng" has nothing to confirm any more.
    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    expect(statusReplies(t)).toHaveLength(1);

    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.run(11 * 60_000);
    await t.say(CONTROL, BQL, "correct");
    await t.flush();
    expect(statusReplies(t)).toHaveLength(1);
  });

  it.each(["dạ đúng ạ", "đúng rồi nhé", "Correct.", "vâng, đúng rồi"])("takes the polite answer %j as yes", async (answer) => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.say(CONTROL, BQL, answer);
    await t.flush();
    expect(statusReplies(t)).toHaveLength(1);
  });

  it("closes an open question on any message that is not a yes, even one with a yes-word in it", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.say(CONTROL, BQL, "Linglot đúng hướng dẫn");
    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    expect(statusReplies(t)).toHaveLength(0);
  });

  it("forgets an older question once the bot answers something else, so 'đúng' never runs the older command", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.say(CONTROL, BQL, `gửi các nhóm thử nghiệm: ${BODY}`);
    await t.flush();
    await t.say(CONTROL, BQL, "Linglot đã gửi gì lớp");
    await t.flush();
    expect(latest(t)).toContain("Lệnh này cần gõ đúng mẫu");
    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    expect(statusReplies(t)).toHaveLength(0);
  });

  it("answers a later question with a yes-word in it once the old one has expired", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.run(11 * 60_000);
    const before = textsTo(t, CONTROL).length;
    await t.say(CONTROL, BQL, "Linglot ơi, dùng lệnh nào để xem tình hình bot");
    await t.flush();
    expect(textsTo(t, CONTROL).length).toBeGreaterThan(before);
  });

  it.each(["dạ đừng ạ", "đúng hả?", "phải không", "có phải"])("does not take %j as yes", async (answer) => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.say(CONTROL, BQL, answer);
    await t.flush();
    expect(statusReplies(t)).toHaveLength(0);
  });

  it.each(["dạ đừng ạ", "không đúng", "thôi khỏi", "Linglot không đúng", "Linglot đúng không?", "Linglot đã gửi gì hôm nay"])(
    "closes the question after %j, so a later 'đúng rồi' runs nothing",
    async (answer) => {
      const t = await start();
      await t.say(CONTROL, BQL, "Linglot tình hình");
      await t.flush();
      await t.say(CONTROL, BQL, answer);
      await t.flush();
      await t.run(3 * 60_000);
      await t.say(CONTROL, BQL, "đúng rồi");
      await t.flush();
      expect(statusReplies(t)).toHaveLength(0);
    },
  );

  it.each(["dạ", "cô ơi", "vâng ạ", "dạ vâng", "ừ", "👍", "ok", "Linglot"])("keeps the question open after %j, so 'đúng rồi ạ' runs it", async (filler) => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.flush();
    await t.say(CONTROL, BQL, filler);
    await t.flush();
    await t.say(CONTROL, BQL, "đúng rồi ạ");
    await t.flush();
    expect(statusReplies(t)).toHaveLength(1);
  });

  it("closes the question after 'không', so 'đúng rồi' runs nothing", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.flush();
    await t.say(CONTROL, BQL, "không");
    await t.flush();
    await t.say(CONTROL, BQL, "đúng rồi");
    await t.flush();
    expect(statusReplies(t)).toHaveLength(0);
  });

  it("tells an addressed yes once that the question has closed; an unaddressed one stays silent", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.flush();
    await t.say(CONTROL, BQL, "không");
    await t.say(CONTROL, BQL, "đúng rồi");
    await t.flush();
    const before = textsTo(t, CONTROL).length;
    await t.say(CONTROL, BQL, "Linglot đúng");
    await t.flush();
    expect(statusReplies(t)).toHaveLength(0);
    expect(textsTo(t, CONTROL).slice(before)).toEqual([expect.stringContaining("đã đóng")]);
  });

  it.each(["đúng rồi cô", "dạ đúng rồi cô ạ", "chính xác", "Linglot đúng rồi cô"])("takes %j as yes", async (answer) => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.flush();
    await t.say(CONTROL, BQL, answer);
    await t.flush();
    expect(statusReplies(t)).toHaveLength(1);
  });

  it("says nothing to an ordinary 'đúng rồi' in a staff DM when no question was asked", async () => {
    const t = await start();
    const before = textsTo(t, BQL).length;
    await t.say(BQL, BQL, "đúng rồi", { threadKind: "user" });
    await t.flush();
    expect(textsTo(t, BQL).slice(before)).toEqual([]);
  });

  it("says nothing to someone else's addressed 'correct' and leaves the asker's question open", async () => {
    const t = await start();
    t.bot.services.directory.grantRole("bql-hoa", "bql");
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.flush();
    const before = textsTo(t, CONTROL).length;
    await t.say(CONTROL, "bql-hoa", "Linglot correct");
    await t.flush();
    expect(textsTo(t, CONTROL).slice(before)).toEqual([]);
    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    expect(statusReplies(t)).toHaveLength(1);
  });

  it("tells the asker exactly once that their closed question has closed", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.flush();
    await t.say(CONTROL, BQL, "không");
    await t.flush();
    const before = textsTo(t, CONTROL).length;
    await t.say(CONTROL, BQL, "Linglot đúng");
    await t.flush();
    await t.say(CONTROL, BQL, "Linglot đúng rồi");
    await t.flush();
    expect(textsTo(t, CONTROL).slice(before).filter((x) => x.includes("đã đóng"))).toHaveLength(1);
    expect(statusReplies(t)).toHaveLength(0);
  });

  it("keeps a question to the person who was asked: someone else's 'correct' does not run it", async () => {
    const t = await start();
    t.bot.services.directory.grantRole("bql-hoa", "bql");
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.say(CONTROL, "bql-hoa", "correct");
    await t.flush();
    expect(statusReplies(t)).toHaveLength(0);
  });

  it("asks no 'Did you mean…?' while an approval waits for that person in that thread: it shows the exact command", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, `gửi các nhóm thử nghiệm: ${BODY}`);
    await t.flush();
    await t.say(CONTROL, BQL, "Linglot tình hình");
    await t.flush();
    expect(latest(t)).toContain("Ý cô là “Trạng thái”? Lệnh này cần gõ đúng mẫu, ví dụ:\ntrạng thái");
    expect(textsTo(t, CONTROL).some((x) => x.includes("Trả lời 'đúng'"))).toBe(false);
  });

  it("never runs a command with side effects on a guess: it shows the exact command, and changes nothing", async () => {
    const t = await start();
    db().prepare("INSERT INTO f_control_room_held (nonce, payload, release_at, created_at) VALUES ('h1', '{}', ?, ?)").run(new Date(t.clock.now().getTime() + 86_400_000).toISOString(), t.clock.now().toISOString());
    await t.say(CONTROL, BQL, "Linglot huy tin giuu");
    await t.flush();
    expect(latest(t)).toContain("Ý cô là “Hủy tin giữ”? Lệnh này cần gõ đúng mẫu, ví dụ:\nhủy tin giữ");
    expect(countRows("SELECT COUNT(*) AS n FROM f_control_room_held")).toBe(1);
    // "đúng" to that has nothing to run.
    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    expect(countRows("SELECT COUNT(*) AS n FROM f_control_room_held")).toBe(1);

    await t.say(CONTROL, BQL, `Linglot guwir cacs nhoms thuwr nghieemj: ${BODY}`);
    await t.flush();
    expect(latest(t)).toContain("Ý cô là “Gửi thông báo tới các nhóm”?");
    expect(latest(t)).toContain("send to groups B1.7, B2.2: <message>");
    expect(latest(t)).not.toContain(BODY);
    expect(countRows("SELECT COUNT(*) AS n FROM asks")).toBe(0);
    expect(textsTo(t, TEST)).toEqual([]);
  });

  it("offers both commands on a tie, and the closest commands to an addressed message it does not understand", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot send group");
    await t.flush();
    expect(latest(t)).toMatch(/^Em chưa chắc cô muốn lệnh nào:\n- /u);
    expect(latest(t)).toContain("Gửi thông báo tới các nhóm");
    await t.say(CONTROL, BQL, "linglot ơi, cho mình xin số điện thoại");
    await t.flush();
    expect(latest(t)).toMatch(/^Em chưa hiểu tin này\. Có phải cô muốn:\n(- .+: .+\n){3}\nI did not understand/u);
  });

  it("stays silent on unaddressed chatter, even from the management and even when it looks like a command", async () => {
    const t = await start();
    const before = textsTo(t, CONTROL).length;
    await t.say(CONTROL, OUTSIDER, "trangj thais");
    await t.say(CONTROL, OUTSIDER, "tình hình");
    for (const chat of ["tình hình", "trangj thais", "vào nhóm chưa", "đường dẫn", "trang trại", "hello", "giữ", "đã gửi chưa", "huy tin giuu", "hôm nay trời đẹp quá", "đúng rồi"]) {
      await t.say(CONTROL, BQL, chat);
    }
    await t.flush();
    expect(textsTo(t, CONTROL).slice(before)).toEqual([]);
  });
});

describe("control-room: stop and resume sending", () => {
  const BODY = "Mai cả lớp nghỉ học, thứ Tư học bù nhé.";
  const MAIN = { groups: 4, settings: { "control-room.broadcastTargets": "main-groups" } };
  const familyQueued = (t: TestBot, key: string) =>
    t.bot.services.outbox.enqueue({ threadId: "g-b1-4", threadKind: "group", text: "Nhắc lịch học" }, { priority: 2, idempotencyKey: key, feature: "core-ask", correlationId: key });

  it("'dừng gửi' stops a running broadcast at once, holds every send except the control room, and needs no approval", async () => {
    const t = await start(MAIN);
    await t.say(CONTROL, BQL, `gửi các nhóm B1.1, B1.2, B1.3, B1.4: ${BODY}`);
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    for (let i = 0; i < 60 && sentBroadcastItems().length < 1; i++) await t.run(5_000);
    expect(sentBroadcastItems()).toHaveLength(1);
    await t.say(CONTROL, BQL, "Dừng gửi");
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.startsWith("Đã dừng gửi")) ?? "";
    expect(reply).toContain("1/4");
    expect(reply).toContain("tiếp tục gửi");
    familyQueued(t, "family-1");
    await t.run(15 * 60_000);
    expect(sentBroadcastItems()).toHaveLength(1);
    expect(t.channel.sent.some((m) => m.threadId === "g-b1-4")).toBe(false);
    expect(db().prepare("SELECT state FROM broadcasts").all()).toEqual([{ state: "cancelled" }]);
    // The control room still hears from the bot, and the status says sending is stopped.
    await t.say(CONTROL, BQL, "trạng thái");
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("Đang dừng gửi");
  });

  it("'tiếp tục gửi' needs an approval, then what was held goes out", async () => {
    const t = await start(MAIN);
    await t.say(CONTROL, BQL, "dừng gửi");
    await t.flush();
    familyQueued(t, "family-2");
    await t.run(10 * 60_000);
    expect(t.channel.sent.some((m) => m.threadId === "g-b1-4")).toBe(false);
    await t.say(CONTROL, BQL, "tiếp tục gửi");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => /#A\d+/.test(x) && x.includes("gửi tin trở lại"))).toBe(true);
    await t.run(10 * 60_000);
    expect(t.channel.sent.some((m) => m.threadId === "g-b1-4")).toBe(false);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.run(10 * 60_000);
    expect(t.channel.sent.some((m) => m.threadId === "g-b1-4")).toBe(true);
    await t.say(CONTROL, BQL, "trạng thái");
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).not.toContain("Đang dừng gửi");
  });

  it("'tiếp tục gửi' with its approval also lifts the hold set when Zalo refused the account", async () => {
    const t = await start(MAIN);
    const realSend = t.channel.send.bind(t.channel);
    t.channel.send = () => Promise.reject(new ChannelSendError("Zalo refused (code 221)", false, { refused: true }));
    for (const g of ["g-b1-1", "g-b1-2", "g-b1-3"]) {
      t.bot.services.outbox.enqueue({ threadId: g, threadKind: "group", text: "Nhắc lịch học" }, { priority: 2, idempotencyKey: `held-${g}`, feature: "core-ask", correlationId: g });
    }
    await t.run(3 * 60_000);
    expect(t.bot.services.dispatcher.sendHoldReason()).toBeDefined();
    t.channel.send = realSend;
    await t.say(CONTROL, BQL, "tiếp tục gửi");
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
    await t.say(CONTROL, BQL, "stop sending");
    await t.say(CONTROL, BQL, `gửi các nhóm B1.1: ${BODY}`);
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("tiếp tục gửi");
    expect(countRows("SELECT COUNT(*) AS n FROM asks")).toBe(0);
  });

  it("'tiếp tục gửi' when nothing is stopped asks nothing", async () => {
    const t = await start(MAIN);
    await t.say(CONTROL, BQL, "resume sending");
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("không dừng gửi");
    expect(countRows("SELECT COUNT(*) AS n FROM asks")).toBe(0);
  });

  it("changes nothing for someone without the role", async () => {
    const t = await start(MAIN);
    dir().grantRole(OUTSIDER, "staff");
    await t.say(CONTROL, OUTSIDER, "dừng gửi");
    await t.flush();
    expect(t.bot.services.settings.effective<{ paused: boolean }>("outbox").paused).toBe(false);
  });

  it("stops for real, and says so aloud, while the control room itself is in trial mode (another feature may be sending)", async () => {
    const t = await start({ ...MAIN, mode: "shadow" });
    await t.say(CONTROL, BQL, "dừng gửi");
    await t.flush();
    expect(t.bot.services.settings.effective<{ paused: boolean }>("outbox").paused).toBe(true);
    const reply = textsTo(t, CONTROL).find((x) => x.startsWith("Đã dừng gửi")) ?? "";
    expect(reply).toContain("Tự động");
    familyQueued(t, "family-shadow");
    await t.run(15 * 60_000);
    expect(t.channel.sent.some((m) => m.threadId === "g-b1-4")).toBe(false);
    // Sending again needs an approval, which a trial feature cannot ask: it says how instead, and changes nothing.
    await t.say(CONTROL, BQL, "tiếp tục gửi");
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("chuyển “Phòng điều khiển” sang “Tự động”");
    expect(t.bot.services.settings.effective<{ paused: boolean }>("outbox").paused).toBe(true);
  });

  it("'dừng gửi' drops a broadcast held for the morning and names it, so 'tiếp tục gửi' never starts it", async () => {
    const t = await start(MAIN);
    const job = { threadIds: ["g-b1-1", "g-b1-2"], text: BODY, nonce: "held-stop", by: BQL, approver: BQL, where: [{ threadId: CONTROL, threadKind: "group" }] };
    db().prepare("INSERT INTO f_control_room_held (nonce, payload, release_at, created_at) VALUES (?, ?, ?, ?)")
      .run("held-stop", JSON.stringify(job), new Date(t.clock.now().getTime() + 30 * 60_000).toISOString(), t.clock.now().toISOString());
    await t.say(CONTROL, BQL, "dừng gửi");
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.startsWith("Đã dừng gửi")) ?? "";
    expect(reply).toContain("Đã bỏ tin gửi hàng loạt đang giữ");
    expect(reply).toContain("2 nhóm");
    expect(countRows("SELECT COUNT(*) AS n FROM f_control_room_held")).toBe(0);
    await t.run(60 * 60_000); // the release time passes while sending is stopped
    await t.say(CONTROL, BQL, "tiếp tục gửi");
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
  const status = async (t: TestBot): Promise<string> => {
    await t.say(CONTROL, BQL, "trạng thái");
    await t.flush();
    return textsTo(t, CONTROL).filter((x) => x.includes("phiên bản")).at(-1) ?? "";
  };

  it("lists the open approvals by code", async () => {
    const t = await start(MAIN);
    await t.say(CONTROL, BQL, `gửi các nhóm B1.1: ${BODY}`);
    await t.say(CONTROL, BQL, "tiếp tục gửi");
    await t.flush();
    expect(await status(t)).toContain("Đang chờ duyệt: #A1.");
  });

  it("lists a broadcast held for the morning, with its time and number of groups", async () => {
    const t = await start(MAIN);
    const job = { threadIds: ["g-b1-1", "g-b1-2"], text: BODY, nonce: "h-1", by: BQL, approver: BQL, where: [{ threadId: CONTROL, threadKind: "group" }] };
    db().prepare("INSERT INTO f_control_room_held (nonce, payload, release_at, created_at) VALUES (?, ?, ?, ?)")
      .run("h-1", JSON.stringify(job), vnDate(2026, 12, 22, 7, 0).toISOString(), t.clock.now().toISOString());
    expect(await status(t)).toContain("Đang giữ 1 tin gửi hàng loạt tới sáng: 2 nhóm, gửi lúc 07:00 22/12.");
  });

  it("lists a broadcast in progress with how many groups it has reached", async () => {
    const t = await start(MAIN);
    await t.say(CONTROL, BQL, `gửi các nhóm B1.1, B1.2, B1.3, B1.4: ${BODY}`);
    await t.flush();
    await t.say(CONTROL, BQL, "#A1 ok");
    for (let i = 0; i < 120 && sentBroadcastItems().length < 1; i++) await t.run(5_000);
    expect(await status(t)).toMatch(/Đang gửi hàng loạt: 1\/4 nhóm đã nhận/);
  });

  it("says nothing extra when nothing waits", async () => {
    const t = await start(MAIN);
    const s = await status(t);
    expect(s).not.toContain("Đang chờ duyệt");
    expect(s).not.toContain("Đang giữ");
    expect(s).not.toContain("Đang gửi hàng loạt");
  });
});

describe("control-room: the Phase 1 lines of the morning message", () => {
  const LAN = "gv-lan";
  const MAIN_B22 = "g-chinh-b2-2";
  const MAIN_B17 = "g-chinh-b1-7";

  const classes = (t: TestBot) => new ClassStore({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
  const calendar = (t: TestBot) => new SessionCalendar({ db: t.bot.services.db, clock: t.clock, classes: classes(t), emit: () => {} });
  const weeks = (t: TestBot) => new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
  const digestsOf = (t: TestBot): string[] => textsTo(t, CONTROL).filter((x) => x.includes("Tin buổi sáng"));

  function main(t: TestBot, zaloId: string, name: string, classId: string): void {
    const d = t.bot.services.directory;
    d.upsertGroup({ zaloId, name, memberCount: 20 });
    d.classifyGroup(zaloId, { kind: "main", classId, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
  }

  /** Monday 21/12/2026 06:50: B2.2 at 20:00 (GV Cô Lan) and B1.7 at 19:00 (no GV yet) have a lesson today. */
  async function startWithClasses(o: StartOptions = {}): Promise<TestBot> {
    const t = await start({ start: vnDate(2026, 12, 21, 6, 50), classify: false, ...o });
    const c = classes(t);
    c.upsert("B2.2", { gvId: LAN, startDate: "2026-09-07" }, "test");
    c.setSlots("B2.2", [{ weekday: 1, start: "20:00", durationMin: 105 }], "2026-09-01", "test");
    c.upsert("B1.7", { startDate: "2026-09-08" }, "test");
    c.setSlots("B1.7", [{ weekday: 1, start: "19:00", durationMin: 90 }], "2026-09-01", "test");
    for (const id of ["B2.2", "B1.7"]) calendar(t).generate(id, "2026-12-14", 14);
    main(t, MAIN_B22, "Lớp B2.2 - Cô Lan", "B2.2");
    main(t, MAIN_B17, "Lớp B1.7 - Cô Mai", "B1.7");
    t.channel.members.set(MAIN_B22, [{ id: LAN, displayName: "Cô Lan", isSelf: false }]);
    // the registry's sync keeps a group only while the account still sees it
    t.channel.groups = [...ROOMS, { id: MAIN_B22, name: "Lớp B2.2 - Cô Lan", memberCount: 20 }, { id: MAIN_B17, name: "Lớp B1.7 - Cô Mai", memberCount: 20 }, { id: "g-gv", name: "GIÁO VIÊN LINGLOT", memberCount: 4 }];
    return t;
  }

  it("adds Hôm nay, the plan waiting, yesterday's late report and a skipped reminder, in Vietnamese then English, one message", async () => {
    const t = await startWithClasses();
    // a plan for B2.2 waits for the GV's approval
    weeks(t).upsert("B2.2", "2026-W52", { startDate: "2026-12-21" }, "test");
    db().prepare("INSERT INTO asks (id, code, kind, text_vi, to_json, created_at) VALUES ('ask-1', '#A9', 'approval', 'x', '[]', ?)").run(MORNING.toISOString());
    db().prepare("INSERT INTO f_weekly_plan_rounds (class_id, iso_week, round, nonce, ask_id, args_json, at) VALUES ('B2.2', '2026-W52', 1, '1', 'ask-1', '{}', ?)").run(MORNING.toISOString());
    // a late lesson report of yesterday, and a Saturday reminder the bot was off for
    new LapseLog({ db: db(), clock: t.clock, emit: () => {} }).observe({
      personId: LAN, classId: "B2.2", rule: "Điều 22: Gửi báo cáo buổi học muộn", subjectKey: "B2.2-2026-12-20-2000",
      evidence: "Chưa có báo cáo buổi học lúc 02:00 21/12 / No lesson report by 02:00 on 21/12", coveredByBot: false, shadow: false,
    });
    db().prepare("UPDATE p_linglot_lapses SET observed_at = ?").run(vnDate(2026, 12, 20, 23, 0).toISOString());
    db().prepare('INSERT INTO f_reminders_steps ("key", due_at, until_at, state, at) VALUES (?, ?, ?, \'skipped\', ?)').run(
      "deadline:B1.7:2026-W51", vnDate(2026, 12, 19, 17, 0).toISOString(), vnDate(2026, 12, 19, 20, 0).toISOString(), vnDate(2026, 12, 20, 9, 0).toISOString(),
    );
    await t.run(45 * 60_000);
    await t.flush();
    const all = digestsOf(t);
    expect(all).toHaveLength(1);
    const [vi, en] = (all[0] as string).split("\n\n") as [string, string];
    expect(vi).toContain("Hôm nay:\n- B1.7: 19:00\n- B2.2: 20:00 (GV Cô Lan)");
    expect(vi).toContain("Kế hoạch chờ duyệt:\n- B2.2: tuần 21/12, chờ GV Cô Lan duyệt");
    expect(vi).toContain("Hôm qua có việc làm muộn:");
    expect(vi).toContain("B2.2: Chưa có báo cáo buổi học lúc 02:00 21/12 (Điều 22: Gửi báo cáo buổi học muộn)");
    expect(vi).toContain("Việc bị bỏ qua khi máy tắt:\n- B1.7: nhắc hạn nộp bài thứ Bảy, đáng lẽ lúc 17:00 19/12");
    expect(en).toContain("Today:\n- B1.7: 19:00\n- B2.2: 20:00 (GV Cô Lan)");
    expect(en).toContain("Plans waiting for approval:\n- B2.2: week of 21/12, waiting for GV Cô Lan");
    expect(en).toContain("B2.2: No lesson report by 02:00 on 21/12 (Điều 22: Gửi báo cáo buổi học muộn)");
    expect(en).toContain("Steps skipped while the machine was off:\n- B1.7: Saturday homework deadline reminder, due at 17:00 on 19/12");
    expect(en).not.toMatch(/Chưa có báo cáo|Kế hoạch chờ duyệt/);
    expect(vi).not.toContain("Bảng tính");
    expect(vi).not.toContain("Chưa nhắn riêng được");
    expect(vi).not.toContain("Họp hôm qua");
  });

  it("names the class of a skipped step keyed by a session id", async () => {
    const t = await startWithClasses();
    db().prepare('INSERT INTO f_teacher_watch_steps ("key", due_at, until_at, state, at) VALUES (?, ?, ?, \'skipped\', ?)').run(
      "link-nudge:B2.2-2026-12-20-2000", vnDate(2026, 12, 20, 19, 30).toISOString(), vnDate(2026, 12, 20, 20, 0).toISOString(), vnDate(2026, 12, 21, 6, 0).toISOString(),
    );
    await t.run(45 * 60_000);
    await t.flush();
    const [vi, en] = (digestsOf(t)[0] as string).split("\n\n") as [string, string];
    expect(vi).toContain("- B2.2: nhắc GV gửi link phòng học, đáng lẽ lúc 19:30 20/12");
    expect(en).toContain("- B2.2: nudge to the GV for the lesson link, due at 19:30 on 20/12");
  });

  it("tells a skipped step once, even when the bot was off for more than a day, and not in a shadow draft", async () => {
    const t = await startWithClasses({ mode: "shadow" });
    db().prepare('INSERT INTO f_reminders_steps ("key", due_at, until_at, state, at) VALUES (?, ?, ?, \'skipped\', ?)').run(
      "deadline:B1.7:2026-W51", vnDate(2026, 12, 19, 17, 0).toISOString(), vnDate(2026, 12, 19, 20, 0).toISOString(), vnDate(2026, 12, 21, 6, 0).toISOString(),
    );
    await t.run(45 * 60_000);
    // a draft: nothing is told yet
    expect(countRows("SELECT COUNT(*) AS n FROM f_control_room_state WHERE key = 'skipped_reported'")).toBe(0);
    t.bot.services.modes.set(FEATURE, "auto", { kind: "admin-page" }, "test");
    await t.run(24 * 3_600_000);
    await t.flush();
    const sent = digestsOf(t);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("B1.7: nhắc hạn nộp bài thứ Bảy, đáng lẽ lúc 17:00 19/12");
    await t.run(24 * 3_600_000);
    await t.flush();
    expect(digestsOf(t)).toHaveLength(2);
    expect(digestsOf(t)[1]).not.toContain("nhắc hạn nộp bài");
  }, 120_000);

  it("marks a fact seen in shadow as a draft", async () => {
    const t = await startWithClasses();
    new LapseLog({ db: db(), clock: t.clock, emit: () => {} }).observe({
      personId: LAN, classId: "B2.2", rule: "Điều 22: Gửi link Zoom muộn", subjectKey: "s1", evidence: "Link Zoom gửi muộn / Zoom link posted late", coveredByBot: false, shadow: true,
    });
    db().prepare("UPDATE p_linglot_lapses SET observed_at = ?").run(vnDate(2026, 12, 20, 20, 0).toISOString());
    await t.run(45 * 60_000);
    const [vi, en] = (digestsOf(t)[0] as string).split("\n\n") as [string, string];
    expect(vi).toContain("B2.2: Link Zoom gửi muộn (Điều 22: Gửi link Zoom muộn) (nháp)");
    expect(en).toContain("B2.2: Zoom link posted late (Điều 22: Gửi link Zoom muộn) (draft)");
  });

  it("adds spreadsheet drafts and old queued writes, staff not reachable and yesterday's meeting without attendance", async () => {
    const t = await startWithClasses();
    const now = vnDate(2026, 12, 21, 6, 50).toISOString();
    const write = (id: string, state: string, createdAt: string, updatedAt: string): void =>
      void db().prepare("INSERT INTO p_linglot_sheet_writes (id, class_id, sheet_id, tab, header, feature, kind, state, attempts, payload_json, created_at, updated_at) VALUES (?, 'B2.2', 'sheet-b2-2', 'GV CHÍNH', 'Buổi 12', 'teacher-watch', 'block', ?, 0, '{}', ?, ?)").run(id, state, createdAt, updatedAt);
    write("w1", "draft", vnDate(2026, 12, 20, 22, 0).toISOString(), vnDate(2026, 12, 20, 22, 0).toISOString());
    write("w2", "queued", vnDate(2026, 12, 21, 5, 0).toISOString(), now);
    write("w3", "queued", vnDate(2026, 12, 21, 6, 30).toISOString(), now); // 20 minutes: not yet a concern
    t.bot.services.directory.upsertGroup({ zaloId: "g-gv", name: "GIÁO VIÊN LINGLOT", memberCount: 4 });
    t.bot.services.directory.classifyGroup("g-gv", { kind: "staff", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    t.channel.members.set("g-gv", [{ id: "ta-vy", displayName: "Chị Vy", isSelf: false }]);
    db().prepare("INSERT INTO p_linglot_staff_reach (person_id, unreachable_since, checked_at) VALUES ('ta-vy', ?, ?)").run(vnDate(2026, 12, 18, 9, 0).toISOString(), now);
    db().prepare("INSERT INTO f_meetings_meetings (id, called_by, notice_at, state) VALUES ('2026-12-20', ?, ?, 'called')").run(BQL, now);
    await t.run(45 * 60_000);
    const [vi, en] = (digestsOf(t)[0] as string).split("\n\n") as [string, string];
    expect(vi).toContain("Bảng tính:\n- B2.2: bản nháp ghi vào tab “GV CHÍNH” (Buổi 12)\n- B2.2: tab “GV CHÍNH” (Buổi 12) chưa ghi được từ 05:00 21/12");
    expect(vi).not.toContain("06:30 21/12");
    expect(vi).toContain("Chưa nhắn riêng được:\n- Chị Vy (từ 18/12)");
    expect(vi).toContain("Họp hôm qua chưa có điểm danh:");
    expect(vi).toContain("Họp ngày 20/12");
    expect(en).toContain("Spreadsheets:\n- B2.2: draft for tab “GV CHÍNH” (Buổi 12)\n- B2.2: tab “GV CHÍNH” (Buổi 12) could not be written since 05:00 on 21/12");
    expect(en).toContain("Not reachable by direct message:\n- Chị Vy (since 18/12)");
    expect(en).toContain("Yesterday's meeting has no attendance yet:");
  });

  it("is the Phase 0 message when there is nothing to add", async () => {
    const t = await start({ start: EARLY, classify: false });
    await t.run(40 * 60_000);
    const text = digestsOf(t)[0] as string;
    expect(text).toContain("Hôm qua đã gửi 0 tin.");
    for (const heading of ["Hôm nay:", "Kế hoạch chờ duyệt", "Hôm qua có việc", "Việc bị bỏ qua", "Bảng tính", "Chưa nhắn riêng", "Họp hôm qua", "Today:", "Plans waiting", "Steps skipped", "Spreadsheets:", "Not reachable"]) {
      expect(text).not.toContain(heading);
    }
  });

  it("(backlog) a second run of the morning message the same day does not mark the alerts it did not carry as reported", async () => {
    const t = await start({ start: EARLY, classify: false });
    t.bot.services.alerts.raise({ level: "warn", key: "k-first", titleVi: "Cảnh báo thứ nhất", detailVi: "x", titleEn: "First", detailEn: "x" });
    await t.run(40 * 60_000);
    expect(digestsOf(t)).toHaveLength(1);
    t.bot.services.alerts.raise({ level: "warn", key: "k-second", titleVi: "Cảnh báo thứ hai", detailVi: "x", titleEn: "Second", detailEn: "x" });
    // the job runs again the same day (a catch-up after a restart): the send is a duplicate
    db().prepare("UPDATE jobs SET next_run_at = ? WHERE job_id = 'digest'").run(new Date(t.clock.now().getTime() - 60_000).toISOString());
    await t.run(2 * 60_000);
    expect(digestsOf(t)).toHaveLength(1);
    expect(t.bot.services.alerts.digestItems(new Date(0)).map((a) => a.key)).toEqual(["k-second"]);
  });

  it("(backlog) the held-broadcast notice and the preview give the real morning and quiet-hour times", async () => {
    const t = await start({ groups: 15, start: vnDate(2026, 12, 21, 20, 0), classify: false, settings: { "control-room.broadcastTargets": "main-groups" } });
    t.channel.groups = [...ROOMS, ...mainGroups(15)];
    t.bot.services.settings.setOverride("control-room", "digestAt", "07:15", "test", "test");
    t.bot.services.settings.setOverride("outbox", "quietStart", "22:00", "test", "test");
    t.bot.services.settings.setOverride("outbox", "quietEnd", "06:30", "test", "test");
    await t.run(10 * 60_000);
    await t.run(100 * 60_000); // 21:50: a message to 15 groups cannot finish before 22:00
    await t.say(CONTROL, BQL, "gửi các nhóm tất cả nhóm chính: Mai cả lớp nghỉ học.");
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

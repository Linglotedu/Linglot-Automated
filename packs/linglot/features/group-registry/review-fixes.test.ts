import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type AlertEvent } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { createLinglotPack, RosterNotConfigured, type RosterEntry, type RosterSource } from "../../src/index.js";
import { groupRegistry } from "./index.js";
import { REGISTRY_DEFAULTS, registrySettingsSchema } from "./settings.js";

const CONTROL = "control";
const BQL = "bql-lan";
const FEATURE = "group-registry";

class FakeRoster implements RosterSource {
  lists: Record<string, RosterEntry[]> = {};
  read(classId: string): Promise<RosterEntry[]> {
    const l = this.lists[classId];
    return l ? Promise.resolve(l) : Promise.reject(new RosterNotConfigured(`Lớp ${classId} chưa có liên kết bảng tính.`, `Class ${classId} has no spreadsheet link.`));
  }
}
const rows = (...names: string[]): RosterEntry[] => names.map((name, i) => ({ name, row: i + 2 }));
const NAMES = ["Nguyễn Na Uy", "Phạm Minh Hiền", "Lê Bảo An"];
const CTRL = { id: CONTROL, name: "Điều hành thử", memberCount: 4 };

let tb: TestBot | undefined;
let roster: FakeRoster;
let alerts: AlertEvent[];
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const AFTERNOON = new Date(vnDate(2026, 12, 21).getTime() + 17.5 * 3_600_000);

async function start(o: { mode?: "shadow" | "auto"; afternoon?: boolean } = {}): Promise<TestBot> {
  roster = new FakeRoster();
  alerts = [];
  tb = await createTestBot({
    bilingual: true,
    pack: createLinglotPack({ roster }),
    modes: { [FEATURE]: o.mode ?? "auto" },
    ...(o.afternoon ? { start: AFTERNOON } : {}),
    settings: { "group-registry.sheets": [{ classId: "B2.2", sheetId: "sheet-1" }] },
  });
  tb.bot.services.directory.grantRole(BQL, "bql");
  tb.bot.services.events.on("alert.raised", (e) => void alerts.push(e));
  return tb;
}

const dir = () => (tb as TestBot).bot.services.directory;
const db = () => (tb as TestBot).bot.services.db;
const students = (classId: string) => db().prepare("SELECT id, name, active FROM p_linglot_students WHERE class_id = ? ORDER BY name").all(classId) as { id: string; name: string; active: number }[];
const idOf = (name: string): string => students("B2.2").find((s) => s.name === name)?.id as string;
const codeFor = (groupId: string): string => `#G${(db().prepare("SELECT id FROM f_group_registry_pending WHERE group_id = ? AND state = 'open'").get(groupId) as { id: number }).id}`;
const kindOf = (groupId: string): string => (db().prepare("SELECT kind FROM f_group_registry_pending WHERE group_id = ? AND state = 'open'").get(groupId) as { kind: string }).kind;
const stateOf = (key: string): string => (db().prepare("SELECT value FROM f_group_registry_state WHERE key = ?").get(key) as { value: string }).value;
const sentTexts = (t: TestBot): string[] => t.channel.sent.filter((m) => m.threadId === CONTROL).map((m) => m.text ?? "");

async function setup(t: TestBot, groups: { id: string; name: string; memberCount: number }[], names = NAMES): Promise<void> {
  roster.lists["B2.2"] = rows(...names);
  t.channel.groups = [CTRL, ...groups];
  await t.say(CONTROL, BQL, "nhập danh sách B2.2");
  await t.say(CONTROL, BQL, "đồng bộ nhóm");
}
const hien = { id: "g-hien", name: "B2.2. Minh Hiền", memberCount: 3 };

describe("review fixes: renames of a group", () => {
  it("moves to another student when the new name clearly names one, and asks when it names two", async () => {
    const t = await start();
    await setup(t, [hien], [...NAMES, "Vũ Bảo An"]);
    const before = dir().group("g-hien");
    expect(before?.subjectId).toBe(idOf("Phạm Minh Hiền"));
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "B2.2. Na Uy" } });
    await t.run(0);
    expect(dir().group("g-hien")?.subjectId).toBe(idOf("Nguyễn Na Uy"));
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "B2.2. Bảo An" } });
    await t.run(0);
    const after = dir().group("g-hien");
    expect(after?.subjectId).toBeUndefined();
    expect(after?.evidence?.source).toBe("rule");
    expect(after?.evidence?.detail).not.toContain("khớp danh sách");
    expect(kindOf("g-hien")).toBe("student");
  });

  it("keeps the student, and the old evidence untouched, when the new name only adds a note", async () => {
    const t = await start();
    await setup(t, [hien]);
    const before = dir().group("g-hien");
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "B2.2. Minh Hiền (mẹ Lan)" } });
    await t.run(0);
    const after = dir().group("g-hien");
    expect(after?.subjectId).toBe(before?.subjectId);
    expect(after?.evidence).toEqual(before?.evidence);
    expect(after?.confidence).toBe(before?.confidence);
  });

  it("keeps the student when the new name drops the class code but still reads as theirs", async () => {
    const t = await start();
    await setup(t, [hien]);
    const before = dir().group("g-hien")?.subjectId;
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "Minh Hiền" } });
    await t.run(0);
    expect(dir().group("g-hien")).toMatchObject({ name: "Minh Hiền", subjectId: before, kind: "private", classId: "B2.2" });
  });

  it("asks when a confirmed group is renamed into another class, and changes nothing until answered", async () => {
    const t = await start();
    await setup(t, [hien]);
    await t.say(CONTROL, BQL, `${codeFor("g-hien")} đúng`);
    const confirmed = dir().group("g-hien");
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "B2.3. Minh Hiền" } });
    await t.run(0);
    expect(dir().group("g-hien")).toMatchObject({ classId: "B2.2", subjectId: confirmed?.subjectId, confirmed: true });
    expect(kindOf("g-hien")).toBe("moved");
    await t.say(CONTROL, BQL, "nhóm chưa khớp");
    await t.flush();
    expect(sentTexts(t).at(-1)).toContain('nhóm "B2.3. Minh Hiền" đổi tên sang lớp B2.3 — bạn Phạm Minh Hiền chuyển lớp?');
    // "sai": stays in B2.2 and is not asked again for the same name
    await t.say(CONTROL, BQL, `${codeFor("g-hien")} sai`);
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    expect(db().prepare("SELECT COUNT(*) AS n FROM f_group_registry_pending WHERE group_id = 'g-hien' AND state = 'open'").get()).toEqual({ n: 0 });
    expect(dir().group("g-hien")?.classId).toBe("B2.2");
    // a new rename asks again; "đúng" moves the class
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "B2.4. Minh Hiền" } });
    await t.run(0);
    await t.say(CONTROL, BQL, `${codeFor("g-hien")} đúng`);
    expect(dir().group("g-hien")).toMatchObject({ classId: "B2.4", confirmed: true });
  });
});

describe("review fixes: round 2", () => {
  it("closes a moved question when the group's name reads as its class again", async () => {
    const t = await start();
    await setup(t, [hien]);
    await t.say(CONTROL, BQL, `${codeFor("g-hien")} đúng`);
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "B2.3. Minh Hiền" } });
    await t.run(0);
    expect(kindOf("g-hien")).toBe("moved");
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "B2.2. Minh Hiền" } });
    await t.run(0);
    expect(db().prepare("SELECT COUNT(*) AS n FROM f_group_registry_pending WHERE group_id = 'g-hien' AND state = 'open'").get()).toEqual({ n: 0 });
  });

  it("keeps the subject and asks normally when the new class has no such student yet", async () => {
    const t = await start();
    await setup(t, [hien]);
    await t.say(CONTROL, BQL, `${codeFor("g-hien")} đúng`);
    const subject = dir().group("g-hien")?.subjectId;
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "B2.3. Minh Hiền" } });
    await t.run(0);
    await t.say(CONTROL, BQL, `${codeFor("g-hien")} đúng`);
    expect(dir().group("g-hien")).toMatchObject({ classId: "B2.3", subjectId: subject, confirmed: true });
    expect(kindOf("g-hien")).toBe("student");
  });

  it("says the groups are fine again once a held mass removal is settled", async () => {
    const t = await start();
    const g = Array.from({ length: 8 }, (_, i) => ({ id: `g-${i}`, name: `Nhóm ${i}`, memberCount: 3 }));
    t.channel.groups = [CTRL, ...g];
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    t.channel.groups = [CTRL, ...g.slice(0, 4)];
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    t.channel.groups = [CTRL, ...g];
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    expect(alerts.filter((a) => a.key.startsWith("registry-mass-removal")).map((a) => [a.key, a.level])).toEqual([["registry-mass-removal", "warn"], ["registry-mass-removal-over", "info"]]);
    // the real alert store keeps both (a lower level on the same key within an hour would only count as a repeat)
    const stored = db().prepare("SELECT key FROM alerts WHERE key LIKE 'registry-mass-removal%' ORDER BY id").all();
    expect(stored).toEqual([{ key: "registry-mass-removal" }, { key: "registry-mass-removal-over" }]);
    expect(dir().group("g-7")?.active).toBe(true);
  });
});

describe("review fixes: leavers and the bot's own matches", () => {
  it("gives a leaver with a confirmed private group a question of its own, and a different Bảo An is a new student", async () => {
    const t = await start();
    await setup(t, [{ id: "g-bao", name: "B2.2. Bảo An", memberCount: 3 }]);
    const lê = idOf("Lê Bảo An");
    await t.say(CONTROL, BQL, `${codeFor("g-bao")} đúng`);
    roster.lists["B2.2"] = rows("Nguyễn Na Uy", "Phạm Minh Hiền", "Trần Bảo An");
    await t.bot.services.commands.run({ action: "registry.importRoster", args: { classId: "B2.2" }, requester: { kind: "scheduler" }, reason: "test" });
    await t.flush();
    const ask = sentTexts(t).find((x) => x.includes("khác với danh sách em đang có")) as string;
    expect(ask).toContain("+ Thêm: Trần Bảo An");
    expect(ask).toContain("- Bỏ khỏi lớp: Lê Bảo An");
    expect(ask).not.toContain("Đổi tên");
    await t.say(CONTROL, BQL, `${/#A\d+/.exec(sentTexts(t).join("\n"))?.[0] as string} ok`);
    await t.bot.services.asks.idle();
    expect(students("B2.2").find((s) => s.name === "Trần Bảo An")?.id).not.toBe(lê);
    expect(dir().group("g-bao")?.subjectId).toBe(lê);
    expect(kindOf("g-bao")).toBe("leaver");
    await t.say(CONTROL, BQL, "nhóm chưa khớp");
    await t.flush();
    expect(sentTexts(t).at(-1)).toContain('bạn Lê Bảo An rời lớp B2.2 — nhóm "B2.2. Bảo An" giữ hay đóng?');
    await t.say(CONTROL, BQL, `${codeFor("g-bao")} đóng`);
    expect(dir().group("g-bao")).toMatchObject({ kind: "unknown", confirmed: true });
  });

  it("puts the bot's own matches in the one-tap batch after the questions, within the daily limit", async () => {
    const t = await start({ afternoon: true });
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `g-n${i}`, name: `B2.2. Bạn Số${i}x`, memberCount: 3 }));
    await setup(t, [hien, ...many]);
    await t.run(3_600_000);
    await t.flush();
    const batch = sentTexts(t).find((x) => x.startsWith("Linglot cần xác nhận")) as string;
    expect(batch).toContain("Linglot cần xác nhận 10 nhóm");
    // twelve questions fill the day; the bot's own match waits for tomorrow
    expect(batch).not.toContain("đã tự xếp");
    expect(kindOf("g-hien")).toBe("auto");
  });

  it("takes a rejected automatic match back", async () => {
    const t = await start();
    await setup(t, [hien]);
    const code = codeFor("g-hien");
    await t.say(CONTROL, BQL, `${code} sai`);
    expect(dir().group("g-hien")?.subjectId).toBeUndefined();
    expect(kindOf("g-hien")).toBe("student");
  });

  it("answers 'không phải nhóm riêng' and accepts 'la:' without accents", async () => {
    const t = await start();
    await setup(t, [{ id: "g-an", name: "B2.2. Mi An", memberCount: 3 }, { id: "g-x", name: "B2.2. Zy Zy", memberCount: 3 }]);
    await t.say(CONTROL, BQL, `${codeFor("g-x")} không phải nhóm riêng`);
    expect(dir().group("g-x")).toMatchObject({ kind: "unknown", confirmed: true });
    await t.say(CONTROL, BQL, `${codeFor("g-an")} la: Bảo An`);
    expect(dir().group("g-an")).toMatchObject({ subjectId: idOf("Lê Bảo An"), confirmed: true });
  });
});

describe("review fixes: shadow, batches and guards", () => {
  it("in shadow the batch is only a draft: nothing is marked asked and answers change nothing", async () => {
    const t = await start({ mode: "shadow", afternoon: true });
    await setup(t, [{ id: "g-an", name: "B2.2. Mi An", memberCount: 3 }]);
    await t.run(3_600_000);
    await t.flush();
    expect((JSON.parse(stateOf("batch")) as { done: boolean }).done).toBe(false);
    expect(db().prepare("SELECT COUNT(*) AS n FROM f_group_registry_pending WHERE last_asked_on IS NOT NULL").get()).toEqual({ n: 0 });
    await t.say(CONTROL, BQL, `${codeFor("g-an")} là Bảo An`);
    expect(dir().group("g-an")?.confirmed).toBe(false);
  });

  it("writes the chosen ids before sending, so a resend after a crash is exactly the same batch", async () => {
    const t = await start({ afternoon: true });
    await setup(t, [{ id: "g-an", name: "B2.2. Mi An", memberCount: 3 }]);
    db().prepare("INSERT INTO f_group_registry_state (key, value) VALUES ('batch', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ day: "2026-12-21", ids: [1], done: false }));
    await t.run(3_600_000);
    await t.flush();
    const batch = sentTexts(t).find((x) => x.startsWith("Linglot cần xác nhận")) as string;
    expect(batch).toContain("Linglot cần xác nhận 1 nhóm");
    expect(JSON.parse(stateOf("batch"))).toEqual({ day: "2026-12-21", ids: [1], done: true });
  });

  it("does not send the roster approval again every day", async () => {
    const t = await start();
    await setup(t, [hien]);
    roster.lists["B2.2"] = rows("Nguyễn Na Uy", "Phạm Minh Hiền", "Trần Gia Bảo");
    await t.bot.services.commands.run({ action: "registry.importRoster", args: { classId: "B2.2" }, requester: { kind: "scheduler" }, reason: "test" });
    expect(t.bot.services.asks.openAsks()).toHaveLength(1);
    await t.run(7 * 3_600_000);
    expect(t.bot.services.asks.openAsks()).toHaveLength(1);
  }, 60_000); // days of simulated time: slow when the whole suite runs at once

  it("holds a mass deactivation until the next sync names the same groups", async () => {
    const t = await start();
    const g = Array.from({ length: 8 }, (_, i) => ({ id: `g-${i}`, name: `Nhóm ${i}`, memberCount: 3 }));
    t.channel.groups = [CTRL, ...g];
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    t.channel.groups = [CTRL, ...g.slice(0, 4)];
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    expect(dir().group("g-7")?.active).toBe(true);
    expect(alerts.some((a) => a.key === "registry-mass-removal" && a.level === "warn")).toBe(true);
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    expect(dir().group("g-7")?.active).toBe(false);
    expect(dir().group("g-3")?.active).toBe(true);
  });

  it("reads 'nhập danh sách IE9' with the class pattern shared with the rest of the pack", async () => {
    const t = await start();
    roster.lists["IE9"] = rows("Trần Mai Anh");
    await t.say(CONTROL, BQL, "nhập danh sách ie9");
    expect((db().prepare("SELECT class_id FROM p_linglot_students").get() as { class_id: string }).class_id).toBe("IE9");
  });
});

describe("review fixes: declarations and settings", () => {
  it("declares the one secret and the two hosts the roster needs", () => {
    expect(groupRegistry.secrets).toEqual(["GOOGLE_SA_JSON"]);
    expect(groupRegistry.hosts).toEqual(["oauth2.googleapis.com", "sheets.googleapis.com"]);
  });

  it("takes the class sheets as a list and refuses a class twice", () => {
    expect(REGISTRY_DEFAULTS.sheets).toEqual([]);
    expect(registrySettingsSchema.safeParse({ ...REGISTRY_DEFAULTS, sheets: [{ classId: "B2.2", sheetId: "a" }] }).success).toBe(true);
    expect(registrySettingsSchema.safeParse({ ...REGISTRY_DEFAULTS, sheets: [{ classId: "B2.2", sheetId: "a" }, { classId: "B2.2", sheetId: "b" }] }).success).toBe(false);
    expect(registrySettingsSchema.safeParse({ ...REGISTRY_DEFAULTS, sheets: [{ classId: "b2.2", sheetId: "a" }] }).success).toBe(false);
  });
});

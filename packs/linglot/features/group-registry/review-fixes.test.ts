import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type AlertEvent } from "@linglot/core";
import { calls, createTestBot, isTurn, messageOf, type TestBot } from "@linglot/testkit/test-bot";
import { createLinglotPack, Families, RosterNotConfigured, type RosterEntry, type RosterSource } from "../../src/index.js";
import { groupRegistry } from "./index.js";
import { REGISTRY_DEFAULTS, registrySettingsSchema } from "./settings.js";

const CONTROL = "control";
const BQL = "bql-lan";
const FEATURE = "group-registry";

/** Says `text` as a person types it; the scripted AI picks `action` for it, as the real one would. */
async function tell(t: TestBot, text: string, action: string, args: Record<string, unknown> = {}, who = BQL, thread = CONTROL): Promise<void> {
  t.ai.reply((i) => isTurn(i) && messageOf(i) === text, calls(action, args));
  await t.say(thread, who, text);
}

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
    enabled: [FEATURE, "control-room"],
    modes: { [FEATURE]: o.mode ?? "auto" },
    ...(o.afternoon ? { start: AFTERNOON } : {}),
    settings: { "group-registry.sheets": [{ classId: "B2.2", sheetId: "sheet-1" }] },
  });
  tb.bot.services.directory.grantRole(BQL, "bql");
  tb.bot.services.events.on("alert.raised", (e) => void alerts.push(e));
  return tb;
}
/** A person says it is that child's group, as the management does. */
const confirm = (id: string): void => dir().confirmGroup(id, BQL);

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
  t.channel.groups = [CTRL, ...groups].map((g) => ({ ...g, memberIds: [BQL, `u-${g.id}`] }));
  await tell(t, "nhập danh sách B2.2", "registry.importRoster", { classId: "B2.2" });
  await tell(t, "đồng bộ nhóm", "registry.sync");
}
const hien = { id: "g-hien", name: "B2.2. Minh Hiền", memberCount: 3 };

describe("review fixes: renames of a group", () => {
  it("does not move over to another child when it is renamed: nothing goes there about either, and it is asked", async () => {
    const t = await start();
    await setup(t, [hien]);
    const post = (): string | undefined => t.bot.services.outbox.enqueue({ threadId: "g-hien", threadKind: "group", text: "x" }, { priority: 1, idempotencyKey: `t${Math.random()}`, feature: "control-room", correlationId: "t" }).refused;
    expect(dir().group("g-hien")).toMatchObject({ subjectId: idOf("Phạm Minh Hiền"), confirmed: true });
    expect(post()).toBeUndefined();
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "B2.2. Na Uy" } });
    await t.run(0);
    expect(post()).toBe("not-confirmed");
    const families = new Families({ db: db(), clock: t.clock, directory: dir() });
    for (const n of ["Nguyễn Na Uy", "Phạm Minh Hiền"]) expect(families.familyOf(idOf(n))).toBeUndefined();
    expect(kindOf("g-hien")).toBe("moved");
    // The next readings do not settle it either; a person's word does.
    for (const g of t.channel.groups) if (g.id === "g-hien") g.name = "B2.2. Na Uy";
    await tell(t, "đồng bộ nhóm", "registry.sync");
    expect(dir().group("g-hien")?.confirmed).toBe(false);
    await t.say(CONTROL, BQL, `${codeFor("g-hien")} đúng`);
    expect(families.familyOf(idOf("Nguyễn Na Uy"))).toEqual({ threadId: "g-hien", classId: "B2.2" });
  });

  it("settles again by itself when the old name comes back", async () => {
    const t = await start();
    await setup(t, [hien]);
    for (const name of ["B2.2. Na Uy", "b2.2.  minh hiền"]) {
      t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name } });
      await t.run(0);
    }
    expect(dir().group("g-hien")).toMatchObject({ subjectId: idOf("Phạm Minh Hiền"), confirmed: true });
    expect(db().prepare("SELECT COUNT(*) AS n FROM f_group_registry_pending WHERE state = 'open'").get()).toEqual({ n: 0 });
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
    confirm("g-hien");
    const confirmed = dir().group("g-hien");
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "B2.3. Minh Hiền" } });
    await t.run(0);
    expect(dir().group("g-hien")).toMatchObject({ classId: "B2.2", subjectId: confirmed?.subjectId, confirmed: true });
    expect(kindOf("g-hien")).toBe("moved");
    await tell(t, "nhóm chưa khớp", "registry.listUnmatched");
    await t.flush();
    expect(sentTexts(t).at(-1)).toContain('nhóm "B2.3. Minh Hiền" vừa đổi tên, trước là nhóm riêng của Phạm Minh Hiền lớp B2.2');
    // "sai": stays in B2.2 and is not asked again for the same name
    await t.say(CONTROL, BQL, `${codeFor("g-hien")} sai`);
    await tell(t, "đồng bộ nhóm", "registry.sync");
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
    confirm("g-hien");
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
    confirm("g-hien");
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
    await tell(t, "đồng bộ nhóm", "registry.sync");
    t.channel.groups = [CTRL, ...g.slice(0, 4)];
    await tell(t, "đồng bộ nhóm", "registry.sync");
    t.channel.groups = [CTRL, ...g];
    await tell(t, "đồng bộ nhóm", "registry.sync");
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
    confirm("g-bao");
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
    await tell(t, "nhóm chưa khớp", "registry.listUnmatched");
    await t.flush();
    expect(sentTexts(t).at(-1)).toContain('bạn Lê Bảo An rời lớp B2.2, nhóm "B2.2. Bảo An" giữ hay đóng?');
    await t.say(CONTROL, BQL, `${codeFor("g-bao")} đóng`);
    expect(dir().group("g-bao")).toMatchObject({ kind: "unknown", confirmed: true });
  });

  it("asks about at most ten in the one message, and says how many wait; a group it recognised is not among them", async () => {
    const t = await start({ afternoon: true });
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `g-n${i}`, name: `B2.2. Bạn Số${i}x`, memberCount: 3 }));
    await setup(t, [hien, ...many]);
    await t.run(3_600_000);
    await t.flush();
    const batch = sentTexts(t).find((x) => x.startsWith("Có 10 chỗ")) as string;
    expect(batch.match(/là của bạn nào lớp B2\.2/gu)).toHaveLength(10);
    expect(batch).toContain("Còn 2 chỗ nữa");
    expect(batch).not.toContain("B2.2. Minh Hiền");
    expect(dir().group("g-hien")?.confirmed).toBe(true);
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
    const batch = sentTexts(t).find((x) => x.startsWith("Có 1 chỗ")) as string;
    expect(batch).toContain("Nhóm “B2.2. Mi An”");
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
    await tell(t, "đồng bộ nhóm", "registry.sync");
    t.channel.groups = [CTRL, ...g.slice(0, 4)];
    await tell(t, "đồng bộ nhóm", "registry.sync");
    expect(dir().group("g-7")?.active).toBe(true);
    expect(alerts.some((a) => a.key === "registry-mass-removal" && a.level === "warn")).toBe(true);
    await tell(t, "đồng bộ nhóm", "registry.sync");
    expect(dir().group("g-7")?.active).toBe(false);
    expect(dir().group("g-3")?.active).toBe(true);
  });

  it("reads 'nhập danh sách IE9' with the class pattern shared with the rest of the pack", async () => {
    const t = await start();
    roster.lists["IE9"] = rows("Trần Mai Anh");
    await tell(t, "nhập danh sách ie9", "registry.importRoster", { classId: "ie9" });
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

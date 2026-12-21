import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type AlertEvent, type MachineConfig } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { createLinglotPack, type RosterEntry, type RosterSource, RosterNotConfigured } from "../../src/index.js";
import { packMigrations } from "../../src/migrations.js";
import { registryMigrations } from "./migrations.js";
import { REGISTRY_DEFAULTS } from "./settings.js";

const CONTROL = "control";
const BQL = "bql-lan";
const FEATURE = "group-registry";

/** A roster the tests edit: one list per class. */
class FakeRoster implements RosterSource {
  lists: Record<string, RosterEntry[]> = {};
  read(classId: string): Promise<RosterEntry[]> {
    const l = this.lists[classId];
    return l ? Promise.resolve(l) : Promise.reject(new RosterNotConfigured(`Lớp ${classId} chưa có liên kết bảng tính.`, `Class ${classId} has no spreadsheet link.`));
  }
}
const rows = (...names: string[]): RosterEntry[] => names.map((name, i) => ({ name, row: i + 2 }));

let tb: TestBot | undefined;
let roster: FakeRoster;
let alerts: AlertEvent[];
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

/** Late afternoon of Monday 21 December 2026 (Vietnam), so the 18:00 jobs are close. */
const AFTERNOON = new Date(vnDate(2026, 12, 21).getTime() + 17.5 * 3_600_000);

const HEARTBEAT_MS = 3_600_000;

async function start(o: { mode?: "shadow" | "confirm" | "auto"; machine?: Partial<MachineConfig>; sheets?: boolean; afternoon?: boolean } = {}): Promise<TestBot> {
  roster = new FakeRoster();
  alerts = [];
  tb = await createTestBot({
    bilingual: true,
    pack: createLinglotPack({ roster }),
    ...(o.afternoon ? { start: AFTERNOON } : {}),
    modes: { [FEATURE]: o.mode ?? "auto" },
    ...(o.machine ? { machine: o.machine } : {}),
    ...(o.sheets === false ? {} : { settings: { "group-registry.sheets": [{ classId: "B2.2", sheetId: "sheet-1" }] } }),
    // The default heartbeat file every 30 s makes simulated hours slow; hourly is enough here.
    heartbeatMs: HEARTBEAT_MS,
  });
  tb.bot.services.directory.grantRole(BQL, "bql");
  tb.bot.services.events.on("alert.raised", (e) => void alerts.push(e));
  return tb;
}

const dir = () => (tb as TestBot).bot.services.directory;
const db = () => (tb as TestBot).bot.services.db;
const students = (classId: string) => db().prepare("SELECT id, name, active FROM p_linglot_students WHERE class_id = ? ORDER BY name").all(classId) as { id: string; name: string; active: number }[];
const codeFor = (groupId: string): string => `#G${(db().prepare("SELECT id FROM f_group_registry_pending WHERE group_id = ? AND state = 'open'").get(groupId) as { id: number }).id}`;
const stateOf = (key: string): string => (db().prepare("SELECT value FROM f_group_registry_state WHERE key = ?").get(key) as { value: string }).value;
const sentTexts = (t: TestBot, thread = CONTROL): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");

const GROUPS = [
  { id: "g-main", name: "B2.2 NHÓM CHÍNH", memberCount: 30 },
  { id: "g-hien", name: "B2.2. Minh Hiền", memberCount: 3 },
  { id: "g-an", name: "B2.2. Mi An", memberCount: 3 },
  { id: "g-1-1", name: "IELTS- NGỌC ÁNH 1-1", memberCount: 2 },
  { id: "g-misc", name: "Nhóm bạn bè", memberCount: 5 },
  { id: CONTROL, name: "Điều hành thử", memberCount: 4 },
];

/** Loads the class list and then lists the groups, as the control-room commands do. */
async function seed(t: TestBot): Promise<void> {
  roster.lists["B2.2"] = rows("Nguyễn Na Uy", "Phạm Minh Hiền", "Lê Bảo An");
  t.channel.groups = GROUPS.map((g) => ({ ...g }));
  await t.say(CONTROL, BQL, "nhập danh sách B2.2");
  await t.say(CONTROL, BQL, "đồng bộ nhóm");
}

describe("group-registry: sync", () => {
  it("imports the first roster directly, then classifies groups from the name rules and the roster", async () => {
    const t = await start();
    await seed(t);
    expect(students("B2.2").map((s) => s.name)).toEqual(["Lê Bảo An", "Nguyễn Na Uy", "Phạm Minh Hiền"]);
    const hien = dir().group("g-hien");
    const id = students("B2.2").find((s) => s.name === "Phạm Minh Hiền")?.id;
    expect(hien).toMatchObject({ kind: "private", classId: "B2.2", subjectId: id, confirmed: false });
    expect(hien?.evidence?.source).toBe("sheet");
    expect(dir().group("g-main")).toMatchObject({ kind: "main", classId: "B2.2" });
    expect(dir().group("g-1-1")?.kind).toBe("one_to_one");
    expect(dir().group("g-misc")?.kind).toBe("unknown");
    // the pinned control group is the control group, by id, with a person's evidence
    expect(dir().group(CONTROL)).toMatchObject({ kind: "control", confirmed: true });
  });

  it("leaves a group the roster cannot settle as a question, without a student", async () => {
    const t = await start();
    await seed(t);
    const an = dir().group("g-an");
    expect(an).toMatchObject({ kind: "private", classId: "B2.2" });
    expect(an?.subjectId).toBeUndefined();
    const open = db().prepare("SELECT group_id, kind FROM f_group_registry_pending WHERE state = 'open' ORDER BY id").all();
    // the student the bot matched by itself (g-hien) waits for a tap too
    expect(open).toEqual([{ group_id: "g-main", kind: "main" }, { group_id: "g-hien", kind: "auto" }, { group_id: "g-an", kind: "student" }]);
  });

  it("syncs on its own soon after start and not again before syncEveryHours", async () => {
    const t = await start();
    t.channel.groups = GROUPS.map((g) => ({ ...g }));
    await t.run(10 * 60_000);
    expect(dir().group("g-main")?.kind).toBe("main");
    const first = db().prepare("SELECT value FROM f_group_registry_state WHERE key = 'last_sync'").get() as { value: string };
    t.channel.groups = [...t.channel.groups, { id: "g-new", name: "B2.3 NHÓM CHÍNH", memberCount: 9 }];
    await t.run(30 * 60_000);
    expect(dir().group("g-new")).toBeNull();
    await t.run(6 * 3_600_000);
    expect(dir().group("g-new")?.kind).toBe("main");
    expect((db().prepare("SELECT value FROM f_group_registry_state WHERE key = 'last_sync'").get() as { value: string }).value).not.toBe(first.value);
  }, 60_000); // days of simulated time: slow when the whole suite runs at once

  it("syncs right after Zalo signs in, without waiting for the next 10-minute look", async () => {
    const t = await start();
    t.channel.disconnect();
    t.channel.groups = GROUPS.map((g) => ({ ...g }));
    await t.run(15 * 60_000);
    expect(dir().group("g-main")).toBeNull();
    t.channel.reconnect();
    await t.run(1_000);
    expect(dir().group("g-main")?.kind).toBe("main");
  });

  it("does nothing while the channel is disconnected, and treats an empty list as a glitch", async () => {
    const t = await start();
    t.channel.groups = GROUPS.map((g) => ({ ...g }));
    t.channel.disconnect();
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    expect(dir().group("g-main")).toBeNull();
    t.channel.reconnect();
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    expect(dir().group("g-main")).not.toBeNull();
    t.channel.groups = [];
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    expect(dir().group("g-main")?.active).toBe(true);
  });

  it("deactivates a group the account is no longer in", async () => {
    const t = await start();
    await seed(t);
    t.channel.groups = GROUPS.filter((g) => g.id !== "g-hien").map((g) => ({ ...g }));
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    expect(dir().group("g-hien")?.active).toBe(false);
    expect(dir().group("g-main")?.active).toBe(true);
  });
});

describe("group-registry: renames and removals", () => {
  it("re-reads a renamed group and keeps its student", async () => {
    const t = await start();
    await seed(t);
    const before = dir().group("g-hien")?.subjectId;
    expect(before).toBeDefined();
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "B2.2. Minh Hiền (mẹ Lan)" } });
    await t.run(0);
    const after = dir().group("g-hien");
    expect(after?.name).toBe("B2.2. Minh Hiền (mẹ Lan)");
    expect(after).toMatchObject({ kind: "private", classId: "B2.2", subjectId: before });
  });

  it("moves a group to another class when its name says so, and drops the old student", async () => {
    const t = await start();
    await seed(t);
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "B2.3. Minh Hiền" } });
    await t.run(0);
    const g = dir().group("g-hien");
    expect(g).toMatchObject({ kind: "private", classId: "B2.3" });
    expect(g?.subjectId).toBeUndefined();
  });

  it("marks a group inactive when the bot is removed from it, and closes its question", async () => {
    const t = await start();
    await seed(t);
    t.channel.deliver({ kind: "group", threadId: "g-an", threadKind: "group", groupEvent: { type: "self_removed" } });
    await t.run(0);
    expect(dir().group("g-an")?.active).toBe(false);
    expect(db().prepare("SELECT COUNT(*) AS n FROM f_group_registry_pending WHERE state = 'open' AND group_id = 'g-an'").get()).toEqual({ n: 0 });
  });

  it("does not change a mapping a person confirmed, at the next sync or a rename", async () => {
    const t = await start();
    await seed(t);
    const other = students("B2.2").find((s) => s.name === "Nguyễn Na Uy")?.id as string;
    dir().classifyGroup("g-hien", { kind: "private", classId: "B2.2", subjectId: other, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    t.channel.deliver({ kind: "group", threadId: "g-hien", threadKind: "group", groupEvent: { type: "renamed", name: "B2.2. Minh Hiền ạ" } });
    await t.run(0);
    expect(dir().group("g-hien")).toMatchObject({ subjectId: other, confirmed: true });
  });
});

describe("group-registry: the daily confirmation and the answers", () => {
  it("sends one message at 18:00 to the control room and accepts '#G… là <tên>'", async () => {
    const t = await start({ afternoon: true });
    await seed(t);
    await t.run(3_600_000);
    await t.flush();
    const batch = sentTexts(t).filter((x) => x.includes("Linglot cần xác nhận"));
    expect(batch).toHaveLength(1);
    const an = codeFor("g-an");
    const hien = codeFor("g-hien");
    expect(batch[0]).toMatch(new RegExp(`${an} nhóm "B2\\.2\\. Mi An" chưa khớp bạn nào trong lớp B2\\.2`));
    // the bot's own match comes after the questions, as a one-tap item
    expect(batch[0]).toContain(`${hien} nhóm "B2.2. Minh Hiền" Linglot đã tự xếp cho Phạm Minh Hiền (B2.2). Đúng không?`);
    expect((batch[0] as string).indexOf(an)).toBeLessThan((batch[0] as string).indexOf(hien));
    expect(JSON.parse(stateOf("batch"))).toEqual({ day: "2026-12-21", ids: [Number(codeFor("g-main").slice(2)), Number(an.slice(2)), Number(hien.slice(2))], done: true });
    // no second message the same day
    await t.run(3_600_000);
    await t.flush();
    expect(sentTexts(t).filter((x) => x.includes("Linglot cần xác nhận"))).toHaveLength(1);

    await t.say(CONTROL, BQL, `${an} là: Bảo An`);
    await t.flush();
    const bao = students("B2.2").find((s) => s.name === "Lê Bảo An")?.id;
    expect(dir().group("g-an")).toMatchObject({ subjectId: bao, confirmed: true });
    expect(dir().group("g-an")?.evidence?.source).toBe("person");
    expect(sentTexts(t).at(-1)).toContain(`Đã ghi nhận ${an}`);
    // "đúng" on the bot's own match makes it a confirmed one
    await t.say(CONTROL, BQL, `${hien} đúng`);
    expect(dir().group("g-hien")).toMatchObject({ confirmed: true });
  });

  it("lists up to maxConfirmPerDay items in the one message", async () => {
    const t = await start({ afternoon: true });
    roster.lists["B2.2"] = rows("Nguyễn Na Uy");
    t.channel.groups = [{ id: CONTROL, name: "Điều hành thử", memberCount: 2 }, ...Array.from({ length: 13 }, (_, i) => ({ id: `g-${i}`, name: `B2.2. Bạn Số${i}x`, memberCount: 3 }))];
    await t.say(CONTROL, BQL, "nhập danh sách B2.2");
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    await t.run(3_600_000);
    await t.flush();
    const batch = sentTexts(t).find((x) => x.includes("Linglot cần xác nhận")) as string;
    expect(batch).toContain("Linglot cần xác nhận 10 nhóm");
    expect(batch.match(/#G\d+ nhóm/g)).toHaveLength(10);
  });

  it("confirms a proposed student with 'đúng' and remembers a 'sai'", async () => {
    const t = await start();
    roster.lists["B2.2"] = rows("Nguyễn Na Uy", "Phạm Minh Hiền", "Phạm Minh Hiếu");
    t.channel.groups = [{ id: CONTROL, name: "Điều hành thử", memberCount: 2 }, { id: "g-h", name: "B2.2. Hiền", memberCount: 3 }];
    await t.say(CONTROL, BQL, "nhập danh sách B2.2");
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    const open = db().prepare("SELECT id, proposed_student_id AS s FROM f_group_registry_pending WHERE state = 'open'").get() as { id: number; s: string };
    expect(open.s).toBeTruthy();
    await t.say(CONTROL, BQL, `#G${open.id} sai`);
    expect(db().prepare("SELECT proposed_student_id AS s, rejected_json AS r FROM f_group_registry_pending WHERE id = ?").get(open.id)).toEqual({ s: null, r: JSON.stringify([open.s]) });
    // the next sync does not propose the rejected student again
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    expect((db().prepare("SELECT proposed_student_id AS s FROM f_group_registry_pending WHERE id = ?").get(open.id) as { s: string | null }).s).not.toBe(open.s);
    await t.say(CONTROL, BQL, `#G${open.id} là Minh Hiếu`);
    const hieu = students("B2.2").find((s) => s.name === "Phạm Minh Hiếu")?.id;
    expect(dir().group("g-h")).toMatchObject({ subjectId: hieu, confirmed: true });
  });

  it("takes the same answers in English: 'wrong', 'is <name>', 'not a private group', and replies in both languages", async () => {
    const t = await start();
    roster.lists["B2.2"] = rows("Nguyễn Na Uy", "Phạm Minh Hiền", "Phạm Minh Hiếu");
    t.channel.groups = [{ id: CONTROL, name: "Điều hành thử", memberCount: 2 }, { id: "g-h", name: "B2.2. Hiền", memberCount: 3 }, { id: "g-x", name: "B2.2. Na", memberCount: 3 }];
    await t.say(CONTROL, BQL, "nhập danh sách B2.2");
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    const pending = (id: string) => db().prepare("SELECT id, proposed_student_id AS s FROM f_group_registry_pending WHERE state = 'open' AND group_id = ?").get(id) as { id: number; s: string };
    const h = pending("g-h");
    await t.say(CONTROL, BQL, `#G${h.id} wrong`);
    expect((db().prepare("SELECT proposed_student_id AS s FROM f_group_registry_pending WHERE id = ?").get(h.id) as { s: string | null }).s).toBeNull();
    await t.say(CONTROL, BQL, `#G${h.id} is Minh Hiếu`);
    const hieu = students("B2.2").find((s) => s.name === "Phạm Minh Hiếu")?.id;
    expect(dir().group("g-h")).toMatchObject({ subjectId: hieu, confirmed: true });
    const x = pending("g-x");
    await t.say(CONTROL, BQL, `#G${x.id} not a private group`);
    expect(dir().group("g-x")).toMatchObject({ kind: "unknown", confirmed: true });
    await t.flush();
    const reply = sentTexts(t).find((m) => m.includes(`Đã ghi nhận #G${h.id}: nhóm`)) ?? "";
    expect(reply).toContain(`\n\nNoted #G${h.id}: the group "B2.2. Hiền" belongs to Phạm Minh Hiếu (B2.2).`);
  });

  it("ignores answers from people without a role, and from outside the control room", async () => {
    const t = await start();
    await seed(t);
    await t.say(CONTROL, "someone-else", "#G1 là Bảo An");
    expect(dir().group("g-an")?.confirmed).toBe(false);
    await t.say("g-main", BQL, "#G1 là Bảo An");
    expect(dir().group("g-an")?.confirmed).toBe(false);
  });

  it("holds the batch and warns the admin when no control room is pinned, and sends nowhere else", async () => {
    const t = await start({ afternoon: true, machine: { controlGroupId: undefined } });
    roster.lists["B2.2"] = rows("Nguyễn Na Uy");
    t.channel.groups = [{ id: "g-an", name: "B2.2. Mi An", memberCount: 3 }, { id: "g-cu", name: "XÂY ZALO LÀM VIỆC", memberCount: 3 }];
    // no control room, so a command cannot be typed there: sync by the job, import through the admin page's bus
    await t.bot.services.commands.run({ action: "registry.importRoster", args: { classId: "B2.2" }, requester: { kind: "admin-page" }, reason: "test" });
    await t.run(10 * 60_000);
    await t.run(3_600_000);
    await t.flush();
    expect(t.channel.sent).toEqual([]);
    const warn = alerts.find((a) => a.key === "registry-no-control-room");
    expect(warn?.level).toBe("warn");
    expect(warn?.detailVi).toContain("XÂY ZALO LÀM VIỆC");
    expect(db().prepare("SELECT COUNT(*) AS n FROM f_group_registry_pending WHERE state = 'open'").get()).toEqual({ n: 1 });
  });

  it("drafts the daily message in shadow mode and sends nothing", async () => {
    const t = await start({ afternoon: true, mode: "shadow" });
    await seed(t);
    await t.run(3_600_000);
    await t.flush();
    expect(sentTexts(t).some((x) => x.includes("Linglot cần xác nhận"))).toBe(false);
    const drafts = t.bot.services.drafts.list({ feature: FEATURE });
    expect(drafts.some((d) => d.message.text?.includes("Linglot cần xác nhận"))).toBe(true);
  });
});

describe("group-registry: roster import", () => {
  it("proposes what the daily import finds for approval, keeps a renamed student's id and applies the diff once approved", async () => {
    const t = await start();
    await seed(t);
    const idBefore = students("B2.2").find((s) => s.name === "Phạm Minh Hiền")?.id;
    roster.lists["B2.2"] = rows("Nguyễn Na Uy", "phạm minh Hiền", "Trần Gia Bảo");
    await t.bot.services.commands.run({ action: "registry.importRoster", args: { classId: "B2.2" }, requester: { kind: "scheduler" }, reason: "test" });
    await t.flush();
    expect(students("B2.2").map((s) => s.name)).toContain("Phạm Minh Hiền");
    const ask = sentTexts(t).find((x) => x.includes("khác với danh sách em đang có")) as string;
    expect(ask).toContain("+ Thêm: Trần Gia Bảo (dòng 4)");
    expect(ask).toContain("~ Đổi tên: Phạm Minh Hiền → phạm minh Hiền");
    expect(ask).toContain("- Bỏ khỏi lớp: Lê Bảo An");
    const code = /#A\d+/.exec(t.channel.sent.map((m) => m.text ?? "").join("\n"))?.[0] as string;
    expect(code).toBeDefined();
    await t.say(CONTROL, BQL, `${code} ok`);
    await t.bot.services.asks.idle();
    const after = students("B2.2");
    expect(after.find((s) => s.name === "phạm minh Hiền")?.id).toBe(idBefore);
    expect(after.find((s) => s.name === "Trần Gia Bảo")?.active).toBe(1);
    expect(after.find((s) => s.name === "Lê Bảo An")?.active).toBe(0);
  });

  it("takes in what the management asks for at once, and says who came and who left", async () => {
    const t = await start();
    await seed(t);
    roster.lists["B2.2"] = rows("Nguyễn Na Uy", "Phạm Minh Hiền", "Trần Gia Bảo");
    await t.say(CONTROL, BQL, "nhập danh sách B2.2");
    await t.flush();
    expect(sentTexts(t).at(-1)).toMatch(/Đã cập nhật danh sách lớp B2\.2[\s\S]*Thêm: Trần Gia Bảo[\s\S]*Bỏ khỏi lớp: Lê Bảo An/u);
    expect(t.bot.services.asks.openAsks()).toEqual([]);
    expect(students("B2.2").find((s) => s.name === "Trần Gia Bảo")?.active).toBe(1);
  });

  it("does not ask when the sheet has not changed, and ignores a moved row", async () => {
    const t = await start();
    await seed(t);
    roster.lists["B2.2"] = [{ name: "Nguyễn Na Uy", row: 9 }, ...rows("Phạm Minh Hiền", "Lê Bảo An").map((r) => ({ ...r, row: r.row + 10 }))];
    await t.say(CONTROL, BQL, "nhập danh sách B2.2");
    await t.flush();
    expect(sentTexts(t).at(-1)).toContain("không có gì thay đổi");
  });

  it("only describes a later change in shadow mode: the first import applies, the second does not", async () => {
    const t = await start({ mode: "shadow" });
    roster.lists["B2.2"] = rows("Nguyễn Na Uy");
    await t.say(CONTROL, BQL, "nhập danh sách B2.2");
    expect(students("B2.2")).toHaveLength(1);
    roster.lists["B2.2"] = rows("Nguyễn Na Uy", "Trần Gia Bảo");
    await t.bot.services.commands.run({ action: "registry.importRoster", args: { classId: "B2.2" }, requester: { kind: "admin-page" }, reason: "test" });
    expect(students("B2.2")).toHaveLength(1);
  });

  it("flags names that appear twice in a sheet", async () => {
    const t = await start();
    roster.lists["B2.2"] = rows("Lê Minh Trí", "Phạm Bảo An", "lê minh trí");
    await t.say(CONTROL, BQL, "nhập danh sách B2.2");
    expect(students("B2.2")).toHaveLength(3);
    expect(alerts.some((a) => a.key.startsWith("registry-duplicate:B2.2:"))).toBe(true);
  });

  it("asks for the class's spreadsheet and does nothing without a Google key or sheets", async () => {
    tb = await createTestBot({ bilingual: true, pack: createLinglotPack(), modes: { [FEATURE]: "auto" }, heartbeatMs: HEARTBEAT_MS });
    tb.bot.services.directory.grantRole(BQL, "bql");
    await tb.say(CONTROL, BQL, "nhập danh sách B2.2");
    await tb.flush();
    expect(sentTexts(tb).at(-1)).toMatch(/Lớp B2\.2 chưa có bảng tính.*link bảng tính/u);
    expect(db().prepare("SELECT COUNT(*) AS n FROM p_linglot_students").get()).toEqual({ n: 0 });
    // the daily job with no sheets configured also does nothing and says why
    await tb.run(7 * 3_600_000);
    expect((db().prepare("SELECT value FROM f_group_registry_state WHERE key = 'roster_status'").get() as { value: string }).value).toMatch(/^chưa cấu hình/);
  });

  it("reads each configured class every day at 06:00", async () => {
    const t = await start();
    roster.lists["B2.2"] = rows("Nguyễn Na Uy", "Phạm Minh Hiền");
    await t.run(7 * 3_600_000);
    expect(students("B2.2")).toHaveLength(2);
  });
});

describe("group-registry: reading members without a burst of calls to Zalo", () => {
  it("reads the members of a few private groups per look, never all of them at once after an install", async () => {
    const t = await start();
    const NAMES = ["Minh Hiền", "Mi An", "Bảo Châu", "Gia Huy", "Khánh Linh", "Đức Anh", "Thu Trang", "Quốc Bảo"];
    roster.lists["B2.2"] = rows(...NAMES.map((n) => `Phạm ${n}`));
    t.channel.groups = [...NAMES.map((n, i) => ({ id: `g-p${i}`, name: `B2.2. ${n}`, memberCount: 3 })), { id: CONTROL, name: "Điều hành thử", memberCount: 4 }];
    const reads: string[] = [];
    const real = t.channel.groupMembers.bind(t.channel);
    t.channel.groupMembers = (id: string) => (reads.push(id), real(id));
    await t.say(CONTROL, BQL, "nhập danh sách B2.2");
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    expect(reads).toHaveLength(2);
    await t.run(10 * 60_000);
    expect(reads).toHaveLength(4);
    await t.run(30 * 60_000);
    expect(new Set(reads).size).toBe(8);
    expect(reads).toHaveLength(8); // each group once
  });
});

describe("group-registry: roles in private groups", () => {
  const setup = async (familyText: boolean): Promise<TestBot> => {
    const t = await start();
    if (familyText) t.bot.services.settings.setOverride("archive", "familyText", true, "test", "test", "B2.2");
    await seed(t);
    return t;
  };

  it("uses the display name only when no text is stored (no consent)", async () => {
    const t = await setup(false);
    t.channel.members.set("g-hien", [
      { id: "u-student", displayName: "Minh Hiền", isSelf: false },
      { id: "u-parent", displayName: "Lan", isSelf: false },
    ]);
    t.channel.deliver({ threadId: "g-hien", senderId: "u-parent", text: "Cô ơi hôm nay cháu ốm, xin nghỉ ạ" });
    await t.run(0);
    expect(db().prepare("SELECT text FROM messages WHERE sender_id = 'u-parent'").get()).toEqual({ text: null });
    t.channel.groups = GROUPS.map((g) => (g.id === "g-hien" ? { ...g, memberCount: 4 } : { ...g }));
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    expect(dir().memberRole("g-hien", "u-student")).toMatchObject({ role: "hs", confidence: 0.8, confirmed: false });
    expect(dir().memberRole("g-hien", "u-parent")).toBeNull();
  });

  it("reads what a parent writes only where the text was stored (consent on)", async () => {
    const t = await setup(true);
    t.channel.members.set("g-hien", [{ id: "u-parent", displayName: "Lan", isSelf: false }]);
    t.channel.deliver({ threadId: "g-hien", senderId: "u-parent", text: "Cô ơi hôm nay cháu ốm, xin nghỉ ạ" });
    await t.run(0);
    t.channel.groups = GROUPS.map((g) => (g.id === "g-hien" ? { ...g, memberCount: 4 } : { ...g }));
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    expect(dir().memberRole("g-hien", "u-parent")).toMatchObject({ role: "ph", confidence: 0.75 });
  });

  it("never replaces a role a person confirmed", async () => {
    const t = await setup(false);
    dir().setMemberRole("g-hien", "u-student", { role: "ph", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    t.channel.members.set("g-hien", [{ id: "u-student", displayName: "Minh Hiền", isSelf: false }]);
    t.channel.groups = GROUPS.map((g) => (g.id === "g-hien" ? { ...g, memberCount: 4 } : { ...g }));
    await t.say(CONTROL, BQL, "đồng bộ nhóm");
    expect(dir().memberRole("g-hien", "u-student")).toMatchObject({ role: "ph", confirmed: true });
  });
});

describe("group-registry: control-room commands", () => {
  it("lists the groups that are waiting, and the ones no rule recognized", async () => {
    const t = await start();
    await seed(t);
    await t.say(CONTROL, BQL, "nhóm chưa khớp");
    await t.flush();
    const text = sentTexts(t).at(-1) as string;
    expect(text).toContain(`${codeFor("g-an")} "B2.2. Mi An" chưa khớp bạn nào trong lớp B2.2`);
    expect(text).toContain(`${codeFor("g-hien")} "B2.2. Minh Hiền" Linglot đã tự xếp cho Phạm Minh Hiền (B2.2), chưa có người xác nhận`);
    expect(text).toContain("- Nhóm bạn bè");
  });

  it("takes 'unmatched groups' and 'sync groups' in English, and leaves mistyped ones to the conversation", async () => {
    const t = await start();
    await seed(t);
    await t.say(CONTROL, BQL, "unmatched groups");
    await t.flush();
    expect(sentTexts(t).at(-1)).toContain(`\n\nGroups waiting for confirmation (`);
    await t.say(CONTROL, BQL, "Linglot nhom chuaa khopp");
    await t.flush();
    expect(t.ai.calls.at(-1)?.input.text).toContain("nhom chuaa khopp");
    const syncs = (): number => (db().prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'registry.sync' AND status = 'done'").get() as { n: number }).n;
    const before = syncs();
    await t.say(CONTROL, BQL, "sync groups");
    await t.flush();
    expect(syncs()).toBe(before + 1);
    expect(sentTexts(t).at(-1)).toContain("Synced ");
    await t.say(CONTROL, BQL, "Linglot dong boo nhomm");
    await t.flush();
    expect(syncs()).toBe(before + 1);
  });

  it("refuses the commands to people without a role", async () => {
    const t = await start();
    t.channel.groups = GROUPS.map((g) => ({ ...g }));
    await t.say(CONTROL, "nobody", "đồng bộ nhóm");
    expect(dir().group("g-main")).toBeNull();
  });
});

describe("group-registry: shipped files", () => {
  it("has YAML defaults equal to the code defaults", () => {
    const yaml = loadDefaultsYaml(fileURLToPath(new URL("../../config/defaults.yaml", import.meta.url)));
    expect(yaml.values["group-registry"]).toEqual(REGISTRY_DEFAULTS);
    expect(Object.keys(yaml.sources["group-registry"] ?? {}).length).toBeGreaterThan(0);
  });

  it("knows the real test group's name as a hint, beside the brief's", () => {
    expect(REGISTRY_DEFAULTS.names.test).toEqual(["Linglot – Thử nghiệm", "Testing ground"]);
    expect(REGISTRY_DEFAULTS.names.control).toEqual(["XÂY ZALO LÀM VIỆC"]);
    expect(REGISTRY_DEFAULTS.names.staff).toEqual(["GV LINGLOT ONLINE"]);
  });

  it("has additive migrations whose tables carry the right prefix", () => {
    for (const m of packMigrations) expect(lintAdditive(m.sql)).toEqual([]);
    for (const m of registryMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

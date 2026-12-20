import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { ChannelSendError, lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, People } from "../../src/index.js";
import { staffMigrations } from "./migrations.js";
import { STAFF_DEFAULTS } from "./settings.js";

const CONTROL = "control";
const TEST = "test";
const BQL = "bql-thu";
const BQL_2 = "bql-ha";
const GV_B22 = "gv-lan";
const GV_B17 = "gv-son";
const CM = "cm-hanh";
const PARENT = "ph-1";
const FEATURE = "staff";
const REGISTRY = "group-registry";

/** Monday 21 December 2026, 10:00 in Vietnam. */
const MORNING = vnDate(2026, 12, 21, 10, 0);
const HOUR = 3_600_000;

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const GROUPS = [
  { id: CONTROL, name: "Điều hành thử", memberCount: 3 },
  { id: TEST, name: "Nhóm thử", memberCount: 2 },
  { id: "g-chinh-b2-2", name: "B2.2 NHÓM CHÍNH", memberCount: 20 },
  { id: "g-gv", name: "GV LINGLOT ONLINE", memberCount: 6 },
];

type Options = { mode?: Mode; settings?: Record<string, unknown>; enabled?: string[] };

async function start(o: Options = {}): Promise<TestBot> {
  tb = await createTestBot({
    bilingual: true,
    pack: createLinglotPack(),
    start: MORNING,
    modes: { [FEATURE]: o.mode ?? "auto", [REGISTRY]: "auto" },
    ...(o.settings ? { settings: o.settings } : {}),
    ...(o.enabled ? { enabled: o.enabled } : {}),
    heartbeatMs: HOUR,
  });
  const dir = tb.bot.services.directory;
  dir.grantRole(BQL, "bql");
  dir.grantRole(BQL_2, "bql");
  tb.channel.groups = GROUPS.map((g) => ({ ...g }));
  tb.channel.members.set("g-gv", [
    { id: GV_B22, displayName: "Cô Lan", isSelf: false },
    { id: GV_B17, displayName: "Thầy Sơn", isSelf: false },
    { id: CM, displayName: "Cô Hạnh", isSelf: false },
  ]);
  // The registry classifies the groups by itself soon after start.
  await tb.run(10 * 60_000);
  const c = classes(tb);
  c.upsert("B2.2", { gvId: GV_B22 }, "test");
  c.upsert("B1.7", { gvId: GV_B17 }, "test");
  return tb;
}

const db = () => (tb as TestBot).bot.services.db;
const classes = (t: TestBot) => new ClassStore({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
const people = (t: TestBot) => new People({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, classes: classes(t) });
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const openAsks = (): number => (db().prepare("SELECT COUNT(*) AS n FROM asks WHERE state = 'open'").get() as { n: number }).n;
const roles = (): unknown[] => db().prepare("SELECT person_zalo_id, role, class_id FROM dir_roles ORDER BY person_zalo_id, role, class_id").all();
const hoursRows = (): unknown[] => db().prepare("SELECT * FROM p_linglot_staff_hours ORDER BY person_id").all();
const unreachable = (t: TestBot): string[] => people(t).unreachable().map((r) => r.personId);

/** A direct message from the bot to a person, through the outbox like any feature's. */
function dm(t: TestBot, to: string, key: string): string {
  return t.bot.services.outbox.enqueue({ threadId: to, threadKind: "user", text: "Tin nhắn thử." }, { priority: 1, idempotencyKey: key, feature: REGISTRY, correlationId: key }).id;
}

/** Runs the clock to the given Vietnam time (a day of December 2026 or January 2027). */
async function runTo(t: TestBot, at: Date): Promise<void> {
  await t.run(at.getTime() - t.clock.now().getTime());
}

describe("staff: chuyên môn by approved command", () => {
  it("assigns the chuyên môn of a level through the preview and 'ok'; teaching questions then go to the GV, then that person", async () => {
    const t = await start();
    expect(people(t).route("teaching", "B2.2")).toEqual([GV_B22, BQL_2, BQL]);
    await t.say(CONTROL, BQL, "chuyên môn B2 là cô Hạnh");
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Chuyên môn trình độ B2: Cô Hạnh"));
    expect(preview).toContain("#A1");
    expect(preview).toContain("Head of level B2: Cô Hạnh");
    expect(people(t).route("teaching", "B2.2")).toEqual([GV_B22, BQL_2, BQL]);

    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(people(t).route("teaching", "B2.2")).toEqual([GV_B22, CM]);
    expect(t.bot.services.directory.hasRole(CM, "chuyen_mon", "B2")).toBe(true);
    expect(textsTo(t, CONTROL).some((x) => x.startsWith("Đã áp dụng: Chuyên môn trình độ B2: Cô Hạnh"))).toBe(true);

    const before = roles();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(roles()).toEqual(before);
  });

  it("reads the English command and a class instead of a level", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "head of class B1.7 is Ms Lan");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Head of class B1.7: Cô Lan") && x.includes("#A1"))).toBe(true);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(t.bot.services.directory.hasRole(GV_B22, "chuyen_mon", "B1.7")).toBe(true);
    expect(people(t).route("progress", "B1.7")).toEqual([GV_B17, GV_B22]);
  });

  it("in confirm mode asks for the same approval once", async () => {
    const t = await start({ mode: "confirm" });
    await t.say(CONTROL, BQL, "chuyên môn B2 là cô Hạnh");
    await t.flush();
    expect(openAsks()).toBe(1);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(people(t).route("teaching", "B2.2")).toEqual([GV_B22, CM]);
  });

  it("keeps an open approval across a restart and applies it after", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "chuyên môn B2 là cô Hạnh");
    await t.restart();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(people(t).route("teaching", "B2.2")).toEqual([GV_B22, CM]);
  });

  it("removes a chuyên môn by approved command", async () => {
    const t = await start();
    t.bot.services.directory.grantRole(CM, "chuyen_mon", { classId: "B2" });
    await t.say(CONTROL, BQL, "bỏ chuyên môn B2 cô Hạnh");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Bỏ chuyên môn trình độ B2: Cô Hạnh") && x.includes("#A1"))).toBe(true);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(t.bot.services.directory.hasRole(CM, "chuyen_mon", "B2")).toBe(false);
    expect(people(t).route("teaching", "B2.2")).toEqual([GV_B22, BQL_2, BQL]);
  });

  it("says so, and asks for nothing, when the person is not the chuyên môn to remove", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "bỏ chuyên môn B2 cô Hạnh");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Cô Hạnh không phải chuyên môn trình độ B2") && x.includes("is not the head of level B2"))).toBe(true);
    expect(openAsks()).toBe(0);
  });

  it("adds and removes the staff role by approved command", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "thêm nhân viên thầy Sơn");
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(t.bot.services.directory.hasRole(GV_B17, "staff")).toBe(true);
    await t.say(CONTROL, BQL, "remove staff Mr Son");
    await t.say(CONTROL, BQL, "#A2 ok");
    await t.flush();
    expect(t.bot.services.directory.hasRole(GV_B17, "staff")).toBe(false);
  });

  it("asks for the exact name when unsure and for a level or class it does not know", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "chuyên môn B2 là cô Hoa");
    await t.say(CONTROL, BQL, "chuyên môn C2 là cô Hạnh");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Em không tìm thấy “cô Hoa”") && x.includes("I could not find “cô Hoa”"))).toBe(true);
    expect(textsTo(t, CONTROL).some((x) => x.includes("“C2” không phải trình độ hay mã lớp"))).toBe(true);
    expect(openAsks()).toBe(0);
  });

  it("refuses politely, in both languages, someone outside the management", async () => {
    const t = await start();
    await t.say(CONTROL, GV_B22, "chuyên môn B2 là cô Hạnh");
    await t.say(CONTROL, GV_B22, "giờ làm cô Lan 8h-21h");
    await t.flush();
    // A GV's rank does not reach roles: the access table answers with its polite refusal (commands/access.ts).
    const refusals = textsTo(t, CONTROL).filter((x) => x.includes("quản lý giao mới làm được") && x.includes("only do this when the management asks"));
    expect(refusals).toHaveLength(2);
    expect(openAsks()).toBe(0);
  });
});

describe("staff: working hours", () => {
  it("sets a person's working hours after approval, in Vietnamese and in English", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "giờ làm cô Lan 8h–21h");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Giờ làm của Cô Lan: 08:00–21:00 (trước: 06:00–23:30)") && x.includes("#A1"))).toBe(true);
    expect(people(t).hours(GV_B22)).toEqual({ from: "06:00", to: "23:30" });
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(people(t).hours(GV_B22)).toEqual({ from: "08:00", to: "21:00" });

    await t.say(CONTROL, BQL, "working hours of Mr Son 9am-6pm");
    await t.say(CONTROL, BQL, "#A2 ok");
    await t.flush();
    expect(people(t).hours(GV_B17)).toEqual({ from: "09:00", to: "18:00" });
  });

  it("refuses hours that end before they start, with the command to type", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "giờ làm cô Lan 21h-8h");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("kết thúc trước khi bắt đầu") && x.includes("giờ làm cô Lan 8h-21h"))).toBe(true);
    expect(openAsks()).toBe(0);
  });
});

describe("staff: shadow mode", () => {
  it("replies with the preview marked as a trial and changes nothing", async () => {
    const t = await start({ mode: "shadow" });
    const before = roles();
    await t.say(CONTROL, BQL, "chuyên môn B2 là cô Hạnh");
    await t.say(CONTROL, BQL, "giờ làm cô Lan 8h-21h");
    await t.say(CONTROL, BQL, "thêm nhân viên thầy Sơn");
    await t.flush();
    const trials = textsTo(t, CONTROL).filter((x) => x.includes("(Chế độ thử)") && x.includes("(Trial mode)"));
    expect(trials).toHaveLength(3);
    expect(trials[0]).toContain("Chuyên môn trình độ B2: Cô Hạnh");
    expect(openAsks()).toBe(0);
    expect(roles()).toEqual(before);
    expect(hoursRows()).toEqual([]);
    expect(people(t).route("teaching", "B2.2")).toEqual([GV_B22, BQL_2, BQL]);
  });
});

describe("staff: the staff list", () => {
  it("lists the staff with their roles and hours, in both languages, in shadow too", async () => {
    const t = await start({ mode: "shadow" });
    t.bot.services.directory.grantRole(CM, "chuyen_mon", { classId: "B2" });
    await t.say(CONTROL, BQL, "danh sách nhân viên");
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.startsWith("Nhân viên của Linglot")) ?? "";
    expect(reply).toContain("Cô Hạnh: chuyên môn trình độ B2; giờ làm 06:00–23:30");
    expect(reply).toContain("Cô Lan: GV B2.2; giờ làm 06:00–23:30");
    expect(reply).toContain("Linglot staff");
    expect(reply).toContain("Cô Hạnh: head of level B2; working hours 06:00–23:30");
  });

  it("lists the people of one class, and answers in English", async () => {
    const t = await start();
    t.bot.services.directory.grantRole(CM, "chuyen_mon", { classId: "B2" });
    await t.say(CONTROL, BQL, "staff list (class B2.2)");
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.startsWith("Nhân viên lớp B2.2")) ?? "";
    expect(reply).toContain("Cô Lan: GV B2.2");
    expect(reply).toContain("Cô Hạnh: chuyên môn trình độ B2");
    expect(reply).toContain("Staff of class B2.2");
    expect(reply).not.toContain("Thầy Sơn");
  });

  it("runs on a guess: typing residue at once, a typo after 'đúng'", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "Linglot danh sachs nhaan vieen");
    await t.flush();
    expect(textsTo(t, CONTROL).filter((x) => x.startsWith("Nhân viên của Linglot"))).toHaveLength(1);
    await t.say(CONTROL, BQL, "Linglot danh sach nhan vein");
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("Danh sách nhân viên");
    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    expect(textsTo(t, CONTROL).filter((x) => x.startsWith("Nhân viên của Linglot"))).toHaveLength(2);
  });
});

describe("staff: DM reachability", () => {
  it("lists a GV whose DM was refused at the next 08:00 check, and clears it after a later DM goes through", async () => {
    const t = await start({ settings: { "outbox.retryMinutes": [] }, enabled: [REGISTRY, FEATURE] });
    t.channel.failNextSend(new ChannelSendError("not a friend", false, { refused: true }));
    dm(t, GV_B22, "dm-1");
    await t.flush();
    expect(db().prepare("SELECT person_id, reason FROM f_staff_dm_failures").all()).toEqual([{ person_id: GV_B22, reason: "send failed" }]);
    expect(unreachable(t)).toEqual([]);

    await runTo(t, vnDate(2026, 12, 22, 8, 5));
    expect(unreachable(t)).toEqual([GV_B22]);
    // The staff list says so too.
    await t.say(CONTROL, BQL, "danh sách nhân viên");
    await t.flush();
    expect(textsTo(t, CONTROL).find((x) => x.startsWith("Nhân viên của Linglot"))).toContain("Cô Lan: GV B2.2; giờ làm 06:00–23:30; chưa nhận được tin nhắn riêng của Linglot từ 21/12");

    dm(t, GV_B22, "dm-2");
    await t.flush();
    expect(unreachable(t)).toEqual([GV_B22]);
    await runTo(t, vnDate(2026, 12, 23, 8, 5));
    expect(unreachable(t)).toEqual([]);
  }, 180_000);

  it("keeps a refused GV listed through a restart for 7 days, then lets the old failure go", async () => {
    const t = await start({ settings: { "outbox.retryMinutes": [] }, enabled: [REGISTRY, FEATURE] });
    t.channel.failNextSend(new ChannelSendError("not a friend", false, { refused: true }));
    dm(t, GV_B22, "dm-1");
    await t.flush();
    await t.restart();
    await runTo(t, vnDate(2026, 12, 22, 8, 5));
    expect(unreachable(t)).toEqual([GV_B22]);
    // Monday 28/12 08:00 is still within 7 days of Monday 21/12 10:00.
    await runTo(t, vnDate(2026, 12, 28, 8, 5));
    expect(unreachable(t)).toEqual([GV_B22]);
    await runTo(t, vnDate(2026, 12, 29, 8, 5));
    expect(unreachable(t)).toEqual([]);
  }, 300_000);

  it("counts a skipped DM to staff, but not one held back by the test allow-list, nor a DM to a parent", async () => {
    const t = await start();
    const s = t.bot.services;
    const skip = async (to: string, key: string, reason: string): Promise<void> => {
      const id = dm(t, to, key);
      s.outbox.update(id, { state: "skipped", reason });
      await s.events.emit("send.skipped", { outboxId: id, reason });
    };
    await skip(GV_B17, "dm-a", "recipient blocked");
    await skip(GV_B22, "dm-b", "thread not on the test allow-list");
    await skip(PARENT, "dm-c", "recipient blocked");
    expect(db().prepare("SELECT person_id, reason FROM f_staff_dm_failures").all()).toEqual([{ person_id: GV_B17, reason: "recipient blocked" }]);
  });

  it("records nothing while the feature is off", async () => {
    const t = await start({ mode: "off", settings: { "outbox.retryMinutes": [] } });
    t.channel.failNextSend(new ChannelSendError("not a friend", false, { refused: true }));
    dm(t, GV_B22, "dm-1");
    await t.flush();
    expect(db().prepare("SELECT COUNT(*) AS n FROM f_staff_dm_failures").get()).toEqual({ n: 0 });
  });
});

describe("staff: definition", () => {
  it("keeps its defaults in defaults.yaml with the rules they come from", () => {
    const yaml = loadDefaultsYaml(fileURLToPath(new URL("../../config/defaults.yaml", import.meta.url)));
    expect(yaml.values[FEATURE]).toEqual(STAFF_DEFAULTS);
    expect(STAFF_DEFAULTS).toEqual({ reachabilityAt: "08:00", defaultHours: { from: "06:00", to: "23:30" } });
  });

  it("is registered before classes-timetable, whose catch-all stays the pack's last rule", () => {
    const ids = createLinglotPack().features.map((f) => f.id);
    expect(ids.indexOf(FEATURE)).toBeGreaterThan(-1);
    expect(ids.at(-1)).toBe("classes-timetable");
  });

  it("has additive migrations whose tables carry the right prefix", () => {
    for (const m of staffMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

describe("staff: finding the person (one resolver for the pack)", () => {
  it("never picks a parent in a class main group who has a staff member's name, and shows the account in the preview", async () => {
    const t = await start();
    t.channel.members.set("g-chinh-b2-2", [{ id: "ph-impostor-9999", displayName: "Cô Hạnh", isSelf: false }]);
    await t.say(CONTROL, BQL, "chuyên môn B2.2 là cô Hạnh");
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => /#A\d+/.test(x)) ?? "";
    expect(preview).toContain(`…${CM.slice(-4)}`);
    expect(preview).toContain("GV LINGLOT ONLINE");
    expect(preview).not.toContain("9999");
  });

  it("finds nobody when only a parent in the main group carries the name", async () => {
    const t = await start();
    t.channel.members.set("g-chinh-b2-2", [{ id: "ph-minh-1234", displayName: "Thầy Minh", isSelf: false }]);
    await t.say(CONTROL, BQL, "chuyên môn B2.2 là thầy Minh");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("không tìm thấy “thầy Minh”"))).toBe(true);
    expect(openAsks()).toBe(0);
  });

  it("refuses to choose between two staff members whose names read the same", async () => {
    const t = await start();
    t.channel.members.set("g-gv", [
      { id: GV_B22, displayName: "Cô Lan", isSelf: false },
      { id: "gv-lan-2", displayName: "Cô Lân", isSelf: false },
    ]);
    await t.say(CONTROL, BQL, "thêm nhân viên cô Lan");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Có 2 người cùng tên"))).toBe(true);
    expect(openAsks()).toBe(0);
  });
});

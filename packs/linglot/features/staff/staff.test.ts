import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { ChannelSendError, lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type Mode } from "@linglot/core";
import { calls, createTestBot, isTurn, messageOf, type TestBot } from "@linglot/testkit/test-bot";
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

/** Says `text` the way a person types it; the scripted AI picks `action` with `args`, as the real one would. */
async function ask(t: TestBot, text: string, action: string, args: Record<string, unknown> = {}, who = BQL): Promise<void> {
  t.ai.reply((i) => isTurn(i) && messageOf(i).includes(text), calls(action, args));
  await t.say(CONTROL, who, text, who === BQL ? undefined : { mentions: ["fake-account"] });
  await t.flush();
}

/** `ask` for a change: the read-back comes first, and the person's "ok" lets it through. */
async function change(t: TestBot, text: string, action: string, args: Record<string, unknown>, who = BQL): Promise<void> {
  await ask(t, text, action, args, who);
  await t.say(CONTROL, who, "ok");
  await t.flush();
}

/** A command run for someone straight through the command service (what the AI's tool call does underneath). */
const run = (t: TestBot, who: string, action: string, args: Record<string, unknown>) =>
  t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId: who, threadId: CONTROL }, reason: "test" });

/** A direct message from the bot to a person, through the outbox like any feature's. */
function dm(t: TestBot, to: string, key: string): string {
  return t.bot.services.outbox.enqueue({ threadId: to, threadKind: "user", text: "Tin nhắn thử." }, { priority: 1, idempotencyKey: key, feature: REGISTRY, correlationId: key }).id;
}

/** Runs the clock to the given Vietnam time (a day of December 2026 or January 2027). */
async function runTo(t: TestBot, at: Date): Promise<void> {
  await t.run(at.getTime() - t.clock.now().getTime());
}

describe("staff: chuyên môn, done at once on the management's word", () => {
  it("assigns the chuyên môn of a level and says which account; teaching questions then go to the GV, then that person", async () => {
    const t = await start();
    expect(people(t).route("teaching", "B2.2")).toEqual([GV_B22, BQL_2, BQL]);
    await change(t, "chuyên môn B2 là cô Hạnh", "staff.request", { op: "assign", role: "chuyen_mon", scope: "B2", name: "cô Hạnh" });
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Chuyên môn trình độ B2: Cô Hạnh"));
    expect(preview).not.toContain("#A");
    expect(preview).toContain("Head of level B2: Cô Hạnh");
    expect(people(t).route("teaching", "B2.2")).toEqual([GV_B22, CM]);
    expect(t.bot.services.directory.hasRole(CM, "chuyen_mon", "B2")).toBe(true);
    expect(textsTo(t, CONTROL).some((x) => x.startsWith("Đã áp dụng: Chuyên môn trình độ B2: Cô Hạnh"))).toBe(true);

    const before = roles();
    await change(t, "chuyên môn B2 là cô Hạnh", "staff.request", { op: "assign", role: "chuyen_mon", scope: "B2", name: "cô Hạnh" });
    expect(roles()).toEqual(before);
  });

  it("reads the English command and a class instead of a level", async () => {
    const t = await start();
    await change(t, "head of class B1.7 is Ms Lan", "staff.request", { op: "assign", role: "chuyen_mon", scope: "B1.7", name: "Ms Lan" });
    expect(textsTo(t, CONTROL).some((x) => x.includes("Head of class B1.7: Cô Lan"))).toBe(true);
    expect(t.bot.services.directory.hasRole(GV_B22, "chuyen_mon", "B1.7")).toBe(true);
    expect(people(t).route("progress", "B1.7")).toEqual([GV_B17, GV_B22]);
  });

  it("in confirm mode asks nobody either: the management decides", async () => {
    const t = await start({ mode: "confirm" });
    await change(t, "chuyên môn B2 là cô Hạnh", "staff.request", { op: "assign", role: "chuyen_mon", scope: "B2", name: "cô Hạnh" });
    expect(openAsks()).toBe(0);
    expect(people(t).route("teaching", "B2.2")).toEqual([GV_B22, CM]);
  });

  it("removes a chuyên môn", async () => {
    const t = await start();
    t.bot.services.directory.grantRole(CM, "chuyen_mon", { classId: "B2" });
    await change(t, "bỏ chuyên môn B2 cô Hạnh", "staff.request", { op: "unassign", role: "chuyen_mon", scope: "B2", name: "cô Hạnh" });
    expect(textsTo(t, CONTROL).some((x) => x.includes("Bỏ chuyên môn trình độ B2: Cô Hạnh"))).toBe(true);
    expect(t.bot.services.directory.hasRole(CM, "chuyen_mon", "B2")).toBe(false);
    expect(people(t).route("teaching", "B2.2")).toEqual([GV_B22, BQL_2, BQL]);
  });

  it("says so, and asks for nothing, when the person is not the chuyên môn to remove", async () => {
    const t = await start();
    await change(t, "bỏ chuyên môn B2 cô Hạnh", "staff.request", { op: "unassign", role: "chuyen_mon", scope: "B2", name: "cô Hạnh" });
    expect(textsTo(t, CONTROL).some((x) => x.includes("Cô Hạnh không phải chuyên môn trình độ B2") && x.includes("is not head of level B2"))).toBe(true);
    expect(openAsks()).toBe(0);
  });

  it("adds and removes the staff role", async () => {
    const t = await start();
    await change(t, "thêm nhân viên thầy Sơn", "staff.request", { op: "assign", role: "staff", name: "thầy Sơn" });
    expect(t.bot.services.directory.hasRole(GV_B17, "staff")).toBe(true);
    await change(t, "remove staff Mr Son", "staff.request", { op: "unassign", role: "staff", name: "Mr Son" });
    expect(t.bot.services.directory.hasRole(GV_B17, "staff")).toBe(false);
  });

  it("asks for the exact name when unsure and for a level or class it does not know", async () => {
    const t = await start();
    await change(t, "chuyên môn B2 là cô Hoa", "staff.request", { op: "assign", role: "chuyen_mon", scope: "B2", name: "cô Hoa" });
    await change(t, "chuyên môn C2 là cô Hạnh", "staff.request", { op: "assign", role: "chuyen_mon", scope: "C2", name: "cô Hạnh" });
    expect(textsTo(t, CONTROL).some((x) => x.includes("chưa thấy ai tên “cô Hoa”") && x.includes("I see nobody called “cô Hoa”"))).toBe(true);
    expect(textsTo(t, CONTROL).some((x) => x.includes("“C2” là trình độ hay lớp nào"))).toBe(true);
    expect(openAsks()).toBe(0);
  });

  it("refuses politely, in both languages, someone outside the management", async () => {
    const t = await start();
    const before = roles();
    const asked = [
      await run(t, GV_B22, "staff.command", { op: "assign", role: "chuyen_mon", scope: "B2", name: "cô Hạnh" }),
      await run(t, GV_B22, "staff.command", { op: "hours", name: "cô Lan", from: "8h", to: "21h" }),
    ];
    for (const out of asked) {
      expect(out.messageVi).toContain("chỉ ban quản lý làm được");
      expect(out.messageEn).toContain("Only the management can assign");
    }
    expect(roles()).toEqual(before);
    expect(openAsks()).toBe(0);
  });
});

describe("staff: working hours", () => {
  it("sets a person's working hours at once, in Vietnamese and in English", async () => {
    const t = await start();
    await change(t, "giờ làm cô Lan 8h–21h", "staff.request", { op: "hours", name: "cô Lan", from: "8h", to: "21h" });
    expect(textsTo(t, CONTROL).some((x) => x.includes("Giờ làm của Cô Lan: 08:00–21:00 (trước: 06:00–23:30)"))).toBe(true);
    expect(people(t).hours(GV_B22)).toEqual({ from: "08:00", to: "21:00" });

    await change(t, "working hours of Mr Son 9am-6pm", "staff.request", { op: "hours", name: "Mr Son", from: "9am", to: "6pm" });
    expect(people(t).hours(GV_B17)).toEqual({ from: "09:00", to: "18:00" });
  });

  it("asks for the hours again when they end before they start", async () => {
    const t = await start();
    await change(t, "giờ làm cô Lan 21h-8h", "staff.request", { op: "hours", name: "cô Lan", from: "21h", to: "8h" });
    expect(textsTo(t, CONTROL).some((x) => x.includes("làm từ mấy giờ đến mấy giờ"))).toBe(true);
    expect(openAsks()).toBe(0);
  });
});

describe("staff: shadow mode", () => {
  it("keeps what the management says all the same: trial mode holds back messages, not what he is told", async () => {
    const t = await start({ mode: "shadow" });
    const before = roles();
    await run(t, BQL, "staff.command", { op: "assign", role: "chuyen_mon", scope: "B2", name: "cô Hạnh" });
    await run(t, BQL, "staff.command", { op: "hours", name: "cô Lan", from: "8h", to: "21h" });
    expect(openAsks()).toBe(0);
    expect(roles()).not.toEqual(before);
    expect(hoursRows()).toHaveLength(1);
  });
});

describe("staff: the staff list", () => {
  it("lists the staff with their roles and hours, in both languages, in shadow too", async () => {
    const t = await start({ mode: "shadow" });
    t.bot.services.directory.grantRole(CM, "chuyen_mon", { classId: "B2" });
    const out = await run(t, BQL, "staff.list", {});
    const reply = `${out.messageVi}\n\n${out.messageEn}`;
    expect(reply).toContain("Nhân viên của Linglot");
    expect(reply).toContain("Cô Hạnh: chuyên môn trình độ B2; giờ làm 06:00–23:30");
    expect(reply).toContain("Cô Lan: GV B2.2; giờ làm 06:00–23:30");
    expect(reply).toContain("Linglot staff");
    expect(reply).toContain("Cô Hạnh: head of level B2; working hours 06:00–23:30");
  });

  it("lists the people of one class, and answers in English", async () => {
    const t = await start();
    t.bot.services.directory.grantRole(CM, "chuyen_mon", { classId: "B2" });
    const out = await run(t, BQL, "staff.list", { classId: "B2.2" });
    const reply = `${out.messageVi}\n\n${out.messageEn}`;
    expect(reply).toContain("Nhân viên lớp B2.2");
    expect(reply).toContain("Cô Lan: GV B2.2");
    expect(reply).toContain("Cô Hạnh: chuyên môn trình độ B2");
    expect(reply).toContain("Staff of class B2.2");
    expect(reply).not.toContain("Thầy Sơn");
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
    expect((await run(t, BQL, "staff.list", {})).messageVi).toContain("Cô Lan: GV B2.2; giờ làm 06:00–23:30; chưa nhận được tin nhắn riêng của Linglot từ 21/12");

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
  it("never picks a parent in a class main group who has a staff member's name, and says which account was taken", async () => {
    const t = await start();
    t.channel.members.set("g-chinh-b2-2", [{ id: "ph-impostor-9999", displayName: "Cô Hạnh", isSelf: false }]);
    await change(t, "chuyên môn B2.2 là cô Hạnh", "staff.request", { op: "assign", role: "chuyen_mon", scope: "B2.2", name: "cô Hạnh" });
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Zalo …")) ?? "";
    expect(preview).toContain(`…${CM.slice(-4)}`);
    expect(preview).toContain("GV LINGLOT ONLINE");
    expect(preview).not.toContain("9999");
  });

  it("finds nobody when only a parent in the main group carries the name", async () => {
    const t = await start();
    t.channel.members.set("g-chinh-b2-2", [{ id: "ph-minh-1234", displayName: "Thầy Minh", isSelf: false }]);
    await change(t, "chuyên môn B2.2 là thầy Minh", "staff.request", { op: "assign", role: "chuyen_mon", scope: "B2.2", name: "thầy Minh" });
    expect(textsTo(t, CONTROL).some((x) => x.includes("chưa thấy ai tên “thầy Minh”"))).toBe(true);
    expect(openAsks()).toBe(0);
  });

  it("refuses to choose between two staff members whose names read the same", async () => {
    const t = await start();
    t.channel.members.set("g-gv", [
      { id: GV_B22, displayName: "Cô Lan", isSelf: false },
      { id: "gv-lan-2", displayName: "Cô Lân", isSelf: false },
    ]);
    await change(t, "thêm nhân viên cô Lan", "staff.request", { op: "assign", role: "staff", name: "cô Lan" });
    expect(textsTo(t, CONTROL).some((x) => x.includes("Có 2 người tên “cô Lan”"))).toBe(true);
    expect(openAsks()).toBe(0);
  });
});

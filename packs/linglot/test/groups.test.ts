import { afterEach, describe, expect, it } from "vitest";
import { vnDate } from "@linglot/core";
import { calls, createTestBot, isTurn, messageOf, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, StudentStore } from "../src/index.js";

/** The groups of one class and who may write where (BS-1 §2–§4, §14), on the whole bot. */
const CLASS = "B1.9";
const CONTROL = "control";
const MAIN = "g-main";
const TEACHERS = "g-gv";
const ONLINE = "g-gv-online";
const PG = { minh: "g-minh", an: "g-an" };
const OWNER = "bql-a";
const COORDINATOR = "bql-b";
const GV = "gv-lan";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

async function start(): Promise<TestBot> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: vnDate(2026, 12, 21, 10, 0),
    modes: { "group-registry": "auto", "control-room": "auto", "classes-timetable": "auto" },
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  const d = t.bot.services.directory;
  for (const id of [OWNER, COORDINATOR]) d.grantRole(id, "bql");
  d.grantRole(OWNER, "owner");
  const db = t.bot.services.db;
  new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} }).upsert(CLASS, { startDate: "2026-12-01" }, "test");
  new StudentStore(db, t.clock).addMany(CLASS, [{ name: "Đỗ Đức Minh", row: 1 }, { name: "Lê Bảo An", row: 2 }]);
  t.channel.groups = [
    { id: CONTROL, name: "Điều hành thử", memberCount: 3 },
    { id: MAIN, name: "B1.9 NHÓM CHÍNH", memberCount: 20 },
    { id: TEACHERS, name: "GV B1.9", memberCount: 4 },
    { id: ONLINE, name: "GV LINGLOT ONLINE", memberCount: 30 },
    { id: PG.minh, name: "B1.9. Đức Minh", memberCount: 4 },
    { id: PG.an, name: "B1.9. Bảo An", memberCount: 4 },
  ];
  t.channel.members.set(TEACHERS, [{ id: GV, displayName: "Gv - Lan", isSelf: false }]);
  await t.run(10 * 60_000);
  return t;
}

const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
/** Says `text` in the control room; for a command, the scripted AI picks `action` as the real one would. Answers to a question or a preview ("ok", "duyệt") are read by the code, no AI. */
const say = async (t: TestBot, who: string, text: string, action?: string, args: Record<string, unknown> = {}): Promise<string> => {
  if (action !== undefined) t.ai.reply((i) => isTurn(i) && messageOf(i) === text, calls(action, args));
  await t.say(CONTROL, who, text);
  await t.flush();
  return textsTo(t, CONTROL).at(-1) ?? "";
};
let n = 0;
const post = (t: TestBot, threadId: string, text: string) =>
  t.bot.services.outbox.enqueue({ threadId, threadKind: "group", text }, { priority: 1, idempotencyKey: `test:${++n}`, feature: "control-room", correlationId: "test" });

describe("the groups of a class", () => {
  it("take messages once confirmed, a private group without a word about its family; GV LINGLOT ONLINE never", async () => {
    const t = await start();
    // A class's own groups count by their names; a family's needs somebody he knows in it, or a yes.
    expect([MAIN, TEACHERS, PG.minh].map((g) => post(t, g, "x").refused)).toEqual([undefined, undefined, "not-confirmed"]);
    const added = await say(t, COORDINATOR, "thêm nhóm lớp B1.9", "registry.addGroups", { classId: CLASS });
    expect(added).toContain("nhóm giáo viên");
    expect(added).not.toMatch(/#A\d/u);
    expect([MAIN, TEACHERS, PG.minh, PG.an].map((g) => post(t, g, "x").refused)).toEqual([undefined, undefined, undefined, undefined]);
    expect(post(t, MAIN, "x").held).toBe(true); // anything unusual there still gets one yes
    await say(t, COORDINATOR, "ngừng nhắn nhà Minh lớp B1.9", "family.voice", { classId: CLASS, students: ["Minh"], on: false });
    expect(post(t, PG.minh, "x").refused).toBe("family-off");
    // "đã trao đổi" from before still means: write to them.
    await say(t, COORDINATOR, "đã trao đổi với nhà Minh lớp B1.9", "family.voice", { classId: CLASS, students: ["Minh"], on: true });
    expect(post(t, PG.minh, "x").refused).toBeUndefined();
    await say(t, COORDINATOR, "ngừng nhắn nhà Minh lớp B1.9", "family.voice", { classId: CLASS, students: ["Minh"], on: false });
    await say(t, COORDINATOR, "nhắn lại nhà Minh lớp B1.9", "family.voice", { classId: CLASS, students: ["Minh"], on: true });
    expect(post(t, PG.minh, "x").refused).toBeUndefined();
    expect(post(t, ONLINE, "x").refused).toBe("read-only");
  });

  it("GV LINGLOT ONLINE is confirmed by name, so it is read, and still never written to", async () => {
    const t = await start();
    expect(t.bot.services.directory.group(ONLINE)?.confirmed).toBe(false);
    const said = await say(t, COORDINATOR, "thêm nhóm GV LINGLOT ONLINE", "registry.addGroups", { name: "GV LINGLOT ONLINE" });
    expect(said).toContain("nhóm giáo viên chung");
    const g = t.bot.services.directory.group(ONLINE);
    expect([g?.kind, g?.confirmed, g?.classId]).toEqual(["staff", true, undefined]);
    expect(post(t, ONLINE, "x").refused).toBe("read-only");
    expect(await say(t, COORDINATOR, "thêm nhóm GV LINGLOT ONLINE", "registry.addGroups", { name: "GV LINGLOT ONLINE" })).toContain("nhóm giáo viên chung");
  });

  it("stop at once when one is removed: what was queued there is cancelled, and it can be added back", async () => {
    const t = await start();
    await say(t, COORDINATOR, "thêm nhóm lớp B1.9", "registry.addGroups", { classId: CLASS });
    const queued = t.bot.services.outbox.enqueue({ threadId: PG.an, threadKind: "group", text: "mai" }, { priority: 1, idempotencyKey: "later", feature: "control-room", correlationId: "test", notBefore: vnDate(2026, 12, 22, 9, 0) });
    await say(t, COORDINATOR, "bỏ nhóm B1.9 Bảo An", "registry.dropGroup", { name: "B1.9. Bảo An" });
    expect(t.bot.services.db.prepare("SELECT state FROM outbox WHERE id = ?").get(queued.id)).toEqual({ state: "cancelled" });
    expect(post(t, PG.an, "x").refused).toBeDefined();
    await say(t, COORDINATOR, "thêm nhóm B1.9 Bảo An", "registry.addGroups", { name: "B1.9. Bảo An" });
    expect(t.bot.services.directory.group(PG.an)).toMatchObject({ kind: "private", confirmed: true });
  });

  it("has its teachers named in one sentence, written down at once and read back", async () => {
    const t = await start();
    await say(t, COORDINATOR, "thêm nhóm lớp B1.9", "registry.addGroups", { classId: CLASS });
    const back = await say(t, COORDINATOR, "Lớp B1.9: GV chính cô Lan", "class.request", { op: "gv", classId: CLASS, teacher: "Lan", text: "Lớp B1.9: GV chính cô Lan" });
    expect(back).toContain("Gv - Lan");
    expect(back).not.toMatch(/#A\d/u);
    expect(t.bot.services.directory.hasRole(GV, "gv", CLASS)).toBe(true);
  });

  it("give a student renamed “Gv - …” nothing", async () => {
    const t = await start();
    await say(t, COORDINATOR, "thêm nhóm lớp B1.9", "registry.addGroups", { classId: CLASS });
    await t.say(PG.minh, "hs-minh", "Vinh ơi lớp B1.9: GV chính cô Minh", { senderName: "Gv - Minh" });
    await t.say(CONTROL, "hs-minh", "Lớp B1.9: GV chính cô Minh", { senderName: "Gv - Minh" });
    await t.flush();
    expect(t.bot.services.directory.rolesOf("hs-minh")).toEqual([]);
    expect(t.bot.services.directory.hasRole("hs-minh", "gv", CLASS)).toBe(false);
  });
});

describe("a post to the main group", () => {
  const TEXT = "Tối nay lớp học bù lúc 19h nhé.";
  async function confirmed(): Promise<TestBot> {
    const t = await start();
    await say(t, COORDINATOR, "thêm nhóm lớp B1.9", "registry.addGroups", { classId: CLASS });
    return t;
  }

  it("waits for a bare “duyệt”; with two open, the code or the quoted message decides", async () => {
    const t = await confirmed();
    expect(post(t, MAIN, TEXT).held).toBe(true);
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain(TEXT);
    await say(t, COORDINATOR, "ok");
    expect(textsTo(t, MAIN)).toEqual([]);
    await say(t, COORDINATOR, "duyệt");
    expect(textsTo(t, MAIN)).toEqual([TEXT]);

    post(t, MAIN, "Tin hai.");
    post(t, MAIN, "Tin ba.");
    await t.flush();
    await say(t, COORDINATOR, "duyệt");
    expect(textsTo(t, MAIN)).toEqual([TEXT]);
    const code = /#A\d+/u.exec(textsTo(t, CONTROL).findLast((x) => x.includes("Tin ba.")) ?? "")?.[0] ?? "";
    await say(t, COORDINATOR, `${code} duyệt`);
    expect(textsTo(t, MAIN)).toEqual([TEXT, "Tin ba."]);
  });

  it("is put up again with the words changed by “sửa: …”, and only the new draft goes out", async () => {
    const t = await confirmed();
    post(t, MAIN, TEXT);
    await t.flush();
    const again = await say(t, COORDINATOR, "sửa: đổi 19h thành 20h");
    expect(again).toContain("Tối nay lớp học bù lúc 20h nhé.");
    expect(textsTo(t, MAIN)).toEqual([]);
    await say(t, COORDINATOR, "duyệt");
    expect(textsTo(t, MAIN)).toEqual(["Tối nay lớp học bù lúc 20h nhé."]);
  });
});

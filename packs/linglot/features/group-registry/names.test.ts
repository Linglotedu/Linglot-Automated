import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type MemberInfo } from "@linglot/core";
import { calls, createTestBot, isTurn, messageOf, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, StudentStore } from "../../src/index.js";

/**
 * Groups settle by their plain name, with nobody asked, when somebody of the centre is in them; everything else is doubtful and goes
 * into one question a week. A name never moves a group, never takes another's place, and never makes a teachers' group a family's.
 */

const CONTROL = "control";
const BOSS = "bql-ha";
const TEACHER = "gv-lan";
const NOBODY = "u-la";
const CLASS = "B1.9";
/** Says `text` as the boss types it; the scripted AI picks `action` for it, as the real one would. */
async function tell(t: TestBot, text: string, action: string, args: Record<string, unknown> = {}): Promise<void> {
  t.ai.reply((i) => isTurn(i) && messageOf(i) === text, calls(action, args));
  await t.say(CONTROL, BOSS, text);
}

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

/** The class is on file with two children; `groups`: name → who is in it. The id of a group is its name. */
async function start(groups: Record<string, string[]>, o: { at?: Date; classes?: boolean } = {}): Promise<TestBot> {
  tb = await createTestBot({ pack: createLinglotPack(), start: o.at ?? vnDate(2026, 12, 21, 10, 0), modes: { "group-registry": "auto" }, heartbeatMs: 3_600_000 });
  const t = tb;
  const { db, directory } = t.bot.services;
  directory.grantRole(BOSS, "bql");
  if (o.classes !== false) {
    new ClassStore({ db, clock: t.clock, directory, emit: () => {} }).upsert(CLASS, { startDate: "2026-12-01" }, "test");
    new StudentStore(db, t.clock).addMany(CLASS, [{ name: "Đỗ Đức Minh", row: 1 }, { name: "Lê Bảo An", row: 2 }]);
  }
  t.channel.groups = [{ id: CONTROL, name: "Vận hành", memberCount: 2, memberIds: [BOSS, "u-phu"] }];
  for (const [name, who] of Object.entries(groups)) add(t, name, who);
  await t.run(10 * 60_000);
  return t;
}
function add(t: TestBot, name: string, who: string[], id = name): void {
  t.channel.groups.push({ id, name, memberCount: who.length + 1 });
  t.channel.members.set(id, who.map((x): MemberInfo => ({ id: x, displayName: x, isSelf: false })));
}
const group = (t: TestBot, id: string) => t.bot.services.directory.group(id);
const sync = async (t: TestBot): Promise<void> => {
  await tell(t, "đồng bộ nhóm", "registry.sync");
  await t.flush();
};
let n = 0;
const refused = (t: TestBot, id: string) => t.bot.services.outbox.enqueue({ threadId: id, threadKind: "group", text: "x" }, { priority: 1, idempotencyKey: `n${++n}`, feature: "control-room", correlationId: "t", cleared: "ask:1" }).refused;
const asked = (t: TestBot): string[] => t.channel.sent.filter((m) => m.threadId === CONTROL && (m.text ?? "").includes("chưa chắc, ")).map((m) => m.text ?? "");

describe("a plain name with somebody of the centre in the group", () => {
  it("is known the moment he is added, or when somebody writes there though nobody told him he was added", async () => {
    const t = await start({});
    add(t, "GV B1.9", [TEACHER, BOSS]);
    t.channel.deliver({ kind: "group", threadId: "GV B1.9", senderId: BOSS, groupEvent: { type: "created", name: "GV B1.9", memberIds: ["fake-account"] } });
    await t.flush();
    expect(group(t, "GV B1.9")).toMatchObject({ kind: "teachers", classId: CLASS, confirmed: true });

    await t.run(2 * 60_000);
    add(t, "B1.9 NHÓM CHÍNH", [TEACHER, BOSS]);
    await t.say("B1.9 NHÓM CHÍNH", "u-phu-huynh", "chào cả nhà");
    await t.flush();
    expect(group(t, "B1.9 NHÓM CHÍNH")).toMatchObject({ kind: "main", classId: CLASS, confirmed: true });
  });

  it("works at once, with no question: main, teachers, private and 1-1 groups, however they are written", async () => {
    const names = ["B1.9 NHÓM CHÍNH", "GV B1.9", "B1.9. Đức Minh", "B1.9 Lê Bảo An", "IELTS- MINH ANH 1-1", "IE8- NHÓM CHÍNH", "IE9- NHÓM CHÍNH- Linglot"];
    const t = await start({ "GV LINGLOT ONLINE": [BOSS, TEACHER], ...Object.fromEntries(names.map((x) => [x, [TEACHER, `u-${x}`]])) }, { at: vnDate(2026, 12, 21, 17, 0) });
    expect(names.map((x) => refused(t, x))).toEqual(names.map(() => undefined));
    expect(["IE8- NHÓM CHÍNH", "IE9- NHÓM CHÍNH- Linglot"].map((x) => [group(t, x)?.kind, group(t, x)?.classId])).toEqual([["main", "IE8"], ["main", "IE9"]]);
    expect(refused(t, "GV LINGLOT ONLINE")).toBe("read-only");
    await t.run(2 * 3_600_000);
    await t.flush();
    expect(asked(t)).toEqual([]);
    expect(t.bot.services.directory.unconfirmed()).toEqual([]);
  });

  it("asks at once and only once about a group he has a guess for, and registers it on a plain yes", async () => {
    const t = await start({ "GV B1.9": [NOBODY] });
    await t.run(40 * 60_000);
    const questions = () => t.channel.sent.filter((m) => m.threadId === CONTROL && (m.text ?? "").includes("“GV B1.9” là nhóm giáo viên lớp B1.9 phải không"));
    expect(questions()).toHaveLength(1);
    await tell(t, "ừ đúng rồi em", "registry.setGroup", { name: "GV B1.9", kind: "teachers", classId: CLASS });
    await t.flush();
    expect(group(t, "GV B1.9")).toMatchObject({ kind: "teachers", classId: CLASS, confirmed: true });
    await t.run(60 * 60_000);
    expect(questions()).toHaveLength(1);
  });

  it("needs that somebody: a stranger's “GV B1.9” gets nothing and is asked about, and settles once a teacher is in it", async () => {
    const t = await start({ "GV B1.9": [NOBODY] }, { at: vnDate(2026, 12, 21, 17, 0) });
    expect(refused(t, "GV B1.9")).toBe("not-confirmed");
    await t.run(2 * 3_600_000);
    await t.flush();
    expect(t.channel.sent.filter((m) => m.threadId === CONTROL).map((m) => m.text)).toEqual([expect.stringContaining("“GV B1.9” là nhóm giáo viên lớp B1.9 phải không")]);
    t.bot.services.directory.grantRole(NOBODY, "gv", { classId: CLASS });
    await t.run(15 * 60_000);
    expect(refused(t, "GV B1.9")).toBeUndefined();
  });

  it("is no proof for the staff group by its name alone: it vouches for nobody until somebody with a role is in it", async () => {
    const t = await start({ "GV LINGLOT ONLINE": [NOBODY, TEACHER], "B1.9 NHÓM CHÍNH": [TEACHER] });
    expect([group(t, "GV LINGLOT ONLINE")?.confirmed, group(t, "B1.9 NHÓM CHÍNH")?.confirmed]).toEqual([false, false]);
    await tell(t, "thêm nhóm GV LINGLOT ONLINE", "registry.addGroups", { name: "GV LINGLOT ONLINE" });
    await t.run(15 * 60_000);
    expect([group(t, "GV LINGLOT ONLINE")?.confirmed, group(t, "B1.9 NHÓM CHÍNH")?.confirmed]).toEqual([true, true]);
  });
});

describe("a place already taken", () => {
  it("is not given to a second group, even with a teacher in it: it is asked about, and the first goes on", async () => {
    const t = await start({ "GV B1.9": [BOSS], "B1.9. Đức Minh": [BOSS], "B1.9 NHÓM CHÍNH": [BOSS] });
    for (const x of ["gv b1.9", "B1.9 Đỗ Đức Minh", "B1.9 nhóm chính"]) add(t, x, [BOSS], `2 ${x}`);
    await sync(t);
    expect(["2 gv b1.9", "2 B1.9 Đỗ Đức Minh", "2 B1.9 nhóm chính"].map((x) => refused(t, x))).toEqual(["not-confirmed", "not-confirmed", "not-confirmed"]);
    expect(["GV B1.9", "B1.9. Đức Minh", "B1.9 NHÓM CHÍNH"].map((x) => refused(t, x))).toEqual([undefined, undefined, undefined]);
    const open = t.bot.services.db.prepare("SELECT group_id FROM f_group_registry_pending WHERE state = 'open' ORDER BY group_id").all() as { group_id: string }[];
    expect(open.map((x) => x.group_id).sort()).toEqual(["2 B1.9 nhóm chính", "2 B1.9 Đỗ Đức Minh", "2 gv b1.9"].sort());
  });
});

describe("a class or child not on file", () => {
  it("has its main group recognised, and nothing about a child goes to its teacher or private group", async () => {
    const t = await start({ "B2.7 NHÓM CHÍNH": [BOSS], "GV B2.7": [BOSS], "B2.7. Gia Hân": [BOSS] }, { classes: false });
    expect(group(t, "B2.7 NHÓM CHÍNH")).toMatchObject({ kind: "main", classId: "B2.7", confirmed: true });
    expect(group(t, "B2.7. Gia Hân")?.subjectId).toBeUndefined();
    // Every weekday reminder time passes: with no class and no child on file there is nobody to write about.
    for (const f of ["nudges", "reminders", "teacher-watch", "weekly-stats", "friday-progress"]) t.bot.services.modes.set(f, "auto", { kind: "admin-page" }, "test");
    await t.run(12 * 3_600_000);
    await t.flush();
    expect(t.channel.sent.filter((m) => m.threadId.includes("B2.7"))).toEqual([]);
    // The list comes and names the child: the group is that child's from now on.
    const { db, directory } = t.bot.services;
    new ClassStore({ db, clock: t.clock, directory, emit: () => {} }).upsert("B2.7", {}, "test");
    const [han] = new StudentStore(db, t.clock).addMany("B2.7", [{ name: "Trần Gia Hân", row: 1 }]);
    await sync(t);
    expect(group(t, "B2.7. Gia Hân")).toMatchObject({ subjectId: han?.id, confirmed: true });
  });
});

describe("teachers' groups of 1-1 learners", () => {
  it("are never a family's group: they go with the learner's chat by name, and without one they are asked about", async () => {
    const t = await start({ "GV- MINH ANH 1-1": [BOSS], "IELTS- MINH ANH 1-1": [BOSS], "GV Quốc Huy 1-1": [BOSS] }, { at: vnDate(2026, 12, 21, 17, 0) });
    expect(group(t, "GV- MINH ANH 1-1")).toMatchObject({ kind: "teachers", confirmed: true });
    expect(group(t, "IELTS- MINH ANH 1-1")).toMatchObject({ kind: "one_to_one", confirmed: true });
    expect(refused(t, "GV Quốc Huy 1-1")).toBe("not-confirmed");
    await t.run(2 * 3_600_000);
    await t.flush();
    expect(asked(t)).toEqual([expect.stringContaining("Nhóm “GV Quốc Huy 1-1” là nhóm giáo viên của một bạn học 1-1 phải không ạ?")]);
  });

  it("stored as a 1-1 chat by an earlier version are read again; one a person confirmed keeps the person's word", async () => {
    const t = await start({ "IELTS- MINH ANH 1-1": [BOSS] });
    const d = t.bot.services.directory;
    for (const [id, source] of [["GV Minh Anh 1-1", "rule"], ["GV Quốc Huy 1-1", "person"]] as const) {
      add(t, id, [BOSS]);
      d.upsertGroup({ zaloId: id, name: id, memberCount: 2 });
      d.classifyGroup(id, { kind: "one_to_one", confidence: 1, evidence: { source, detail: "test", at: t.clock.now() } });
    }
    await sync(t);
    expect(group(t, "GV Minh Anh 1-1")).toMatchObject({ kind: "teachers", confirmed: true });
    expect(group(t, "GV Quốc Huy 1-1")).toMatchObject({ kind: "one_to_one", confirmed: true });
  });
});

describe("a general yes to the question", () => {
  const yes = (t: TestBot) => t.bot.services.commands.run({ action: "registry.addGroups", args: { asked: true }, requester: { kind: "person", zaloId: BOSS, threadId: CONTROL }, reason: "test" });

  it("confirms the groups named in the latest message that went out, never one found since, and never the staff group", async () => {
    const t = await start({ "GV B1.9": [NOBODY], "B1.9 NHÓM CHÍNH": [NOBODY] }, { at: vnDate(2026, 12, 21, 16, 0) });
    await yes(t);
    expect(group(t, "GV B1.9")?.confirmed).toBe(false); // nothing was asked yet
    await t.run(3 * 3_600_000);
    await t.flush();
    expect(asked(t)).toHaveLength(1);
    add(t, "GV B2.2", [NOBODY]);
    add(t, "GV LINGLOT ONLINE", [NOBODY]);
    await sync(t);
    await yes(t);
    expect(["GV B1.9", "B1.9 NHÓM CHÍNH", "GV B2.2", "GV LINGLOT ONLINE"].map((x) => group(t, x)?.confirmed)).toEqual([true, true, false, false]);
  });

  it("does not cover the staff group even when it was asked about: it is named by the person", async () => {
    const t = await start({ "GV LINGLOT ONLINE": [NOBODY] }, { at: vnDate(2026, 12, 21, 16, 0) });
    await t.run(3 * 3_600_000);
    await t.flush();
    expect(asked(t)).toEqual([expect.stringContaining("nhóm giáo viên chung của trung tâm không ạ?")]);
    await yes(t);
    expect(group(t, "GV LINGLOT ONLINE")?.confirmed).toBe(false);
    await tell(t, "thêm nhóm GV LINGLOT ONLINE", "registry.addGroups", { name: "GV LINGLOT ONLINE" });
    expect(group(t, "GV LINGLOT ONLINE")?.confirmed).toBe(true);
  });
});

describe("somebody who works with the class", () => {
  it("vouches for its other groups, and counts as its staff; a name that fits a child does not vouch by itself", async () => {
    const t = await start({ "GV B1.9": [TEACHER, BOSS], "B1.9 - Đỗ Đức Minh": [TEACHER], "B1.9 - Lê Bảo An": [NOBODY] });
    expect(group(t, "B1.9 - Đỗ Đức Minh")).toMatchObject({ kind: "private", confirmed: true });
    expect(group(t, "B1.9 - Lê Bảo An")?.confirmed).toBe(false);
  });
});

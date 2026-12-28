import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type MemberInfo } from "@linglot/core";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import type { Ctx } from "../src/common.js";
import { ClassBooks } from "../src/domain/keys.js";
import { ClassStore, createLinglotPack, StudentStore } from "../src/index.js";
import { addKey, BOOK, isRead, KEY_24, read24, sendPhoto, sentTo, textsTo, until, type Marking } from "./fixtures/marking-bot.js";

/**
 * A class of one learner, "Minh Anh 1-1": there as soon as somebody speaks of it, with the learner as its only student and the two
 * groups named after them; from then on it is worked with like any other class, in the learner's one chat.
 */

const CONTROL = "control";
const BOSS = "bql-ha";
const CHAT = "IELTS- MINH ANH 1-1";
const TEACHERS = "GV Minh Anh 1-1";
const CLASS = "Minh Anh 1-1";
const OTHER = "B1.9. Nguyễn Minh Anh";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

/** The two groups of the learner, and a group class with a namesake; the id of a group is its name. */
async function start(o: { at?: Date; other?: string } = {}): Promise<TestBot> {
  tb = await createTestBot({ pack: createLinglotPack(), start: o.at ?? vnDate(2026, 12, 21, 10, 0), heartbeatMs: 3_600_000 });
  const t = tb;
  const { db, directory } = t.bot.services;
  directory.grantRole(BOSS, "bql");
  new ClassStore({ db, clock: t.clock, directory, emit: () => {} }).upsert("B1.9", { startDate: "2026-12-01" }, "test");
  new StudentStore(db, t.clock).addMany("B1.9", [{ name: "Nguyễn Minh Anh", row: 1 }, { name: "Lê Bảo An", row: 2 }]);
  t.channel.groups = [{ id: CONTROL, name: "Vận hành", memberCount: 2, memberIds: [BOSS, "u-phu"] }];
  for (const [name, who] of [[CHAT, [BOSS, "gv-lan", "hs-minh-anh"]], [TEACHERS, [BOSS, "gv-lan"]], [o.other ?? OTHER, [BOSS, "ph-khac"]]] as const) {
    t.channel.groups.push({ id: name, name, memberCount: who.length + 1 });
    t.channel.members.set(name, who.map((x): MemberInfo => ({ id: x, displayName: x, isSelf: false })));
  }
  await t.run(10 * 60_000);
  return t;
}

const run = (t: TestBot, action: string, args: Record<string, unknown>) =>
  t.bot.services.commands.run({ action, args: { ...args, nonce: `${action}-${Math.random()}` }, requester: { kind: "person", zaloId: BOSS, threadId: CONTROL }, reason: "test" });
const pack = (t: TestBot): Ctx["pack"] => (t.bot.services.plugins.ctxOf("group-registry") as unknown as Ctx).pack;
const group = (t: TestBot, id: string) => t.bot.services.directory.group(id);

describe("a class of one learner", () => {
  it("is there when somebody speaks of it: the learner is its student, both groups are its own, a namesake keeps theirs", async () => {
    const t = await start();
    expect(group(t, CHAT)).toMatchObject({ kind: "one_to_one", confirmed: true });
    const out = await run(t, "class.read", { classId: "lớp kèm 1-1 minh anh" });
    expect(out.status).toBe("done");
    expect(pack(t).classes.get(CLASS)).toMatchObject({ kind: "one_to_one", level: "IELTS" });
    const [learner, ...more] = pack(t).students.list(CLASS);
    expect(more).toEqual([]);
    expect(learner?.name).toBe("Minh Anh");
    expect(group(t, CHAT)).toMatchObject({ kind: "one_to_one", classId: CLASS, subjectId: learner?.id, confirmed: true });
    expect(group(t, TEACHERS)).toMatchObject({ kind: "teachers", classId: CLASS, confirmed: true });
    expect(group(t, OTHER)).toMatchObject({ kind: "private", classId: "B1.9", confirmed: true });
    expect(pack(t).students.get(group(t, OTHER)?.subjectId ?? "")?.name).toBe("Nguyễn Minh Anh");
    expect(pack(t).families.familyOf(learner?.id ?? "")?.threadId).toBe(CHAT);
    expect(out.messageVi).not.toContain("nhóm chính");
  });

  it("leaves the chat of another learner alone whose name differs in accents only", async () => {
    const other = "IELTS- MINH ÁNH 1-1";
    const t = await start({ other });
    await run(t, "class.read", { classId: CLASS });
    const [learner] = pack(t).students.list(CLASS);
    expect(pack(t).families.familyOf(learner?.id ?? "")?.threadId).toBe(CHAT);
    expect(group(t, TEACHERS)?.classId).toBe(CLASS);
    expect([group(t, other)?.classId, group(t, other)?.subjectId]).toEqual([undefined, undefined]);
  });

  it("says which learners he knows when he is in no such group, and makes nothing", async () => {
    const t = await start();
    const out = await run(t, "class.read", { classId: "Quốc Huy 1-1" });
    expect(out.messageVi).toContain("chưa ở nhóm kèm 1-1 nào của Quốc Huy");
    expect(out.messageVi).toContain("Minh Anh 1-1");
    expect(pack(t).classes.list().map((c) => c.id)).toEqual(["B1.9"]);
  });

  it("is started and worked with like any class, in the one chat: nothing there twice, nothing that speaks to a whole class", async () => {
    const t = await start();
    await run(t, "class.read", { classId: CLASS });
    const p = pack(t);
    p.classes.upsert(CLASS, { gvId: "gv-lan", startDate: "2026-12-14" }, "test");
    p.classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 90 }], "2026-12-14", "test");
    p.calendar.generate(CLASS, "2026-12-21", 14);
    p.weeks.addAssignment({ classId: CLASS, isoWeek: "2026-W52", kind: "workbook", title: "Workbook trang 24", dueAt: vnDate(2026, 12, 22, 23, 59) });
    new ClassBooks({ db: t.bot.services.db, clock: t.clock, configured: () => ({}) }).set(CLASS, BOOK, "gv-lan");
    const w: Marking = { t, ctx: t.bot.services.plugins.ctxOf("grading") as unknown as Marking["ctx"], minh: "", an: "" };
    addKey(w, 24, KEY_24);
    t.ai.reply(isRead, read24());

    t.ai.reply(hears(/bat dau voi lop kem/u), calls("vinh.start", { classes: ["lớp kèm 1-1 minh anh"] }));
    await t.say(CONTROL, BOSS, "Vinh bắt đầu với lớp kèm Minh Anh nhé");
    await t.flush();
    await t.say(CONTROL, BOSS, "ok em");
    await until(w, 21, 10, 15);
    const [question, started] = textsTo(t, CONTROL).slice(-2);
    expect(question).toContain("bắt đầu làm thật cho riêng lớp Minh Anh 1-1");
    expect(started).toContain("bắt đầu rồi ạ, cho riêng lớp Minh Anh 1-1: 1 nhóm giáo viên, 1 nhóm riêng.");
    expect(`${question}${started}`).not.toContain("nhóm chính");

    /** To a time of the week, without what the jobs do in between. */
    const leap = (d: number, h: number, m: number) => t.clock.leap(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());

    // The learner's question goes to the 1-1 teachers' group.
    await leap(22, 15, 0);
    await t.bot.services.commands.run({ action: "family.notice", args: { kind: "question", text: "Bài 3 làm trang nào ạ?", topic: "homework", nonce: "q" }, requester: { kind: "person", zaloId: "hs-minh-anh", threadId: CHAT }, reason: "test" });
    await until(w, 22, 15, 10);
    expect(textsTo(t, TEACHERS)).toEqual([expect.stringContaining("Bài 3 làm trang nào ạ?")]);

    // The evening of the lesson: the lesson, and what is missing.
    await leap(22, 19, 25);
    await until(w, 22, 20, 0);
    expect(textsTo(t, CHAT)).toEqual(["Em nhớ lịch học hôm nay nhé!", expect.stringContaining("em còn thiếu Workbook")]);

    // The Workbook is marked and goes to the teachers, who pass it on.
    await sendPhoto(t, CHAT, "hs-minh-anh", 1);
    await until(w, 22, 21, 0);
    expect(sentTo(t, TEACHERS).filter((m) => (m.images?.length ?? 0) > 0).map((m) => m.text)).toEqual([expect.stringContaining("Bài Workbook của Minh Anh em chấm xong rồi ạ, 10 điểm.")]);
    await leap(23, 9, 0);
    await sendPhoto(t, CHAT, "gv-lan", 50, "Cô gửi bài nhé");
    await until(w, 23, 9, 10);
    expect(p.gradings.waiting(CLASS)).toEqual([]);

    // Friday brings no table, Monday one of one row, in the same chat, with no private note after it and no turn of marking by hand.
    const before = textsTo(t, CHAT).length;
    await leap(25, 20, 25);
    await until(w, 25, 21, 10);
    await leap(28, 7, 58);
    await until(w, 28, 8, 58);
    expect(textsTo(t, CHAT).slice(before).filter((x) => /tạm tính|Thống kê/u.test(x))).toEqual([]);
    expect(textsTo(t, TEACHERS).filter((x) => x.includes("chấm tay"))).toEqual([]);
    const sunday = textsTo(t, CHAT).length;
    await until(w, 28, 11, 10);
    expect(textsTo(t, CHAT).slice(sunday)).toEqual([expect.stringMatching(/^Thống kê bài tập lớp Minh Anh 1-1, tuần 21\/12 - 27\/12\.\s+Tuần mới em tiếp tục cố gắng nhé\.\s*$/u)]);
  }, 120_000);
});

import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type ActionInfo, type AiInput, type CommandOutcome, type Requester } from "@linglot/core";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { normalClassId } from "../src/class-id.js";
import { onlyMorning, readClock, readDate } from "../src/domain/when.js";
import { readMoment } from "../features/notebook/reminders.js";
import { createLinglotPack } from "../src/index.js";

/**
 * The centre on its first day: nobody has set up a class, no list of students, no group confirmed. The management talks to
 * Vinh all the same, so every tool must cope: do the sensible thing or say what is missing, never send the person away with
 * "check the code" or a command to retype, and never lose what they said. A new staff tool fails here until it has a line.
 */

const BOSS = "bql-ha";
const TEACHER = "gv-lan";
const boss: Requester = { kind: "person", zaloId: BOSS, threadId: BOSS };
const teacher: Requester = { kind: "person", zaloId: TEACHER, threadId: TEACHER };

/** One plain call of each tool the management is offered, about a class nobody has set up. */
const CALLS: Record<string, Record<string, unknown>> = {
  "ai.spend": {},
  "class.read": { classId: "IE8" },
  "class.request": { op: "slots", classId: "IE8", text: "IE8 học tối thứ 3 với thứ 5 lúc 8 rưỡi nhé", days: ["thứ 3 8 rưỡi tối", "thứ 5 8 rưỡi tối"] },
  "class.open": { classId: "ie 8" },
  "class.show": { classId: "ie 8" },
  "control.broadcast": { targets: "lớp IE8", text: "Mai cả lớp nghỉ nhé" },
  "control.cancelHeld": {},
  "control.dropRequest": { code: "#A9" },
  "control.help": {},
  "control.resumeSending": {},
  "control.sentToday": { classId: "IE8" },
  "control.status": {},
  "control.stopSending": {},
  "exam.schedule": { classId: "IE8", kind: "midterm", when: "next-week" },
  "family.relay": { classId: "IE8", student: "An", text: "Tuần này con làm bài tốt lắm" },
  "family.voice": { classId: "IE8", students: ["An"], on: false },
  "fees.collected": { classId: "IE8" },
  "flag.close": { classId: "IE8", student: "An" },
  "flag.reminded": { classId: "IE8", student: "An" },
  "flags.list": { classId: "IE8" },
  "handmarked.done": { classId: "IE8", student: "An" },
  "handmarked.set": { classId: "IE8", students: ["An"] },
  "handmarked.who": { classId: "IE8" },
  "handoff.answer": { code: 7, text: "Thứ 6 lớp học bù nhé" },
  "handoff.settled": { code: 7 },
  "homework.missing": { classId: "IE8" },
  "homework.remindClass": { classId: "IE8" },
  "homework.remindStudent": {},
  "homework.sendLinks": { classId: "IE8" },
  "howto.staff": { classId: "IE8" },
  "lapse.confirm": { person: "cô Lan", date: "hôm qua" },
  "lapse.dismiss": { numbers: [2], reason: "mất điện" },
  "lapses.list": { person: "cô Lan" },
  "lapses.week": {},
  "makeup.done": { classId: "IE8", student: "An" },
  "makeup.list": { classId: "IE8" },
  "makeup.order": { student: "An", lessons: 1 },
  "memory.list": { about: "chuyện nghỉ Tết" },
  "memory.update": { text: "lớp IE8 nhắc bài lúc 8 rưỡi tối" },
  "notebook.answer": { questionId: 9, answer: "tuần sau thi" },
  "notebook.tell": { classId: "IE8", text: "Mai mình họp lúc 19h ạ." },
  "notebook.ask": { who: "giáo viên lớp IE8", text: "Tuần sau lớp có thi không?" },
  "notebook.list": {},
  "notebook.note": { text: "Chưa làm được slide" },
  "notebook.remind": { text: "gọi phụ huynh bạn Minh", at: "mai 8h sáng" },
  "notebook.reminders": {},
  "notebook.unremind": { about: "gọi phụ huynh" },
  "posts.check": { what: "homework-plan" },
  "progress.overview": {},
  "registry.addGroups": { classId: "IE8" },
  "registry.agreeGroups": {},
  "registry.changeStudents": { classId: "IE8", leave: ["An"] },
  "registry.dropGroup": { name: "IE8 Nguyễn An" },
  "registry.importRoster": { classId: "IE8" },
  "class.students": { classId: "IE8" },
  "registry.listUnmatched": {},
  "registry.setGroup": { name: "Học vui", kind: "main", classId: "IE8" },
  "registry.sync": {},
  "report.monthly": { month: 12, year: 2027 },
  "results.drop": { classId: "IE8", source: "web" },
  "scores.enter": { classId: "IE8", kind: "workbook", scores: "An 8, Minh 9" },
  "staff.list": { classId: "IE8" },
  "staff.remind": { classId: "IE8" },
  "staff.request": { op: "assign", role: "chuyen_mon", scope: "khối B2", name: "cô Hạnh" },
  "sheet.edit": { classId: "IE8", tab: "DANH SÁCH", cells: [{ cell: "B4", value: "An" }] },
  "sheet.open": { classId: "IE8" },
  "site.open": { classId: "IE8", student: "An" },
  "student.open": { classId: "IE8", student: "An" },
  "stats.correct": { classId: "IE8", student: "An", kind: "workbook", value: "9" },
  "stats.file": {},
  "stats.seen": { classId: "IE8" },
  "stats.status": { classId: "IE8" },
  "student.absent": { classId: "IE8", student: "An", text: "bạn An lớp chị ốm nghỉ tối nay" },
  "student.pause": { classId: "IE8", student: "An", until: "hết tuần" },
  "student.resume": { classId: "IE8", student: "An" },
  "submission.extend": { classId: "IE8", student: "An", until: "chủ nhật" },
  "submission.mark": { classId: "IE8", student: "An", kind: "workbook" },
  "tests.status": { classId: "IE8" },
  "vinh.pause": {},
  "vinh.start": { classes: ["IE8"] },
  "watch.unanswered": { classId: "IE8" },
  "week.summary": {},
  "zalo.open": {},
  "zalo.sent": {},
  "zalo.unsend": { group: "IE8" },
};

/** What a person must never read: to check a code, to type or repeat a command, that nothing was kept. */
const SENT_AWAY = [
  /kiểm tra lại (?:mã|ngày|giúp)/iu, /xem lại mã/iu, /không thấy lớp/iu, /chưa (?:lưu|ghi|sửa|đổi) gì/iu, /không có gì thay đổi/iu, /gõ (?:đúng|lại|“)/iu, /(?:nhắn|gõ|trả lời) “[^”]*<[^”]*”/iu,
  /ví dụ “/iu, /mẫu này/iu, /cannot find (?:an active )?class/iu, /check the (?:class )?code/iu, /nothing (?:was|has been) (?:saved|stored|recorded|changed)/iu, /nothing changed/iu, /please type/iu, /type “/iu, /e\.g\. “/iu,
];
const text = (o: CommandOutcome): string => `${o.messageVi ?? ""}\n${o.messageEn ?? ""}`;
const dataOf = (o: CommandOutcome): Record<string, unknown> => (o.result?.data ?? {}) as Record<string, unknown>;

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

/** `only`: these features alone, for a test that lets days go by. */
async function emptyCentre(only?: string[]): Promise<TestBot> {
  const pack = createLinglotPack();
  tb = await createTestBot({ pack, start: vnDate(2026, 12, 21, 10, 0), modes: Object.fromEntries(pack.features.filter((f) => only === undefined || only.includes(f.id)).map((f) => [f.id, "auto"] as const)), heartbeatMs: 3_600_000, ...(only ? { enabled: only } : {}) });
  const { directory } = tb.bot.services;
  directory.grantRole(BOSS, "bql");
  directory.grantRole(TEACHER, "gv", { classId: "IE8" });
  return tb;
}
const run = (t: TestBot, action: string, args: Record<string, unknown>, who: Requester = boss): Promise<CommandOutcome> => t.bot.services.commands.run({ action, args, requester: who, reason: "conversation, message m-1", agreed: true });
/** As the conversation runs a tool that stays inside: nobody was asked anything. */
const say = (t: TestBot, action: string, args: Record<string, unknown>, who: Requester = boss): Promise<CommandOutcome> => t.bot.services.commands.run({ action, args, requester: who, reason: "conversation, message m-1" });
const offered = (t: TestBot, who: Requester = boss): string[] =>
  t.bot.services.commands.summaries(who).filter((s) => s.hidden !== true && s.family === undefined && s.outsider !== true).map((s) => s.id).sort();
const rows = (t: TestBot, sql: string): Record<string, unknown>[] => t.bot.services.db.prepare(sql).all() as Record<string, unknown>[];

describe("every staff tool copes with a centre nobody has set up", () => {
  it("answers each plain call without sending the person away, and keeps what it could not act on", async () => {
    const t = await emptyCentre();
    expect(offered(t), "a tool the management is offered has no plain call here (or a call is of no tool any more)").toEqual(Object.keys(CALLS).sort());
    const wrong: string[] = [];
    for (const id of offered(t)) {
      const o = await run(t, id, CALLS[id] ?? {});
      const d = dataOf(o);
      if (o.status !== "done") wrong.push(`${id}: ${o.status}`);
      for (const re of SENT_AWAY) if (re.test(text(o))) wrong.push(`${id}: ${String(re)}: ${text(o)}`);
      if (d.ok === false && (typeof d.why !== "string" || d.why === "")) wrong.push(`${id}: not done, and no why`);
      if (d.keep !== undefined) wrong.push(`${id}: an inner mark reached the conversation`);
    }
    expect(wrong).toEqual([]);
    // A mark for a class with no list is not lost: it stands on the problem list.
    const waits = rows(t, "SELECT what FROM f_notebook_notes WHERE class_id = 'IE8' AND kind = 'tool' AND status = 'new'").map((r) => String(r.what));
    expect(waits.some((x) => x.includes("danh sách học viên"))).toBe(true);
    expect(rows(t, "SELECT id FROM p_linglot_classes")).toEqual([{ id: "IE8" }]);
  });

  it("has a tool at hand as soon as an answer names it, whatever part it belongs to", async () => {
    const t = await emptyCentre();
    const atHand: boolean[] = [];
    t.ai.reply(hears(/co nhung ai/), (i: AiInput) => {
      atHand.push(/^- registry\W+importRoster: /mu.test(i.system ?? ""));
      return calls("class.students", { classId: "IE8" })(i);
    });
    await t.say(BOSS, BOSS, "IE8 có những ai em", { threadKind: "user" });
    await t.flush();
    expect(atHand).toEqual([false, true]);
  });

  it("calls only an impossible code unknown, with the closest classes, whatever the tool", async () => {
    const t = await emptyCentre();
    t.bot.services.directory.upsertGroup({ zaloId: "g-b19", name: "B1.9 NHÓM CHÍNH", memberCount: 9 });
    await run(t, "class.request", { op: "length", classId: "B1.9", text: "B1.9 có 24 buổi", sessions: 24 });
    for (const id of offered(t)) {
      const args = CALLS[id] ?? {};
      if (typeof args.classId !== "string") continue;
      const o = await run(t, id, { ...args, classId: "Z1.9" });
      expect(o.status, id).toBe("done");
      expect(o.messageVi, id).toContain("không có lớp Z1.9");
      expect(dataOf(o), id).toMatchObject({ ok: false, unknownClass: "Z1.9", closest: ["B1.9"] });
    }
    // "Khóa mới của khối B2 học 26 buổi" is no class either: something to remember for the whole level.
    expect(dataOf(await run(t, "class.request", { op: "length", classId: "B2", text: "khóa mới của khối B2 học 26 buổi", sessions: 26 }))).toMatchObject({ ok: false, need: expect.stringContaining("memory.update") as unknown });
    expect(rows(t, "SELECT id FROM p_linglot_classes")).toEqual([{ id: "B1.9" }]);
  });
});

describe("what the management says about a class nobody has set up", () => {
  it("sets the class up from plain sentences: sessions, days, a day off, who teaches", async () => {
    const t = await emptyCentre();
    expect((await run(t, "class.request", { op: "opening", classId: "IE8", text: "IE8 has 28 sessions", sessions: 28 })).messageVi).toContain("28 buổi");
    await run(t, "class.request", { op: "slots", classId: "IE8", text: "thứ 3 với thứ 7 nhé", days: ["thứ 3 8 rưỡi tối", "thứ 7 9h"] });
    await run(t, "class.request", { op: "cancel", classId: "IE8", text: "IE8 mai nghỉ nhé", date: "mai" });
    expect(rows(t, "SELECT id, level, cycle_length FROM p_linglot_classes")).toEqual([{ id: "IE8", level: "IELTS", cycle_length: 28 }]);
    expect(rows(t, "SELECT weekday, start FROM p_linglot_class_slots ORDER BY weekday")).toEqual([{ weekday: 2, start: "20:30" }, { weekday: 6, start: "09:00" }]);
    expect(rows(t, "SELECT status FROM p_linglot_sessions WHERE date = '2026-12-22'")).toEqual([{ status: "cancelled" }]);

  });

  it("does all a sentence says at once, with one answer; a name nobody on Zalo has yet is kept and matched later", async () => {
    const t = await emptyCentre();
    const o = await say(t, "class.request", { op: "slots", classId: "B1.9", text: "Lớp B1.9 học thứ 3 với thứ 6 lúc 8h tối, cô Mai dạy, trợ giảng cô Lan", days: ["thứ 3 8h tối", "thứ 6 8h tối"], teacher: "cô Mai", assistant: "cô Lan" });
    expect(o.status).toBe("done");
    expect(dataOf(o)).toMatchObject({ notOnZaloYet: ["cô Mai", "cô Lan"] });
    expect(o.messageVi?.match(/đổi lại thì/gu)).toHaveLength(1);
    expect(rows(t, "SELECT weekday, start FROM p_linglot_class_slots ORDER BY weekday")).toEqual([{ weekday: 2, start: "20:00" }, { weekday: 5, start: "20:00" }]);
    expect((await say(t, "class.show", { classId: "B1.9" })).messageVi).toContain("cô Mai (chưa thấy trên Zalo)");
    const off = await say(t, "class.request", { op: "cancel", classId: "B1.9", text: "Thứ 6 này B1.9 nghỉ nhé, cô Mai bận", date: "thứ 6 này", reason: "cô Mai bận" });
    expect(off.status).toBe("done");
    expect(rows(t, "SELECT status, cancel_reason FROM p_linglot_sessions WHERE date = '2026-12-25'")).toMatchObject([{ status: "cancelled" }]);
    expect(rows(t, "SELECT id FROM asks WHERE state = 'open'")).toEqual([]);
    expect(rows(t, "SELECT role FROM f_classes_timetable_names ORDER BY role")).toEqual([{ role: "gv" }, { role: "ta" }]);

    t.bot.services.directory.upsertGroup({ zaloId: "g-gv", name: "GV LINGLOT ONLINE", memberCount: 3 });
    t.bot.services.directory.classifyGroup("g-gv", { kind: "staff", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    t.channel.groups.push({ id: "g-gv", name: "GV LINGLOT ONLINE", memberCount: 3 });
    t.channel.members.set("g-gv", [{ id: "z-mai", displayName: "Gv - Trần Mai", isSelf: false }]);
    await t.run(70 * 60_000);
    expect(rows(t, "SELECT gv_id FROM p_linglot_classes WHERE id = 'B1.9'")).toEqual([{ gv_id: "z-mai" }]);
    expect(rows(t, "SELECT role FROM f_classes_timetable_names")).toEqual([{ role: "ta" }]);
    await t.flush();
    expect(t.channel.sent.some((m) => m.threadId === "control" && (m.text ?? "").includes("Gv - Trần Mai"))).toBe(true);
  });

  it("asks nobody about what stays inside, and still asks before anything reaches a family, a class or another person, or gives a role", async () => {
    const t = await emptyCentre();
    const asks = offered(t).filter((id) => {
      const i = t.bot.services.commands.info(id) as ActionInfo;
      return i.readOnly !== true && (i.bookkeeping !== true || i.asksFirst === true);
    });
    expect(asks).toEqual(["control.broadcast", "control.cancelHeld", "control.resumeSending", "family.relay", "handoff.answer", "homework.remindClass", "homework.remindStudent", "homework.sendLinks", "makeup.order", "staff.remind", "staff.request", "submission.extend", "vinh.start"]);
    // A teacher may not decide the link of the lesson alone: that still goes to the management.
    const link = await say(t, "class.request", { op: "zoom", classId: "IE8", text: "IE8 link phòng học https://zoom.us/j/123456" }, teacher);
    expect(link.messageVi).toContain("chờ ban quản lý duyệt");
  });

  it("keeps a day off said before there is a timetable, and makes no lesson on it later", async () => {
    const t = await emptyCentre();
    await run(t, "class.request", { op: "cancel", classId: "B1.9", text: "B1.9 thứ 4 tuần này nghỉ", date: "thứ 4 tuần này" });
    await run(t, "class.request", { op: "slots", classId: "B1.9", text: "B1.9 học thứ 4 lúc 20h", days: ["thứ 4 20h"] });
    expect(rows(t, "SELECT date, status FROM p_linglot_sessions WHERE class_id = 'B1.9' AND date < '2026-12-31' ORDER BY date")).toEqual([{ date: "2026-12-30", status: "planned" }]);
  });

  it("no longer waits for what was done after all", async () => {
    const t = await emptyCentre();
    const waiting = (): number => rows(t, "SELECT id FROM f_notebook_notes WHERE kind = 'tool' AND status = 'new'").length;
    await run(t, "class.request", { op: "slots", classId: "IE8", text: "IE8 đổi lịch" });
    expect(waiting()).toBe(1);
    await run(t, "class.request", { op: "slots", classId: "IE8", text: "IE8 học thứ 3 lúc 20h", days: ["thứ 3 20h"] });
    expect(waiting()).toBe(0);
  });

  it("goes on for the class's teacher, and gives anyone else a plain fact", async () => {
    const t = await emptyCentre();
    const own = await run(t, "tests.status", { classId: "IE8" }, teacher);
    expect(dataOf(own)).toMatchObject({ classId: "IE8", notEnteredYet: expect.arrayContaining(["lịch học"]) as string[] });
    const other = await run(t, "tests.status", { classId: "B2.2" }, teacher);
    expect(dataOf(other)).toMatchObject({ ok: false, why: "không phải lớp của người hỏi" });
    // Nobody's word sets up a class that is not theirs.
    await run(t, "exam.schedule", { classId: "B2.2", when: "next-week" }, teacher);
    expect(rows(t, "SELECT id FROM p_linglot_classes")).toEqual([]);
  });

  it("keeps it in trial mode too", async () => {
    const t = await emptyCentre();
    t.bot.services.modes.set("classes-timetable", "shadow", { kind: "admin-page" }, "test");
    await run(t, "class.request", { op: "length", classId: "IE8", text: "IE8 có 28 buổi", sessions: 28 });
    expect(rows(t, "SELECT id FROM p_linglot_classes")).toEqual([{ id: "IE8" }]);
  });
});

describe("students as teachers name them", () => {
  it("finds a child by first name, nickname or with a slip, and asks between two", async () => {
    const t = await emptyCentre();
    await run(t, "class.request", { op: "length", classId: "IE8", text: "IE8 có 28 buổi", sessions: 28 });
    const add = t.bot.services.db.prepare("INSERT INTO p_linglot_students (id, class_id, name, sheet_row, active, created_at, updated_at) VALUES (?, 'IE8', ?, ?, 1, '2026-12-21', '2026-12-21')");
    ["Nguyễn Gia Bảo", "Lê Minh Khôi", "Trần Hà An", "Phạm Bình An"].forEach((n, i) => add.run(`s${i}`, n, i + 2));
    t.ai.reply(/\nTOLD:\n/u, { gist: "", missed: "", told: "", wrong: false, kind: "nickname", tool: "", setting: "", value: "Bin", left: "", who: "bạn Bảo", scope: "IE8", until: "", internal: false, ids: [] });
    await run(t, "memory.update", { text: "Bạn Bảo lớp IE8 ở nhà gọi là Bin" });
    const paused = async (student: string): Promise<CommandOutcome> => run(t, "student.pause", { classId: "IE8", student, until: "chủ nhật" });
    expect((await paused("bin")).messageVi).toContain("Nguyễn Gia Bảo");
    expect((await paused("em khoi")).messageVi).toContain("Lê Minh Khôi");
    expect((await paused("minh khooi")).messageVi).toContain("Lê Minh Khôi");
    await say(t, "class.request", { op: "slots", classId: "IE8", text: "IE8 học thứ 2 lúc 20h", days: ["thứ 2 20h"] });
    const away = await say(t, "student.absent", { classId: "IE8", student: "Khôi", text: "bạn Khôi lớp chị ốm nghỉ tối nay", date: "tối nay" }, teacher);
    expect(away.messageVi).toContain("Lê Minh Khôi lớp IE8 nghỉ có phép ngày 21/12");
    expect(rows(t, "SELECT session_id, student_id, present, excused FROM p_linglot_absences")).toEqual([{ session_id: "IE8-2026-12-21-2000", student_id: "s1", present: 0, excused: 1 }]);
    expect(dataOf(await paused("An"))).toMatchObject({ ok: false, candidates: ["Trần Hà An", "Phạm Bình An"], noted: true });
  });
});

describe("reminders colleagues ask for", () => {
  const texts = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread && (m.text ?? "").includes("nhắc:")).map((m) => m.text ?? "");

  it("says it once, where and when it was asked, also after a restart", async () => {
    const t = await emptyCentre(["notebook"]);
    const o = await say(t, "notebook.remind", { text: "gọi phụ huynh bạn Minh", at: "mai 8h sáng" });
    expect(o.messageVi).toContain("08:00 thứ 3 22/12");
    await say(t, "notebook.remind", { text: "họp giáo viên", at: "8h sáng mai", repeat: "daily" }, { kind: "person", zaloId: BOSS, threadId: "control" });
    await t.restart();
    await t.run(21 * 3_600_000);
    expect(texts(t, BOSS)).toEqual([]);
    await t.run(2 * 3_600_000);
    expect(texts(t, BOSS)).toHaveLength(1);
    expect(texts(t, BOSS)[0]).toContain("gọi phụ huynh bạn Minh");
    expect(t.channel.sent.find((m) => m.threadId === "control" && (m.text ?? "").includes("họp giáo viên"))?.mentionIds).toEqual([BOSS]);
    await t.run(24 * 3_600_000);
    expect(texts(t, BOSS)).toHaveLength(1);
    expect(texts(t, "control")).toHaveLength(2);
  }, 60_000);

  it("whoever says “nhắc cô Lan” and is called Lan is the one, also when somebody else has the name; what is said does not begin with “nhắc” twice", async () => {
    const t = await emptyCentre(["notebook"]);
    t.channel.members.set("control", [{ id: BOSS, displayName: "Nguyễn Lan", isSelf: false }, { id: "lan-khac", displayName: "Nguyễn Lan", isSelf: false }, { id: TEACHER, displayName: "Gv - Phạm Hoa", isSelf: false }]);
    const here: Requester = { kind: "person", zaloId: BOSS, threadId: "control" };
    expect((await say(t, "notebook.remind", { text: "nhắc cô Lan gọi phụ huynh", at: "mai 8h sáng", whom: "cô Lan" }, here)).messageVi).toContain("nhắc {{you}}: gọi phụ huynh.");
    // With nothing after the name there is nothing to take off.
    expect((await say(t, "notebook.remind", { text: "nhắc cô Lan", at: "mai 9h sáng", whom: "cô Lan" }, here)).messageVi).toContain("nhắc {{you}}: nhắc cô Lan.");
    // Asked for by somebody else: it says by whom.
    t.bot.services.settings.setOverride("persona", `titles.${BOSS}`, "cô Lan", "test", "test");
    await say(t, "notebook.remind", { text: "Nhớ nhắc cô Hoa là nộp bảng điểm", at: "mai 8h sáng", whom: "cô Hoa" }, here);
    expect(rows(t, "SELECT person_id, text FROM f_notebook_reminders ORDER BY id")).toEqual([{ person_id: BOSS, text: "gọi phụ huynh" }, { person_id: BOSS, text: "nhắc cô Lan" }, { person_id: TEACHER, text: "nộp bảng điểm" }]);
    await t.run(23 * 3_600_000);
    const said = t.channel.sent.filter((m) => m.threadId === "control").map((m) => m.text ?? "");
    expect(said.some((x) => /em nhắc: gọi phụ huynh\./u.test(x) && !x.includes("nhờ"))).toBe(true);
    expect(said.some((x) => x.includes("cô Lan nhờ em nhắc: nộp bảng điểm."))).toBe(true);
  });

  it("several people of a group, or all of it, hear it in one message; a description is no name, and he is told who is here", async () => {
    const t = await emptyCentre(["notebook"]);
    t.channel.members.set("control", [{ id: BOSS, displayName: "Nguyễn Lan", isSelf: false }, { id: TEACHER, displayName: "Gv - Phạm Hoa", isSelf: false }, { id: "nam", displayName: "Lê Nam", isSelf: false }]);
    // Nobody gave Nam a role: whoever is in a group of the centre's own people is one of them.
    const d = t.bot.services.directory;
    if (!d.group("control")) d.upsertGroup({ zaloId: "control", name: "Phòng điều khiển", memberCount: 3 });
    d.classifyGroup("control", { kind: "staff", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    t.bot.services.db.exec("INSERT OR REPLACE INTO p_linglot_group_members (group_id, person_id, name) VALUES ('control', 'nam', '')");
    const here: Requester = { kind: "person", zaloId: BOSS, threadId: "control" };
    const unclear = await say(t, "notebook.remind", { text: "lên kế hoạch hỗ trợ", at: "thứ 7 tuần trước ngày 26/1", whom: "GV dạy bạn Minh" }, here);
    expect(dataOf(unclear)).toMatchObject({ ok: false, need: expect.stringContaining("group: true") as string, candidates: ["Gv - Phạm Hoa", "Lê Nam"] });
    const two = await say(t, "notebook.remind", { text: "lên kế hoạch hỗ trợ", at: "thứ 4 tuần trước ngày 31/12", whom: "Phạm Hoa và Lê Nam" }, here);
    expect(two.messageVi).toMatch(/08:00 thứ 4 23\/12 \{\{me\}\} nhắc .*Hoa, .*Nam: lên kế hoạch hỗ trợ/u);
    expect((await say(t, "notebook.remind", { text: "Nhắc các thầy cô ở nhóm này là gửi thống kê tuần", at: "thứ 4 9h", group: true }, here)).messageVi).toContain("nhắc cả nhóm: gửi thống kê tuần");
    expect(dataOf(await say(t, "notebook.remind", { text: "gửi thống kê", at: "mai 9h", group: true }))).toMatchObject({ ok: false });
    expect(dataOf(await say(t, "notebook.remind", { text: "gửi thống kê", at: "thứ 7 23/12", group: true }, here))).toMatchObject({ ok: false, why: "23/12 là thứ 4, không phải thứ 7" });
    await t.run(48 * 3_600_000);
    const said = t.channel.sent.filter((m) => m.threadId === "control" && (m.text ?? "").includes("nhắc:"));
    expect(said.map((m) => m.mentionIds ?? [])).toEqual([[TEACHER, "nam"], []]);
    expect(said[0]?.text).toMatch(/^Thầy cô ơi, .*nhắc: lên kế hoạch hỗ trợ\./u);
    expect(said[1]?.text).toMatch(/^Thầy cô ơi, .*nhắc: gửi thống kê tuần\./u);
  }, 60_000);

  it("one set for two people is dropped as one", async () => {
    const t = await emptyCentre(["notebook"]);
    t.channel.members.set("control", [{ id: BOSS, displayName: "Nguyễn Lan", isSelf: false }, { id: TEACHER, displayName: "Gv - Phạm Hoa", isSelf: false }]);
    const here: Requester = { kind: "person", zaloId: BOSS, threadId: "control" };
    await say(t, "notebook.remind", { text: "in đề thi", at: "mai 8h", whom: "cô Hoa, cô Lan" }, here);
    expect(rows(t, "SELECT person_id FROM f_notebook_reminders WHERE ended_at IS NULL")).toHaveLength(2);
    await say(t, "notebook.unremind", { about: "thôi khỏi nhắc vụ in đề" }, here);
    expect(rows(t, "SELECT id FROM f_notebook_reminders WHERE ended_at IS NULL")).toEqual([]);
    // Known by name, they are called by it; who asked is one of them, so nobody is named for it.
    t.bot.services.db.exec(`INSERT OR REPLACE INTO p_linglot_group_members (group_id, person_id, name) VALUES ('control', '${BOSS}', 'Nguyễn Lan'), ('control', '${TEACHER}', 'Phạm Hoa')`);
    t.bot.services.settings.setOverride("persona", `titles.${BOSS}`, "cô Lan", "test", "test");
    await say(t, "notebook.remind", { text: "chấm bài nói", at: "mai 8h", whom: "cô Hoa, cô Lan" }, here);
    await t.run(24 * 3_600_000);
    expect(t.channel.sent.filter((m) => (m.text ?? "").includes("chấm bài nói")).map((m) => [m.text, m.mentionIds])).toEqual([["Phạm Hoa, cô Lan ơi, em nhắc: chấm bài nói.", [TEACHER, BOSS]]]);
  });

  it("a lesson's number is no day: nothing is set, and he is told where the fees belong", async () => {
    const t = await emptyCentre(["notebook"]);
    expect((await say(t, "notebook.remind", { text: "thu tiền", at: "đến buổi thứ 24" })).result?.data).toMatchObject({ ok: false, need: expect.stringContaining("memory.update") as string });
    expect(rows(t, "SELECT id FROM f_notebook_reminders")).toEqual([]);
  });

  it("lists them and drops one by how it is described", async () => {
    const t = await emptyCentre();
    await say(t, "notebook.remind", { text: "gọi phụ huynh bạn Minh", at: "mai 8h sáng" });
    await say(t, "notebook.remind", { text: "in đề thi", at: "thứ 6 14h" });
    expect((await say(t, "notebook.reminders", {})).messageVi).toMatch(/gọi phụ huynh bạn Minh[\s\S]*14:00 thứ 6 25\/12: in đề thi/u);
    expect((await say(t, "notebook.reminders", {}, teacher)).messageVi).toContain("không có hẹn nhắc");
    await say(t, "notebook.unremind", { about: "thôi khỏi nhắc vụ in đề" });
    expect(rows(t, "SELECT text FROM f_notebook_reminders WHERE ended_at IS NULL")).toEqual([{ text: "gọi phụ huynh bạn Minh" }]);
  });

  // 10:00 on Monday 21 December 2026.
  const now = vnDate(2026, 12, 21, 10, 0);
  it.each([
    ["mai 8h sáng", vnDate(2026, 12, 22, 8, 0)], ["20h", vnDate(2026, 12, 21, 20, 0)], ["9h", vnDate(2026, 12, 21, 21, 0)], ["chiều mai 3h", vnDate(2026, 12, 22, 15, 0)], ["3h chiều mai", vnDate(2026, 12, 22, 15, 0)], ["8 rưỡi tối nay", vnDate(2026, 12, 21, 20, 30)],
    ["thứ 6 14h", vnDate(2026, 12, 25, 14, 0)], ["thứ 6", vnDate(2026, 12, 25, 8, 0)], ["tối mai", vnDate(2026, 12, 22, 20, 0)], ["30 phút nữa", vnDate(2026, 12, 21, 10, 30)], ["2 tiếng nữa", vnDate(2026, 12, 21, 12, 0)], ["27/12 lúc 9:15", vnDate(2026, 12, 27, 9, 15)],
    ["2026-12-22 08:00", vnDate(2026, 12, 22, 8, 0)], ["hôm qua 8h", "past"], ["khi nào rảnh", undefined],
    ["đến buổi thứ 24", undefined], ["Thu 8pm", vnDate(2026, 12, 24, 20, 0)], ["on Sat at 9am", vnDate(2026, 12, 26, 9, 0)],
  ])("reads the moment “%s”", (typed, when) => expect(readMoment(typed, now)).toEqual(when));
});

describe("days, times and codes as people write them", () => {
  // Monday 21 December 2026.
  const today = "2026-12-21";
  it.each([
    ["mai", "2026-12-22"], ["nghỉ nhé, cô Mai bận", undefined], ["cô Mai bận, mai nghỉ", "2026-12-22"], ["ngày kia", "2026-12-23"], ["hôm qua", "2026-12-20"], ["thứ 3", "2026-12-22"], ["thu ba tuan sau", "2026-12-29"], ["t7", "2026-12-26"], ["thứ 6", "2026-12-25"], ["thứ sáu này", "2026-12-25"], ["Thu", "2026-12-24"], ["chủ nhật", "2026-12-27"], ["cn", "2026-12-27"],
    ["tuần sau", "2026-12-28"], ["27/12", "2026-12-27"], ["27-12", "2026-12-27"], ["27 tháng 12", "2026-12-27"], ["ngày 27", "2026-12-27"], ["5/1", "2027-01-05"], ["3 ngày nữa", "2026-12-24"], ["cuối tháng", "2026-12-31"], ["next Friday", "2027-01-01"],
    ["B2.2", undefined], ["31/2", undefined], ["một lúc nào đó", undefined],
    // The short English names only where English puts them: without the accents these are days.
    ["buổi thứ 24", undefined], ["thu tiền", undefined], ["thu tien hoc phi", undefined], ["sát giờ", undefined], ["bạn Tuệ nghỉ", undefined], ["môn Nói", undefined], ["mùa thu", undefined], ["cô Thu 20:00 dạy", undefined],
    // Counted back from a day they name, which is not the day they mean.
    ["thứ 7 tuần trước ngày 26/1", "2027-01-23"], ["thứ 7 trước ngày thi 31/1", "2027-01-30"], ["thứ 7 tuần trước ngày 31/1", "2027-01-23"], ["3 ngày trước 26/1", "2027-01-23"], ["hôm trước ngày 26/1", "2027-01-25"], ["cuối tuần trước ngày 26/1", "2027-01-23"],
    ["nộp trước ngày 26/1", "2027-01-26"], ["học thứ 5 này, nộp trước ngày 26/1", "2027-01-26"], ["thứ 7 tuần trước 19/12", "2026-12-19"],
    ["next Tue", "2026-12-29"], ["on Sat", "2026-12-26"], ["Thu 8pm", "2026-12-24"], ["Sun morning", "2026-12-27"], ["until Wed", "2026-12-23"], ["Monday", "2026-12-21"], ["Thurs", "2026-12-24"],
  ])("reads the day “%s”", (typed, day) => expect(readDate(typed, today)).toBe(day));
  it("reads the end of a week as its last day", () => {
    expect(readDate("hết tuần sau", today, { end: true })).toBe("2027-01-03");
    expect(readDate("tuần này", today, { end: true })).toBe("2026-12-27");
  });
  it.each([
    ["20h", "20:00"], ["20h30", "20:30"], ["8 rưỡi", "08:30"], ["8 rưỡi tối", "20:30"], ["tối 8h", "20:00"], ["8 giờ tối", "20:00"], ["8h kém 15 tối", "19:45"], ["8pm", "20:00"], ["2h chiều", "14:00"], ["25h", undefined], ["thứ 3", undefined],
  ])("reads the time “%s”", (typed, time) => expect(readClock(typed)).toBe(time));

  it.each([
    ["nhắc bài vào 9h sáng chủ nhật", true], ["sáng chủ nhật nhắc lúc 9h", true], ["9h sang chu nhat nhac bai", true], ["remind them at 9am on Sunday", true],
    ["nhắc bài lúc 8h", false], ["đổi giờ nhắc sang 8h", false], ["8 rưỡi tối", false], ["từ 9h sáng đổi sang 8h tối", false], ["muộn hơn 1 giờ", false], ["nhắc bài sớm hơn", false],
  ])("knows whether “%s” speaks of a morning only: %s", (typed, morning) => expect(onlyMorning(typed)).toBe(morning));
  it.each([["lớp b1.7", "B1.7"], ["B1 7", "B1.7"], ["b1,07", "B1.7"], ["ie 8", "IE8"], ["IELTS 8", "IE8"], ["Z9.99", "Z9.99"], ["kèm 1-1 bạn Minh Anh", "Minh Anh 1-1"]])("reads the class “%s”", (typed, id) => expect(normalClassId(typed)).toBe(id));
});

describe("what the conversation reads about each tool", () => {
  it("describes every staff tool and shows two everyday sentences for it", async () => {
    const t = await emptyCentre();
    const infos = offered(t).map((id) => t.bot.services.commands.info(id) as ActionInfo);
    expect(infos.filter((i) => i.description === undefined).map((i) => i.id)).toEqual([]);
    expect(infos.filter((i) => (i.examples?.length ?? 0) < 2).map((i) => i.id)).toEqual([]);
  });
});

it("takes back one sending in a group, its words and pictures; with several that day he picks the one meant", async () => {
  const t = await emptyCentre();
  const { channel, clock } = t;
  const g = { zaloId: "g-an", name: "IE8 An" };
  t.bot.services.directory.upsertGroup({ zaloId: g.zaloId, name: g.name, memberCount: 3 });
  const at = (sec: number): Date => new Date(clock.now().getTime() - sec * 1000);
  for (const [msgId, sec, fromSelf] of [["cu", 3600, true], ["chu", 62, true], ["anh", 60, true], ["nha", 30, false]] as const) {
    channel.wrote({ threadId: g.zaloId, threadKind: "group", senderId: fromSelf ? "fake-account" : "parent", msgId, fromSelf, at: at(sec), ref: { msgId, cliMsgId: `c-${msgId}`, threadId: g.zaloId, threadKind: "group" }, text: msgId });
  }
  const asked = dataOf(await run(t, "zalo.unsend", { group: g.name }));
  expect(asked).toMatchObject({ ok: false, sendings: [expect.stringMatching(/^\d\d:\d\d .*: (?:chu|anh)$/u) as string, expect.stringMatching(/: cu$/u) as string] });
  // A minute at which he sent nothing: the same choice, not a dead end.
  expect(dataOf(await run(t, "zalo.unsend", { group: g.name, time: "03:33" }))).toMatchObject({ ok: false, sendings: asked.sendings });
  expect(channel.unsent).toHaveLength(0);
  const out = await run(t, "zalo.unsend", { group: g.name, time: (asked.sendings as string[])[0]!.slice(0, 5) });
  expect(channel.unsent.map((x) => x.msgId).sort()).toEqual(["anh", "chu"]);
  expect(dataOf(out)).toMatchObject({ ok: true });
  expect(dataOf(out).takenBack).toHaveLength(2);
  // One is left: nothing to pick from.
  await run(t, "zalo.unsend", { group: g.name, text: "cu" });
  expect(channel.unsent.map((x) => x.msgId)).toContain("cu");
});

it("takes a sending back whole, words and pictures, though Zalo's history shows none of it; what Zalo refuses he names", async () => {
  const t = await emptyCentre();
  const { channel, clock } = t;
  const { directory, outbox } = t.bot.services;
  channel.groups = [{ id: "g-an", name: "IE8 An", memberCount: 3, memberIds: [] }];
  await clock.advance(10 * 60_000);
  directory.upsertGroup({ zaloId: "g-an", name: "IE8 An", memberCount: 3 });
  outbox.enqueue({ threadId: "g-an", threadKind: "group", text: "Bài của em đây nhé", images: ["1.png", "2.png"] }, { priority: 1, idempotencyKey: "bai", feature: "core-admin", correlationId: "t" });
  await clock.advance(5 * 60_000);
  await t.flush();
  const unsend = channel.unsend.bind(channel);
  channel.unsend = (ref) => (ref.msgId.endsWith("-p2") ? Promise.reject(new Error("no number")) : unsend(ref));
  const words = expect.stringMatching(/^IE8 An \[[^\]]+\]: Bài của em đây nhé \[1 ảnh hay file\]$/u) as string;
  expect(dataOf(await run(t, "zalo.unsend", { group: "IE8 An" }))).toMatchObject({ ok: false, takenBack: [words], stillThere: [expect.stringMatching(/\]: \[1 ảnh hay file\]$/u)] });
  const [said] = dataOf(await run(t, "zalo.sent", {})).messages as string[];
  expect(said).toMatch(/\(đã thu hồi lúc [^,]+, còn 1 ảnh hay file chưa thu hồi\)$/u);
  channel.unsend = unsend;
  expect(dataOf(await run(t, "zalo.unsend", { ids: [Number(/^id (\d+)/u.exec(said ?? "")?.[1])] }))).toMatchObject({ ok: true, takenBack: [expect.stringMatching(/\]: \[1 ảnh hay file\]$/u)] });
  expect(channel.unsent).toHaveLength(3);
});

it("takes back messages picked by their id in several groups; asked again, says it is done and leaves the others alone", async () => {
  const t = await emptyCentre();
  const { channel, clock } = t;
  const { directory, outbox } = t.bot.services;
  channel.groups = [{ id: "g-an", name: "IE8 An", memberCount: 3, memberIds: [] }, { id: "g-binh", name: "IE8 Bình", memberCount: 3, memberIds: [] }];
  await clock.advance(10 * 60_000);
  for (const g of channel.groups) directory.upsertGroup({ zaloId: g.id, name: g.name, memberCount: 3 });
  const send = async (threadId: string, text: string): Promise<void> => {
    outbox.enqueue({ threadId, threadKind: "group", text }, { priority: 1, idempotencyKey: `${threadId}:${text}`, feature: "core-admin", correlationId: "t" });
    await clock.advance(5 * 60_000);
    await t.flush();
  };
  await send("g-an", "An ơi, thầy chưa thấy vở ghi của em.");
  await send("g-an", "Dạ em thấy rồi ạ, em cảm ơn chị nhé!");
  await send("g-binh", "Em nhận được vở ghi rồi nhé ạ!");
  outbox.update(outbox.enqueue({ threadId: "g-an", threadKind: "group", text: "Bài mẫu của em đây nhé." }, { priority: 1, idempotencyKey: "lost", feature: "handoff", correlationId: "t" }).id, { state: "failed", reason: "uncertain delivery" });
  const [lost, ...list] = dataOf(await run(t, "zalo.sent", {})).messages as string[];
  expect(lost).toMatch(/^\[[^\]]+\] IE8 An: Bài mẫu của em đây nhé\. \(không chắc đã tới\)$/u);
  const id = (words: string): number => Number(/^id (\d+)/u.exec(list.find((l) => l.includes(words)) ?? "")?.[1]);
  expect(list).toHaveLength(3);
  const ids = [id("cảm ơn chị"), id("nhận được vở ghi")];
  expect(dataOf(await run(t, "zalo.unsend", { ids })).takenBack).toHaveLength(2);
  expect(channel.unsent.map((x) => x.threadId).sort()).toEqual(["g-an", "g-binh"]);
  // "Thu hồi đi" once more: the right reminder before it stays.
  for (const again of [{ ids }, { group: "IE8 An" }, { group: "IE8 An", text: "cảm ơn chị" }]) {
    const d = dataOf(await run(t, "zalo.unsend", again));
    expect(d).toMatchObject({ ok: true, takenBack: [] });
    expect(d.alreadyTakenBack).toBeDefined();
  }
  expect(channel.unsent).toHaveLength(2);
});

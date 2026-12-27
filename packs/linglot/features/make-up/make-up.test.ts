import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { calls, createTestBot, hears, silent, type TestBot } from "@linglot/testkit/test-bot";
import { Attendance, ClassStore, createLinglotPack, Families, MakeUpStore, NoticeStore, SessionCalendar, StudentStore, type SheetsPort } from "../../src/index.js";
import { makeUpMigrations } from "./migrations.js";

/**
 * Absent students (BS-1 §12 "Kèm bù", §14): one absence never asks; two in a row ask the management once; without their order the
 * teachers hear nothing; the task is ticked off lesson by lesson and reminded about on Mondays and every three days; an absent
 * child gets the lesson in their own group; after a week of illness the teachers are asked. Invented names and ids.
 */

const FEATURE = "make-up";
const CLASS = "B1.9";
const GV = "gv-co-lan";
const BQL = "bql-co-huong";
const CONTROL = "control";
const TEACHERS = "g-gv-b1-9";
const PG = (i: number): string => `g-rieng-${i}`;
const NAMES = ["Phạm Minh Khôi", "Nguyễn Bảo An", "Trần Gia Hân"];
const REC = "https://zoom.us/rec/share/AbC123";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const db = (t: TestBot) => t.bot.services.db;
const sheets = (tabs: Record<string, string[][]>): SheetsPort => ({
  tabs: () => Promise.resolve(Object.keys(tabs)), tabId: () => Promise.resolve(1), joined: () => Promise.resolve(new Map(Object.keys(tabs).map((t) => [t, []]))),
  read: (_id, tab) => Promise.resolve(tabs[tab] ?? []),
  write: () => Promise.reject(new Error("not written here")),
  type: () => Promise.reject(new Error("not written here")), arrange: () => Promise.reject(new Error("not written here")),
  formulas: () => Promise.resolve(new Set<string>()),
  append: () => Promise.reject(new Error("not written here")),
  addTab: () => Promise.reject(new Error("not written here")),
});

/** B1.9 (cô Lan) on Tuesdays and Fridays at 20:00 from 08/12/2026 (session 1); three students, their private groups switched on. */
async function start(at: Date, o: { mode?: Mode; tabs?: Record<string, string[][]> } = {}) {
  tb = await createTestBot({ pack: createLinglotPack({ sheets: sheets(o.tabs ?? {}) }), start: at, enabled: [FEATURE], modes: { [FEATURE]: o.mode ?? "auto" }, heartbeatMs: 6 * 3_600_000 });
  const t = tb;
  const d = t.bot.services.directory;
  const past = { now: () => vnDate(2026, 12, 7) };
  const classes = new ClassStore({ db: db(t), clock: past, directory: d, emit: () => {} });
  classes.upsert(CLASS, { gvId: GV, startDate: "2026-12-08", sheetId: "sheet-1" }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  d.grantRole(BQL, "bql");
  classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 105 }, { weekday: 5, start: "20:00", durationMin: 105 }], "2026-12-07", "test");
  new SessionCalendar({ db: db(t), clock: past, classes, emit: () => {} }).generate(CLASS, "2026-12-07", 40);
  const calendar = new SessionCalendar({ db: db(t), clock: t.clock, classes, emit: () => {} });
  const ids = new StudentStore(db(t), past).addMany(CLASS, NAMES.map((name, i) => ({ name, row: i + 1 }))).map((s) => s.id) as [string, string, string];
  const person = { source: "person" as const, detail: "test", at: t.clock.now() };
  d.upsertGroup({ zaloId: TEACHERS, name: `GV ${CLASS}`, memberCount: 3 });
  d.classifyGroup(TEACHERS, { kind: "teachers", classId: CLASS, confidence: 1, evidence: person });
  ids.forEach((id, i) => {
    d.upsertGroup({ zaloId: PG(i), name: `${CLASS}. ${NAMES[i] ?? ""}`, memberCount: 3 });
    d.classifyGroup(PG(i), { kind: "private", classId: CLASS, subjectId: id, confidence: 1, evidence: person });
  });
  t.familiesOn();
  const report = (date: string, absentees: string[], fields: Record<string, unknown> = {}, recordingUrl?: string): void =>
    void calendar.recordReport(`${CLASS}-${date}-2000`, { receivedAt: new Date(`${date}T15:30:00Z`), fields, ratings: [], absentees, unparsed: [], ...(recordingUrl !== undefined ? { recordingUrl } : {}) });
  return { t, ids, report, makeups: new MakeUpStore({ db: db(t), clock: t.clock }), families: new Families({ db: db(t), clock: t.clock, directory: d }) };
}

const to = (t: TestBot, thread: string): string[] =>
  (db(t).prepare("SELECT message_json FROM outbox WHERE thread_id = ? AND state = 'sent' AND feature = ? ORDER BY seq").all(thread, FEATURE) as { message_json: string }[]).map((r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "");
async function at(t: TestBot, d: number, h: number, min: number, m = 12): Promise<void> {
  const target = vnDate(m === 1 ? 2027 : 2026, m, d, h, min).getTime();
  // The quiet stretch is passed at once; the morning itself is lived through.
  if (target - t.clock.now().getTime() > 3 * 3_600_000) await t.clock.leap(target - 2 * 3_600_000 - t.clock.now().getTime());
  await t.run(target - t.clock.now().getTime());
  await t.flush();
}
const says = async (t: TestBot, thread: string, from: string, text: string): Promise<void> => {
  await t.say(thread, from, text);
  await t.flush();
};

describe("make-up: two lessons missed in a row", () => {
  it("one absence never asks; two ask once, with what was taught; no order, no task; the order goes to the teachers and is ticked off", async () => {
    const { t, report, makeups, ids } = await start(vnDate(2026, 12, 16, 7, 0));
    // 08/12 An alone; 11/12 An there, Hân away; 15/12 Khôi away for the first time.
    report("2026-12-08", ["An"]);
    report("2026-12-11", ["Hân"]);
    report("2026-12-15", ["Khôi"], { content: "Unit 4, thì quá khứ" });
    await at(t, 16, 9, 30);
    expect(to(t, CONTROL)).toEqual([]);
    report("2026-12-18", ["Minh Khôi"]);
    await at(t, 19, 9, 30);
    const asked = to(t, CONTROL);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("Lớp B1.9: bạn Phạm Minh Khôi nghỉ 2 buổi liền");
    expect(asked[0]).toContain("- buổi 3 (15/12): Unit 4, thì quá khứ\n- buổi 4 (18/12): chưa thấy ghi nội dung");
    expect(asked[0]).toContain("đề xuất kèm bù 1 buổi");
    // Asked once, and the teachers hear nothing while nobody decides: not even on Monday.
    await at(t, 21, 9, 30);
    expect(to(t, CONTROL)).toHaveLength(1);
    expect(to(t, TEACHERS)).toEqual([]);
    // A teacher cannot order it.
    t.ai.reply(hears(/khoi kem 3 buoi/), calls("makeup.order", { student: "Khôi", lessons: 3 }));
    await says(t, CONTROL, GV, "Khôi kèm 3 buổi");
    expect(makeups.ofStudent(ids[0])[0]?.state).toBe("asked");

    t.ai.reply(hears(/^2 buoi em nhe/), calls("makeup.order", { student: "Khôi", lessons: 2 }));
    await says(t, CONTROL, BQL, "2 buổi em nhé");
    await says(t, CONTROL, BQL, "ok");
    expect(t.channel.sentLog.filter((l) => l.message.threadId === CONTROL).at(-1)?.message.text).toContain("giao nhóm giáo viên lớp B1.9 kèm bạn Phạm Minh Khôi 2 buổi");
    expect(to(t, TEACHERS)).toHaveLength(1);
    expect(to(t, TEACHERS)[0]).toContain("duyệt kèm bù 2 buổi cho bạn Phạm Minh Khôi");
    expect(to(t, TEACHERS)[0]).toContain("Unit 4, thì quá khứ");

    // Thursday, three days later; then Monday.
    await at(t, 23, 9, 0);
    expect(to(t, TEACHERS)).toHaveLength(1);
    await at(t, 24, 9, 0);
    expect(to(t, TEACHERS).at(-1)).toContain("bạn Phạm Minh Khôi: còn 2 buổi");
    t.ai.reply(hears(/mai co kem khoi/), silent);
    await says(t, TEACHERS, GV, "mai cô kèm Khôi nhé");
    expect(makeups.ofStudent(ids[0])[0]?.given).toHaveLength(0);
    t.ai.reply(hears(/da kem khoi buoi 3/), calls("makeup.done", { student: "Khôi", session: 3 }));
    await says(t, TEACHERS, GV, "đã kèm Khôi buổi 3 rồi em");
    expect(to(t, TEACHERS).at(-1)).toContain("đã kèm buổi 3, còn 1 buổi nữa");
    await says(t, TEACHERS, GV, "đã kèm Khôi buổi 3 rồi em");
    expect(makeups.ofStudent(ids[0])[0]?.given).toHaveLength(1);
    await at(t, 28, 9, 0);
    expect(to(t, TEACHERS).at(-1)).toContain("bạn Phạm Minh Khôi: còn 1 buổi");
    t.ai.reply(hears(/co kem buoi 4 roi/), calls("makeup.done", { session: 4 }));
    await says(t, TEACHERS, GV, "cô kèm buổi 4 rồi");
    expect(to(t, TEACHERS).at(-1)).toContain("kèm đủ rồi");
    const n = to(t, TEACHERS).length;
    await at(t, 4, 9, 0, 1);
    expect(to(t, TEACHERS)).toHaveLength(n);
    expect(makeups.ofStudent(ids[0]).map((m) => m.state)).toEqual(["done"]);
  }, 600_000);

  it("a third lesson missed is not a new question; 'không kèm' ends it; the class file and the family's word count too", async () => {
    const tabs = {
      "DANH SÁCH": [["Họ và tên", "15/12", "18/12"], ["Phạm Minh Khôi", "x", "x"], ["Nguyễn Bảo An", "vắng", "vắng"], ["Trần Gia Hân", "x", "x"]],
      "GV CHÍNH": [["Buổi", "Ngày", "Nội dung", "BTVN"], ["3", "15/12", "Unit 4", "WB 30"], ["4", "18/12", "Unit 5", "WB 31"]],
    };
    const { t, report, makeups, ids } = await start(vnDate(2026, 12, 19, 7, 0), { tabs });
    report("2026-12-15", []);
    await at(t, 19, 9, 0);
    expect(to(t, CONTROL)).toHaveLength(1);
    expect(to(t, CONTROL)[0]).toContain("bạn Nguyễn Bảo An nghỉ 2 buổi liền");
    expect(to(t, CONTROL)[0]).toContain("- buổi 3 (15/12): Unit 4\n- buổi 4 (18/12): Unit 5");
    t.ai.reply(hears(/an khong kem/), calls("makeup.order", { student: "An", lessons: 0 }));
    await says(t, CONTROL, BQL, "An không kèm");
    await says(t, CONTROL, BQL, "ok");
    expect(makeups.ofStudent(ids[1]).map((m) => m.state)).toEqual(["declined"]);
    expect(to(t, TEACHERS)).toEqual([]);
    // The family says An stays home on Tuesday too, and nobody reports that lesson: three in a row, one of them new.
    new NoticeStore({ db: db(t), emit: () => {} }).add({ kind: "absence", threadId: PG(1), studentId: ids[1], classId: CLASS, senderId: "ph-an", text: "Cháu còn mệt, xin nghỉ ạ", at: vnDate(2026, 12, 22, 12) });
    await at(t, 23, 9, 0);
    expect(to(t, CONTROL).filter((x) => x.includes("buổi liền"))).toHaveLength(1);
    const calendar = new SessionCalendar({ db: db(t), clock: t.clock, classes: new ClassStore({ db: db(t), clock: t.clock, directory: t.bot.services.directory, emit: () => {} }), emit: () => {} });
    const seen = new Attendance({ db: db(t), clock: t.clock, calendar, students: new StudentStore(db(t), t.clock), notices: new NoticeStore({ db: db(t), emit: () => {} }) });
    expect(seen.missedInARow(ids[1], 8).map((r) => r.map((s) => s.date))).toEqual([["2026-12-15", "2026-12-18", "2026-12-22"]]);
  }, 400_000);

  it("(trial mode) the question is a draft and nothing is written down", async () => {
    const { t, report, makeups, ids } = await start(vnDate(2026, 12, 19, 7, 0), { mode: "shadow" });
    report("2026-12-15", ["Khôi"]);
    report("2026-12-18", ["Khôi"], { content: "Unit 5" }, REC);
    await at(t, 19, 9, 30);
    expect([...to(t, CONTROL), ...to(t, PG(0))]).toEqual([]);
    expect(makeups.ofStudent(ids[0])).toEqual([]);
    const drafts = db(t).prepare("SELECT thread_id FROM outbox WHERE state = 'draft' AND feature = ? ORDER BY seq").all(FEATURE) as { thread_id: string }[];
    expect(drafts.map((r) => r.thread_id).sort()).toEqual([PG(0), CONTROL].sort());
  }, 200_000);
});

describe("make-up: the lesson for a child who was not there", () => {
  it("the recording, content and homework the next morning, in that child's group only; it waits for the recording", async () => {
    const { t, report, ids, families } = await start(vnDate(2026, 12, 15, 23, 0));
    report("2026-12-15", ["Khôi", "Hân"], { content: "Unit 4, thì quá khứ", homework: "Workbook trang 30" });
    families.pauseUntilBack(ids[2], "handoff", "sick");
    await at(t, 16, 9, 30);
    expect(to(t, PG(0))).toEqual([]);
    db(t).prepare("UPDATE p_linglot_sessions SET recording_url = ? WHERE id = ?").run(REC, `${CLASS}-2026-12-15-2000`);
    await at(t, 16, 10, 0);
    expect(to(t, PG(0))).toHaveLength(1);
    expect(to(t, PG(0))[0]).toContain(`Khôi ơi, buổi học ngày 15/12 em vắng nên thầy gửi lại để em xem nhé.\nRecord: ${REC}\nNội dung: Unit 4, thì quá khứ\nBài về nhà: Workbook trang 30`);
    // Ill: the lesson, but nobody asks for homework.
    expect(to(t, PG(2))[0]).toContain(REC);
    expect(to(t, PG(2))[0]).not.toContain("Bài về nhà");
    expect(to(t, PG(1))).toEqual([]);
    await t.restart();
    await at(t, 17, 10, 0);
    expect(to(t, PG(0))).toHaveLength(1);
  }, 200_000);
});

describe("make-up: ill with no end", () => {
  it("after 7 days the teachers are asked once, then a week later; 'đi học lại rồi' starts the reminders again", async () => {
    const { t, ids, families } = await start(vnDate(2026, 12, 14, 12, 0));
    families.pauseUntilBack(ids[2], "handoff", "sick");
    await at(t, 20, 9, 0);
    expect(to(t, TEACHERS)).toEqual([]);
    await at(t, 21, 9, 0);
    expect(to(t, TEACHERS)).toHaveLength(1);
    expect(to(t, TEACHERS)[0]).toContain("Trần Gia Hân (nghỉ từ 14/12)");
    await at(t, 27, 9, 0);
    expect(to(t, TEACHERS)).toHaveLength(1);
    await at(t, 28, 9, 0);
    expect(to(t, TEACHERS)).toHaveLength(2);
    await says(t, TEACHERS, GV, "chưa em ạ");
    expect(families.pausedUntil(ids[2])).toBeDefined();
    await says(t, TEACHERS, GV, "bạn đi học lại rồi em");
    expect(families.pausedUntil(ids[2])).toBeUndefined();
    expect(to(t, TEACHERS).at(-1)).toContain("nhắc bài bạn Trần Gia Hân như trước");
  }, 400_000);
});

describe("make-up: pieces", () => {
  it("migrations are additive and use the feature's own tables", () => {
    for (const m of makeUpMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

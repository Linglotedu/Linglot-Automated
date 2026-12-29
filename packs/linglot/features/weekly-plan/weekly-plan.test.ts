import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { passTo } from "@linglot/testkit/simulate";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { afterEach, describe, expect, it } from "vitest";
import { ClassStore, ExamStore, SessionCalendar, TeacherTasks, WeekStore, createLinglotPack } from "../../src/index.js";
import { ClassSheets } from "../../src/sheets/class-sheets.js";
import { FakeSheets } from "../../test/fixtures/fake-sheets.js";
import { stillOpen, type FollowedDay } from "./follow.js";
import { weeklyPlanMigrations } from "./migrations.js";

const CLASS = "B1.9";
const GV = "gv-lan";
const MAIN = "g-main";
const TEACHERS = "g-teachers";
const SHEET = "sheet-1";
const OWN = "THỬ NGHIỆM TRỢ GIẢNG";
const W52 = "2026-W52";
const W53 = "2026-W53";
/** The AI account refuses every call. */
const AWAY = Object.assign(new Error("HTTP 402"), { name: "AiUnavailableError", called: true, away: true });

type Cells = Partial<Record<2 | 3 | 4 | 5 | 6 | 7 | 8, string>>;
/** One invented week in columns B and C. */
const block = (header: string, cells: Cells): string[][] => [["", header], ["", "Ngày", "Nhiệm vụ HS"], ...([2, 3, 4, 5, 6, 7, 8] as const).map((d) => ["", d === 8 ? "CN" : `Thứ ${d}`, cells[d] ?? ""]), []];
const USUAL: Cells = { 2: "Nộp Shadowing", 5: "Nạp BT wb", 6: "Nộp TAK12" };
const w51 = block("KẾ HOẠCH TUẦN 11 LỚP B1.9 (14/12 - 20/12)", { ...USUAL, 3: "HỌC BUỔI 11 lúc 20h\nNhận BT Workbook 11 + Nộp vở ghi" });
const w52 = block("KẾ HOẠCH TUẦN 12 LỚP B1.9 (21/12 - 27/12)", { ...USUAL, 3: "HỌC BUỔI 12 lúc 20h\nNhận BT Workbook 12 + Nộp vở ghi" });

let t: TestBot;
let sheets: FakeSheets;
afterEach(() => t.close());

async function start(o: { plan?: string[][]; stats?: string[][]; at?: Date; mode?: Mode; people?: boolean; slots?: boolean; tabs?: Record<string, string[][]>; extra?: string[] } = {}): Promise<void> {
  sheets = new FakeSheets({ [SHEET]: { "KẾ HOẠCH": structuredClone(o.plan ?? [...w51, ...w52]), ...(o.stats ? { "TRỢ GIẢNG": o.stats } : {}), ...o.tabs } });
  t = await createTestBot({
    pack: createLinglotPack({ sheets }),
    start: o.at ?? vnDate(2026, 12, 21, 9, 0),
    // The weekly check looks at the teachers' posts as well: here only this feature's own looks count.
    enabled: ["weekly-plan", "classes-timetable", "post-check", "control-room", ...(o.extra ?? [])],
    modes: { "weekly-plan": o.mode ?? "auto", "classes-timetable": "auto", "post-check": "off" },
    heartbeatMs: 3_600_000,
  });
  const s = t.bot.services;
  if (!o.people) s.settings.setOverride("classes-timetable", "writePeopleTabs", false, "test", "test");
  const c = classes();
  c.upsert(CLASS, { gvId: GV, sheetId: SHEET }, "test");
  if (o.slots !== false) c.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 105 }], "2026-11-01", "test");
  for (const [id, name, kind] of [[MAIN, "B1.9 NHÓM CHÍNH", "main"], [TEACHERS, "GV B1.9", "teachers"]] as const) {
    s.directory.upsertGroup({ zaloId: id, name, memberCount: 5 });
    s.directory.classifyGroup(id, { kind, classId: CLASS, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
  }
  calendar().generate(CLASS, "2026-12-21", 14);
}

const deps = () => ({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
const classes = () => new ClassStore({ ...deps(), directory: t.bot.services.directory });
const calendar = () => new SessionCalendar({ ...deps(), classes: classes() });
const weeks = () => new WeekStore(deps());
const tab = (name = "KẾ HOẠCH"): string[][] => sheets.sheets[SHEET]?.[name] ?? [];
/** A teacher types in the file. */
const edit = (label: string, text: string, monday = 1): void => {
  const rows = tab().filter((r) => r[1] === label);
  const row = rows[monday];
  if (!row) throw new Error(`no row ${label}`);
  row[2] = text;
};
const said = (thread = TEACHERS): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const drafts = (): string[] => (t.bot.services.db.prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND feature = 'weekly-plan' ORDER BY rowid").all() as { message_json: string }[]).map((r) => (JSON.parse(r.message_json) as { text: string }).text);
const homework = (week = W52): string[] => weeks().assignments(CLASS, week).map((a) => `${a.title} ${new Date(a.dueAt.getTime() + 7 * 3_600_000).toISOString().slice(5, 16)}`).sort();
const lessons = (): string[] =>
  calendar().list(CLASS, vnDate(2026, 12, 21), vnDate(2027, 1, 12), { status: ["planned", "held"] }).map((s) => `${s.id.slice(5)} ${s.n}`);
/** Brings the bot to a Vietnam time of December 2026 in steps of five minutes, sending what falls due. */
async function until(d: number, h: number, m = 0): Promise<void> {
  await passTo(t, vnDate(2026, 12, d, h, m));
  await t.flush();
}

describe("weekly-plan: the file is followed", () => {
  it("migrations only add, inside the feature's own tables", () => {
    for (const m of weeklyPlanMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, "weekly-plan", [])).toEqual([]);
    }
    return start();
  });

  it("gives each day its homework and the class its lesson, and an edit counts within ten minutes", async () => {
    await start();
    await until(21, 9, 2);
    expect(homework()).toEqual(["Shadowing 12-21T23:59", "TAK12 12-25T23:59", "Vở ghi 12-22T23:59", "Workbook 12-24T23:59"]);
    expect(lessons()).toEqual(["2026-12-22-2000 12", "2026-12-29-2000 13"]);
    const id = weeks().assignments(CLASS, W52).find((a) => a.kind === "workbook")?.id;
    edit("Thứ 5", "");
    edit("Thứ 4", "Nạp BT wb");
    edit("Thứ 3", "HỌC BUỔI 12 lúc 19h30\nNộp vở ghi");
    await until(21, 9, 25);
    expect(homework()).toContain("Workbook 12-23T23:59");
    expect(weeks().assignments(CLASS, W52).find((a) => a.kind === "workbook")?.id).toBe(id);
    expect(lessons()[0]).toBe("2026-12-22-1930 12");
    // Half an hour is a small change; the emptied Thursday is asked about.
    expect(said()).toEqual(["Thầy cô ơi, em xem file lớp B1.9: Thứ 5 (24/12) đang để trống, trước đó ghi “Nạp BT wb”, hôm đó bỏ hết ạ?"]);
  });

  it("a week that is over keeps its plan, but not what a rule of his took it for wrongly: its hand-ins go to the right homework", async () => {
    await start({ plan: [...w51, ...block("KẾ HOẠCH TUẦN 12 LỚP B1.9 (21/12 - 27/12)", { ...USUAL, 2: "Nộp vở chép của tuần trước" })], people: false });
    await until(21, 9, 2);
    expect(homework()).toContain("Vở chép 12-21T23:59");
    // As the version before read it.
    const { db } = t.bot.services;
    const row = db.prepare("SELECT days_json AS d FROM f_weekly_plan_file WHERE class_id = ? AND monday = '2026-12-21'").get(CLASS) as { d: string };
    db.prepare("UPDATE f_weekly_plan_file SET days_json = ? WHERE class_id = ? AND monday = '2026-12-21'").run(row.d.replace('"kind":"notebook","title":"Vở chép"', '"kind":"writing_fix","title":"Vở chữa bài viết"'), CLASS);
    db.prepare("UPDATE p_linglot_assignments SET kind = 'writing_fix', title = 'Vở chữa bài viết' WHERE class_id = ? AND kind = 'notebook'").run(CLASS);
    await t.clock.leap(vnDate(2026, 12, 28, 8, 50).getTime() - t.clock.now().getTime());
    await until(28, 9, 2);
    expect(homework()).toContain("Vở chép 12-21T23:59");
    expect(homework().join()).not.toContain("Vở chữa bài viết");
    // What somebody writes over the old cells changes nothing any more.
    edit("Thứ 2", "Nộp TAK12");
    await until(28, 9, 25);
    expect(homework()).toContain("Vở chép 12-21T23:59");
  });

  it("“vở chép” is also the book of corrections, where the class's own statistics keep one", async () => {
    await start({ plan: [...w51, ...block("KẾ HOẠCH TUẦN 12 LỚP B1.9 (21/12 - 27/12)", { ...USUAL, 2: "Nộp vở chép của tuần trước" })], people: false });
    const wrote = (a1: string, value: string) => void t.bot.services.db.prepare("INSERT INTO p_linglot_sheet_cells (sheet_id, tab, a1, class_id, value, written_at) VALUES ('s', 'tab', ?, ?, ?, 'x')").run(a1, CLASS, value);
    wrote("C2", "Vở ghi");
    wrote("D2", "Nạp bài viết");
    wrote("E2", "Chép lại bài chữa viết");
    await until(21, 9, 2);
    expect(homework().filter((x) => x.includes("Vở"))).toEqual(["Vở chép 12-21T23:59", "Vở chữa bài viết 12-21T23:59"]);
  });

  it("asks once about a lesson that is gone or moved by hours, and not while the teacher is still typing", async () => {
    await start();
    await until(21, 9, 2);
    const was = tab().filter((r) => r[1] === "Thứ 3")[1]?.[2] ?? "";
    edit("Thứ 3", "");
    await until(21, 9, 12);
    edit("Thứ 3", was);
    await until(21, 9, 40);
    expect(said()).toEqual([]);
    expect(lessons()[0]).toBe("2026-12-22-2000 12");

    edit("Thứ 3", "HỌC BUỔI 12 lúc 17h");
    await until(21, 10, 10);
    expect(said()).toEqual([expect.stringContaining("buổi học Thứ 3 (22/12) đổi từ 20:00 sang 17:00, đúng không ạ?")]);
    expect(lessons()[0]).toBe("2026-12-22-1700 12");
    edit("Thứ 3", "Nộp vở ghi");
    edit("Thứ 4", "HỌC BUỔI 12 lúc 20h");
    await until(21, 12);
    expect(said()).toHaveLength(2);
    expect(said()[1]).toContain("buổi học Thứ 3 (22/12) chuyển sang Thứ 4 (23/12) lúc 20:00, đúng không ạ?");
  });

  it("a second question waits an hour after the first (BS-8)", async () => {
    await start();
    await until(21, 9, 2);
    edit("Thứ 3", "HỌC BUỔI 12 lúc 17h");
    await until(21, 9, 30);
    expect(said()).toHaveLength(1);
    edit("Thứ 5", "");
    await until(21, 10, 0);
    expect(said()).toHaveLength(1);
    await until(21, 10, 40);
    expect(said()).toEqual([expect.stringContaining("sang 17:00"), expect.stringContaining("Thứ 5 (24/12)")]);
  });

  it("a break week has no lesson and nothing is asked", async () => {
    await start({ plan: [...w51, ...block("KẾ HOẠCH TUẦN 12 LỚP B1.9 (21/12 - 27/12)", { 3: "Nghỉ học (cả lớp đi dã ngoại)" })] });
    await until(21, 10);
    expect(lessons()).toEqual(["2026-12-29-2000 1"]);
    expect(homework()).toEqual([]);
    expect(said()).toEqual([]);
  });

  it("an exam is recorded with its date, and a lesson without an hour takes the last one's and is asked about", async () => {
    await start({ plan: [...w51, ...block("KẾ HOẠCH TUẦN 12 LỚP B1.9 (21/12 - 27/12)", { ...USUAL, 3: "HỌC BUỔI 12\nKiểm tra giữa khóa" })] });
    await until(21, 9, 5);
    expect(new ExamStore(deps()).of(CLASS, 1, "midterm")).toMatchObject({ date: "2026-12-22", n: 12, source: "plan" });
    expect(lessons()[0]).toBe("2026-12-22-2000 12");
    expect(said()).toEqual([]);
    await until(21, 9, 15);
    expect(said()).toEqual([expect.stringContaining("Thứ 3 (22/12) có buổi học mà chưa ghi giờ, em đang tính 20:00 như buổi trước, đúng không ạ?")]);
  });

  it("says everything wrong in the file in one message, once, also after a restart", async () => {
    await start({
      plan: [...block("KẾ HOẠCH TUẦN 11 LỚP B1.9 (14/12 - 19/12)", { 3: "HỌC BUỔI 11 lúc 20h" }), ...block("KẾ HOẠCH TUẦN 14 LỚP B1.9 (21/12 - 27/12)", { 3: "HỌC BUỔI 12 lúc 20h" })],
      stats: [["Họ và tên", "Tuần 30 (14/12 - 20/12)", "", "Tuần 30 (21/12 - 27/12)"]],
      at: vnDate(2026, 12, 21, 5, 0),
    });
    await until(21, 6, 55);
    expect(said()).toEqual([]);
    await until(21, 7, 5);
    expect(said()).toEqual([
      "Thầy cô ơi, em xem file lớp B1.9 thấy mấy chỗ này, thầy cô xem giúp em ạ:\n- tuần 11 ghi “14/12 - 19/12”, chắc là 14/12 - 20/12 phải không ạ?\n- bảng 21/12 - 27/12 ghi tuần 14, em đếm thì là tuần 12 phải không ạ?\n- bảng thống kê ghi tuần 30 cho 21/12 - 27/12, tuần trước đó là tuần 30, chắc là tuần 31 phải không ạ?",
    ]);
    await t.restart();
    await until(21, 8);
    expect(said()).toHaveLength(1);
    expect(sheets.writes).toEqual([]);
  });

  it("words the rules do not know go to the AI once, and only what stands in the cell counts", async () => {
    await start({ plan: [...w51, ...block("KẾ HOẠCH TUẦN 12 LỚP B1.9 (21/12 - 27/12)", { 3: "HỌC BUỔI 12 lúc 20h", 5: "Nộp đoạn văn  về gia đình" })] });
    t.ai.reply(/đoạn văn/u, { items: [{ words: "doan van ve gia dinh", kind: "summary" }, { words: "Workbook", kind: "workbook" }] });
    // Away for an hour: that is no answer, and the words are not given up.
    t.ai.failWith(AWAY);
    await until(21, 10);
    expect(homework()).toEqual([]);
    t.ai.recover();
    const asked = (): number => t.ai.calls.filter((c) => c.method === "extract" && c.input.system?.includes("Cần đọc")).length;
    const before = asked();
    await until(21, 11);
    expect(homework()).toEqual(["Đoạn văn về gia đình 12-24T23:59"]);
    expect(asked()).toBe(before + 1);
  });
});

describe("weekly-plan: a question that waits", () => {
  it("is still asked only when the file still shows it", () => {
    const day = (d: number, o: Partial<FollowedDay> = {}): FollowedDay => ({ date: `2026-12-${d}`, text: "", lessons: [], work: [], ...o });
    const lesson = { text: "HỌC BUỔI 12 lúc 17h", lessons: [{ start: "17:00" }] };
    const open = (key: string, ...days: FollowedDay[]): boolean => stillOpen(key, days);
    expect(open("plan-change:2026-12-22:gone", day(22))).toBe(true);
    expect(open("plan-change:2026-12-22:gone", day(22, { text: "Nghỉ học", off: true }))).toBe(false);
    expect(open("plan-change:2026-12-22:gone", day(22, lesson))).toBe(false);
    expect(open("plan-change:2026-12-22:20:00>17:00", day(22, lesson))).toBe(true);
    expect(open("plan-change:2026-12-22:20:00>19:00", day(22, lesson))).toBe(false);
    expect(open("plan-change:2026-12-22:>2026-12-23", day(22), day(23, lesson))).toBe(true);
    expect(open("plan-change:2026-12-22:>2026-12-23", day(22), day(23))).toBe(false);
    expect(open("plan-change:2026-12-22:empty:af5e", day(22))).toBe(true);
    expect(open("plan-change:2026-12-22:empty:af5e", day(22, { text: "Nghỉ học", off: true }))).toBe(false);
    expect(open("plan-no-time:2026-12-22", day(22, { text: "HỌC BUỔI 12", lessons: [{ start: "20:00" }] }))).toBe(true);
    expect(open("plan-no-time:2026-12-22", day(22, lesson))).toBe(false);
    expect(open("plan-no-lesson:2026-12-21", day(21), day(22))).toBe(true);
    expect(open("plan-no-lesson:2026-12-21", day(21), day(22, lesson))).toBe(false);
    expect(open("plan-change:2027-01-05:gone", day(22))).toBe(true);
  });

  it("weeks written from Sunday to Sunday all through the file are somebody's way of writing them: he counts the real days and says nothing", async () => {
    await start({
      plan: [...block("KẾ HOẠCH TUẦN 11 LỚP B1.9 (13/12 - 20/12)", { 3: "HỌC BUỔI 11 lúc 20h" }), ...block("KẾ HOẠCH TUẦN 12 LỚP B1.9 (20/12 - 27/12)", { 3: "HỌC BUỔI 12 lúc 20h" })],
      stats: [["Họ và tên", "Tuần 11 (13/12 - 20/12)", "", "Tuần 12 (20/12 - 27/12)"]],
    });
    await until(21, 12);
    expect(said()).toEqual([]);
    expect(lessons()[0]).toBe("2026-12-22-2000 12");
  });

  it("a mistake in the statistics tab that is put right within minutes is not asked about", async () => {
    const stats = (span: string): string[][] => [["Họ và tên", `Tuần 11 (${span})`]];
    await start({ stats: stats("13/12 - 20/12") });
    await until(21, 9, 2);
    sheets.sheets[SHEET]!["TRỢ GIẢNG"] = stats("14/12 - 20/12");
    await until(21, 9, 40);
    expect(said()).toEqual([]);
    sheets.sheets[SHEET]!["TRỢ GIẢNG"] = stats("13/12 - 20/12");
    await until(21, 12);
    expect(said()).toEqual([]);
  });
});

describe("weekly-plan: days off written in the file", () => {
  const HOLIDAY = "KẾ HOẠCH TUẦN 13 LỚP B1.9 (28/12 - 3/1)";
  /** "Nghỉ Tết Dương lịch" in one cell from Thursday to Sunday, as teachers write it: the file has its text in Thursday's row only. */
  const joinHoliday = (): void => {
    const row = tab().findLastIndex((r) => r[1] === "Thứ 5");
    (tab()[row] as string[])[2] = "NGHỈ TẾT DƯƠNG LỊCH";
    for (const r of [1, 2, 3]) (tab()[row + r] as string[])[2] = "";
    sheets.joins["KẾ HOẠCH"] = [{ row, col: 2, rows: 4 }];
  };
  const w53 = block(HOLIDAY, { ...USUAL, 3: "HỌC BUỔI 13 lúc 20h", 7: "Bổ sung bài còn thiếu", 8: "HỌC BUỔI 14 lúc 20h" });
  const offDays = (): string[] => ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"].filter((d) => classes().offOn(CLASS, d));

  it("one cell over the holiday is every day's: they are days off, and nothing is asked", async () => {
    await start({ at: vnDate(2026, 12, 27, 9, 0), plan: [...w51, ...w52, ...w53] });
    await until(27, 9, 5);
    const before = said().length;
    expect(lessons()).toContain("2027-01-03-2000 14");
    joinHoliday();
    await until(27, 9, 45);
    expect(said()).toHaveLength(before);
    expect(lessons()).not.toContain("2027-01-03-2000 14");
    expect(homework(W53)).toEqual(["Shadowing 12-28T23:59"]);
    expect(offDays()).toEqual(["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
  });

  it("the week after such a holiday is made on the first day back, from the last week without days off", async () => {
    await start({ at: vnDate(2027, 1, 3, 7, 50), plan: [...w51, ...w52, ...w53] });
    joinHoliday();
    await until(34, 9);
    expect(sheets.writes).toEqual([]);
    expect(said()).toEqual([]);
    await t.clock.leap(22.9 * 3_600_000);
    await until(35, 8, 15);
    expect(said()).toEqual([expect.stringContaining("em lên kế hoạch tuần 04/01 - 10/01 cho lớp B1.9 rồi ạ")]);
    expect(tab(OWN).slice(-7).map((r) => r[1])).toEqual(["Nộp Shadowing", "HỌC BUỔI 14 lúc 20h\nNhận BT Workbook 14 + Nộp vở ghi", "", "Nạp BT wb", "Nộp TAK12", "", ""]);
  });

  it("a lesson said to be given on such a day is given, the class is not off then, and the shared cell stays as it is", async () => {
    await start({ at: vnDate(2026, 12, 27, 9, 0), plan: [...w51, ...w52, ...w53], people: true });
    joinHoliday();
    await until(27, 9, 5);
    t.bot.services.directory.grantRole("bql-ha", "bql");
    const cell = structuredClone(tab());
    const out = await t.bot.services.commands.run({ action: "class.moveSession", args: { classId: CLASS, date: "2026-12-29", to: "2027-01-02", start: "20:00", was: "20:00" }, requester: { kind: "person", zaloId: "bql-ha", threadId: "control" }, reason: "test" });
    expect(JSON.stringify(out.result)).toContain("còn file lớp thì");
    await until(27, 9, 30);
    expect(tab().slice(-6)).toEqual(cell.slice(-6));
    expect(lessons().some((l) => l.startsWith("2027-01-02-2000"))).toBe(true);
    expect(offDays()).toEqual(["2026-12-31", "2027-01-01", "2027-01-03"]);
  });

  it("a question nobody was asked yet goes when the file has answered it", async () => {
    await start({ at: vnDate(2026, 12, 27, 9, 0), plan: [...w51, ...w52, ...w53], mode: "shadow" });
    await until(27, 9, 5);
    edit("Thứ 6", "", 2);
    edit("CN", "", 2);
    await until(27, 9, 30);
    const open = (): string[] => (t.bot.services.db.prepare("SELECT key FROM p_linglot_sheet_problems WHERE said_at IS NULL ORDER BY key").all() as { key: string }[]).map((r) => r.key);
    expect(open()).toEqual([expect.stringMatching(/^plan-change:2027-01-01:empty:/u), "plan-change:2027-01-03:gone"]);
    joinHoliday();
    await until(27, 9, 45);
    expect(open()).toEqual([]);
  });
});

describe("weekly-plan: the new week on Sunday", () => {
  it("is told to, and asked of, whoever is named in the main teacher's place", async () => {
    await start({ extra: ["teacher-watch"], at: vnDate(2026, 12, 27, 7, 30) });
    const s = t.bot.services;
    s.db.prepare("INSERT INTO p_linglot_group_members (group_id, person_id, name) VALUES (?, 'u-mai', 'Mai')").run(TEACHERS);
    s.db.prepare("INSERT INTO p_linglot_staff_names (person_id, name, title, set_by, set_at) VALUES ('u-mai', 'Mai', 'cô', 'test', '')").run();
    s.settings.setOverride("teacher-watch", "asked", "u-mai", "test", "test", CLASS);
    await until(27, 8, 12);
    expect(t.channel.sent.filter((m) => m.threadId === TEACHERS).map((m) => [m.mentionIds, m.text?.split(",")[0]])).toEqual([[["u-mai"], "Cô Mai ơi"]]);
    expect(new TeacherTasks({ db: s.db, clock: t.clock }).openTasks(CLASS).map((x) => x.personId)).toEqual(["u-mai"]);
  });

  it("copies the last week into Vinh's own tab, tells the teacher group, and follows what they change there", async () => {
    await start({ at: vnDate(2026, 12, 27, 7, 30) });
    await until(27, 8, 12);
    expect(tab(OWN)).toEqual([
      ["KẾ HOẠCH TUẦN 13 LỚP B1.9 (28/12 - 03/01)"], ["Ngày", "Nhiệm vụ HS"], ["Thứ 2", "Nộp Shadowing"], ["Thứ 3", "HỌC BUỔI 13 lúc 20h\nNhận BT Workbook 13 + Nộp vở ghi"], ["Thứ 4", ""], ["Thứ 5", "Nạp BT wb"], ["Thứ 6", "Nộp TAK12"], ["Thứ 7", ""], ["CN", ""],
    ]);
    expect(tab()).toEqual([...w51, ...w52]);
    const msg = said();
    expect(msg).toHaveLength(1);
    expect(msg[0]).toBe(
      "Thầy cô ơi, em lên kế hoạch tuần 28/12 - 03/01 cho lớp B1.9 rồi ạ: buổi 13 Thứ 3 (29/12) lúc 20:00. Tuần này có Tết Dương lịch (01/01), lớp có nghỉ hôm nào không ạ?\nThầy cô xem ở tab THỬ NGHIỆM TRỢ GIẢNG, cần đổi gì thì sửa thẳng trong đó, em làm theo bản đã sửa:\nhttps://docs.google.com/spreadsheets/d/sheet-1/edit#gid=102\nThầy cô đăng lên nhóm chính trước 13:30 giúp em nhé.",
    );
    expect(t.channel.sent.find((m) => m.threadId === TEACHERS)?.mentionIds).toEqual([GV]);
    expect(new TeacherTasks({ db: t.bot.services.db, clock: t.clock }).openTasks(CLASS).map((x) => x.personId)).toEqual([GV]);
    expect(homework(W53)).toHaveLength(4);
    (tab(OWN)[6] as string[])[1] = "Nghỉ Tết";
    (tab(OWN)[3] as string[])[1] = "HỌC BUỔI 13 lúc 19h";
    await until(27, 8, 45);
    expect(homework(W53)).toEqual(["Shadowing 12-28T23:59", "Workbook 12-31T23:59"]);
    expect(lessons()).toContain("2026-12-29-1900 13");
    await t.restart();
    await until(27, 13);
    expect(said()).toHaveLength(1);
    expect(said(MAIN)).toEqual([]);
  });

  it("writes below KẾ HOẠCH, as every class is set at first", async () => {
    await start({ at: vnDate(2026, 12, 27, 7, 55), people: true });
    await until(27, 8, 12);
    expect(tab().slice(0, 18)).toEqual([...w51, ...w52].slice(0, 18));
    expect(tab().filter((r) => (r[1] ?? "").startsWith("KẾ HOẠCH"))).toHaveLength(3);
    expect(said()[0]).toContain("ở tab KẾ HOẠCH");
  });

  it("leaves out what was called off by word before, and asks nothing about a holiday the class is off for", async () => {
    await start({ at: vnDate(2026, 12, 27, 7, 30) });
    classes().addBreak(CLASS, "2026-12-31", "2027-01-03", "nghỉ lễ", "test");
    t.bot.services.directory.grantRole("bql-ha", "bql");
    await t.bot.services.commands.run({ action: "class.cancelSession", args: { classId: CLASS, date: "2026-12-29", reason: "GV bận" }, requester: { kind: "person", zaloId: "bql-ha", threadId: "control" }, reason: "test" });
    await until(27, 8, 12);
    expect(tab(OWN).map((r) => r[1])).toEqual([undefined, "Nhiệm vụ HS", "Nộp Shadowing", "Nghỉ học (GV bận)\nNhận BT Workbook 12 + Nộp vở ghi", "", ...Array<string>(4).fill("Nghỉ học (nghỉ lễ)")]);
    expect(said()).toEqual([expect.stringContaining("em lên kế hoạch tuần 28/12 - 03/01 cho lớp B1.9 rồi ạ")]);
    expect(said()[0]).not.toContain("Tết Dương lịch");
  });

  it("leaves a week the teachers already wrote, and only invites them", async () => {
    const w53 = block("KẾ HOẠCH TUẦN 13 LỚP B1.9 (28/12 - 3/1)", { ...USUAL, 3: "HỌC BUỔI 13 lúc 20h" });
    await start({ at: vnDate(2026, 12, 27, 7, 55), plan: [...w51, ...w52, ...w53] });
    await until(27, 8, 12);
    expect(sheets.writes).toEqual([]);
    expect(said()[0]).toContain("có sẵn trong file rồi ạ: buổi 13 Thứ 3 (29/12) lúc 20:00.");
  });

  it("in trial mode nothing is written or sent: drafts only, and the plan is still followed", async () => {
    await start({ at: vnDate(2026, 12, 27, 7, 55), mode: "shadow" });
    await until(27, 9);
    expect(sheets.writes).toEqual([]);
    expect(said()).toEqual([]);
    expect(drafts().filter((x) => x.includes("em lên kế hoạch tuần"))).toHaveLength(1);
    expect(homework(W53)).toHaveLength(4);
  });

  it("does not ask about days that are over when it leaves trial mode", async () => {
    await start({ mode: "shadow" });
    await until(21, 9, 2);
    edit("Thứ 3", "HỌC BUỔI 12 lúc 17h");
    edit("Thứ 5", "");
    await until(21, 9, 30);
    expect(drafts()).toHaveLength(1);
    await t.clock.leap(47 * 3_600_000);
    await until(23, 9);
    t.bot.services.modes.set("weekly-plan", "auto", { kind: "admin-page" }, "test");
    await until(23, 9, 5);
    expect(said()).toEqual([expect.stringMatching(/file lớp B1\.9: Thứ 5 \(24\/12\) đang để trống/u)]);
  });

  it("says nothing false while Google is down, and copies once it answers", async () => {
    await start({ at: vnDate(2026, 12, 27, 7, 55) });
    await until(27, 7, 58);
    sheets.failing = new Error("503");
    await until(27, 9, 30);
    expect(said()).toEqual([]);
    sheets.failing = undefined;
    await until(27, 9, 45);
    expect(said()).toHaveLength(1);
  });

  it("a write that failed is made once Google answers, without anybody writing anew", async () => {
    await start();
    const { db } = t.bot.services;
    const writer = new ClassSheets({ port: sheets, db, clock: t.clock, classes: classes(), alert: () => {}, modeOf: () => "auto" });
    sheets.failing = new Error("503");
    expect(await writer.writeCells(CLASS, OWN, [{ a1: "H1", value: "x" }], { feature: "weekly-plan", mode: "auto" })).toEqual({ state: "queued" });
    sheets.failing = undefined;
    await until(21, 9, 15);
    expect(tab(OWN)[0]?.[7]).toBe("x");
    expect(writer.pending()).toEqual([]);
  });
});

describe("weekly-plan: the teachers' post in the main group", () => {
  const post = (text: string, photo = false) => t.say(MAIN, GV, text, photo ? { attachments: [{ kind: "photo", refId: "p1" }] } : {});
  const openTasks = () => new TeacherTasks({ db: t.bot.services.db, clock: t.clock }).openTasks(CLASS).length;

  it("closes the request, and a plan typed differently from the file is asked about once", async () => {
    await start({ at: vnDate(2026, 12, 27, 7, 55) });
    await until(27, 8, 12);
    expect(openTasks()).toBe(1);
    await post("Kế hoạch tuần cô gửi sau nhé các em");
    expect(openTasks()).toBe(1);
    await post("KẾ HOẠCH TUẦN 13 (28/12 - 03/01)\nThứ 2: Nộp Shadowing\nThứ 3: HỌC BUỔI 13 lúc 20h, nộp vở ghi\nThứ 5: Nộp TAK12\nThứ 6: Nộp TAK12");
    await until(27, 8, 30);
    expect(openTasks()).toBe(0);
    expect(weeks().get(CLASS, W53)).toMatchObject({ status: "posted", postedByPerson: { by: GV } });
    // The question waits an hour after the copy's message (BS-8).
    expect(said()).toHaveLength(1);
    await until(27, 9, 5);
    expect(said().slice(1)).toEqual(["Thầy cô ơi, em xem file lớp B1.9: bản kế hoạch tuần 28/12 - 03/01 trên nhóm chính khác file: Thứ 5 (31/12) trên nhóm ghi “Nộp TAK12”, trong file ghi “Nạp BT wb”. Em theo bên nào ạ?"]);
  });

  it("holds the post against the file as it is then: what was just written there and posted, or is put there right after, is no question", async () => {
    const w53 = block("KẾ HOẠCH TUẦN 13 LỚP B1.9 (28/12 - 3/1)", { ...USUAL, 3: "HỌC BUỔI 13 lúc 20h" });
    await start({ at: vnDate(2026, 12, 27, 9, 0), plan: [...w51, ...w52, ...w53] });
    await until(27, 9, 2);
    const before = said().length;
    // Written since the last reading, with a day emptied, and posted at once.
    edit("Thứ 4", "Nạp BT wb", 2);
    edit("Thứ 5", "", 2);
    await post("KẾ HOẠCH TUẦN 13 (28/12 - 03/01)\nThứ 2: Nộp Shadowing\nThứ 3: HỌC BUỔI 13 lúc 20h\nThứ 4: Nạp BT wb\nThứ 6: Nộp TAK12");
    await until(27, 9, 6);
    expect(homework(W53)).toContain("Workbook 12-30T23:59");
    // Posted first, and changed in the file some minutes later.
    await post("KẾ HOẠCH TUẦN 13 (28/12 - 03/01)\nThứ 2: Nộp Shadowing\nThứ 3: HỌC BUỔI 13 lúc 20h\nThứ 4: Nạp BT wb\nThứ 6: Nộp bài viết");
    await until(27, 9, 10);
    edit("Thứ 6", "Nộp bài viết", 2);
    await until(27, 10);
    expect(homework(W53)).toContain("Bài viết 01-01T23:59");
    expect(said()).toHaveLength(before);
    // Two posts with a mistake each: asked about each, once.
    for (const day of ["Thứ 2: Nộp TAK12\nThứ 3: HỌC BUỔI 13 lúc 20h\nThứ 4: Nạp BT wb", "Thứ 2: Nộp Shadowing\nThứ 3: HỌC BUỔI 13 lúc 19h\nThứ 4: Nạp BT wb"]) {
      await post(`KẾ HOẠCH TUẦN 13 (28/12 - 03/01)\n${day}`);
      await until(27, t.clock.now().getUTCHours() + 7 + 1);
    }
    expect(said().slice(before)).toEqual([expect.stringContaining("bản kế hoạch tuần 28/12 - 03/01 trên nhóm chính khác file: Thứ 2 (28/12)"), expect.stringContaining("khác file: Thứ 3 (29/12)")]);
  });

  it("looks at a posted picture once, and asks where it differs from the file", async () => {
    await start({ at: vnDate(2026, 12, 27, 7, 55) });
    await until(27, 8, 12);
    t.channel.addMedia("p1", "ảnh lớp", "image/png");
    t.channel.addMedia("p2", "ảnh kế hoạch", "image/png");
    let seen = 0;
    t.ai.reply((i) => (i.images?.length ?? 0) > 0, () => (++seen === 1 ? { isPlan: false } : { isPlan: true, from: "28/12", days: [{ day: "Thứ 2", text: "Nộp Shadowing" }, { day: "Thứ 3", text: "HỌC BUỔI 13 lúc 19h\nNộp vở ghi" }] }));
    const photo = (n: number) => t.say(MAIN, GV, "", { msgId: `m${n}`, attachments: [{ kind: "photo", refId: `p${n}`, url: `https://photo.example.test/p${n}.jpg` }] });
    // Posted while the AI is away: it waits.
    t.ai.failWith(AWAY);
    await photo(1);
    for (let i = 0; i < 5; i++) {
      await t.run(60_000);
      await new Promise((r) => setTimeout(r, 20));
    }
    t.ai.recover();
    for (const n of [1, 2]) {
      await photo(n);
      // The download touches the real disk: wait for it, not for the bot's clock.
      for (let i = 0; i < 100 && seen < n; i++) {
        await t.run(60_000);
        await new Promise((r) => setTimeout(r, 20));
      }
    }
    await photo(1);
    await until(27, 11);
    expect(seen).toBe(2);
    expect(openTasks()).toBe(0);
    expect(said().slice(1)).toEqual([expect.stringContaining("ảnh kế hoạch tuần 28/12 - 03/01 trên nhóm chính khác file: Thứ 3 (29/12) trên nhóm ghi “HỌC BUỔI 13 lúc 19h; Nộp vở ghi”, trong file ghi “HỌC BUỔI 13 lúc 20h; Nhận BT Workbook 13 + Nộp vở ghi”. Em theo bên nào ạ?")]);
  });
});

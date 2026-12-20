import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { vnDate } from "@linglot/core";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { FakeSheets } from "../../test/fixtures/fake-sheets.js";
import { ClassStore } from "../domain/classes.js";
import { STAT_KINDS, type StatKind, type StatsTable } from "../domain/stats-table.js";
import { ClassSheets } from "./class-sheets.js";
import { columnKind, parseStatsTab, statsTab } from "./stats-tab.js";

/** The statistics tab: weeks side by side and stacked, in the spellings the classes use (all invented here), and Vinh's own layout. */

const TODAY = "2026-12-21";
const WEEK = "2026-W51"; // 14/12 - 20/12
const CLASS = "B1.9";
const SHEET = "sheet-1";
const roster = [{ id: "an", name: "Lê An" }, { id: "ha", name: "Trần Thu Hà" }, { id: "minh", name: "Đỗ Đức Minh" }];

/** Weeks side by side: the header typed in several ways, other work each week, one student with a note. */
const WIDE = [
  ["STT", "Họ và tên", "Ngày khai giảng", "Tuần 13 (7/12 - 13/12", "", "", "Tuần 14/12 - 20/12", "", "", "", ""],
  ["", "", "", "Workbook", "Shadowing", "TAK12", "Workbook", "Letter/ Email/ Essay", "Tienganhk12", "Vở ghi", "Chép lại bài chữa viết"],
  ["1", "Lê An", "7/9", "8", "90", "Tốt", "8,3", "7", "Rất tốt", "Đầy đủ", "Done"],
  ["2", "Trần Thu Hà (Xin muộn)", "", "", "", "", "9.375", "delay", "", "Thiếu", ""],
  ["3", "Đỗ Đức Minh chuyển B1.8 sang", "", "", "", "", "", "", "Khá", "", "Not"],
];
/** One block per week, one under the other. */
const STACKED = [
  ["Họ Tên", "Tuần 23 (7/12 - 13/12)"],
  ["", "Workbook", "K12"],
  ["Lê An", "9", "Đạt"],
  ["Trần Thu Hà", "8", "Khá"],
  [],
  [],
  ["Họ Tên", "Tuần 24 (14/12 - 20/12)"],
  ["", "Workbook", "K12", "Shadowing", "Tóm tắt", "Vở ghi"],
  ["Lê An", "7/5", "Tốt", "80", "8.5", "Done"],
  ["Trần Thu Hà", "", "", "100", "", ""],
];

let d: DomainDb;
beforeEach(() => void (d = domainDb(vnDate(2026, 12, 21, 8, 0))));
afterEach(() => d.close());

function file(tabs: Record<string, string[][]>, writePeopleTabs = false) {
  const fake = new FakeSheets({ [SHEET]: structuredClone(tabs) });
  const classes = new ClassStore({ db: d.db, clock: d.clock, directory: d.directory, emit: d.emit });
  classes.upsert(CLASS, { sheetId: SHEET, startDate: "2026-09-07" }, "test");
  const sheets = new ClassSheets({ port: fake, db: d.db, clock: d.clock, classes, alert: () => {}, modeOf: () => "auto", policy: () => ({ ownTab: "VINH", writePeopleTabs }) });
  const deps = { sheets, roster, now: d.clock.now() };
  const read = async (planned: StatKind[] = []) => {
    const f = await statsTab.read(deps, CLASS, WEEK, planned);
    return Object.fromEntries([...(f?.cells ?? [])].map(([id, cells]) => [id, Object.fromEntries(STAT_KINDS.flatMap((k) => (cells[k] ? [[k, cells[k].text]] : [])))]));
  };
  const write = (t: StatsTable, final = true) => statsTab.write(deps, { id: CLASS, startDate: "2026-09-07" }, WEEK, t, { feature: "weekly-stats", mode: "auto", final });
  const tab = (name: string): string[][] => fake.sheets[SHEET]?.[name] ?? [];
  return { fake, sheets, deps, read, write, tab };
}

const TABLE: StatsTable = {
  columns: ["workbook", "shadowing", "k12", "notebook"], notes: [],
  rows: [
    { studentId: "an", name: "Lê An", cells: [{ state: "mark", text: "8,6", value: 8.6 }, { state: "mark", text: "95%", value: 95 }, { state: "mark", text: "Tốt, thiếu 1 bài", lacks: 1 }, { state: "done", text: "Đã nộp" }] },
    { studentId: "ha", name: "Trần Thu Hà", cells: [{ state: "missing", text: "Chưa nộp" }, { state: "waiting", text: "", owner: "web" }, { state: "missing", text: "Chưa làm" }, { state: "excused", text: "–" }] },
    { studentId: "minh", name: "Đỗ Đức Minh", cells: [{ state: "handed", text: "Đã nộp", owner: "teacher" }, { state: "mark", text: "80%", value: 80 }, { state: "mark", text: "Khá" }, { state: "done", text: "Đã nộp" }] },
  ],
};

describe("reading the statistics tab", () => {
  it("the names of the columns, in the classes' words", () => {
    const of = Object.fromEntries(["Workbook", "WB 12", "Letter / Email / Essay / review", "Bài tóm tắt", "Shadowing", "Tienganhk12", "TAK12", "K12", "Vở ghi", "Vở chữa Workbook", "Chép lại bài chữa viết", "Bài chữa", "Grammar"].map((h) => [h, columnKind(h)]));
    expect(of).toEqual({
      Workbook: "workbook", "WB 12": "workbook", "Letter / Email / Essay / review": "summary", "Bài tóm tắt": "summary", Shadowing: "shadowing", Tienganhk12: "k12", TAK12: "k12", K12: "k12",
      "Vở ghi": "notebook", "Vở chữa Workbook": "workbook_fix", "Chép lại bài chữa viết": "writing_fix", "Bài chữa": "fix", Grammar: undefined,
    });
  });

  it("weeks side by side are found by their dates, students by name whatever stands beside it", async () => {
    expect(parseStatsTab(WIDE, TODAY).map((b) => [b.monday, b.number, b.col, b.nameCol])).toEqual([["2026-12-07", 13, 3, 1], ["2026-12-14", undefined, 6, 1]]);
    expect(await file({ "TRỢ GIẢNG": WIDE }).read()).toEqual({
      an: { workbook: "8,3", summary: "7", k12: "Rất tốt", notebook: "Đã nộp", writing_fix: "Đã nộp" },
      ha: { workbook: "9,38", summary: "delay", notebook: "Thiếu" },
      minh: { k12: "Khá", writing_fix: "Chưa nộp" },
    });
  });

  it("stacked weeks, the mark the sheet took for a date, and the columns of the week before", async () => {
    const f = file({ "THỐNG KÊ BÀI TẬP": STACKED });
    expect(await f.read()).toEqual({ an: { workbook: "7,5", summary: "8,5", shadowing: "80%", k12: "Tốt", notebook: "Đã nộp" }, ha: { shadowing: "100%" } });
    expect((await statsTab.read(f.deps, CLASS, WEEK, []))?.before).toEqual(["workbook", "k12"]);
  });

  it("the teachers' trial tab is never read", async () => {
    expect(await file({ "THỬ NGHIỆM TRỢ GIẢNG": STACKED }).read()).toEqual({});
  });
});

describe("writing the week's results", () => {
  it("makes the week in Vinh's own tab in the recommended layout, numbered on from the teachers' tab", async () => {
    const f = file({ "THỐNG KÊ BÀI TẬP": STACKED.slice(0, 4) });
    await f.write(TABLE);
    expect(f.tab("VINH")).toEqual([
      ["Họ và tên", "Tuần 24 (14/12 - 20/12/2026)"],
      ["", "Workbook", "Shadowing", "TAK12", "Vở ghi"],
      ["Lê An", "8.6", "95%", "Tốt, thiếu 1 bài", "Đã nộp"],
      ["Trần Thu Hà", "Chưa nộp", "", "Chưa làm", "–"],
      ["Đỗ Đức Minh", "", "80%", "Khá", "Đã nộp"],
    ]);
    // Marks are numbers with a number format, so a sheet never reads one as a date; the teachers' tab is untouched.
    expect(f.fake.writes.find((w) => w.value === 8.6)).toMatchObject({ format: "0.0#" });
    expect(f.tab("THỐNG KÊ BÀI TẬP")).toEqual(STACKED.slice(0, 4));
    // What Vinh wrote is his: read back, it is nobody's word against the stores.
    expect(await f.read()).toEqual({ an: {}, ha: {}, minh: {} });
  });

  it("later marks fill their cells; a person's change in it stays and is read as theirs; a new student goes below", async () => {
    const f = file({});
    await f.write(TABLE, false);
    expect(f.tab("VINH")[3]).toEqual(["Trần Thu Hà", "", "", "", ""]);
    (f.tab("VINH")[2] as string[])[1] = "9";
    const next = structuredClone(TABLE);
    (next.rows[2] as StatsTable["rows"][number]).cells[0] = { state: "mark", text: "7", value: 7 };
    next.rows.push({ studentId: "bao", name: "Bùi Gia Bảo", cells: [{ state: "mark", text: "6", value: 6 }, { state: "none", text: "" }, { state: "none", text: "" }, { state: "done", text: "Đã nộp" }] });
    roster.push({ id: "bao", name: "Bùi Gia Bảo" });
    await f.write(next, false);
    roster.pop();
    expect(f.tab("VINH").map((r) => r[1])).toEqual(["Tuần 15 (14/12 - 20/12/2026)", "Workbook", "9", "", "7", "6"]);
    expect((await f.read()).an).toEqual({ workbook: "9" });
  });

  it("in the teachers' tab, only where the class allows it: their columns, their words, the empty cells", async () => {
    const f = file({ "TRỢ GIẢNG": WIDE }, true);
    await f.write(TABLE);
    const rows = f.tab("TRỢ GIẢNG");
    // Workbook was the teacher's for An and Hà; Minh's is not marked; TAK12 of Hà was empty.
    expect(rows.slice(2).map((r) => [r[6], r[8]])).toEqual([["8,3", "Rất tốt"], ["9.375", "Chưa làm"], ["", "Khá"]]);
    // There is no Shadowing column this week, and none is made in their tab.
    expect(rows[1]).toEqual(WIDE[1]);
  });

  it("adds a week that is not there yet beside the last one, or below it, as the tab does", async () => {
    const wide = file({ "TRỢ GIẢNG": WIDE.map((r) => r.slice(0, 6)).map((r, i) => (i === 0 ? ["STT", "Họ và tên", "Tuần 12 (30/11 - 6/12)", "Tuần 13 (7/12 - 13/12)"] : i === 1 ? ["", "", "Workbook", "Tiếng Anh K12"] : r.slice(0, 4))) }, true);
    await wide.write(TABLE);
    expect(wide.tab("TRỢ GIẢNG")[0]?.[4]).toBe("Tuần 14 (14/12 - 20/12/2026)");
    expect(wide.tab("TRỢ GIẢNG")[1]?.slice(4)).toEqual(["Workbook", "Shadowing", "Tiếng Anh K12", "Vở ghi"]);
    expect(wide.tab("TRỢ GIẢNG")[2]?.slice(4)).toEqual(["8.6", "95", "Tốt, thiếu 1 bài", "Đã nộp"]);
    const stacked = file({ "THỐNG KÊ BÀI TẬP": STACKED.slice(0, 4) }, true);
    await stacked.write(TABLE);
    expect(stacked.tab("THỐNG KÊ BÀI TẬP").slice(5, 8)).toEqual([["Họ và tên", "Tuần 24 (14/12 - 20/12/2026)"], ["", "Workbook", "Shadowing", "K12", "Vở ghi"], ["Lê An", "8.6", "95", "Tốt, thiếu 1 bài", "Đã nộp"]]);
  });

  it("stands beside the plan's copy in Vinh's tab without reading it as students", async () => {
    const f = file({ VINH: [["KẾ HOẠCH TUẦN 14 LỚP B1.9 (14/12 - 20/12)"], ["Thứ 2", "Nộp Shadowing"]] });
    await f.write(TABLE);
    expect(f.tab("VINH")[3]).toEqual(["Họ và tên", "Tuần 15 (14/12 - 20/12/2026)"]);
    expect(parseStatsTab(f.tab("VINH"), TODAY)[0]?.rows.map((r) => r.name)).toEqual(["Lê An", "Trần Thu Hà", "Đỗ Đức Minh"]);
  });
});

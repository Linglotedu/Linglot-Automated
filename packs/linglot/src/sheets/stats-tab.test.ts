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
const OWN = "THỬ NGHIỆM TRỢ GIẢNG";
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

function file(tabs: Record<string, string[][]>) {
  const fake = new FakeSheets({ [SHEET]: structuredClone(tabs) });
  const classes = new ClassStore({ db: d.db, clock: d.clock, directory: d.directory, emit: d.emit });
  classes.upsert(CLASS, { sheetId: SHEET, startDate: "2026-09-07" }, "test");
  const sheets = new ClassSheets({ port: fake, db: d.db, clock: d.clock, classes, alert: () => {}, modeOf: () => "auto", policy: () => ({ ownTab: OWN, writePeopleTabs: true }) });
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
    // The stage may stand before the week; the plan's own header is none.
    const heads = (...names: string[]) => parseStatsTab([["Họ và tên", ...names], ["", "Workbook", "Workbook"], ["Lê An", "8", "9"]], TODAY).map((b) => [b.monday, b.stage, b.number]);
    expect(heads("Tuần 13 (7/12 - 13/12)", "ĐỢT 2: TUẦN 1 (14/12 - 20/12)")).toEqual([["2026-12-07", undefined, 13], ["2026-12-14", "ĐỢT 2", 1]]);
    expect(heads("ĐỢT 2: KẾ HOẠCH TUẦN 1 LỚP B1.9 (14/12 - 20/12)", "Đợt 2 - Tuần 1 ( 14/12-  20/12)")).toEqual([["2026-12-14", "Đợt 2", 1]]);
    expect(await file({ "TRỢ GIẢNG": WIDE }).read()).toEqual({
      an: { workbook: "8,3", summary: "7", k12: "Rất tốt", notebook: "Đã nộp", writing_fix: "Đã nộp" },
      ha: { workbook: "9,38", summary: "–", notebook: "Thiếu" },
      minh: { k12: "Khá", writing_fix: "Chưa nộp" },
    });
  });

  it("stacked weeks, the mark the sheet took for a date, and the columns of the week before", async () => {
    const f = file({ "THỐNG KÊ BÀI TẬP": STACKED });
    expect(await f.read()).toEqual({ an: { workbook: "7,5", summary: "8,5", shadowing: "80%", k12: "Tốt", notebook: "Đã nộp" }, ha: { shadowing: "100%" } });
    expect((await statsTab.read(f.deps, CLASS, WEEK, []))?.before).toEqual(["workbook", "k12"]);
  });

  it("Vinh's own tab is never taken for the teachers'", async () => {
    // Its older weeks are a copy the staff made; without a teachers' tab they still say how the class counts its work.
    expect((await statsTab.read(file({ [OWN]: STACKED }).deps, CLASS, "2026-W52", []))?.before).toEqual(["workbook", "summary", "shadowing", "k12", "notebook"]);
    const both = file({ [OWN]: [["Họ Tên", "Tuần 24 (14/12 - 20/12)"], ["", "Workbook"], ["Lê An", "5"]], "TRỢ GIẢNG": WIDE });
    expect((await both.read()).an?.workbook).toBe("8,3");
  });
});

/** Vinh's tab as the staff copied it from the teachers': two weeks side by side, in the class's words, two students with one short name. */
const COPY = [
  ["STT", "Họ và tên", "Tuần 12 (30/11 - 6/12)", "", "", "", "Tuần 13 (7/12 - 13/12)", "", "", ""],
  ["", "", "Workbook", "Shadowing", "TAK12", "Vở ghi", "Workbook", "Shadowing", "TAK12", "Vở ghi"],
  ["1", "Lê An", "8", "90", "Tốt", "Done", "9", "Done", "Rất tốt", "Đầy đủ"],
  ["2", "Thu Hà", "7", "", "Not", "Not", "AI", "80", "Khá", "Done"],
  ["3", "Đức Minh", "8 (nộp bù)", "85", "Not", "Done", "Not", "Not", "Not", "Done (muộn)"],
];

describe("writing the week's results", () => {
  it("starts to the right of a note somebody keeps beside the last week", async () => {
    const f = file({ [OWN]: COPY.map((r, i) => (i === 2 ? [...r, "", "chuyển ca tối"] : r)) });
    await f.write(TABLE);
    expect(f.tab(OWN)[0]?.slice(10)).toEqual(["", "", "Tuần 14 (14/12 - 20/12)"]);
    expect(f.tab(OWN)[2]?.slice(10, 13)).toEqual(["", "chuyển ca tối", "8.6"]);
  });

  it("copies out a new week beside the last one: its look, its words, its numbers", async () => {
    const f = file({ [OWN]: COPY, "TRỢ GIẢNG": WIDE.map((r) => r.slice(0, 6)) });
    const theirs = structuredClone(f.tab("TRỢ GIẢNG"));
    expect(await f.write(TABLE)).toEqual({ state: "done", unclear: [] });
    expect(f.tab(OWN).map((r) => r.slice(10))).toEqual([
      ["Tuần 14 (14/12 - 20/12)"],
      ["Workbook", "Shadowing", "TAK12", "Vở ghi"],
      ["8.6", "95", "Tốt, thiếu 1 bài", "Done"],
      ["Not", "", "Not", "–"],
      ["Done", "80", "Khá", "Done"],
    ]);
    expect(f.tab(OWN).map((r) => r.slice(0, 10))).toEqual(COPY);
    expect(f.tab("TRỢ GIẢNG")).toEqual(theirs);
    // The header is joined like last week's, each empty column looks like its kind of work, and each word like the cell it came from.
    expect(f.fake.looks).toEqual(expect.arrayContaining([
      { tab: OWN, from: "G1", to: "K1:N1", merge: true }, { tab: OWN, from: "G2", to: "K2:N2" },
      { tab: OWN, from: "G3", to: "K3:K5" }, { tab: OWN, from: "H4", to: "L3:L5" }, { tab: OWN, from: "J4", to: "N3:N5" },
      { tab: OWN, from: "G3", to: "K3" }, { tab: OWN, from: "G5", to: "K4" }, { tab: OWN, from: "J4", to: "N3" },
    ]));
    // What Vinh wrote is his: read back, it is nobody's word against the stores.
    expect(await f.read()).toEqual({ an: {}, ha: {}, minh: {} });
  });

  it("during the week only what is certain; a person's cell stays and counts as theirs; a new student goes below", async () => {
    const f = file({ [OWN]: COPY });
    await f.write(TABLE, false);
    expect(f.tab(OWN)[3]?.slice(10)).toEqual([]);
    (f.tab(OWN)[2] as string[])[10] = "9";
    const next = structuredClone(TABLE);
    (next.rows[2] as StatsTable["rows"][number]).cells[0] = { state: "mark", text: "7", value: 7 };
    next.rows.push({ studentId: "bao", name: "Bùi Gia Bảo", cells: [{ state: "mark", text: "6", value: 6 }, { state: "none", text: "" }, { state: "none", text: "" }, { state: "done", text: "Đã nộp" }] });
    roster.push({ id: "bao", name: "Bùi Gia Bảo" });
    await f.write(next, false);
    roster.pop();
    expect(f.tab(OWN).map((r) => r[10])).toEqual(["Tuần 14 (14/12 - 20/12)", "Workbook", "9", undefined, "7", "6"]);
    expect(f.tab(OWN)[5]?.[1]).toBe("Bùi Gia Bảo");
    expect((await f.read()).an).toEqual({ workbook: "9" });
  });

  it("a mark that was taken back leaves his tab too; one a person typed over his stays", async () => {
    const f = file({ [OWN]: COPY });
    await f.write(TABLE);
    (f.tab(OWN)[2] as string[])[11] = "70";
    const next = structuredClone(TABLE);
    for (const r of next.rows) r.cells[1] = { state: "waiting", text: "", owner: "web" };
    await f.write(next);
    expect(f.tab(OWN).slice(2).map((r) => [r[10], r[11] ?? ""])).toEqual([["8.6", "70"], ["Not", ""], ["Done", ""]]);
  });

  it("a week goes by the name the plan gives it where the plan counts by stages, his own header too; one somebody typed stays", async () => {
    const plan = (header: string): string[][] => [[header], ["Thứ 2", "Nộp Shadowing"]];
    const f = file({ [OWN]: COPY, "KẾ HOẠCH": plan("KẾ HOẠCH TUẦN 14 LỚP B1.9 (14/12 - 20/12)") });
    await f.write(TABLE);
    expect(f.tab(OWN)[0]?.[10]).toBe("Tuần 14 (14/12 - 20/12)");
    (f.tab("KẾ HOẠCH")[0] as string[])[0] = "ĐỢT 2: KẾ HOẠCH TUẦN 1 LỚP B1.9 ( 14/12-  20/12)";
    await f.write(TABLE);
    expect(f.tab(OWN)[0]?.slice(10)).toEqual(["ĐỢT 2: TUẦN 1 (14/12 - 20/12)"]);
    // The week after it is not in the plan yet: counted on inside the stage.
    const next = (t: StatsTable, week = "2026-W52") => statsTab.write(f.deps, { id: CLASS }, week, t, { feature: "weekly-stats", mode: "auto", final: false });
    await next(TABLE);
    expect(f.tab(OWN)[0]?.[14]).toBe("ĐỢT 2: TUẦN 2 (21/12 - 27/12)");
    (f.tab(OWN)[0] as string[])[14] = "Tuần thi (21/12 - 27/12)";
    await next(TABLE);
    expect(f.tab(OWN)[0]?.[14]).toBe("Tuần thi (21/12 - 27/12)");
  });

  it("the row of a student he adds looks like those above it, with the next number; one he added plainly before is made so too", async () => {
    const f = file({ [OWN]: COPY });
    const bao = { studentId: "bao", name: "Bùi Gia Bảo", cells: [{ state: "mark", text: "6", value: 6 }, { state: "none", text: "" }, { state: "none", text: "" }, { state: "none", text: "" }] } satisfies StatsTable["rows"][number];
    roster.push({ id: "bao", name: "Bùi Gia Bảo" }, { id: "chi", name: "Mai Chi" });
    await f.write({ ...TABLE, rows: [...TABLE.rows, bao] }, false);
    expect(f.tab(OWN)[5]?.slice(0, 2)).toEqual(["4", "Bùi Gia Bảo"]);
    expect(f.fake.looks).toEqual(expect.arrayContaining([["A5", "A6"], ["B5", "B6"], ["G3", "K6"], ["J4", "N6"]].map(([from, to]) => ({ tab: OWN, from, to }))));
    // As he used to write it: the name alone.
    (f.tab(OWN)[5] as string[])[0] = "";
    f.fake.looks.length = 0;
    await f.write({ ...TABLE, rows: [...TABLE.rows, bao, { ...bao, studentId: "chi", name: "Mai Chi" }] }, false);
    roster.splice(-2);
    expect(f.tab(OWN).slice(5).map((r) => r.slice(0, 2))).toEqual([["4", "Bùi Gia Bảo"], ["5", "Mai Chi"]]);
    expect(f.fake.looks.map((l) => l.to)).toEqual(expect.arrayContaining(["A", "B", "K", "L", "M", "N"].flatMap((c) => [`${c}6`, `${c}7`])));
  });

  it("a student the list has by a short name keeps the row under the full one; the second row he once added goes again, a teacher's stays", async () => {
    const f = file({ [OWN]: COPY });
    const bao = (name: string): StatsTable["rows"][number] => ({ studentId: "bao", name, cells: [{ state: "mark", text: "6", value: 6 }, { state: "none", text: "" }, { state: "none", text: "" }, { state: "none", text: "" }] });
    roster.push({ id: "bao", name: "Gia Bảo" });
    await f.write({ ...TABLE, rows: [...TABLE.rows, bao("Gia Bảo")] }, false);
    expect(f.tab(OWN)[5]?.slice(0, 2)).toEqual(["4", "Gia Bảo"]);
    // The teachers put the full name in above it.
    f.tab(OWN)[4] = ["3", "Bùi Gia Bảo"];
    await f.write({ ...TABLE, rows: [...TABLE.rows.slice(0, 2), bao("Gia Bảo")] }, false);
    roster.pop();
    expect(f.tab(OWN)[4]?.[10]).toBe("6");
    expect(f.tab(OWN)[5]?.filter((c) => c !== "")).toEqual([]);
  });

  it("two students with one short name: the teachers' tab says who is in which row; else nobody is written or added", async () => {
    const short = COPY.map((r) => (r[1] === "Đức Minh" || r[1] === "Thu Hà" ? r.with(1, "Hà") : r));
    const people = WIDE.map((r) => r.slice(0, 6)).map((r) => (r[1]?.startsWith("Đỗ") === true ? r.with(1, "Phạm Ngọc Hà") : r));
    roster.splice(2, 1, { id: "minh", name: "Phạm Ngọc Hà" });
    const known = file({ [OWN]: short, "TRỢ GIẢNG": people });
    const unknown = file({ [OWN]: short });
    const out = [await known.write(TABLE), await unknown.write(TABLE)];
    roster.splice(2, 1, { id: "minh", name: "Đỗ Đức Minh" });
    expect(out.map((o) => o.unclear.sort())).toEqual([[], ["ha", "minh"]]);
    expect(known.tab(OWN).slice(3).map((r) => r.slice(10))).toEqual([["Not", "", "Not", "–"], ["Done", "80", "Khá", "Done"]]);
    expect(unknown.tab(OWN).slice(3).map((r) => r.slice(10))).toEqual([[], []]);
  });

  it("a second row of weeks goes on to the right; the teachers' own columns and notes are left alone", async () => {
    const f = file({ [OWN]: [...COPY.map((r, i) => (i === 0 ? r.with(2, "Tuần 11 (23/11 - 29/11)").with(6, "Tuần 12 (30/11 - 6/12)") : r)), [], ["", "Họ và tên", "Tuần 13 (7/12 - 13/12)"], ["", "", "Workbook", "K12"], ["1", "Lê An", "9", "Tốt"]] });
    await f.write(TABLE);
    expect(f.tab(OWN).slice(6).map((r) => r.slice(4))).toEqual([["Tuần 14 (14/12 - 20/12)"], ["Workbook", "K12", "Shadowing", "Vở ghi"], ["8.6", "Tốt, thiếu 1 bài", "95", "Done"], ["Not", "Not", "", "–"], ["Done", "Khá", "80", "Done"]]);
    // An older week that is not there is not put behind the newer one.
    expect(await statsTab.write(f.deps, { id: CLASS }, "2026-W47", TABLE, { feature: "weekly-stats", mode: "auto", final: true })).toMatchObject({ state: "skipped" });
    // The week is there already, made by a person, with their notes beside it: only their columns are filled.
    const made = file({ [OWN]: [["Họ và tên", "Tuần 14 (14/12 - 20/12)", "", "Ghi chú"], ["", "Workbook", "Vở ghi"], ["Lê An", "", "", "hay quên"]] });
    await made.write(TABLE);
    expect(made.tab(OWN)[2]).toEqual(["Lê An", "8.6", "Đã nộp", "hay quên"]);
  });

  it("a file without a week yet gets the plain table; the plan's copy in it is not read as students", async () => {
    const f = file({ [OWN]: [["KẾ HOẠCH TUẦN 14 LỚP B1.9 (14/12 - 20/12)"], ["Thứ 2", "Nộp Shadowing"]], "THỐNG KÊ BÀI TẬP": STACKED.slice(0, 4) });
    await f.write(TABLE);
    expect(f.tab(OWN).slice(3)).toEqual([
      ["", "Họ và tên", "Tuần 24 (14/12 - 20/12)"],
      ["", "", "Workbook", "K12", "Shadowing", "Vở ghi"],
      ["", "Lê An", "8.6", "Tốt, thiếu 1 bài", "95%", "Đã nộp"],
      ["", "Trần Thu Hà", "Chưa nộp", "Chưa làm", "", "–"],
      ["", "Đỗ Đức Minh", "Đã nộp", "Khá", "80%", "Đã nộp"],
    ].map((r) => r.slice(1)));
    // Marks are numbers with a number format, so a sheet never reads one as a date.
    expect(f.fake.writes.find((w) => w.value === 8.6)).toMatchObject({ format: "0.0#" });
    expect(f.tab("THỐNG KÊ BÀI TẬP")).toEqual(STACKED.slice(0, 4));
    expect(parseStatsTab(f.tab(OWN), TODAY)[0]?.rows.map((r) => r.name)).toEqual(["Lê An", "Trần Thu Hà", "Đỗ Đức Minh"]);
  });
});

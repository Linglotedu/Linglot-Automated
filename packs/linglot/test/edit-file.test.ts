import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type CommandOutcome } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, parseDanhSach, StudentStore } from "../src/index.js";
import { FakeSheets } from "./fixtures/fake-sheets.js";

/** The management says who left and who joined, or which cell to change: the class and its Google Sheet change with it. */

const CONTROL = "control";
const BOSS = "bql";
const CLASS = "B1.9";
const LIST = "DANH SÁCH B1.9";
const list = (): string[][] => [
  ["DANH SÁCH HỌC SINH B1.9"],
  ["Thứ tự buổi", "", "1", "2"],
  ["STT", "Họ và tên", "21/9", "28/9"],
  ["1", "Đỗ Đức Minh", "ok", "no"],
  ["2", "Lê Bảo An", "ok", "ok"],
  ["3", "Phạm Gia Khôi", "ok", "ok"],
  ["", "", "FALSE"],
  [],
  ["", "Tổng", "=COUNTA(C4:C6)"],
];

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

async function start(): Promise<{ t: TestBot; sheets: FakeSheets; names: () => string[]; run: (action: string, args: Record<string, unknown>, who?: string) => Promise<CommandOutcome> }> {
  const sheets = new FakeSheets({ s1: { [LIST]: list(), "THỬ NGHIỆM TRỢ GIẢNG": [["x"]] } });
  const t = (tb = await createTestBot({ pack: createLinglotPack({ sheets }), start: vnDate(2026, 12, 22, 20, 0), modes: { "group-registry": "auto", "class-insight": "auto" } }));
  const { db, directory } = t.bot.services;
  directory.grantRole(BOSS, "bql");
  directory.grantRole("gv", "gv", { classId: CLASS });
  new ClassStore({ db, clock: t.clock, directory, emit: () => {} }).upsert(CLASS, { sheetId: "s1" }, "test");
  const students = new StudentStore(db, t.clock);
  students.addMany(CLASS, [{ name: "Đỗ Đức Minh", row: 4 }, { name: "Lê Bảo An", row: 5 }, { name: "Phạm Gia Khôi", row: 6 }]);
  let n = 0;
  return {
    t, sheets, names: () => students.list(CLASS).map((s) => s.name),
    run: (action, args, who = BOSS) => t.bot.services.commands.run({ action, args: { classId: CLASS, nonce: `n${++n}`, ...args }, requester: { kind: "person", zaloId: who, threadId: CONTROL }, reason: "test" }),
  };
}

describe("who left and who joined", () => {
  it("changes the class and its list in the file, and the old rows keep their attendance", async () => {
    const { sheets, names, run } = await start();
    const out = await run("registry.changeStudents", { leave: ["đức minh", "bảo an"], join: ["Ngô Gia Hân"] });
    expect(out.messageVi).toContain("Giờ lớp có 2 bạn");
    expect(out.messageVi).toContain("sửa luôn trong tab danh sách");
    expect(names()).toEqual(["Phạm Gia Khôi", "Ngô Gia Hân"]);
    expect(out.messageVi).toContain("cuối tab");
    expect(sheets.sheets.s1?.[LIST]?.slice(3)).toEqual([
      ["1", "Phạm Gia Khôi", "ok", "ok"], ["2", "Ngô Gia Hân", "FALSE"], [], ["", "Tổng", "=COUNTA(C4:C6)"],
      [], [], [], ["", "HỌC SINH ĐÃ NGHỈ"], ["", "Đỗ Đức Minh (nghỉ từ 22/12)", "ok", "no"], ["", "Lê Bảo An (nghỉ từ 22/12)", "ok", "ok"], [],
    ]);
    // The next one goes under them, and the file read again has none of them ("Tổng" is told apart later, by the import).
    await run("registry.changeStudents", { leave: ["Gia Khôi"] });
    expect(sheets.sheets.s1?.[LIST]?.slice(-3)).toEqual([["", "Lê Bảo An (nghỉ từ 22/12)", "ok", "ok"], ["", "Phạm Gia Khôi (nghỉ từ 22/12)", "ok", "ok"], []]);
    expect(parseDanhSach(sheets.sheets.s1?.[LIST] ?? []).map((e) => e.name)).toEqual(["Ngô Gia Hân", "Tổng"]);
  });

  it("takes those marked as gone earlier, still standing among the others, to the bottom too", async () => {
    const { sheets, names, run } = await start();
    // They left while the file could not be changed; somebody then marked them where they stood.
    sheets.failing = new Error("down");
    await run("registry.changeStudents", { leave: ["Đức Minh", "Bảo An"] });
    sheets.failing = undefined;
    const tab = sheets.sheets.s1?.[LIST] as string[][];
    for (const r of [3, 4]) (tab[r] as string[])[1] += " (nghỉ từ 20/12)";
    const out = await run("registry.changeStudents", { leave: ["Đức Minh", "Bảo An"] });
    expect(out.messageVi).toContain("Giờ lớp có 1 bạn");
    expect(names()).toEqual(["Phạm Gia Khôi"]);
    const rows = sheets.sheets.s1?.[LIST] as string[][];
    expect(rows[3]?.slice(0, 2)).toEqual(["1", "Phạm Gia Khôi"]);
    expect(rows.slice(-4)).toEqual([["", "HỌC SINH ĐÃ NGHỈ"], ["", "Đỗ Đức Minh (nghỉ từ 20/12)", "ok", "no"], ["", "Lê Bảo An (nghỉ từ 20/12)", "ok", "ok"], []]);
  });

  it("brings a student standing under the closing line back under the last one, tick boxes and all", async () => {
    const { t, sheets, run } = await start();
    new StudentStore(t.bot.services.db, t.clock).addMany(CLASS, [{ name: "Ngô Gia Hân", row: 9 }]);
    const tab = sheets.sheets.s1?.[LIST] as string[][];
    // No free row between the list and its closing line, as in a full class.
    for (let i = tab.findIndex((r) => r[1] === "Tổng") - 1; (tab[i]?.[1] ?? "") === ""; i--) tab.splice(i, 1);
    const total = tab.findIndex((r) => r[1] === "Tổng");
    tab.splice(total + 1, 0, ["4", "Ngô Gia Hân"]);
    await run("registry.changeStudents", { leave: ["Đức Minh"] });
    const rows = sheets.sheets.s1?.[LIST] as string[][];
    expect(rows.filter((r) => /^\d+$/u.test(r[0] ?? "") && (r[1] ?? "") !== "").map((r) => r.slice(0, 2))).toEqual([["1", "Lê Bảo An"], ["2", "Phạm Gia Khôi"], ["3", "Ngô Gia Hân"]]);
    const names = rows.map((r) => r[1] ?? "").filter((x) => x !== "");
    expect(names.indexOf("Ngô Gia Hân")).toBeLessThan(names.indexOf("Tổng"));
    expect(names.filter((x) => x === "Ngô Gia Hân")).toHaveLength(1);
  });

  it("finds the row of a student whose family name is cut short there, and moves nobody else", async () => {
    const { sheets, names, run } = await start();
    const tab = sheets.sheets.s1?.[LIST] as string[][];
    (tab[4] as string[])[1] = "L. Bảo An";
    await run("registry.changeStudents", { leave: ["Đức Minh"] });
    expect(sheets.sheets.s1?.[LIST]?.slice(3, 5)).toEqual([["1", "L. Bảo An", "ok", "ok"], ["2", "Phạm Gia Khôi", "ok", "ok"]]);
    expect((await run("registry.changeStudents", { leave: ["Bảo An"] })).messageVi).toContain("Giờ lớp có 1 bạn");
    expect(sheets.sheets.s1?.[LIST]?.at(-2)).toEqual(["", "L. Bảo An (nghỉ từ 22/12)", "ok", "ok"]);
    await run("registry.changeStudents", { join: ["Lê Bảo An"] });
    expect(names()).toHaveLength(2);
    expect(sheets.sheets.s1?.[LIST]?.slice(3, 5)).toEqual([["1", "Phạm Gia Khôi", "ok", "ok"], ["2", "Lê Bảo An", "ok", "ok"]]);
  });

  it("brings a student back with everything on file", async () => {
    const { t, sheets, names, run } = await start();
    const id = t.bot.services.db.prepare("SELECT id FROM p_linglot_students WHERE name = 'Lê Bảo An'").get();
    await run("registry.changeStudents", { leave: ["Bảo An"] });
    await run("registry.changeStudents", { join: ["Lê Bảo An"] });
    expect(names()).toContain("Lê Bảo An");
    expect(t.bot.services.db.prepare("SELECT id FROM p_linglot_students WHERE name = 'Lê Bảo An'").all()).toEqual([id]);
    expect((sheets.sheets.s1?.[LIST] as string[][])[5]).toEqual(["3", "Lê Bảo An", "ok", "ok"]);
  });

  it("adds a row when the list has none free, and cannot put back a cell whose row has moved", async () => {
    const { sheets, run } = await start();
    await run("sheet.edit", { tab: "danh sách", cells: [{ cell: "D4", value: "ok" }] });
    await run("registry.changeStudents", { join: ["Ngô Gia Hân", "Vũ Hà My", "Bùi Hải Yến"] });
    expect(sheets.sheets.s1?.[LIST]?.slice(6, 10).map((r) => r.slice(0, 2))).toEqual([["4", "Ngô Gia Hân"], ["5", "Vũ Hà My"], ["6", "Bùi Hải Yến"], ["", "Tổng"]]);
    expect((await run("sheet.edit", { undo: true })).result?.data).toMatchObject({ ok: false });
    expect(sheets.sheets.s1?.[LIST]?.[3]?.[3]).toBe("ok");
  });

  it("somebody who is on no list need not be taken off it: he says so, and moves the others", async () => {
    const { names, run } = await start();
    const out = await run("registry.changeStudents", { leave: ["Hải Yến"] });
    expect(out.messageVi).toContain("Hải Yến vốn không có trong danh sách lớp");
    expect(out.result?.data).toMatchObject({ ok: true, notOnTheList: ["Hải Yến"] });
    expect(names()).toHaveLength(3);
    expect((await run("registry.changeStudents", { leave: ["Gia Khôi", "Hải Yến"] })).messageVi).toMatch(/đã cho nghỉ Phạm Gia Khôi.*Hải Yến vốn không có trong danh sách/su);
    expect(names()).toHaveLength(2);
  });

  it("moves nobody when one name is not clear, and says so when the file cannot be changed", async () => {
    const { t, sheets, names, run } = await start();
    new StudentStore(t.bot.services.db, t.clock).addMany(CLASS, [{ name: "Vũ Đức Minh", row: 9 }]);
    expect((await run("registry.changeStudents", { leave: ["Bảo An", "Đức Minh"] })).result?.data).toMatchObject({ ok: false });
    expect(names()).toHaveLength(4);
    await run("registry.changeStudents", { leave: ["Vũ Đức Minh"] });
    sheets.failing = new Error("down");
    expect((await run("registry.changeStudents", { leave: ["Bảo An"] })).messageVi).toContain("chưa sửa được trong file");
    expect(names()).toHaveLength(2);
  });
});

describe("a cell of the file", () => {
  it("is changed when the management asks and put back again; never a formula or for a teacher", async () => {
    const { sheets, run } = await start();
    const at = (): string | undefined => (sheets.sheets.s1?.[LIST] as string[][])[3]?.[3];
    const out = await run("sheet.edit", { tab: "danh sách", cells: [{ cell: "d4", value: "ok" }, { cell: "C9", value: "5" }] });
    expect(out.result?.data).toMatchObject({ changed: [{ cell: "D4", was: "no", now: "ok" }] });
    expect(JSON.stringify(out.result?.data)).toContain("C9");
    expect(at()).toBe("ok");
    await run("sheet.edit", { undo: true });
    expect(at()).toBe("no");
    await run("sheet.edit", { tab: "danh sách", cells: [{ cell: "D4", value: "ok" }] }, "gv");
    expect(at()).toBe("no");
  });
});

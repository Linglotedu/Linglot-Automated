import type { AlertEvent, Mode } from "@linglot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { FakeSheets } from "../../test/fixtures/fake-sheets.js";
import { sandboxSheet } from "../../test/fixtures/sandbox-sheet.js";
import { ClassStore } from "../domain/classes.js";
import { ClassSheets, type SheetBlock, type SheetPolicy } from "./class-sheets.js";

const SHEET = "sheet-b2-2";
let t: DomainDb;
let fake: FakeSheets;
let alerts: AlertEvent[];
let sheets: ClassSheets;
let modes: Record<string, Mode>;
let policy: SheetPolicy;

beforeEach(() => {
  t = domainDb();
  const classes = new ClassStore({ db: t.db, clock: t.clock, directory: t.directory, emit: t.emit });
  classes.upsert("B2.2", { sheetId: SHEET }, "bql-1");
  classes.upsert("B1.7", {}, "bql-1");
  fake = new FakeSheets({ [SHEET]: sandboxSheet("B2.2") });
  alerts = [];
  modes = {};
  policy = { ownTab: "VINH", writePeopleTabs: true };
  sheets = new ClassSheets({ port: fake, db: t.db, clock: t.clock, classes, alert: (e) => alerts.push(e), modeOf: (f) => modes[f] ?? "auto", policy: () => policy });
});
afterEach(() => t.close());

const auto = { feature: "weekly-plan", mode: "auto" as const };
/** The writes stored but not made (shadow mode). */
const drafted = () => t.db.prepare("SELECT class_id AS classId, tab, header FROM p_linglot_sheet_writes WHERE state = 'draft' ORDER BY updated_at, id").all();

const week12 = (thu = "Nạp bài K12"): SheetBlock => ({
  tab: "ke hoach",
  header: "KẾ HOẠCH TUẦN 12 LỚP B2.2 (21/12–27/12)",
  rows: [
    ["Ngày", "Việc của học sinh"],
    ["Thứ 2", "Học buổi 12; nhận Workbook 12"],
    ["Thứ 5", thu],
  ],
});

/** Every cell that differs between two copies of a spreadsheet, as "tab!A1: before → after". */
function diff(before: Record<string, string[][]>, after: Record<string, string[][]>): string[] {
  const out: string[] = [];
  for (const tab of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[tab] ?? [];
    const b = after[tab] ?? [];
    for (let r = 0; r < Math.max(a.length, b.length); r++) {
      const ra = a[r] ?? [];
      const rb = b[r] ?? [];
      for (let c = 0; c < Math.max(ra.length, rb.length); c++) {
        const va = ra[c] ?? "";
        const vb = rb[c] ?? "";
        if (va !== vb) out.push(`${tab}!${String.fromCharCode(65 + c)}${r + 1}: ${va} → ${vb}`);
      }
    }
  }
  return out;
}

describe("which tabs Vinh may write", () => {
  it("writes only in his own tab, made when missing, until the class allows the teachers' tabs", async () => {
    policy = { ownTab: "VINH", writePeopleTabs: false };
    const before = fake.snapshot(SHEET);
    expect(await sheets.writeBlock("B2.2", week12(), auto)).toMatchObject({ state: "skipped" });
    expect(diff(before, fake.snapshot(SHEET))).toEqual([]);
    expect((await sheets.writeBlock("B2.2", { ...week12(), tab: "VINH" }, auto)).state).toBe("done");
    expect(fake.snapshot(SHEET).VINH?.[0]?.[0]).toBe("KẾ HOẠCH TUẦN 12 LỚP B2.2 (21/12–27/12)");
    expect(await sheets.ensureOwnTab("B2.2")).toBe("VINH");
    expect(await sheets.ensureOwnTab("B1.7")).toBeUndefined();
  });

  it("drops a queued write when the class no longer allows it", async () => {
    fake.failing = new Error("down");
    expect((await sheets.writeBlock("B2.2", week12(), auto)).state).toBe("queued");
    fake.failing = undefined;
    policy = { ownTab: "VINH", writePeopleTabs: false };
    await sheets.retry();
    expect(sheets.pending()).toEqual([]);
    expect(fake.writes).toEqual([]);
  });

  it("takes Vinh's own tab for a teachers' tab only when it is asked for by name; colours go nowhere else", async () => {
    policy = { ownTab: "THỐNG KÊ CỦA VINH", writePeopleTabs: true };
    const tabs = fake.sheets[SHEET] as Record<string, string[][]>;
    fake.sheets[SHEET] = { "THỐNG KÊ CỦA VINH": [["x"]], ...tabs };
    expect((await sheets.readTab("B2.2", "thong ke"))?.title).toBe("THỐNG KÊ BÀI TẬP");
    expect((await sheets.readTab("B2.2", "thong ke cua vinh"))?.title).toBe("THỐNG KÊ CỦA VINH");
    const looks = [{ from: "A1", to: "J1:K1", merge: true as const }];
    await sheets.writeCells("B2.2", "thong ke bai tap", [{ a1: "J1", value: "y", like: "A1" }], { ...auto, looks });
    expect(fake.looks).toEqual([]);
    await sheets.writeCells("B2.2", "THỐNG KÊ CỦA VINH", [{ a1: "J1", value: "y" }], { ...auto, looks: [...looks, { from: "A1", to: "A1:B1" }] });
    expect(fake.looks).toEqual([{ ...looks[0], tab: "THỐNG KÊ CỦA VINH" }]);
    // When he last wrote it, by its label: what he tells people who ask.
    await sheets.writeCells("B2.2", "THỐNG KÊ CỦA VINH", [{ a1: "J2", value: "z" }], { ...auto, label: "stats:2026-W52" });
    expect(sheets.writtenAt("B2.2", ["stats:2026-W52", "stats-week:2026-12-21"])).toEqual(t.clock.now());
    expect(sheets.writtenAt("B2.2", ["stats:2026-W51"])).toBeUndefined();
  });
});

describe("ClassSheets.readTab", () => {
  it("reads a tab by its folded title prefix and writes nothing; no sheet or no tab gives undefined", async () => {
    const tab = await sheets.readTab("B2.2", "danh sach");
    expect(tab?.title).toBe("DANH SÁCH B2.2");
    expect(tab?.rows[1]?.[1]).toBe("Phạm Minh Hiền");
    expect(await sheets.readTab("B2.2", "khong co")).toBeUndefined();
    expect(await sheets.readTab("B1.7", "danh sach")).toBeUndefined();
    expect(fake.writes).toEqual([]);
  });

  it("gives the address of a tab, of the file when the tab is not there or Google is silent, and none without a file", async () => {
    const file = `https://docs.google.com/spreadsheets/d/${SHEET}/edit`;
    expect(await sheets.linkTo("B2.2", "danh sach")).toBe(`${file}#gid=${101 + Object.keys(fake.sheets[SHEET] ?? {}).indexOf("DANH SÁCH B2.2")}`);
    expect(await sheets.linkTo("B2.2", "khong co")).toBe(file);
    expect(await sheets.linkTo("B1.7", "danh sach")).toBeUndefined();
    fake.failing = new Error("no key");
    expect(await sheets.linkTo("B2.2", "danh sach")).toBe(file);
  });

  it("throws when Google cannot be reached", async () => {
    fake.failing = new Error("no key");
    await expect(sheets.readTab("B2.2", "gv chinh")).rejects.toThrow("no key");
  });
});

describe("ClassSheets.writeBlock", () => {
  it("appends a new block below the last used row and changes no other cell", async () => {
    const before = fake.snapshot(SHEET);
    expect(await sheets.writeBlock("B2.2", week12(), auto)).toEqual({ state: "done" });
    const after = fake.snapshot(SHEET);
    // The sandbox KẾ HOẠCH tab uses rows 1–7; one empty row, then the block from row 9.
    expect(after["KẾ HOẠCH"]?.slice(8)).toEqual([["KẾ HOẠCH TUẦN 12 LỚP B2.2 (21/12–27/12)"], ["Ngày", "Việc của học sinh"], ["Thứ 2", "Học buổi 12; nhận Workbook 12"], ["Thứ 5", "Nạp bài K12"]]);
    const outside = diff(before, { ...after, "KẾ HOẠCH": (after["KẾ HOẠCH"] ?? []).slice(0, 8) });
    expect(outside).toEqual([]);
    expect(await sheets.findBlock("B2.2", "ke hoach", "ke hoach tuan 12")).toEqual({ row: 9, rows: after["KẾ HOẠCH"]?.slice(8) });
    expect(await sheets.findBlock("B2.2", "ke hoach", "KẾ HOẠCH TUẦN 11")).toEqual({ row: 1, rows: (before["KẾ HOẠCH"] ?? []).slice(0, 5) });
    expect(await sheets.findBlock("B2.2", "ke hoach", "KẾ HOẠCH TUẦN 13")).toBeUndefined();
  });

  it("writing the same block again changes nothing", async () => {
    await sheets.writeBlock("B2.2", week12(), auto);
    const before = fake.snapshot(SHEET);
    const writes = fake.writes.length;
    expect(await sheets.writeBlock("B2.2", week12(), auto)).toEqual({ state: "done" });
    expect(fake.writes.length).toBe(writes);
    expect(diff(before, fake.snapshot(SHEET))).toEqual([]);
  });

  it("keeps a person's edit of a cell the bot wrote, reports it, and still updates the bot's other cells", async () => {
    await sheets.writeBlock("B2.2", week12(), auto);
    const tab = fake.sheets[SHEET]?.["KẾ HOẠCH"] as string[][];
    (tab[10] as string[])[1] = "Học buổi 12 (dời sang Thứ 3)";
    const out = await sheets.writeBlock("B2.2", { ...week12("Nạp bài K12 trước 21:00"), rows: [["Ngày", "Việc của học sinh"], ["Thứ 2", "Học buổi 12; nhận Workbook 12 (bản mới)"], ["Thứ 5", "Nạp bài K12 trước 21:00"]] }, auto);
    expect(out).toEqual({ state: "done", personChanged: [{ cell: "B11", bot: "Học buổi 12; nhận Workbook 12 (bản mới)", person: "Học buổi 12 (dời sang Thứ 3)" }] });
    expect(tab[10]).toEqual(["Thứ 2", "Học buổi 12 (dời sang Thứ 3)"]);
    expect(tab[11]).toEqual(["Thứ 5", "Nạp bài K12 trước 21:00"]);
  });

  it("never writes into a block a person made (no cell of it was written by the bot)", async () => {
    const before = fake.snapshot(SHEET);
    const out = await sheets.writeBlock("B2.2", { tab: "ke hoach", header: "KẾ HOẠCH TUẦN 11 LỚP B2.2 (14/12–20/12)", rows: [["Ngày", "Việc của học sinh"], ["Thứ 2", "Học buổi 11"]] }, auto);
    expect(out.state).toBe("done");
    expect(out.personChanged).toEqual([{ cell: "B3", bot: "Học buổi 11", person: "Học buổi 11; nhận Workbook 11" }]);
    expect(diff(before, fake.snapshot(SHEET))).toEqual([]);
  });

  it("writes a score as a number with the 0.0# format, never as text Sheets could read as a date", async () => {
    await sheets.writeBlock("B2.2", { tab: "thong ke", header: "THỐNG KÊ TUẦN 12", rows: [["Phạm Minh Hiền", 9.5]] }, auto);
    const score = fake.writes.find((w) => w.a1.startsWith("B") && w.tab === "THỐNG KÊ BÀI TẬP");
    expect(score).toMatchObject({ value: 9.5, format: "0.0#" });
    expect(typeof score?.value).toBe("number");
  });

  it("in shadow stores a draft and touches nothing; off does nothing", async () => {
    expect(await sheets.writeBlock("B2.2", week12(), { feature: "weekly-plan", mode: "shadow" })).toEqual({ state: "draft" });
    expect(await sheets.writeBlock("B2.2", week12(), { feature: "weekly-plan", mode: "shadow" })).toEqual({ state: "draft" });
    expect(fake.calls).toEqual([]);
    expect(fake.writes).toEqual([]);
    expect(drafted()).toEqual([{ classId: "B2.2", tab: "ke hoach", header: "KẾ HOẠCH TUẦN 12 LỚP B2.2 (21/12–27/12)" }]);
    const off = await sheets.writeBlock("B2.2", { ...week12(), header: "KẾ HOẠCH TUẦN 13" }, { feature: "weekly-plan", mode: "off" });
    expect(off.state).toBe("skipped");
    expect(fake.calls).toEqual([]);
    expect(t.db.prepare("SELECT COUNT(*) AS n FROM p_linglot_sheet_writes").get()).toEqual({ n: 1 });
  });

  it("skips, with a reason in both languages, a class without a sheet or a sheet without the tab", async () => {
    const none = await sheets.writeBlock("B1.7", week12(), auto);
    expect([none.state, none.reasonVi, none.reasonEn]).toEqual(["skipped", "Lớp B1.7 chưa có liên kết bảng tính, nên bot chưa ghi được.", "Class B1.7 has no spreadsheet link yet, so the bot cannot write to it."]);
    const noTab = await sheets.writeBlock("B2.2", { ...week12(), tab: "lich thi" }, auto);
    expect(noTab.state).toBe("skipped");
    expect(noTab.reasonVi).toContain('tab "lich thi"');
    expect(noTab.reasonEn).toContain('tab "lich thi"');
    expect(fake.writes).toEqual([]);
  });
});

describe("ClassSheets.fillColumn", () => {
  it("writes only into the named date column, only the rows named", async () => {
    const before = fake.snapshot(SHEET);
    const out = await sheets.fillColumn("B2.2", "gv chinh", "21/12", { "Phạm Minh Hiền": "x", "na uy": "v" }, { feature: "teacher-watch", mode: "auto" });
    expect(out).toEqual({ state: "done" });
    expect(diff(before, fake.snapshot(SHEET))).toEqual(["GV CHÍNH!E3:  → x", "GV CHÍNH!E4:  → v"]);
  });

  it("keeps a value a person already put in the column and reports it", async () => {
    (fake.sheets[SHEET]?.["GV CHÍNH"]?.[3] as string[])[4] = "p";
    const out = await sheets.fillColumn("B2.2", "gv chinh", "21/12", { "Na Uy": "v" }, { feature: "teacher-watch", mode: "auto" });
    expect(out).toEqual({ state: "done", personChanged: [{ cell: "E4", bot: "v", person: "p" }] });
    expect(fake.writes).toEqual([]);
  });

  it("never creates a column: a missing one is skipped with a reason", async () => {
    const before = fake.snapshot(SHEET);
    const out = await sheets.fillColumn("B2.2", "gv chinh", "28/12", { "Na Uy": "x" }, { feature: "teacher-watch", mode: "auto" });
    expect(out.state).toBe("skipped");
    expect(out.reasonVi).toContain('chưa có cột "28/12"');
    expect(out.reasonEn).toContain('has no column "28/12"');
    expect(diff(before, fake.snapshot(SHEET))).toEqual([]);
  });

  it("in shadow stores a draft and touches nothing", async () => {
    const out = await sheets.fillColumn("B2.2", "gv chinh", "21/12", { "Na Uy": "x" }, { feature: "teacher-watch", mode: "shadow" });
    expect(out).toEqual({ state: "draft" });
    expect(fake.calls).toEqual([]);
    expect(drafted()).toEqual([{ classId: "B2.2", tab: "gv chinh", header: "21/12" }]);
  });
});

describe("ClassSheets queue", () => {
  it("queues a failed write, retries it once per key, alerts once after 24 h and finishes after recovery", async () => {
    fake.failing = new Error("The service is currently unavailable.");
    expect(await sheets.writeBlock("B2.2", week12(), auto)).toEqual({ state: "queued" });
    expect(await sheets.writeBlock("B2.2", week12(), auto)).toEqual({ state: "queued" });
    expect(sheets.pending()).toMatchObject([{ classId: "B2.2", tab: "ke hoach", header: "KẾ HOẠCH TUẦN 12 LỚP B2.2 (21/12–27/12)", state: "queued", attempts: 2, lastError: "The service is currently unavailable." }]);

    await sheets.retry();
    expect(alerts).toEqual([]);
    t.clock.set(new Date(t.clock.now().getTime() + 25 * 3_600_000));
    await sheets.retry();
    await sheets.retry();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ level: "warn", key: "sheets-behind:B2.2" });
    expect(alerts[0]?.titleEn).not.toBe("");
    expect(sheets.pending()[0]?.attempts).toBe(5);

    fake.failing = undefined;
    await sheets.retry();
    expect(sheets.pending()).toEqual([]);
    expect(fake.sheets[SHEET]?.["KẾ HOẠCH"]?.[8]).toEqual(["KẾ HOẠCH TUẦN 12 LỚP B2.2 (21/12–27/12)"]);
    // Done stays done: another retry writes nothing.
    const writes = fake.writes.length;
    await sheets.retry();
    expect(fake.writes.length).toBe(writes);
    expect(alerts).toHaveLength(1);
  });

  it("does not retry a queued write once its feature is off, and keeps it as a draft once it is shadow", async () => {
    fake.failing = new Error("The service is currently unavailable.");
    expect(await sheets.writeBlock("B2.2", week12(), auto)).toEqual({ state: "queued" });
    expect(await sheets.fillColumn("B2.2", "gv chinh", "21/12", { "Na Uy": "x" }, { feature: "teacher-watch", mode: "confirm" })).toEqual({ state: "queued" });
    fake.failing = undefined;
    fake.calls.length = 0;
    modes["weekly-plan"] = "off";
    modes["teacher-watch"] = "shadow";
    await sheets.retry();
    expect(fake.calls).toEqual([]);
    expect(sheets.pending()).toEqual([]);
    const states = t.db.prepare("SELECT feature, state, last_error FROM p_linglot_sheet_writes ORDER BY feature").all() as { feature: string; state: string; last_error: string | null }[];
    expect(states.map((r) => [r.feature, r.state])).toEqual([
      ["teacher-watch", "draft"],
      ["weekly-plan", "skipped"],
    ]);
    expect(states[1]?.last_error).toContain("off");
    expect(drafted()).toEqual([{ classId: "B2.2", tab: "gv chinh", header: "21/12" }]);
  });
});

describe("ClassSheets concurrency", () => {
  it("two writes of the same new block at once leave exactly one block", async () => {
    const [a, b] = await Promise.all([sheets.writeBlock("B2.2", week12(), auto), sheets.writeBlock("B2.2", week12(), auto)]);
    expect(a).toEqual({ state: "done" });
    expect(b).toEqual({ state: "done" });
    const tab = fake.sheets[SHEET]?.["KẾ HOẠCH"] ?? [];
    expect(tab.filter((r) => r[0] === "KẾ HOẠCH TUẦN 12 LỚP B2.2 (21/12–27/12)")).toHaveLength(1);
    expect(fake.calls.filter((c) => c.op === "append")).toHaveLength(1);
  });

  it("a retry and a new write of the same block at once leave exactly one block", async () => {
    fake.failing = new Error("The service is currently unavailable.");
    await sheets.writeBlock("B2.2", week12(), auto);
    fake.failing = undefined;
    await Promise.all([sheets.retry(), sheets.writeBlock("B2.2", week12(), auto)]);
    const tab = fake.sheets[SHEET]?.["KẾ HOẠCH"] ?? [];
    expect(tab.filter((r) => r[0] === "KẾ HOẠCH TUẦN 12 LỚP B2.2 (21/12–27/12)")).toHaveLength(1);
    expect(sheets.pending()).toEqual([]);
  });
});

describe("ClassSheets.writeCells, readTabs and a block in another column", () => {
  it("fills empty cells and its own, and never a person's", async () => {
    const tab = "thong ke";
    const out = await sheets.writeCells("B2.2", tab, [{ a1: "H2", value: 8.5 }, { a1: "B2", value: 9 }], auto);
    expect(out).toEqual({ state: "done", personChanged: [{ cell: "B2", bot: "9", person: "2026-05-09" }] });
    expect(await sheets.writeCells("B2.2", tab, [{ a1: "H2", value: 9 }], auto)).toEqual({ state: "done" });
    expect(fake.sheets[SHEET]?.["THỐNG KÊ BÀI TẬP"]?.[1]).toEqual(["Phạm Minh Hiền", "2026-05-09", "Hoàn thành", "85", "7.5", "Đầy đủ", "", "9"]);
    policy.writePeopleTabs = false;
    expect((await sheets.writeCells("B2.2", tab, [{ a1: "H3", value: 9 }], auto)).state).toBe("skipped");
  });

  it("reads several tabs at once", async () => {
    const tabs = await sheets.readTabs("B2.2", ["ke hoach", "thu nghiem", "VINH"]);
    expect([...(tabs?.keys() ?? [])]).toEqual(["ke hoach"]);
    fake.joins["KẾ HOẠCH"] = [{ row: 5, col: 2, rows: 4 }];
    expect((await sheets.readTabs("B2.2", ["ke hoach"]))?.get("ke hoach")?.joined).toEqual([{ row: 5, col: 2, rows: 4 }]);
    expect(await sheets.readTabs("B1.7", ["ke hoach"])).toBeUndefined();
  });

  it("appends a block from the given column and finds it again", async () => {
    await sheets.writeBlock("B2.2", { ...week12(), col: 1 }, auto);
    await sheets.writeBlock("B2.2", { ...week12("Nạp bài K12, vở ghi"), col: 1 }, auto);
    const tab = fake.sheets[SHEET]?.["KẾ HOẠCH"] ?? [];
    expect(tab.slice(8)).toEqual([["", "KẾ HOẠCH TUẦN 12 LỚP B2.2 (21/12–27/12)"], ["", "Ngày", "Việc của học sinh"], ["", "Thứ 2", "Học buổi 12; nhận Workbook 12"], ["", "Thứ 5", "Nạp bài K12, vở ghi"]]);
  });
});

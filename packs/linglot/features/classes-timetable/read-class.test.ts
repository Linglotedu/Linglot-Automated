import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type CommandOutcome, type Requester } from "@linglot/core";
import { passTo } from "@linglot/testkit/simulate";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, ScoreStore, StudentStore, SubmissionStore, WeekStore } from "../../src/index.js";
import { vnDay } from "../../src/domain/calendar.js";
import { parseDanhSach } from "../../src/roster/danh-sach.js";
import type { LinglotServices } from "../../src/services.js";
import { SheetError } from "../../src/sheets/errors.js";
import { troubleText } from "../../src/sheets/trouble.js";
import { FakeSheets } from "../../test/fixtures/fake-sheets.js";

/** A class's link is enough: the students, the plan, who teaches and when it began come out of the file and the Zalo groups, with nobody asked. */

const CONTROL = "control";
const BOSS = "bql-ha";
const LAN = "z-lan";
const CLASS = "B1.9";
const boss: Requester = { kind: "person", zaloId: BOSS, threadId: CONTROL };

const plan = (first: number): string[][] => [
  ["", "Giáo viên: cô Lan. Trợ giảng: cô Mai"],
  ["", "KẾ HOẠCH TUẦN 1 LỚP B1.9 (21/12 - 27/12)"], ["", "Ngày", "Nhiệm vụ HS"],
  ["", "Thứ 2", ""], ["", "Thứ 3", `HỌC BUỔI ${first} lúc 20h`], ["", "Thứ 4", ""], ["", "Thứ 5", ""], ["", "Thứ 6", `HỌC BUỔI ${first + 1} lúc 20h`], ["", "Thứ 7", ""], ["", "CN", ""],
];
const weekAfter = (first: number): string[][] => plan(first).map((r) => r.map((c) => c.replace("TUẦN 1", "TUẦN 2").replace("21/12 - 27/12", "28/12 - 03/01")));
const on = (label: string, text: string) => (r: string[]): string[] => (r[1] === label ? ["", label, text] : r);
const list = (...names: string[]): string[][] => [["STT", "Họ tên"], ...names.map((n, i) => [String(i + 1), n])];

let t: TestBot;
let sheets: FakeSheets;
afterEach(() => t.close());

async function start(): Promise<void> {
  sheets = new FakeSheets({
    one: { "DANH SÁCH": list("Lê Bảo An", "Đỗ Đức Minh", "Vắng"), "KẾ HOẠCH": plan(1) },
    two: { "DANH SÁCH": list("Lê Bảo An", "Đỗ Đức Minh"), "KẾ HOẠCH": [["", "Lớp chưa có kế hoạch"]] },
  });
  t = await createTestBot({
    pack: createLinglotPack({ sheets, roster: { read: async (c) => parseDanhSach(await sheets.read(classes().get(c)?.sheetId ?? "", "DANH SÁCH")) } }), start: vnDate(2026, 12, 21, 9, 0),
    modes: { "weekly-plan": "auto", "classes-timetable": "auto", "group-registry": "auto" }, heartbeatMs: 3_600_000,
  });
  t.ai
    .reply(/^Ô:/u, (i: { text?: string }) => ({ notStudents: [...(i.text ?? "").matchAll(/^(\d+)\. (Vắng)$/gmu)].map((m) => ({ n: Number(m[1]), text: m[2] })) }))
    .reply(/^LỚP B1\.9/u, { teacher: "cô Lan", assistant: "cô Mai" });
  const { directory: d } = t.bot.services;
  d.grantRole(BOSS, "bql");
  t.channel.groups = [{ id: CONTROL, name: "Vận hành", memberCount: 1, memberIds: [BOSS] }, { id: "g-gv", name: "GV B1.9", memberCount: 3, memberIds: [BOSS, LAN] }, { id: "g-la", name: "B1.9 Bống", memberCount: 2, memberIds: [BOSS, "u-1"] }];
  t.channel.members.set("g-gv", [{ id: BOSS, displayName: "Hà", isSelf: false }, { id: LAN, displayName: "Gv - Nguyễn Lan", isSelf: false }]);
  t.channel.members.set("g-la", [{ id: "u-1", displayName: "Mẹ Bống", isSelf: false }]);
}
const run = (action: string, args: Record<string, unknown>): Promise<CommandOutcome> => t.bot.services.commands.run({ action, args, requester: boss, reason: "test" });
const link = (id: string): Promise<CommandOutcome> => run("class.request", { op: "sheet", classId: CLASS, text: "file lớp B1.9 đây em", link: `https://docs.google.com/spreadsheets/d/${id}/edit` });
const row = (sql: string): unknown => t.bot.services.db.prepare(sql).get();
const names = (): string[] => new StudentStore(t.bot.services.db, t.clock).list(CLASS).map((s) => s.name).sort();
const deps = () => ({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
const work = (week: string): string[] => new WeekStore(deps()).assignments(CLASS, week).map((a) => `${a.kind} ${vnDay(a.dueAt)}`).sort();
const classes = (): ClassStore => new ClassStore({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });

describe("a class's link", () => {
  it("is read at once: the students without the label, the days, the start, the teacher found on Zalo and the assistant by name", async () => {
    await start();
    await run("registry.sync", {});
    const said = (await link("one")).messageVi ?? "";
    for (const x of ["2 học viên", "thứ 3 lúc 20:00, thứ 6 lúc 20:00", "bắt đầu từ 22/12/2026", "Lan dạy chính", "trợ giảng cô Mai", "“B1.9 Bống”"]) expect(said).toContain(x);
    expect(said).not.toContain("còn chưa biết");
    expect(names()).toEqual(["Lê Bảo An", "Đỗ Đức Minh"]);
    expect(row("SELECT gv_id, start_date FROM p_linglot_classes")).toEqual({ gv_id: LAN, start_date: "2026-12-22" });
    expect((await run("class.show", { classId: CLASS })).messageVi).toMatch(/Lịch: thứ 3 20:00/iu);
  });

  it("drops a label taken for a student before, with nobody asked", async () => {
    await start();
    new StudentStore(t.bot.services.db, t.clock).addMany(CLASS, [{ name: "Lê Bảo An", row: 2 }, { name: "Đỗ Đức Minh", row: 3 }, { name: "Vắng", row: 4 }]);
    classes().upsert(CLASS, { sheetId: "one" }, "test");
    await passTo(t, vnDate(2026, 12, 21, 9, 5));
    expect(names()).toEqual(["Lê Bảo An", "Đỗ Đức Minh"]);
    expect(t.bot.services.asks.openAsks()).toEqual([]);
  });

  it("that cannot be opened is said, and read by himself once it is shared", async () => {
    await start();
    sheets.failing = new SheetError("no-access", "403");
    const said = await link("one");
    expect(said.messageVi).toContain("chưa mở được file lớp B1.9");
    expect(said.result?.data).toMatchObject({ fileRead: false, next: expect.stringContaining("CHƯA đọc được") as string });
    expect(names()).toEqual([]);
    sheets.failing = undefined;
    await passTo(t, vnDate(2026, 12, 21, 9, 30));
    expect(names()).toEqual(["Lê Bảo An", "Đỗ Đức Minh"]);
    const google = { status: () => Promise.resolve({ state: "ok" as const, email: "vinh@example.com" }) } as unknown as LinglotServices["google"];
    expect((await troubleText({ google }, CLASS, "no-access")).text.vi).toContain("vinh@example.com");
  });

  it("of a class with no teacher group: what is unclear in it goes to the operations group, once", async () => {
    await start();
    t.channel.groups = t.channel.groups.slice(0, 1);
    sheets.sheets.one!["KẾ HOẠCH"] = plan(1).map((r) => r.map((c) => c.replace("BUỔI 2", "BUỔI 5")));
    await link("one");
    await passTo(t, vnDate(2026, 12, 21, 10, 30));
    await t.flush();
    expect(t.channel.sent.filter((m) => m.threadId === CONTROL && (m.text ?? "").includes("chưa biết nhắn thầy cô nào"))).toHaveLength(1);
  });

  it("replaced by another takes the old plan and what he had worked out with it, never what a person said", async () => {
    await start();
    await run("registry.sync", {});
    await link("one");
    await run("class.assign", { classId: CLASS, gv: "cô Hoa" });
    await link("two");
    expect(row("SELECT COUNT(*) AS n FROM p_linglot_plan_days WHERE date >= '2026-12-21'")).toEqual({ n: 0 });
    expect(row("SELECT start_date FROM p_linglot_classes")).toEqual({ start_date: null });
    expect(row("SELECT typed FROM f_classes_timetable_names WHERE role = 'gv'")).toEqual({ typed: "cô Hoa" });
  });

  it("replaced by another with the same week: what was handed in and marked stays on its homework; a week only the old file had has none any more", async () => {
    await start();
    sheets.sheets.one!["KẾ HOẠCH"] = [...plan(1), ...weekAfter(3)].map(on("Thứ 4", "Nạp BT wb"));
    sheets.sheets.two!["KẾ HOẠCH"] = plan(1).map(on("Thứ 5", "Nạp BT wb")).map(on("Thứ 4", "Nộp Shadowing"));
    await link("one");
    const [weeks, submissions, scores] = [new WeekStore(deps()), new SubmissionStore(deps()), new ScoreStore(deps())];
    expect([work("2026-W52"), work("2026-W53")]).toEqual([["workbook 2026-12-23"], ["workbook 2026-12-30"]]);
    const [workbook] = weeks.assignments(CLASS, "2026-W52");
    const who = { studentId: new StudentStore(t.bot.services.db, t.clock).list(CLASS)[0]!.id, classId: CLASS, isoWeek: "2026-W52", assignmentId: workbook!.id };
    submissions.record({ ...who, mediaIds: ["p1"], receivedAt: t.clock.now(), sourceMsgId: "m1", classifiedBy: "ai", confidence: 0.9 });
    scores.record({ ...who, kind: "workbook", value: 8.5, source: "gv" });
    await link("two");
    expect([work("2026-W52"), work("2026-W53")]).toEqual([["shadowing 2026-12-23", "workbook 2026-12-24"], []]);
    expect(submissions.bySource("m1")).toMatchObject({ assignmentId: workbook!.id });
    expect(scores.forWeek(CLASS, "2026-W52")).toMatchObject([{ assignmentId: workbook!.id, value: 8.5 }]);
    expect(weeks.assignments(CLASS, "2026-W52").map((a) => a.id)).toContain(workbook!.id);
  });

  it("replaced by another without the coming week, once he has made that week's plan: he still knows the days, and says which week is missing", async () => {
    await start();
    await passTo(t, vnDate(2026, 12, 27, 9, 0), 240);
    sheets.sheets.one!["KẾ HOẠCH"] = [...plan(1), ...weekAfter(3)];
    sheets.sheets.two!["KẾ HOẠCH"] = plan(1);
    expect((await link("one")).messageVi).not.toContain("kế hoạch tuần");
    const said = (await link("two")).messageVi ?? "";
    expect(said).toContain("học thứ 3 lúc 20:00, thứ 6 lúc 20:00");
    expect(said).toMatch(/còn chưa biết: (?:[^.]*, )?kế hoạch tuần 28\/12 - 03\/01 \(trong file chưa có\)\./u);
    classes().addBreak(CLASS, "2026-12-28", "2027-01-03", "nghỉ lễ", "test");
    expect((await run("class.read", { classId: CLASS })).messageVi).not.toContain("kế hoạch tuần");
  });

  it("replaced by another that he can read only in the week after: the week that is over keeps its homework", async () => {
    await start();
    sheets.sheets.one!["KẾ HOẠCH"] = plan(1).map(on("Thứ 4", "Nạp BT wb"));
    sheets.sheets.two!["KẾ HOẠCH"] = weekAfter(3).map(on("Thứ 5", "Nạp BT wb"));
    await link("one");
    await passTo(t, vnDate(2026, 12, 27, 22, 0), 240);
    sheets.failing = new SheetError("no-access", "403");
    await link("two");
    await passTo(t, vnDate(2026, 12, 28, 0, 30), 30);
    sheets.failing = undefined;
    await passTo(t, vnDate(2026, 12, 28, 1, 0));
    expect([work("2026-W52"), work("2026-W53")]).toEqual([["workbook 2026-12-23"], ["workbook 2026-12-31"]]);
  });
});

describe("“Vinh bắt đầu với lớp B1.9”", () => {
  it("is asked back with what he read, names the group he cannot place, and asks nobody to add him", async () => {
    await start();
    classes().upsert(CLASS, { sheetId: "one" }, "test");
    t.ai.reply(hears(/bat dau voi lop/), calls("vinh.start", { classes: [CLASS] }));
    await run("class.read", { classId: CLASS });
    await t.say(CONTROL, BOSS, "Vinh bắt đầu với lớp B1.9 nhé");
    await t.flush();
    const asked = t.channel.sent.filter((m) => m.threadId === CONTROL).at(-1)?.text ?? "";
    for (const x of ["2 học viên", "Lan dạy chính", "“B1.9 Bống”"]) expect(asked).toContain(x);
    expect(asked).not.toContain("thêm em vào");
  });
});

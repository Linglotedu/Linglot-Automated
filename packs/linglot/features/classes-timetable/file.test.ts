import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type Mode } from "@linglot/core";
import { passTo } from "@linglot/testkit/simulate";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, SessionCalendar } from "../../src/index.js";
import { FakeSheets } from "../../test/fixtures/fake-sheets.js";

/**
 * A lesson changed in the chat counts over the plan in the class's file, and Vinh corrects the plan himself; a later change by a
 * person in the file counts over what was said. The file is written only in the modes that write.
 */

const CONTROL = "control";
const BOSS = "bql-ha";
const GV = "gv-lan";
const CLASS = "B1.9";
const TEACHERS = "g-gv";
const SHEET = "sheet-1";
const PLAN = "KẾ HOẠCH";
const TRIAL = "THỬ NGHIỆM TRỢ GIẢNG";

const week = (): string[][] => [
  ["", "KẾ HOẠCH TUẦN 12 LỚP B1.9 (21/12 - 27/12)"], ["", "Ngày", "Nhiệm vụ HS"],
  ["", "Thứ 2", "Nộp Shadowing"], ["", "Thứ 3", "HỌC BUỔI 12 lúc 20h\nNộp vở ghi"], ["", "Thứ 4", ""], ["", "Thứ 5", "Nạp BT wb"], ["", "Thứ 6", "HỌC BUỔI 13 lúc 20h"], ["", "Thứ 7", ""], ["", "CN", ""],
];

let t: TestBot;
let sheets: FakeSheets;
afterEach(() => t.close());

async function start(mode: Mode = "auto"): Promise<void> {
  sheets = new FakeSheets({ [SHEET]: { [PLAN]: week(), [TRIAL]: week() } });
  t = await createTestBot({
    pack: createLinglotPack({ sheets }), start: vnDate(2026, 12, 21, 9, 0),
    modes: { "weekly-plan": "auto", "classes-timetable": mode }, heartbeatMs: 3_600_000,
  });
  const { db, directory: d } = t.bot.services;
  d.grantRole(BOSS, "bql");
  const classes = new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} });
  classes.upsert(CLASS, { gvId: GV, sheetId: SHEET }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 105 }, { weekday: 5, start: "20:00", durationMin: 105 }], "2026-11-01", "test");
  d.upsertGroup({ zaloId: TEACHERS, name: "GV B1.9", memberCount: 3 });
  d.classifyGroup(TEACHERS, { kind: "teachers", classId: CLASS, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
  await until(9, 15);
  expect(lessons()).toEqual(["2026-12-22-2000 12", "2026-12-25-2000 13"]);
}
async function until(h: number, m: number): Promise<void> {
  await passTo(t, vnDate(2026, 12, 21, h, m));
  await t.flush();
}
const lessons = (): string[] => {
  const o = { db: t.bot.services.db, clock: t.clock, emit: () => {} };
  return new SessionCalendar({ ...o, classes: new ClassStore({ ...o, directory: t.bot.services.directory }) })
    .list(CLASS, vnDate(2026, 12, 21), vnDate(2026, 12, 28), { status: ["planned", "held"] }).map((s) => `${s.id.slice(5)} ${s.n}`);
};
const cell = (day: string, tab = PLAN): string => sheets.sheets[SHEET]?.[tab]?.find((r) => r[1] === day)?.[2] ?? "";
const type = (day: string, text: string): void => void ((sheets.sheets[SHEET]?.[PLAN]?.find((r) => r[1] === day) as string[])[2] = text);
/** The scripted AI picks the tool the words meant. */
const say = async (text: string, args: Record<string, unknown>, who = BOSS): Promise<string> => {
  t.ai.reply(hears(new RegExp(text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d").toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "u")), calls("class.request", { text, classId: CLASS, ...args }));
  await t.say(CONTROL, who, text);
  await t.flush();
  return t.channel.sent.filter((m) => m.threadId === CONTROL).at(-1)?.text ?? "";
};
const setMode = (mode: Mode): void => t.bot.services.modes.set("classes-timetable", mode, { kind: "admin-page" }, "test");
const MOVE = "B1.9 buổi thứ 3 tuần này chuyển sang thứ 4 lúc 19h30";
const MOVING = { op: "move", date: "thứ 3 tuần này", to: "thứ 4 tuần này", time: "19h30" };
/** What Tuesday says then: where the lesson went, and the homework that was there. */
const AWAY = "Nghỉ học (học vào Thứ 4 23/12/2026)\nNộp vở ghi";
const MOVED = ["2026-12-23-1930 12", "2026-12-25-2000 13"];

describe("a lesson changed in the chat", () => {
  it("moves at once with its number, the plan is corrected in the very cells, and the teachers hear of it once", async () => {
    await start();
    const said = await say(MOVE, MOVING);
    expect(said).toContain("sửa luôn ô");
    expect(said).not.toMatch(/#A\d/u);
    expect(lessons()).toEqual(MOVED);
    expect([cell("Thứ 3"), cell("Thứ 4"), cell("Thứ 5")]).toEqual([AWAY, "HỌC BUỔI 12 lúc 19h30", "Nạp BT wb"]);
    await until(10, 0);
    expect(lessons()).toEqual(MOVED);
    expect(t.channel.sent.filter((m) => m.threadId === TEACHERS).map((m) => m.text)).toEqual([expect.stringContaining("sửa ô")]);
    expect(sheets.sheets[SHEET]?.[TRIAL]).toEqual(week());
  });

  it("is called off by the class's own teacher, nobody asked, and the plan says so", async () => {
    await start();
    await say("B1.9 nghỉ thứ 6 tuần này", { op: "cancel", date: "thứ 6 tuần này" }, GV);
    expect(lessons()).toEqual(["2026-12-22-2000 12"]);
    expect(cell("Thứ 6")).toContain("Nghỉ học");
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM asks").get()).toEqual({ n: 0 });
  });

  it("gives way to what a person writes in that cell later", async () => {
    await start();
    await say(MOVE, MOVING);
    type("Thứ 4", "HỌC BUỔI 12 lúc 18h");
    await until(9, 40);
    expect(lessons()).toEqual(["2026-12-23-1800 12", "2026-12-25-2000 13"]);
    expect(cell("Thứ 4")).toBe("HỌC BUỔI 12 lúc 18h");
  });
});

describe("while he only drafts, or the feature is off", () => {
  it("the change counts, the file is left alone and he says so; it is corrected once he is started", async () => {
    await start("shadow");
    const said = await say(MOVE, MOVING);
    expect(said).toContain("còn file lớp thì em chưa sửa");
    expect(said).not.toMatch(/sửa (?:thẳng )?trong file/u);
    expect(lessons()).toEqual(MOVED);
    // The file still shows the old lesson: the timetable does not flip back.
    await until(10, 0);
    expect(lessons()).toEqual(MOVED);
    expect(sheets.writes).toEqual([]);
    setMode("auto");
    await until(10, 20);
    expect([cell("Thứ 3"), cell("Thứ 4")]).toEqual([AWAY, "HỌC BUỔI 12 lúc 19h30"]);
    expect(lessons()).toEqual(MOVED);
  });

  it("holds for a class he was not started for", async () => {
    await start();
    t.bot.services.settings.setOverride("outbox", "classes", ["B2.2"], "test", "test");
    expect(await say(MOVE, MOVING)).toContain("còn file lớp thì em chưa sửa");
    await until(10, 0);
    expect(sheets.writes).toEqual([]);
    t.bot.services.settings.setOverride("outbox", "classes", ["B1.9", "B2.2"], "test", "test");
    await until(10, 20);
    expect(cell("Thứ 4")).toBe("HỌC BUỔI 12 lúc 19h30");
  });

  it("writes the correction as things stand at the start: a change said again is the one that counts", async () => {
    await start("shadow");
    await say(MOVE, MOVING);
    await say("B1.9 buổi thứ 4 tuần này chuyển sang thứ 5 lúc 18h", { op: "move", date: "thứ 4 tuần này", to: "thứ 5 tuần này", time: "18h" });
    setMode("auto");
    await until(9, 40);
    expect(lessons()).toEqual(["2026-12-24-1800 12", "2026-12-25-2000 13"]);
    expect(cell("Thứ 3")).toBe(AWAY);
    expect(cell("Thứ 4")).not.toContain("HỌC");
    expect(cell("Thứ 5")).toContain("lúc 18h");
    expect(cell("Thứ 5")).toContain("Nạp BT wb");
  });

  it("drops the correction of a cell a person changed in between", async () => {
    await start("shadow");
    await say("B1.9 nghỉ thứ 6 tuần này", { op: "cancel", date: "thứ 6 tuần này" });
    expect(lessons()).toEqual(["2026-12-22-2000 12"]);
    type("Thứ 6", "HỌC BUỔI 13 lúc 17h");
    await until(9, 40);
    setMode("auto");
    await until(10, 20);
    expect(cell("Thứ 6")).toBe("HỌC BUỔI 13 lúc 17h");
    expect(sheets.writes).toEqual([]);
    expect(lessons()).toEqual(["2026-12-22-2000 12", "2026-12-25-1700 13"]);
  });

  it("switched off: nothing is written, and nothing is written later either; what was said still counts", async () => {
    await start("shadow");
    await say(MOVE, MOVING);
    setMode("off");
    await until(9, 40);
    setMode("auto");
    await until(10, 20);
    expect(sheets.writes).toEqual([]);
    expect(lessons()).toEqual(MOVED);
  });
});

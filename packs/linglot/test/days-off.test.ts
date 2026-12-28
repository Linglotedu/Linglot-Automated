import { vnDate, vnParts, type Mode } from "@linglot/core";
import { passTo } from "@linglot/testkit/simulate";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { afterEach, describe, expect, it } from "vitest";
import { ClassStore, createLinglotPack, FeatureReads, SessionCalendar, StudentStore, TeacherTasks } from "../src/index.js";
import { FakeSheets } from "./fixtures/fake-sheets.js";

/**
 * A class that is off (BS-5): on those days Vinh reminds no family of it and asks its teachers for nothing of his own accord. Two
 * classes with the same week, lessons and homework, every feature on: what the one that goes on hears those days, the other does not.
 */

const [ON, OFF] = ["B1.8", "B1.9"];
const BOSS = "bql-ha";
const MODES: Record<string, Mode> = Object.fromEntries(
  ["nudges", "weekly-plan", "classes-timetable", "teacher-watch", "hand-marked", "test-cycles", "make-up", "answer-keys", "friday-progress", "weekly-stats", "reminders", "submissions", "grading", "handoff"].map((f) => [f, "auto"]),
);

const week = (header: string, first: number): string[][] => [
  ["", header], ["", "Ngày", "Nhiệm vụ HS"], ["", "Thứ 2", "Nộp Shadowing"], ["", "Thứ 3", ""], ["", "Thứ 4", `HỌC BUỔI ${first} lúc 20h`], ["", "Thứ 5", "Nạp BT wb"],
  ["", "Thứ 6", "Nộp TAK12"], ["", "Thứ 7", `HỌC BUỔI ${first + 1} lúc 20h`], ["", "CN", "Nộp vở ghi"], [],
];
const fileOf = (id: string): Record<string, string[][]> => ({
  "KẾ HOẠCH": [...week(`KẾ HOẠCH TUẦN 4 LỚP ${id} (21/12 - 27/12)`, 7), ...week(`KẾ HOẠCH TUẦN 5 LỚP ${id} (28/12 - 03/01)`, 9)],
  "DANH SÁCH": [["STT", "Họ và tên", "26/12", "30/12"], ["1", `${id} Phạm Khôi`, "x", ""], ["2", `${id} Lê An`, "x", ""]],
  "GV CHÍNH": [["Ngày", "Nội dung"], ["26/12", "Unit 4"]],
});

let t: TestBot;
afterEach(() => t.close());

const deps = () => ({ db: t.bot.services.db, clock: t.clock, emit: () => {} });
const classes = () => new ClassStore({ ...deps(), directory: t.bot.services.directory });
const places = (id: string): string[] => ["chinh", "gv", "pg-1", "pg-2"].map((x) => `${id}:${x}`);

async function start(): Promise<void> {
  t = await createTestBot({ pack: createLinglotPack({ sheets: new FakeSheets({ [ON]: fileOf(ON), [OFF]: fileOf(OFF) }) }), start: vnDate(2026, 12, 30, 18, 30), modes: MODES, heartbeatMs: 3_600_000 });
  const d = t.bot.services.directory;
  d.grantRole(BOSS, "bql");
  for (const id of [ON, OFF]) {
    const gv = `gv-${id}`;
    classes().upsert(id, { gvId: gv, sheetId: id, startDate: "2026-12-02" }, "test");
    d.grantRole(gv, "gv", { classId: id });
    const students = new StudentStore(t.bot.services.db, { now: () => vnDate(2026, 12, 1) }).addMany(id, ["Phạm Khôi", "Lê An"].map((n, i) => ({ name: `${id} ${n}`, row: i + 2 })));
    const evidence = { source: "person" as const, detail: "test", at: t.clock.now() };
    const kinds = [["chinh", "main"], ["gv", "teachers"], ["pg-1", "private"], ["pg-2", "private"]] as const;
    for (const [i, [place, kind]] of kinds.entries()) {
      d.upsertGroup({ zaloId: `${id}:${place}`, name: `${id} ${place}`, memberCount: 4 });
      d.classifyGroup(`${id}:${place}`, { kind, classId: id, ...(kind === "private" ? { subjectId: students[i - 2]?.id as string } : {}), confidence: 1, evidence });
    }
    new SessionCalendar({ ...deps(), classes: classes() }).generate(id, "2026-12-28", 7);
  }
  t.familiesOn();
}

const to = (d: number, h: number, m = 0): Promise<void> => passTo(t, d > 20 ? vnDate(2026, 12, d, h, m) : vnDate(2027, 1, d, h, m));
/** What Vinh sent to a class's people on one day: "08:00 gv Cô ơi, …". */
const heard = (id: string, day: number): string[] =>
  t.channel.sentLog.flatMap((l) => {
    const p = vnParts(l.at);
    const time = `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`;
    return places(id).includes(l.message.threadId) && p.d === day ? [`${time} ${l.message.threadId.split(":")[1]} ${(l.message.text ?? "").split("\n")[0]}`] : [];
  });

describe("a class that is off", () => {
  it("hears nothing from him those days, while another class does every day, and all goes on afterwards", async () => {
    await start();
    await to(30, 21, 50);
    for (const id of [ON, OFF]) {
      await t.say(`${id}:chinh`, `gv-${id}`, `BÁO CÁO BUỔI HỌC – LỚP ${id}\n1. Sĩ số: 2/2\n2. Nội dung: Unit 5 – Reading\n3. Bài tập: Workbook trang 40\n4. Record: https://us02web.zoom.us/rec/share/AbC123xyz`);
      new TeacherTasks(deps()).open({ key: `test:${id}`, classId: id, personId: `gv-${id}`, text: { vi: `gửi đề lớp ${id}`, en: `send the paper of ${id}` }, outboxId: "none" });
    }
    const said = `@Linglot Lớp ${OFF} nghỉ Tết từ 31/12 đến hết 3/1 nhé`;
    t.ai.reply(hears(/nghi tet/), calls("class.request", { op: "break", classId: OFF, date: "31/12", to: "hết 3/1", reason: "Tết Dương lịch", text: said }));
    await t.say("control", BOSS, said, { mentions: ["fake-account"] });
    await to(4, 19, 40);

    for (const day of [31, 1, 2, 3]) {
      expect(heard(ON, day).length).toBeGreaterThan(1);
      expect(heard(OFF, day)).toEqual([]);
    }
    // The first day back: what was still open, the file of the last lesson before, the plan of this week, the child marked by hand.
    const back = heard(OFF, 4);
    for (const [at, what] of [
      ["07:00 gv", "em nhắc lại việc này với ạ: gửi đề lớp B1.9."],
      ["08:00 gv", "của buổi học ngày 30/12."],
      ["08:05 gv", "em lên kế hoạch tuần 04/01 - 10/01 cho lớp B1.9 rồi ạ: buổi 10 Thứ 4 (06/01) lúc 20:00, buổi 11 Thứ 7 (09/01) lúc 20:00."],
      ["08:05 gv", "tự chấm tay Workbook"],
      ["19:30 pg-1", "Khôi ơi, em còn thiếu Shadowing."],
    ] as const) {
      expect(back.filter((x) => x.startsWith(at) && x.includes(what))).toHaveLength(1);
    }
    // What was left out on purpose is not told to the management as missed.
    expect(new FeatureReads(deps()).skippedSince(vnDate(2026, 12, 31)).filter((s) => s.classId === OFF)).toEqual([]);
  }, 240_000);
});

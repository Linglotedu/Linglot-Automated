import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { foldVi, lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type FeatureDef, type Mode } from "@linglot/core";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, RosterNotConfigured, SessionCalendar, type RosterEntry, type RosterSource, type SessionRecord, type Slot } from "../../src/index.js";
import { timetableMigrations } from "./migrations.js";
import { TIMETABLE_DEFAULTS } from "./settings.js";
import { readTimes, readWeekdays, type Ctx } from "./engine.js";

const CONTROL = "control";
const TEST = "test";
const BQL = "bql-lan";
const GV_B17 = "gv-co-mai";
const GV_B22 = "gv-thay-son";
const FEATURE = "classes-timetable";
const REGISTRY = "group-registry";

/** Monday 21 December 2026, 10:00 in Vietnam. */
const MORNING = vnDate(2026, 12, 21, 10, 0);

class FakeRoster implements RosterSource {
  reads: string[] = [];
  read(classId: string): Promise<RosterEntry[]> {
    this.reads.push(classId);
    return classId === "B2.2" ? Promise.resolve([{ name: "Nguyễn Na Uy", row: 2 }]) : Promise.reject(new RosterNotConfigured(`Lớp ${classId} chưa có bảng tính.`, `Class ${classId} has no sheet.`));
  }
}

let tb: TestBot | undefined;
let roster: FakeRoster;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const GROUPS = [
  { id: CONTROL, name: "Điều hành thử", memberCount: 3 },
  { id: TEST, name: "Nhóm thử", memberCount: 2 },
  { id: "g-chinh-b2-2", name: "B2.2 NHÓM CHÍNH", memberCount: 20 },
  { id: "g-chinh-b1-7", name: "B1.7 NHÓM CHÍNH", memberCount: 18 },
  { id: "g-gv", name: "GV LINGLOT ONLINE", memberCount: 6 },
];

type Options = { mode?: Mode; registry?: Mode; settings?: Record<string, unknown>; start?: Date; enabled?: string[]; later?: FeatureDef };

async function start(o: Options = {}): Promise<TestBot> {
  roster = new FakeRoster();
  const pack = createLinglotPack({ roster });
  // A later feature goes where the pack's own comment says: before classes-timetable, which stays last.
  if (o.later) pack.features.splice(pack.features.length - 1, 0, o.later);
  tb = await createTestBot({
    bilingual: true,
    pack,
    start: o.start ?? MORNING,
    modes: { [FEATURE]: o.mode ?? "auto", [REGISTRY]: o.registry ?? "auto", ...(o.later ? { [o.later.id]: "auto" } : {}) },
    ...(o.settings ? { settings: o.settings } : {}),
    enabled: o.enabled ?? [FEATURE, REGISTRY, "control-room", ...(o.later ? [o.later.id] : [])],
    // A simulated day writes a heartbeat file every 30 s by default: hourly is enough here.
    heartbeatMs: 3_600_000,
  });
  tb.bot.services.directory.grantRole(BQL, "bql");
  tb.channel.groups = GROUPS.map((g) => ({ ...g }));
  tb.channel.members.set("g-gv", [
    { id: GV_B17, displayName: "Trần Thị Mai", isSelf: false },
    { id: GV_B22, displayName: "Lê Văn Sơn", isSelf: false },
    { id: "gv-ngoc-anh", displayName: "Phạm Ngọc Ánh", isSelf: false },
    { id: "gv-ngoc-anh-2", displayName: "Vũ Ngọc Anh", isSelf: false },
  ]);
  // The registry classifies the groups by itself soon after start.
  await tb.run(10 * 60_000);
  seed(tb);
  return tb;
}

const db = () => (tb as TestBot).bot.services.db;
const classes = (t: TestBot) => new ClassStore({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
const calendar = (t: TestBot) => new SessionCalendar({ db: t.bot.services.db, clock: t.clock, classes: classes(t), emit: () => {} });
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const openAsks = (): number => (db().prepare("SELECT COUNT(*) AS n FROM asks WHERE state = 'open'").get() as { n: number }).n;
const session = (t: TestBot, id: string): SessionRecord | undefined => calendar(t).get(id);
const slotRows = (): unknown[] => db().prepare("SELECT class_id, weekday, start, duration_min, from_date, to_date FROM p_linglot_class_slots ORDER BY class_id, from_date, weekday").all();
/** Says `text` as `who`; the scripted AI picks the tool the words meant, with the arguments they meant. */
async function tell(t: TestBot, who: string, text: string, args: Record<string, unknown>, action = "class.request"): Promise<void> {
  const re = new RegExp(foldVi(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "u");
  t.ai.reply(hears(re), calls(action, { text, ...args }));
  await t.say(CONTROL, who, text);
}
async function syncGroups(t: TestBot): Promise<void> {
  t.ai.reply(hears(/dong bo nhom/), calls("registry.sync"));
  await t.say(TEST, BQL, "đồng bộ nhóm");
}
/** The step run directly, for a person the AI is not offered it for. */
async function direct(t: TestBot, who: string, args: Record<string, unknown>): Promise<string> {
  const out = await t.bot.services.commands.run({ action: "class.request", args: { nonce: "n", ...args }, requester: { kind: "person", zaloId: who, threadId: CONTROL }, reason: "test" });
  return JSON.stringify(out);
}
const sessionRows = (): unknown[] => db().prepare("SELECT id, status, n, cycle, start_at FROM p_linglot_sessions ORDER BY id").all();

/** B1.7 on Monday and Thursday 20:00, B2.2 on Monday and Wednesday 18:00, both since November, sessions for two weeks. */
function seed(t: TestBot): void {
  const c = classes(t);
  const mon20: Slot = { weekday: 1, start: "20:00", durationMin: 105 };
  c.upsert("B1.7", { gvId: GV_B17, startDate: "2026-12-01" }, "test");
  c.setSlots("B1.7", [mon20, { weekday: 4, start: "20:00", durationMin: 105 }], "2026-11-02", "test");
  c.upsert("B2.2", { gvId: GV_B22, startDate: "2026-12-01" }, "test");
  c.setSlots("B2.2", [{ weekday: 1, start: "18:00", durationMin: 90 }, { weekday: 3, start: "18:00", durationMin: 90 }], "2026-11-02", "test");
  calendar(t).generate("B1.7", "2026-12-21", 14);
  calendar(t).generate("B2.2", "2026-12-21", 14);
}

function changedEvents(t: TestBot): { classId: string; fields: string[] }[] {
  const seen: { classId: string; fields: string[] }[] = [];
  const events = t.bot.services.events as unknown as { on(name: string, fn: (e: { classId: string; fields: string[] }) => void): void };
  events.on("class.changed", (e) => void seen.push(e));
  return seen;
}

describe("classes-timetable: reading days and times", () => {
  it("reads Vietnamese and English weekdays and times", () => {
    expect(readWeekdays("thu 3, 5 luc 19h30").days).toEqual([2, 4]);
    expect(readWeekdays("thu 3 va thu 5").days).toEqual([2, 4]);
    expect(readWeekdays("tue, thu at 19:30").days).toEqual([2, 4]);
    expect(readWeekdays("chu nhat").days).toEqual([7]);
    expect(readTimes("luc 19h30")).toEqual(["19:30"]);
    expect(readTimes("at 19:30")).toEqual(["19:30"]);
    expect(readTimes("7h30 toi")).toEqual(["19:30"]);
    expect(readTimes("8h toi")).toEqual(["20:00"]);
    expect(readTimes("19h30 va 20h")).toEqual(["19:30", "20:00"]);
    // "tới" in "tuần tới" folds like "tối": only a word next to the time makes it the evening.
    expect(readTimes("thu 3 luc 9h tu tuan toi")).toEqual(["09:00"]);
    expect(readTimes("luc 8h toi")).toEqual(["20:00"]);
    expect(readTimes("thu 2 gv moi")).toEqual([]);
  });

  it("reads the English 'Thu' before a time as Thursday, not as 'thứ N'", () => {
    const both = readWeekdays("moves to mon, thu 20:00 from next week");
    expect(both.days).toEqual([1, 4]);
    expect(readTimes(both.rest)).toEqual(["20:00"]);
    const one = readWeekdays("on thu 21:00");
    expect(one.days).toEqual([4]);
    expect(readTimes(one.rest)).toEqual(["21:00"]);
    const pm = readWeekdays("tue, thu 7pm");
    expect(pm.days).toEqual([2, 4]);
    expect(readTimes(pm.rest)).toEqual(["19:00"]);
    const spaced = readWeekdays("thu 7 pm");
    expect(spaced.days).toEqual([4]);
    expect(readTimes(spaced.rest)).toEqual(["19:00"]);
    const hour = readWeekdays("thu 7h30");
    expect(hour.days).toEqual([4]);
    expect(readTimes(hour.rest)).toEqual(["07:30"]);
    // The Vietnamese forms still read as before.
    expect(readWeekdays("thu 7 19h").days).toEqual([6]);
    expect(readWeekdays("thu 3, 5 20:00").days).toEqual([2, 4]);
    expect(readWeekdays("thu 7 hoac cn").days).toEqual([6, 7]);
  });
});

describe("classes-timetable: a new timetable, on the management's word", () => {
  it("does it at once and says the old and the new times and how to undo it", async () => {
    const t = await start();
    await tell(t, BQL, "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau", { op: "slots", classId: "B1.7", days: ["thứ 3 19h30", "thứ 5 19h30"], date: "tuần sau" });
    await t.flush();
    const previews = textsTo(t, CONTROL).filter((x) => x.includes("Lịch mới:"));
    expect(previews).toHaveLength(1);
    expect(previews[0]).toContain("Cần đổi lại thì");
    expect(openAsks()).toBe(0);
    expect(previews[0]).toContain("Lịch cũ: Thứ 2 20:00 (105 phút), Thứ 5 20:00 (105 phút)");
    expect(previews[0]).toContain("Lịch mới: Thứ 3 19:30 (105 phút), Thứ 5 19:30 (105 phút)");
    expect(previews[0]).toContain("Thứ 2 28/12/2026");
  });

  it("told what the timetable says already, he changes nothing and says so; the hour and the length count when they are named", async () => {
    const t = await start();
    const rows = slotRows();
    const say = (nonce: string, text: string, days?: string[]): Promise<string> => direct(t, BQL, { nonce, op: "slots", classId: "B2.2", text, ...(days ? { days } : {}) });
    expect(await say("a", "B2.2 học thứ 2 với thứ 4 mà em")).toContain("vẫn ghi đúng như vậy ạ: Thứ 2 18:00 (90 phút), Thứ 4 18:00 (90 phút)");
    expect(await say("b", "B2.2 học 18h thứ 2, 4 nhé", ["thứ 2 18h", "thứ 4 18h"])).toContain("KHÔNG có gì vừa đổi");
    expect(slotRows()).toEqual(rows);
    expect(await say("c", "B2.2 học 18h thứ 2, 4, mỗi buổi 105 phút", ["thứ 2 18h", "thứ 4 18h"])).toContain("Lịch mới: Thứ 2 18:00 (105 phút), Thứ 4 18:00 (105 phút)");
    expect(slotRows()).not.toEqual(rows);
  });

  it("applies the change from next Monday, regenerates the sessions and emits class.changed once; a late “ok” changes nothing", async () => {
    const t = await start();
    const seen = changedEvents(t);
    await tell(t, BQL, "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau", { op: "slots", classId: "B1.7", days: ["thứ 3 19h30", "thứ 5 19h30"], date: "tuần sau" });
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    const c = classes(t);
    expect(c.slotsOn("B1.7", "2026-12-29")).toEqual([{ weekday: 2, start: "19:30", durationMin: 105 }]);
    expect(c.slotsOn("B1.7", "2026-12-28")).toEqual([]);
    // This week stays as it was; next week follows the new timetable.
    expect(session(t, "B1.7-2026-12-24-2000")?.status).toBe("planned");
    expect(session(t, "B1.7-2026-12-28-2000")?.status).toBe("superseded");
    expect(session(t, "B1.7-2026-12-29-1930")?.status).toBe("planned");
    expect(session(t, "B1.7-2026-12-31-1930")?.status).toBe("planned");
    expect(seen.filter((e) => e.classId === "B1.7")).toEqual([{ classId: "B1.7", fields: ["slots"], by: BQL }]);
    expect(textsTo(t, CONTROL).some((x) => x.startsWith("Đã áp dụng: Đổi lịch học lớp B1.7"))).toBe(true);

    const rows = slotRows();
    const sessions = sessionRows();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(slotRows()).toEqual(rows);
    expect(sessionRows()).toEqual(sessions);
    expect(seen.filter((e) => e.classId === "B1.7")).toHaveLength(1);
  });

  it("in confirm mode asks nobody either: the management decides", async () => {
    const t = await start({ mode: "confirm" });
    await tell(t, BQL, "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau", { op: "slots", classId: "B1.7", days: ["thứ 3 19h30", "thứ 5 19h30"], date: "tuần sau" });
    await t.flush();
    expect(openAsks()).toBe(0);
    expect(classes(t).slotsOn("B1.7", "2026-12-29")).toHaveLength(1);
  });

  it("keeps an open approval across a restart and applies it after", async () => {
    const t = await start();
    await tell(t, GV_B17, "B1.7 link zoom https://zoom.us/j/1234567890", { op: "zoom", classId: "B1.7" });
    await t.restart();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(classes(t).get("B1.7")?.zoomLink).toBe("https://zoom.us/j/1234567890");
  });
});

describe("classes-timetable: the class's spreadsheet link", () => {
  it.each(["https://docs.google.com/spreadsheets/d/sheet-b1-7/edit?gid=0#gid=0", "https://docs.google.com/spreadsheets/u/0/d/sheet-b1-7/edit"])("is taken from the message before “đây nhé”: %s", async (link) => {
    const t = await start();
    await t.say(CONTROL, BQL, link);
    await tell(t, BQL, "Vinh ơi bảng của B1.7 đây nhé", { op: "sheet", classId: "B1.7", link });
    await t.flush();
    expect(classes(t).get("B1.7")?.sheetId).toBe("sheet-b1-7");
  });

  it("given for a class he has not started in, it comes with what starts him", async () => {
    const t = await start();
    t.bot.services.settings.setOverride("outbox", "classes", ["B9.9"], "test", "test");
    const link = "https://docs.google.com/spreadsheets/d/sheet-b1-7/edit";
    const o = await t.bot.services.commands.run({ action: "class.request", args: { op: "sheet", classId: "B1.7", text: `file lớp B1.7 đây ${link}`, link }, requester: { kind: "person", zaloId: BQL, threadId: CONTROL }, reason: "test" });
    expect((o.result?.data as { next?: string }).next).toContain("“Vinh bắt đầu với lớp B1.7”");
  });

  it("is never one nobody sent", async () => {
    const t = await start();
    await tell(t, BQL, "Vinh ơi bảng của B1.7 đây nhé", { op: "sheet", classId: "B1.7", link: "https://docs.google.com/spreadsheets/d/made-up/edit" });
    await t.flush();
    expect(classes(t).get("B1.7")?.sheetId ?? "").not.toBe("made-up");
  });
});

describe("classes-timetable: cancelled lessons and breaks", () => {
  it("cancels this Thursday's session; the next session takes its number and the cycle stays the same", async () => {
    const t = await start();
    const thu = session(t, "B1.7-2026-12-24-2000") as SessionRecord;
    const next = session(t, "B1.7-2026-12-28-2000") as SessionRecord;
    expect(thu.status).toBe("planned");
    await tell(t, BQL, "B1.7 nghỉ thứ 5 tuần này vì GV ốm", { op: "cancel", classId: "B1.7", date: "thứ 5 tuần này", reason: "GV ốm" });
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Hủy buổi học lớp B1.7 ngày Thứ 5 24/12/2026") && x.includes("Lý do: GV ốm"))).toBe(true);
    const cancelled = session(t, thu.id) as SessionRecord;
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.cancelReason).toBe("GV ốm");
    const after = session(t, next.id) as SessionRecord;
    expect(after.n).toBe(thu.n);
    expect(after.cycle).toBe(next.cycle);
  });

  it("says when the class does meet when a day has no lesson, and keeps what was said", async () => {
    const t = await start({ enabled: [FEATURE, REGISTRY, "control-room", "notebook"] });
    await tell(t, BQL, "B1.7 nghỉ thứ 3 tuần này", { op: "cancel", classId: "B1.7", date: "thứ 3 tuần này" });
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Thứ 3 22/12/2026 lớp B1.7 không có lịch học") && x.includes("Thứ 2 20:00") && x.includes("Em ghi lại lời"))).toBe(true);
    expect(openAsks()).toBe(0);
  });

  it("a break cancels only the sessions inside it and shifts nothing else", async () => {
    const t = await start();
    const outside = ["B2.2-2026-12-21-1800", "B2.2-2026-12-23-1800"].map((id) => session(t, id) as SessionRecord);
    await tell(t, BQL, "lớp B2.2 nghỉ từ 24/12 đến 31/12", { op: "break", classId: "B2.2", date: "24/12", to: "31/12" });
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(session(t, "B2.2-2026-12-28-1800")?.status).toBe("cancelled");
    expect(session(t, "B2.2-2026-12-30-1800")?.status).toBe("cancelled");
    for (const s of outside) {
      const now = session(t, s.id) as SessionRecord;
      expect(now.status).toBe("planned");
      expect(now.startAt).toEqual(s.startAt);
    }
    expect(db().prepare("SELECT COUNT(*) AS n FROM p_linglot_sessions WHERE status = 'superseded'").get()).toEqual({ n: 0 });
    expect(classes(t).breaksOf("B2.2")).toEqual([{ from: "2026-12-24", to: "2026-12-31", reason: "" }]);
  });
});

describe("classes-timetable: the whole centre off, and days off corrected or taken back", () => {
  const HOLIDAY = { op: "break", classId: "tất cả", date: "tối 23/12", to: "hết 28/12", reason: "nghỉ lễ" };
  const breaks = (t: TestBot): unknown[] => ["B1.7", "B2.2"].map((id) => classes(t).breaksOf(id).map((b) => `${b.from} ${b.to} ${b.reason}`));
  const states = (t: TestBot): string[] => ["B1.7-2026-12-24-2000", "B1.7-2026-12-28-2000", "B2.2-2026-12-23-1800", "B2.2-2026-12-28-1800"].map((id) => `${session(t, id)?.status} ${session(t, id)?.n ?? "-"}`);
  const said = async (t: TestBot, who: string, text: string, args: Record<string, unknown>): Promise<string> => {
    await tell(t, who, text, args);
    await t.flush();
    return textsTo(t, CONTROL).at(-1) ?? "";
  };

  it("one sentence of the management closes every class, with one answer: which classes, which lessons, and that he leaves people alone", async () => {
    const t = await start();
    const before = states(t);
    const answer = await said(t, BQL, "Trung tâm nghỉ lễ từ tối 23/12 đến hết 28/12, em đừng nhắc ai nhé", HOLIDAY);
    expect(answer).toContain("Cả trung tâm nghỉ từ Thứ 4 23/12/2026 đến Thứ 2 28/12/2026");
    expect(answer).toContain("Các lớp: B1.7, B2.2.");
    expect(answer).toContain("Buổi được nghỉ: B1.7 Thứ 5 24/12 lúc 20h, Thứ 2 28/12 lúc 20h; B2.2 Thứ 4 23/12 lúc 18h, Thứ 2 28/12 lúc 18h.");
    expect(answer).toContain("Những ngày đó em không nhắc bài học viên, cũng không giục thầy cô.");
    expect(openAsks()).toBe(0);
    expect(breaks(t)).toEqual([["2026-12-23 2026-12-28 nghỉ lễ"], ["2026-12-23 2026-12-28 nghỉ lễ"]]);
    expect(states(t)).toEqual(["cancelled -", "cancelled -", "cancelled -", "cancelled -"]);
    expect(db().prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'class.addBreak'").get()).toEqual({ n: 1 });

    // "chỉ nghỉ đến hết 27/12 thôi": the lessons of the 28th are given again, with the numbers they have now.
    const shorter = await said(t, BQL, "Em ơi trung tâm chỉ nghỉ đến hết 27/12 thôi", { op: "break", classId: "tất cả các lớp", date: "23/12", to: "27/12" });
    expect(shorter).toContain("Trước đó em ghi nghỉ từ Thứ 4 23/12/2026 đến Thứ 2 28/12/2026, giờ là từ Thứ 4 23/12/2026 đến Chủ nhật 27/12/2026.");
    expect(shorter).toContain("Buổi học lại như thường: B1.7 Thứ 2 28/12 lúc 20h; B2.2 Thứ 2 28/12 lúc 18h.");
    expect(breaks(t)).toEqual([["2026-12-23 2026-12-27 nghỉ lễ"], ["2026-12-23 2026-12-27 nghỉ lễ"]]);
    expect(states(t).map((s) => s.split(" ")[0])).toEqual(["cancelled", "planned", "cancelled", "planned"]);

    // All of it taken back: as if it had never been said.
    const back = await said(t, BQL, "Trung tâm không nghỉ nữa nhé, học bình thường", { op: "break", classId: "tất cả", date: "23/12", to: "27/12", remove: true });
    expect(back).toContain("Cả trung tâm không nghỉ từ Thứ 4 23/12/2026 đến Chủ nhật 27/12/2026 nữa");
    expect(back).not.toContain("không nhắc bài");
    expect(breaks(t)).toEqual([[], []]);
    expect(states(t)).toEqual(before);
  });

  it("counts the lessons when they are many, also those further on than the calendar goes, and gives them back later", async () => {
    const t = await start();
    const answer = await said(t, BQL, "Trung tâm nghỉ Tết từ 8/2 đến 21/2", { op: "break", classId: "tất cả", date: "8/2", to: "21/2", reason: "Tết" });
    expect(answer).toContain("Buổi được nghỉ: B1.7 Thứ 2 08/02 lúc 20h");
    expect(session(t, "B1.7-2027-02-15-2000")?.status).toBe("cancelled");
    expect(await said(t, BQL, "Tết thì trung tâm nghỉ từ 8/2 đến 28/2 em nhé", { op: "break", classId: "tất cả", date: "8/2", to: "28/2", reason: "Tết" })).toContain("Buổi được nghỉ: B1.7 6 buổi; B2.2 6 buổi.");
    const back = await said(t, BQL, "B1.7 thứ 2 ngày 22/2 học lại bình thường nhé", { op: "cancel", classId: "B1.7", date: "22/2", remove: true });
    expect(back).toContain("Lớp B1.7 không nghỉ Thứ 2 22/02/2027 nữa");
    expect(back).toContain("Vẫn nghỉ từ Thứ 2 08/02/2027 đến Chủ nhật 21/02/2027, từ Thứ 3 23/02/2027 đến Chủ nhật 28/02/2027 như đã ghi.");
    expect(session(t, "B1.7-2027-02-22-2000")?.status).toBe("planned");
    expect(session(t, "B2.2-2027-02-22-1800")?.status).toBe("cancelled");
  });

  it("leaves a class its own longer break when the centre is off for a day in it", async () => {
    const t = await start();
    classes(t).addBreak("B2.2", "2026-12-21", "2026-12-31", "thi học kỳ", "test");
    const answer = await said(t, BQL, "Thứ 5 này cả trung tâm nghỉ", { op: "cancel", classId: "cả trung tâm", date: "thứ 5 này", reason: "mất điện" });
    expect(answer).toContain("Cả trung tâm nghỉ Thứ 5 24/12/2026");
    expect(answer).toContain("Lớp B2.2: Vẫn nghỉ từ Thứ 2 21/12/2026 đến Thứ 5 31/12/2026 như đã ghi.");
    expect(breaks(t)).toEqual([["2026-12-24 2026-12-24 mất điện"], ["2026-12-21 2026-12-31 thi học kỳ"]]);
  });

  it("a lesson called off is no day off for the class, and is given back by its own teacher; nobody else's class is theirs", async () => {
    const t = await start();
    await said(t, BQL, "B1.7 nghỉ thứ 5 tuần này", { op: "cancel", classId: "B1.7", date: "thứ 5 tuần này" });
    expect(classes(t).breaksOf("B1.7")).toEqual([]);
    const back = await said(t, GV_B17, "B1.7 thứ 5 tuần này vẫn học nhé", { op: "cancel", classId: "B1.7", date: "thứ 5 tuần này", remove: true });
    expect(back).toContain("Lớp B1.7 không nghỉ Thứ 5 24/12/2026 nữa");
    expect(back).toContain("Buổi học lại như thường: Thứ 5 24/12 lúc 20h.");
    expect(session(t, "B1.7-2026-12-24-2000")).toMatchObject({ status: "planned" });
    expect(openAsks()).toBe(0);
    expect(await direct(t, GV_B17, { op: "cancel", classId: "B2.2", date: "thứ 4 tuần này", text: "B2.2 thứ 4 vẫn học", remove: true })).toContain('"status":"denied"');
    expect(await direct(t, GV_B17, { nonce: "n2", ...HOLIDAY, text: "cả trung tâm nghỉ" })).toMatch(/"status":"denied"|chỉ ban quản lý làm được/u);
    // Several days are the management's: they hear that, never nothing.
    expect(await direct(t, GV_B17, { nonce: "n3", op: "cancel", classId: "B1.7", date: "24/12", to: "28/12", text: "B1.7 nghỉ 24/12 đến 28/12" })).toContain("chỉ ban quản lý làm được");
    expect(breaks(t)).toEqual([[], []]);
  });

  it("says so when nothing was off, asks for the day when none is given, and takes no other change for all classes", async () => {
    const t = await start();
    expect(await said(t, BQL, "B1.7 thứ 5 này học lại nhé", { op: "cancel", classId: "B1.7", date: "thứ 5 này", remove: true })).toContain("Em có ghi nghỉ Thứ 5 24/12/2026 đâu ạ");
    expect(await said(t, BQL, "Trung tâm học lại rồi em nhé", { op: "break", classId: "tất cả", remove: true })).toContain("Hôm nào lớp học lại như thường ạ?");
    expect(await said(t, BQL, "Trung tâm nghỉ lễ nhé em", { op: "break", classId: "tất cả" })).toContain("Lớp nghỉ từ hôm nào đến hôm nào ạ?");
    expect(await said(t, BQL, "Tất cả các lớp học thứ 3 lúc 20h", { op: "slots", classId: "tất cả", days: ["thứ 3 20h"] })).toContain("nói lớp nào ạ");
    expect(breaks(t)).toEqual([[], []]);
    expect(classes(t).get("TẤT CẢ")).toBeUndefined();
  });
});

describe("classes-timetable: shadow mode", () => {
  it("keeps what the management says all the same: trial mode holds back messages, not what he is told", async () => {
    const t = await start({ mode: "shadow" });
    const slots = slotRows();
    await tell(t, BQL, "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau", { op: "slots", classId: "B1.7", days: ["thứ 3 19h30", "thứ 5 19h30"], date: "tuần sau" });
    await tell(t, BQL, "B2.2 nghỉ từ 24/12 đến 31/12", { op: "break", classId: "B2.2", date: "24/12", to: "31/12" });
    await tell(t, BQL, "B1.7 nghỉ thứ 5 tuần này", { op: "cancel", classId: "B1.7", date: "thứ 5 tuần này" });
    await t.flush();
    expect(textsTo(t, CONTROL).join("\n")).not.toContain("Chế độ thử");
    expect(openAsks()).toBe(0);
    expect(slotRows()).not.toEqual(slots);
    expect(classes(t).breaksOf("B2.2")).toHaveLength(1);
  });
});

describe("classes-timetable: who may ask", () => {
  it("refuses a GV setting another class's Zoom link", async () => {
    const t = await start();
    const reply = await direct(t, GV_B17, { op: "zoom", classId: "B2.2", text: "B2.2 link zoom https://zoom.us/j/1234567890" });
    expect(reply).toContain('"status":"denied"');
    expect(openAsks()).toBe(0);
    expect(classes(t).get("B2.2")?.zoomLink).toBeUndefined();
  });

  it("lets a GV ask for their own class's Zoom link, approved by BQL", async () => {
    const t = await start();
    await tell(t, GV_B17, "B1.7 link zoom https://zoom.us/j/1234567890", { op: "zoom", classId: "B1.7" });
    await t.flush();
    expect(openAsks()).toBe(1);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(classes(t).get("B1.7")?.zoomLink).toBe("https://zoom.us/j/1234567890");
  });

  it("lets a class's own teacher call off one lesson at once; the weekly hours stay with the management", async () => {
    const t = await start();
    await tell(t, GV_B17, "B1.7 học thứ 5 lúc 18h", { op: "slots", classId: "B1.7", days: ["thứ 5 18h"] });
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("chỉ ban quản lý làm được"))).toBe(true);
    await tell(t, GV_B17, "B1.7 nghỉ thứ 5 tuần này", { op: "cancel", classId: "B1.7", date: "thứ 5 tuần này" });
    await t.flush();
    expect(textsTo(t, CONTROL).at(-1)).toContain("24/12");
    expect(openAsks()).toBe(0);
    // Another class's lesson is not theirs to change.
    expect(await direct(t, GV_B17, { op: "cancel", classId: "B2.2", date: "thứ 4 tuần này", text: "B2.2 nghỉ thứ 4 tuần này" })).toContain('"status":"denied"');
  });
});

describe("classes-timetable: the teacher by name", () => {
  it("finds the GV among the staff group's members, writes it down at once and reads it back with the Zalo name", async () => {
    const t = await start();
    await tell(t, BQL, "lớp B2.2 GV là cô Trần Thị Mai", { op: "gv", classId: "B2.2", teacher: "cô Trần Thị Mai" });
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("GV chính") && x.includes("Trần Thị Mai"))).toBe(true);
    expect(openAsks()).toBe(0);
    expect(classes(t).get("B2.2")?.gvId).toBe(GV_B17);
    expect(t.bot.services.directory.hasRole(GV_B17, "gv", "B2.2")).toBe(true);
    expect(t.bot.services.directory.hasRole(GV_B22, "gv", "B2.2")).toBe(false);
  });

  it("lists the candidates when two people have the name", async () => {
    const t = await start();
    await tell(t, BQL, "lớp B2.2 GV là cô Ngọc Anh", { op: "gv", classId: "B2.2", teacher: "cô Ngọc Anh" });
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.includes("cô Ngọc Anh”:"));
    expect(reply).toContain("Phạm Ngọc Ánh");
    expect(reply).toContain("Vũ Ngọc Anh");
    expect(openAsks()).toBe(0);
  });
});

describe("classes-timetable: the timetable view", () => {
  it("shows a class's timetable and its coming sessions, in shadow too", async () => {
    const t = await start({ mode: "shadow" });
    t.ai.reply(hears(/lich lop b2\.2/), calls("class.show", { classId: "B2.2" }));
    await t.say(CONTROL, BQL, "lịch lớp B2.2");
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.startsWith("Lịch lớp B2.2:"));
    expect(reply).toContain("Lịch: Thứ 2 18:00 (90 phút), Thứ 4 18:00 (90 phút)");
    expect(reply).toContain("Thứ 4 23/12/2026 18:00: buổi");
  });
});

describe("classes-timetable: the nightly sessions and the registry's class sheets", () => {
  it("generates sessions 14 days ahead every night, the window moving one day each night", async () => {
    // Only this feature and the registry, and three nights: every simulated minute costs, and the full suite runs in parallel.
    const t = await start({ enabled: [REGISTRY, FEATURE] });
    const lastPlanned = (): string => (db().prepare("SELECT MAX(date) AS d FROM p_linglot_sessions WHERE class_id = 'B2.2' AND status = 'planned'").get() as { d: string }).d;
    // Seeded on Monday 21/12 up to Sunday 3/1: B2.2's last lesson is Wednesday 30/12.
    expect(lastPlanned()).toBe("2026-12-30");
    await t.run(86_400_000);
    // Tuesday 22/12 + 13 days = Monday 4/1.
    expect(lastPlanned()).toBe("2027-01-04");
    await t.run(2 * 86_400_000);
    // Thursday 24/12 + 13 days = Wednesday 6/1.
    expect(lastPlanned()).toBe("2027-01-06");
    expect(db().prepare("SELECT COUNT(*) AS n FROM p_linglot_sessions WHERE class_id = 'B2.2'").get()).toEqual({ n: 6 });
  }, 180_000);

  it("copies the registry's class sheets once, and the roster import still reads them after the setting is emptied", async () => {
    const t = await start({ settings: { "group-registry.sheets": [{ classId: "B2.2", sheetId: "sheet-b2-2" }, { classId: "B1.10", sheetId: "sheet-b1-10" }] } });
    // The first nightly run (00:05) copies.
    await t.run(14 * 3_600_000 + 10 * 60_000);
    const c = classes(t);
    expect(c.get("B2.2")?.sheetId).toBe("sheet-b2-2");
    expect(c.get("B1.10")?.sheetId).toBe("sheet-b1-10");
    // A later change of the setting is not copied again; the class table stays as it is.
    t.bot.services.settings.setOverride(REGISTRY, "sheets", [{ classId: "B1.9", sheetId: "sheet-b1-9" }], "test", "test");
    await t.run(86_400_000);
    expect(c.get("B1.9")).toBeUndefined();
    expect(c.get("B2.2")?.sheetId).toBe("sheet-b2-2");
    // The 06:00 roster import reads the classes of the class table and of the setting.
    roster.reads = [];
    t.bot.services.settings.setOverride(REGISTRY, "sheets", [], "test", "test");
    await t.run(86_400_000);
    expect(roster.reads).toContain("B2.2");
    expect(roster.reads).toContain("B1.10");
  }, 180_000);
});

describe("group-registry: a pinned group missing from one list (backlog)", () => {
  it("keeps the pinned control group through one missing sync and switches it off after two", async () => {
    const t = await start();
    const dir = t.bot.services.directory;
    expect(dir.group(CONTROL)?.active).toBe(true);
    t.channel.groups = GROUPS.filter((g) => g.id !== CONTROL).map((g) => ({ ...g }));
    await syncGroups(t);
    await t.flush();
    expect(dir.group(CONTROL)?.active).toBe(true);
    await syncGroups(t);
    await t.flush();
    expect(dir.group(CONTROL)?.active).toBe(false);
  });

  it("a list that has the control group again resets the count", async () => {
    const t = await start();
    const dir = t.bot.services.directory;
    const without = GROUPS.filter((g) => g.id !== CONTROL).map((g) => ({ ...g }));
    t.channel.groups = without;
    await syncGroups(t);
    t.channel.groups = GROUPS.map((g) => ({ ...g }));
    await syncGroups(t);
    t.channel.groups = without;
    await syncGroups(t);
    await t.flush();
    expect(dir.group(CONTROL)?.active).toBe(true);
  });
});

describe("classes-timetable: definition", () => {
  it("keeps its defaults in defaults.yaml with the rules they come from", () => {
    const yaml = loadDefaultsYaml(fileURLToPath(new URL("../../config/defaults.yaml", import.meta.url)));
    expect(yaml.values[FEATURE]).toEqual(TIMETABLE_DEFAULTS);
    expect(TIMETABLE_DEFAULTS).toEqual({ generateAt: "00:05", horizonDays: 14, defaultDurationMin: 105, cycleLength: 24, newCycleLength: 26, newCycleFrom: "2026-12-01", ownTab: "THỬ NGHIỆM TRỢ GIẢNG", writePeopleTabs: true });
  });

  it("has additive migrations whose tables carry the right prefix", () => {
    for (const m of timetableMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

describe("classes-timetable: written in free words, to Vinh", () => {

  it("cancels a lesson at once, says what he did, and asks nothing", async () => {
    const t = await start();
    // The day is left out of what he understood: the sentence is read once more.
    t.ai.reply((i) => (i.system ?? "").startsWith("Hôm nay / today"), { action: "cancelSession", classId: "B2.2", date: "2026-12-23" });
    t.ai.reply(hears(/tuan nay lop b2\.2 nghi/), calls("class.request", { op: "cancel", classId: "B2.2", text: "tuần này lớp B2.2 nghỉ thứ 4 nhé" }));
    await t.say(CONTROL, BQL, "Vinh ơi tuần này lớp B2.2 nghỉ thứ 4 nhé");
    await t.flush();
    const cancelled = (): number => (db().prepare("SELECT COUNT(*) AS n FROM p_linglot_sessions WHERE class_id = 'B2.2' AND status = 'cancelled'").get() as { n: number }).n;
    expect(openAsks()).toBe(0);
    expect(cancelled()).toBe(1);
    expect(textsTo(t, CONTROL).at(-1)).toContain("23/12"); // he says what he changed
  });

  it("a class that starts from 01/12/2026 has 26 sessions a stage, an older one keeps 24, IELTS follows neither, a number said wins", async () => {
    const t = await start();
    for (const [cls, date] of [["B2.2", "5/1/2027"], ["B1.7", "3/11/2026"], ["IE9", "5/1/2027"]] as const) {
      await tell(t, BQL, `lớp ${cls} bắt đầu từ ${date}`, { op: "opening", classId: cls, date });
      await t.flush();
    }
    expect(["B2.2", "B1.7", "IE9"].map((x) => classes(t).get(x)?.cycleLength)).toEqual([26, 24, 24]);
  });

  it("answers “lớp B1.7 học mấy giờ” with the timetable at once: read-only, nothing asked", async () => {
    const t = await start();
    t.ai.reply(hears(/b1\.7 hoc may gio/), calls("class.show", { classId: "B1.7" }));
    await t.say(CONTROL, BQL, "Vinh ơi lớp B1.7 học mấy giờ");
    await t.flush();
    const reply = textsTo(t, CONTROL).at(-1) ?? "";
    expect(reply).toContain("B1.7");
    expect(reply).toContain("20:00");
    expect(openAsks()).toBe(0);
  });

  it("never offers a class change to someone who may not make it", async () => {
    const t = await start();
    t.ai.reply(hears(/nghi thu 4/), calls("class.request", { op: "cancel", classId: "B2.2", text: "lớp B2.2 nghỉ thứ 4 nhé" }));
    t.bot.services.directory.grantRole("nv-hoa", "staff");
    await t.say(CONTROL, "nv-hoa", "Vinh ơi tuần này lớp B2.2 nghỉ thứ 4 nhé");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("nhắn “ok”"))).toBe(false);
    expect(openAsks()).toBe(0);
  });
});

describe("classes-timetable: the teacher's name never resolves to a parent", () => {
  it("skips a parent in the class's main group with the teacher's name and takes the teacher from the staff group", async () => {
    const t = await start();
    t.channel.members.set("g-chinh-b2-2", [{ id: "ph-son-4242", displayName: "Lê Văn Sơn", isSelf: false }]);
    await tell(t, BQL, "lớp B2.2 GV là thầy Lê Văn Sơn", { op: "gv", classId: "B2.2", teacher: "thầy Lê Văn Sơn" });
    await t.flush();
    expect(classes(t).get("B2.2")?.gvId).toBe(GV_B22);
  });

  it("asks which of two colleagues with the same first name is meant, and takes the one then named", async () => {
    const t = await start();
    t.channel.members.set("g-gv", [
      { id: "ta-nguyen", displayName: "Nguyễn Nguyên", isSelf: false },
      { id: "ta-binh-nguyen", displayName: "Đỗ Bình Nguyên", isSelf: false },
    ]);
    await tell(t, BQL, "lớp B2.2 trợ giảng là cô Nguyên", { op: "ta", classId: "B2.2", assistant: "cô Nguyên" });
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Có 2 người tên “cô Nguyên”"))).toBe(true);
    expect(classes(t).get("B2.2")?.ta).toBe("bot");
    await tell(t, BQL, "lớp B2.2 trợ giảng là cô Bình Nguyên", { op: "ta", classId: "B2.2", assistant: "cô Bình Nguyên" });
    await t.flush();
    expect(classes(t).get("B2.2")?.ta).toBe("ta-binh-nguyen");
  });

  it("knows a colleague by the name of the last look while Zalo gives no list", async () => {
    const t = await start();
    (t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx).pack.people.keepMembers("g-gv", [{ id: GV_B22, name: "Lê Văn Sơn" }]);
    t.channel.groupMembers = () => Promise.reject(new Error("Zalo does not answer"));
    await tell(t, BQL, "lớp B2.2 GV là thầy Lê Văn Sơn", { op: "gv", classId: "B2.2", teacher: "thầy Lê Văn Sơn" });
    await t.flush();
    expect(classes(t).get("B2.2")?.gvId).toBe(GV_B22);
  });

  it("takes someone from a class group only when they already hold a staff role", async () => {
    const t = await start();
    t.channel.members.set("g-chinh-b2-2", [{ id: "ta-hoa-7777", displayName: "Đỗ Thu Hoa", isSelf: false }]);
    await tell(t, BQL, "lớp B2.2 TA là Đỗ Thu Hoa", { op: "ta", classId: "B2.2", assistant: "Đỗ Thu Hoa" });
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Đỗ Thu Hoa em chưa thấy trên Zalo"))).toBe(true);
    expect(classes(t).get("B2.2")?.ta).toBe("bot");
    t.bot.services.directory.grantRole("ta-hoa-7777", "ta", { classId: "B1.7" });
    await tell(t, BQL, "lớp B2.2 TA là Đỗ Thu Hoa", { op: "ta", classId: "B2.2", assistant: "Đỗ Thu Hoa" });
    await t.flush();
    expect(classes(t).get("B2.2")?.ta).toBe("ta-hoa-7777");
  });
});

describe("classes-timetable: a class's own course length and its lesson link", () => {
  it("reads “khóa 20 buổi” with the start date and keeps it for that class only", async () => {
    const t = await start();
    await tell(t, BQL, "lớp B2.2 bắt đầu từ 4/1, khóa 20 buổi", { op: "opening", classId: "B2.2", date: "4/1", sessions: 20 });
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Ngày bắt đầu lớp B2.2")) ?? "";
    expect(preview).toContain("Mỗi khóa (đợt) 20 buổi.");
    expect(classes(t).get("B2.2")?.cycleLength).toBe(20);
    expect(classes(t).get("B1.7")?.cycleLength).toBe(TIMETABLE_DEFAULTS.cycleLength);
  });

  it("takes a Google Meet room as the class's lesson link", async () => {
    const t = await start();
    await tell(t, BQL, "lớp B2.2 link phòng học https://meet.google.com/abc-defg-hij", { op: "zoom", classId: "B2.2" });
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Link phòng học lớp B2.2")) ?? "";
    expect(preview).toContain("https://meet.google.com/abc-defg-hij");
    expect(classes(t).get("B2.2")?.zoomLink).toBe("https://meet.google.com/abc-defg-hij");
  });
});

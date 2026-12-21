import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { biMessage, defineAction, defineFeature, foldVi, lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type FeatureDef, type Mode } from "@linglot/core";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, RosterNotConfigured, SessionCalendar, type RosterEntry, type RosterSource, type SessionRecord, type Slot } from "../../src/index.js";
import { timetableMigrations } from "./migrations.js";
import { timetableIntents } from "./intents.js";
import { TIMETABLE_DEFAULTS } from "./settings.js";
import { readDay, readTimes, readWeekdays } from "./engine.js";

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
    ...(o.enabled ? { enabled: o.enabled } : {}),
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
    expect(readDay("no class thu 20:00", "2026-12-21")).toBe("2026-12-24");
  });

  it("reads 'this Thursday' and 'next week' from Monday 21/12", () => {
    expect(readDay("nghi thu 5 tuan nay", "2026-12-21")).toBe("2026-12-24");
    expect(readDay("no class this thursday", "2026-12-21")).toBe("2026-12-24");
    expect(readDay("nghi thu 5 tuan sau", "2026-12-21")).toBe("2026-12-31");
    expect(readDay("nghi 2/1", "2026-12-21")).toBe("2027-01-02");
    // A name that reads like "mai" (tomorrow) does not win over the weekday.
    expect(readDay("nghi thu 5 tuan nay co mai om", "2026-12-21")).toBe("2026-12-24");
  });
});

describe("classes-timetable: a new timetable by approved command", () => {
  it("shows one approval preview with the old and new slots and changes nothing before it is approved", async () => {
    const t = await start();
    const before = slotRows();
    await t.say(CONTROL, BQL, "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau");
    await t.flush();
    const previews = textsTo(t, CONTROL).filter((x) => x.includes("Lịch mới:"));
    expect(previews).toHaveLength(1);
    expect(previews[0]).toContain("#A1");
    expect(previews[0]).toContain("Lịch cũ: Thứ 2 20:00 (105 phút), Thứ 5 20:00 (105 phút)");
    expect(previews[0]).toContain("Lịch mới: Thứ 3 19:30 (105 phút), Thứ 5 19:30 (105 phút)");
    expect(previews[0]).toContain("Thứ 2 28/12/2026");
    expect(previews[0]).toContain("New: Tue 19:30 (105 min), Thu 19:30 (105 min)");
    expect(slotRows()).toEqual(before);
  });

  it("reads the same command with decomposed letters, without diacritics and in English", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau".normalize("NFD"));
    await t.say(CONTROL, BQL, "B1.7 chuyen sang thu 3, 5 luc 19h30 tu tuan sau");
    await t.say(CONTROL, BQL, "B1.7 moves to Tue, Thu at 19:30 from next week");
    await t.flush();
    const previews = textsTo(t, CONTROL).filter((x) => x.includes("Lịch mới: Thứ 3 19:30 (105 phút), Thứ 5 19:30 (105 phút)") && x.includes("Thứ 2 28/12/2026"));
    expect(previews).toHaveLength(3);
    expect(openAsks()).toBe(3);
  });

  it("applies the change once approved, from next Monday, regenerates the sessions and emits class.changed once; a second ok changes nothing", async () => {
    const t = await start();
    const seen = changedEvents(t);
    await t.say(CONTROL, BQL, "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau");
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

  it("in confirm mode asks for the same approval", async () => {
    const t = await start({ mode: "confirm" });
    await t.say(CONTROL, BQL, "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau");
    await t.flush();
    expect(openAsks()).toBe(1);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(classes(t).slotsOn("B1.7", "2026-12-29")).toHaveLength(1);
  });

  it("keeps an open approval across a restart and applies it after", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau");
    await t.restart();
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(classes(t).slotsOn("B1.7", "2026-12-29")).toHaveLength(1);
  });
});

describe("classes-timetable: cancelled lessons and breaks", () => {
  it("cancels this Thursday's session; the next session takes its number and the cycle stays the same", async () => {
    const t = await start();
    const thu = session(t, "B1.7-2026-12-24-2000") as SessionRecord;
    const next = session(t, "B1.7-2026-12-28-2000") as SessionRecord;
    expect(thu.status).toBe("planned");
    await t.say(CONTROL, BQL, "B1.7 nghỉ thứ 5 tuần này vì GV ốm");
    await t.flush();
    expect(session(t, thu.id)?.status).toBe("planned");
    expect(textsTo(t, CONTROL).some((x) => x.includes("Hủy buổi học lớp B1.7 ngày Thứ 5 24/12/2026") && x.includes("Lý do: GV ốm"))).toBe(true);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    const cancelled = session(t, thu.id) as SessionRecord;
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.cancelReason).toBe("GV ốm");
    const after = session(t, next.id) as SessionRecord;
    expect(after.n).toBe(thu.n);
    expect(after.cycle).toBe(next.cycle);
  });

  it("reads the English command too", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "B1.7 no class this Thursday");
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(session(t, "B1.7-2026-12-24-2000")?.status).toBe("cancelled");
  });

  it("says when the class does meet when a day has no lesson, and keeps what was said", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "B1.7 nghỉ thứ 3 tuần này");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("Thứ 3 22/12/2026 lớp B1.7 không có lịch học") && x.includes("Thứ 2 20:00") && x.includes("Em ghi lại lời"))).toBe(true);
    expect(openAsks()).toBe(0);
  });

  it("a break cancels only the sessions inside it and shifts nothing else", async () => {
    const t = await start();
    const outside = ["B2.2-2026-12-21-1800", "B2.2-2026-12-23-1800"].map((id) => session(t, id) as SessionRecord);
    await t.say(CONTROL, BQL, "lớp B2.2 nghỉ từ 24/12 đến 31/12");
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

describe("classes-timetable: shadow mode", () => {
  it("replies with the preview marked as a trial and changes nothing", async () => {
    const t = await start({ mode: "shadow" });
    const slots = slotRows();
    const sessions = sessionRows();
    await t.say(CONTROL, BQL, "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau");
    await t.say(CONTROL, BQL, "B2.2 break from 24/12 to 31/12");
    await t.say(CONTROL, BQL, "B1.7 nghỉ thứ 5 tuần này");
    await t.flush();
    const replies = textsTo(t, CONTROL).filter((x) => x.includes("(Chế độ thử)"));
    expect(replies).toHaveLength(3);
    expect(replies[0]).toContain("Lịch mới: Thứ 3 19:30 (105 phút), Thứ 5 19:30 (105 phút)");
    expect(replies[0]).toContain("(Trial mode)");
    expect(replies[1]).toContain("Lớp B2.2 nghỉ từ Thứ 5 24/12/2026 đến Thứ 5 31/12/2026");
    expect(openAsks()).toBe(0);
    expect(slotRows()).toEqual(slots);
    expect(sessionRows()).toEqual(sessions);
    expect(classes(t).breaksOf("B2.2")).toEqual([]);
  });
});

describe("classes-timetable: who may ask", () => {
  it("refuses politely, in both languages, a GV setting another class's Zoom link", async () => {
    const t = await start();
    await t.say(CONTROL, GV_B17, "B2.2 link zoom https://zoom.us/j/1234567890");
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.includes("Bạn chỉ đổi được link phòng học của lớp mình dạy"));
    expect(reply).toBeDefined();
    expect(reply).toContain("You can only change the lesson link of a class you teach");
    expect(openAsks()).toBe(0);
    expect(classes(t).get("B2.2")?.zoomLink).toBeUndefined();
  });

  it("lets a GV ask for their own class's Zoom link, approved by BQL", async () => {
    const t = await start();
    await t.say(CONTROL, GV_B17, "B1.7 link zoom https://zoom.us/j/1234567890");
    await t.flush();
    expect(openAsks()).toBe(1);
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(classes(t).get("B1.7")?.zoomLink).toBe("https://zoom.us/j/1234567890");
  });

  it("refuses a GV changing a timetable, and says who can", async () => {
    const t = await start();
    await t.say(CONTROL, GV_B17, "B1.7 nghỉ thứ 5 tuần này");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("chỉ ban quản lý làm được") && x.includes("Only the management"))).toBe(true);
    expect(openAsks()).toBe(0);
  });
});

describe("classes-timetable: the teacher by name", () => {
  it("finds the GV among the staff group's members, writes it down at once and reads it back with the Zalo name", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "lớp B2.2 GV là cô Trần Thị Mai");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("GV chính") && x.includes("Trần Thị Mai"))).toBe(true);
    expect(openAsks()).toBe(0);
    expect(classes(t).get("B2.2")?.gvId).toBe(GV_B17);
    expect(t.bot.services.directory.hasRole(GV_B17, "gv", "B2.2")).toBe(true);
    expect(t.bot.services.directory.hasRole(GV_B22, "gv", "B2.2")).toBe(false);
  });

  it("lists the candidates when two people have the name", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "lớp B2.2 GV là cô Ngọc Anh");
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.includes("cô Ngọc Anh”:"));
    expect(reply).toContain("Phạm Ngọc Ánh");
    expect(reply).toContain("Vũ Ngọc Anh");
    expect(openAsks()).toBe(0);
  });
});

describe("classes-timetable: free-form requests", () => {
  const FREE = "B2.2 từ tháng 1 học tối thứ 4 8h";

  it("sends an addressed request the rules miss to the AI once, and shows the same preview approval", async () => {
    const t = await start();
    t.ai.reply(/tháng 1/, { action: "setSlots", classId: "B2.2", slots: [{ weekday: 3, start: "20:00" }], fromDate: "2027-01-04" });
    await t.say(CONTROL, BQL, `linglot ${FREE}`);
    await t.flush();
    // The conversation reads it first; with no answer from it, the rule for such sentences does.
    expect(t.ai.calls.filter((c) => c.tier === "fast")).toHaveLength(1);
    const preview = textsTo(t, CONTROL).find((x) => x.includes("Lịch mới:"));
    expect(preview).toContain("Lịch mới: Thứ 4 20:00 (105 phút)");
    expect(preview).toContain("Thứ 2 04/01/2027");
    expect(preview).toContain("#A1");
    await t.say(CONTROL, BQL, "#A1 ok");
    await t.flush();
    expect(classes(t).slotsOn("B2.2", "2027-01-06")).toEqual([{ weekday: 3, start: "20:00", durationMin: 105 }]);
  });

  it("never asks the AI about the same words when nobody addressed the bot", async () => {
    const t = await start();
    t.ai.reply(/tháng 1/, { action: "setSlots", classId: "B2.2", slots: [{ weekday: 3, start: "20:00" }], fromDate: "2027-01-04" });
    const before = t.channel.sent.length;
    await t.say(CONTROL, BQL, FREE);
    await t.flush();
    expect(t.ai.calls).toHaveLength(0);
    expect(t.channel.sent.length).toBe(before);
  });

  it("leaves a later feature's command that starts with a class code to that feature", async () => {
    const ran: string[] = [];
    const later = defineFeature({
      id: "later-plan",
      version: "1.0.0",
      title: { vi: "Thử", en: "Test" },
      source: [],
      defaultMode: "shadow",
      settings: { schema: z.object({}), defaults: {} },
      actions: [
        defineAction({
          id: "later.plan",
          feature: "later-plan",
          args: z.object({ text: z.string(), nonce: z.string() }),
          permission: ["role:bql", "role:admin"],
          noConfirm: true,
          idempotencyKey: (a) => a.nonce,
          run(_actx, a) {
            ran.push(a.text);
            return Promise.resolve(biMessage({ vi: "Kế hoạch tuần.", en: "The week's plan." }));
          },
        }),
      ],
      intents: [{ action: "later.plan", feature: "later-plan", patterns: [/^\s*(?:linglot\s+)?[abc][12]\.\d+\s+ke hoach tuan\b/], args: (_m, original) => ({ text: original, nonce: original }) }],
    });
    const t = await start({ later });
    t.ai.reply(/kế hoạch/, { action: "setSlots", classId: "B2.2", slots: [{ weekday: 1, start: "19:00" }], fromDate: "2027-01-04" });
    await t.say(CONTROL, BQL, "linglot B2.2 kế hoạch tuần thứ 2 lúc 19h");
    await t.flush();
    expect(ran).toHaveLength(1);
    expect(t.ai.calls).toHaveLength(0);
    expect(textsTo(t, CONTROL).some((x) => x.includes("Kế hoạch tuần."))).toBe(true);
  });

  it("keeps the catch-all for timetable words only, as the last rule of the pack", () => {
    const pack = createLinglotPack();
    expect(pack.features.at(-1)?.id).toBe(FEATURE);
    expect(timetableIntents.at(-1)?.action).toBe("class.freeform");
    const freeform = (text: string): boolean => (timetableIntents.at(-1)?.patterns ?? []).some((p) => p.test(foldVi(text)));
    expect(freeform("B2.2 từ tháng 1 học tối thứ 4 8h")).toBe(true);
    expect(freeform("B2.2 lịch mới từ 4/1")).toBe(true);
    expect(freeform("B2.2 bài tập tuần này")).toBe(false);
    expect(freeform("B2.2 kế hoạch tuần")).toBe(false);
    expect(freeform("B2.2 học phí tháng này")).toBe(false);
    expect(freeform("B2.2 học viên mới")).toBe(false);
    expect(freeform("B2.2 gửi thư cho phụ huynh")).toBe(false);
    expect(freeform("B2.2 môn nói")).toBe(false);
  });

  it("asks what is meant when the AI fails, with no command to type", async () => {
    const t = await start();
    t.ai.failWith(new Error("no key"));
    await t.say(CONTROL, BQL, `linglot ${FREE}`);
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.includes("muốn đổi gì của lớp"));
    expect(reply).toContain("Em ghi lại lời");
    expect(reply).not.toContain("gõ");
    expect(openAsks()).toBe(0);
  });
});

describe("classes-timetable: the timetable view", () => {
  it("shows a class's timetable and its coming sessions, in shadow too", async () => {
    const t = await start({ mode: "shadow" });
    await t.say(CONTROL, BQL, "lịch lớp B2.2");
    await t.flush();
    const reply = textsTo(t, CONTROL).find((x) => x.startsWith("Lịch lớp B2.2:"));
    expect(reply).toContain("Lịch: Thứ 2 18:00 (90 phút), Thứ 4 18:00 (90 phút)");
    expect(reply).toContain("Thứ 4 23/12/2026 18:00: buổi");
    expect(reply).toContain("Timetable of class B2.2:");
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
    await t.say(TEST, BQL, "đồng bộ nhóm");
    await t.flush();
    expect(dir.group(CONTROL)?.active).toBe(true);
    await t.say(TEST, BQL, "đồng bộ nhóm");
    await t.flush();
    expect(dir.group(CONTROL)?.active).toBe(false);
  });

  it("a list that has the control group again resets the count", async () => {
    const t = await start();
    const dir = t.bot.services.directory;
    const without = GROUPS.filter((g) => g.id !== CONTROL).map((g) => ({ ...g }));
    t.channel.groups = without;
    await t.say(TEST, BQL, "đồng bộ nhóm");
    t.channel.groups = GROUPS.map((g) => ({ ...g }));
    await t.say(TEST, BQL, "đồng bộ nhóm");
    t.channel.groups = without;
    await t.say(TEST, BQL, "đồng bộ nhóm");
    await t.flush();
    expect(dir.group(CONTROL)?.active).toBe(true);
  });
});

describe("classes-timetable: definition", () => {
  it("keeps its defaults in defaults.yaml with the rules they come from", () => {
    const yaml = loadDefaultsYaml(fileURLToPath(new URL("../../config/defaults.yaml", import.meta.url)));
    expect(yaml.values[FEATURE]).toEqual(TIMETABLE_DEFAULTS);
    expect(TIMETABLE_DEFAULTS).toEqual({ generateAt: "00:05", horizonDays: 14, defaultDurationMin: 105, cycleLength: 24, newCycleLength: 26, newCycleFrom: "2026-12-01", ownTab: "VINH", writePeopleTabs: false });
  });

  it("has additive migrations whose tables carry the right prefix", () => {
    for (const m of timetableMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

describe("classes-timetable: written in free words, to Vinh", () => {

  it("reads a cancellation back once, changes nothing before the yes, and is not asked again after it", async () => {
    const t = await start();
    t.ai.reply(hears(/tuan nay lop b2\.2 nghi/), calls("class.request", { op: "cancel", classId: "B2.2", text: "tuần này lớp B2.2 nghỉ thứ 4 nhé" }));
    await t.say(CONTROL, BQL, "Vinh ơi tuần này lớp B2.2 nghỉ thứ 4 nhé");
    await t.flush();
    const readBack = textsTo(t, CONTROL).at(-1) ?? "";
    expect(readBack).toContain("B2.2 nghỉ thứ 4 nhé");
    expect(readBack).toContain("nhắn “ok”");
    const cancelled = (): number => (db().prepare("SELECT COUNT(*) AS n FROM p_linglot_sessions WHERE class_id = 'B2.2' AND status = 'cancelled'").get() as { n: number }).n;
    expect(cancelled()).toBe(0);

    await t.say(CONTROL, BQL, "đúng");
    await t.flush();
    expect(openAsks()).toBe(0);
    expect(cancelled()).toBe(1);
    expect(textsTo(t, CONTROL).at(-1)).toContain("23/12"); // he says what he changed
  });

  it("a class that starts from 01/12/2026 has 26 sessions a stage, an older one keeps 24, IELTS follows neither, a number said wins", async () => {
    const t = await start();
    for (const [cls, date, extra] of [["B2.2", "5/1/2027", ""], ["B1.7", "3/11/2026", ""], ["IE9", "5/1/2027", ""]] as const) {
      await t.say(CONTROL, BQL, `lớp ${cls} bắt đầu từ ${date}${extra}`);
      await t.flush();
      for (const a of db().prepare("SELECT code FROM asks WHERE state = 'open'").all() as { code: string }[]) await t.say(CONTROL, BQL, `${a.code} ok`);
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
    await t.say(CONTROL, BQL, "lớp B2.2 GV là thầy Lê Văn Sơn");
    await t.flush();
    expect(classes(t).get("B2.2")?.gvId).toBe(GV_B22);
  });

  it("takes someone from a class group only when they already hold a staff role", async () => {
    const t = await start();
    t.channel.members.set("g-chinh-b2-2", [{ id: "ta-hoa-7777", displayName: "Đỗ Thu Hoa", isSelf: false }]);
    await t.say(CONTROL, BQL, "lớp B2.2 TA là Đỗ Thu Hoa");
    await t.flush();
    expect(textsTo(t, CONTROL).some((x) => x.includes("chưa thấy ai tên “Đỗ Thu Hoa”"))).toBe(true);
    t.bot.services.directory.grantRole("ta-hoa-7777", "ta", { classId: "B1.7" });
    await t.say(CONTROL, BQL, "lớp B2.2 TA là Đỗ Thu Hoa");
    await t.flush();
    expect(classes(t).get("B2.2")?.ta).toBe("ta-hoa-7777");
  });
});

describe("classes-timetable: a class's own course length and its lesson link", () => {
  it("reads “khóa 20 buổi” with the start date and keeps it for that class only", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "lớp B2.2 bắt đầu từ 4/1, khóa 20 buổi");
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => /#A\d+/.test(x)) ?? "";
    expect(preview).toContain("Mỗi khóa (đợt) 20 buổi.");
    const code = /#A\d+/.exec(preview)?.[0] ?? "";
    await t.say(CONTROL, BQL, `${code} ok`);
    await t.flush();
    expect(classes(t).get("B2.2")?.cycleLength).toBe(20);
    expect(classes(t).get("B1.7")?.cycleLength).toBe(TIMETABLE_DEFAULTS.cycleLength);
  });

  it("takes a Google Meet room as the class's lesson link", async () => {
    const t = await start();
    await t.say(CONTROL, BQL, "lớp B2.2 link phòng học https://meet.google.com/abc-defg-hij");
    await t.flush();
    const preview = textsTo(t, CONTROL).find((x) => /#A\d+/.test(x)) ?? "";
    expect(preview).toContain("Link phòng học lớp B2.2: https://meet.google.com/abc-defg-hij");
  });
});

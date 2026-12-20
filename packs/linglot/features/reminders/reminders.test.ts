import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, SessionCalendar, WeekStore, type Slot } from "../../src/index.js";
import { remindersMigrations } from "./migrations.js";
import { mentionsTime } from "./observers.js";
import { REMINDERS_DEFAULTS } from "./settings.js";

const FEATURE = "reminders";
const TA = "ta-chi-vy";
const BQL = "bql-co-ha";
const PARENT = "ph-nguyen-an";
const CONTROL = "control";
/** The main groups of the three classes (made-up ids). */
const G: Record<"old" | "plain" | "fresh", string> = { old: "g-chinh-b2-2", plain: "g-chinh-b1-7", fresh: "g-chinh-b1-9" };
const WEEK = "2026-W52";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type Options = { mode?: Mode; start?: Date; freshStart?: string; twoMainOnPlain?: boolean };

const classes = (t: TestBot) => new ClassStore({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
const calendar = (t: TestBot) => new SessionCalendar({ db: t.bot.services.db, clock: t.clock, classes: classes(t), emit: () => {} });
const weeks = (t: TestBot) => new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} });

function group(t: TestBot, zaloId: string, name: string, classId: string): void {
  const d = t.bot.services.directory;
  d.upsertGroup({ zaloId, name, memberCount: 20 });
  d.classifyGroup(zaloId, { kind: "main", classId, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
}

/**
 * Monday 21/12/2026 00:00. B2.2 (an old class, Monday 20:00, its plan for the week was posted), B1.7 (old, Tuesday 19:00, no plan
 * posted) and B1.9 (started two weeks ago, Wednesday 18:00).
 */
async function start(o: Options = {}): Promise<TestBot> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    ...(o.start ? { start: o.start } : {}),
    enabled: [FEATURE],
    approveMainPosts: true,
    modes: { [FEATURE]: o.mode ?? "auto" },
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  t.bot.services.directory.grantRole(BQL, "bql");
  const c = classes(t);
  const slots: Record<string, Slot[]> = {
    "B2.2": [{ weekday: 1, start: "20:00", durationMin: 105 }],
    "B1.7": [{ weekday: 2, start: "19:00", durationMin: 90 }],
    "B1.9": [{ weekday: 3, start: "18:00", durationMin: 90 }],
  };
  const begun: Record<string, string> = { "B2.2": "2026-09-07", "B1.7": "2026-09-08", "B1.9": o.freshStart ?? "2026-12-07" };
  for (const [id, s] of Object.entries(slots)) {
    c.upsert(id, { gvId: `gv-${id}`, startDate: begun[id] as string }, "test");
    c.setSlots(id, s, "2026-09-01", "test");
    calendar(t).generate(id, "2026-12-21", 21);
  }
  group(t, G.old, "Lớp B2.2 - Thầy Sơn", "B2.2");
  group(t, G.plain, "Lớp B1.7 - Cô Lan", "B1.7");
  group(t, G.fresh, "Lớp B1.9 - Cô Mai", "B1.9");
  if (o.twoMainOnPlain) group(t, "g-chinh-b1-7-cu", "Lớp B1.7 (cũ)", "B1.7");
  // B2.2's plan for the week was posted: its homework is on record.
  const w = weeks(t);
  w.upsert("B2.2", WEEK, { startDate: "2026-12-21", status: "posted", planPostedAt: "2026-12-20T01:00:00.000Z" }, "test");
  w.addAssignment({ classId: "B2.2", isoWeek: WEEK, kind: "k12", title: "K12 buổi 12 (21/12)", dueAt: vnDate(2026, 12, 24, 23, 59) });
  w.addAssignment({ classId: "B2.2", isoWeek: WEEK, kind: "workbook", title: "Workbook buổi 12 (21/12)", dueAt: vnDate(2026, 12, 25, 23, 59) });
  return t;
}

const db = (t: TestBot): TestBot["bot"]["services"]["db"] => t.bot.services.db;
const posts = (t: TestBot, g: string): string[] => t.channel.sent.filter((m) => m.threadId === g).map((m) => m.text ?? "");
const draftsTo = (t: TestBot, thread: string): string[] =>
  (db(t).prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND thread_id = ? ORDER BY rowid").all(thread) as { message_json: string }[]).map((r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "");
const step = (t: TestBot, key: string): string | undefined => (db(t).prepare('SELECT state FROM f_reminders_steps WHERE "key" = ?').get(key) as { state: string } | undefined)?.state;
const alerts = (t: TestBot, like: string): { title_vi: string; title_en: string }[] => db(t).prepare("SELECT title_vi, title_en FROM alerts WHERE key LIKE ?").all(like) as { title_vi: string; title_en: string }[];
const bqlCodes = (t: TestBot): string[] => (db(t).prepare("SELECT code FROM asks WHERE state = 'open' AND kind = 'approval' AND approver_json LIKE '%bql%' ORDER BY created_at, rowid").all() as { code: string }[]).map((r) => r.code);

/** Moves the clock to a Vietnam time of December 2026, running what falls due. */
async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
  await t.flush();
}

const DEADLINE_B22 = `deadline:B2.2:${WEEK}`;
const WED = "B1.9-2026-12-23-1800";

describe("reminders: a simulated week", () => {
  it("(auto) one deadline post per class on Saturday 17:00, with the posted plan's homework for B2.2 only; the new class also gets the day-before and one-hour posts", async () => {
    const t = await start();
    await until(t, 22, 19, 59);
    expect(posts(t, G.fresh)).toEqual([]);
    await until(t, 22, 20, 2);
    expect(posts(t, G.fresh)).toHaveLength(1);
    expect(posts(t, G.fresh)[0]).toContain("ngày mai (23/12)");
    expect(posts(t, G.fresh)[0]).toContain("18:00");
    // The reminders go in both languages, Vietnamese first? Families get Vietnamese (language.family).
    await until(t, 23, 16, 59);
    expect(posts(t, G.fresh)).toHaveLength(1);
    await until(t, 23, 17, 2);
    expect(posts(t, G.fresh)).toHaveLength(2);
    expect(posts(t, G.fresh)[1]).toContain("18:00 hôm nay");
    expect(posts(t, G.fresh)[1]).toContain("60 phút");
    await until(t, 26, 16, 59);
    expect([posts(t, G.old), posts(t, G.plain)]).toEqual([[], []]);
    await until(t, 26, 17, 3);
    // B2.2's plan was posted: the post lists what it required. B1.7 has no posted plan: only the deadline line.
    expect(posts(t, G.old)).toHaveLength(1);
    expect(posts(t, G.old)[0]).toContain("hạn cuối nộp bài");
    expect(posts(t, G.old)[0]).toContain("K12 buổi 12 (21/12) (hạn 24/12 23:59)");
    expect(posts(t, G.old)[0]).toContain("Workbook buổi 12 (21/12) (hạn 25/12 23:59)");
    expect(posts(t, G.plain)).toHaveLength(1);
    expect(posts(t, G.plain)[0]).toContain("hạn cuối nộp bài");
    expect(posts(t, G.plain)[0]).not.toContain("hạn 2");
    expect(posts(t, G.fresh)).toHaveLength(3);
    // The rest of the week and the next Monday: nothing more, and no class got a session reminder that is not new.
    await until(t, 28, 0, 0);
    expect(posts(t, G.old)).toHaveLength(1);
    expect(posts(t, G.plain)).toHaveLength(1);
    expect(posts(t, G.fresh)).toHaveLength(3);
    expect(step(t, DEADLINE_B22)).toBe("done");
    expect(step(t, `tomorrow:B1.7-2026-12-22-1900`)).toBeUndefined();
    expect(alerts(t, "reminders-no-main:%")).toEqual([]);
  }, 240_000);

  it("a week 5 session gets no session reminder, a week 4 one does (the class stops by itself)", async () => {
    // Started 28 days before the Wednesday of 23/12 (4 × 7): that lesson is in week 5.
    const t = await start({ freshStart: "2026-11-25" });
    await until(t, 23, 19, 0);
    expect(posts(t, G.fresh)).toEqual([]);
    expect(step(t, `tomorrow:${WED}`)).toBeUndefined();
    expect(step(t, `soon:${WED}`)).toBeUndefined();
    // Started 27 days before: still new.
    await tb?.close();
    const t2 = await start({ freshStart: "2026-11-26" });
    await until(t2, 23, 17, 5);
    expect(posts(t2, G.fresh)).toHaveLength(2);
  }, 240_000);

  it("(shadow) the posts are drafts only: nothing reaches a group, no alert, no approval", async () => {
    const t = await start({ mode: "shadow", twoMainOnPlain: true });
    await until(t, 26, 18, 0);
    expect(t.channel.sent.filter((m) => [G.old, G.plain, G.fresh].includes(m.threadId))).toEqual([]);
    expect(draftsTo(t, G.old)).toHaveLength(1);
    expect(draftsTo(t, G.old)[0]).toContain("K12 buổi 12");
    expect(draftsTo(t, G.fresh)).toHaveLength(3);
    expect(draftsTo(t, G.plain)).toEqual([]); // two main groups: nothing, even as a draft
    expect(alerts(t, "reminders-no-main:%")).toEqual([]);
    expect(bqlCodes(t)).toEqual([]);
  }, 240_000);

  it("(confirm) BQL is asked in the control room; the post goes out on 'ok' inside the window and not after it", async () => {
    const t = await start({ mode: "confirm", start: vnDate(2026, 12, 26, 16, 0) });
    await until(t, 26, 17, 5);
    expect(posts(t, G.old)).toEqual([]);
    expect(bqlCodes(t)).toHaveLength(3);
    expect(posts(t, CONTROL).filter((m) => m.includes("nhắc hạn cuối nộp bài"))).toHaveLength(3);
    const codes = bqlCodes(t);
    await t.say(CONTROL, BQL, `${codes[0]} ok`);
    await t.flush();
    const sent = [G.old, G.plain, G.fresh].map((g) => posts(t, g).length);
    expect(sent.reduce((a, b) => a + b, 0)).toBe(1);
    // The second answer comes after the window closed (20:00): nothing is posted late.
    await until(t, 26, 20, 5);
    await t.say(CONTROL, BQL, `${codes[1]} ok`);
    await t.flush();
    expect([G.old, G.plain, G.fresh].map((g) => posts(t, g).length).reduce((a, b) => a + b, 0)).toBe(1);
  }, 240_000);
});

describe("reminders: a restart or a power cut on a boundary (RF-1)", () => {
  it("down at 16:59 and up at 17:03: each deadline post goes out once at 17:03, and not again after another restart", async () => {
    const t = await start({ start: vnDate(2026, 12, 26, 16, 50) });
    await until(t, 26, 16, 59);
    await t.restart();
    await until(t, 26, 17, 3);
    expect(posts(t, G.old)).toHaveLength(1);
    expect(posts(t, G.plain)).toHaveLength(1);
    expect(posts(t, G.fresh)).toHaveLength(1);
    await t.restart();
    await until(t, 26, 19, 0);
    expect([G.old, G.plain, G.fresh].map((g) => posts(t, g).length)).toEqual([1, 1, 1]);
  }, 240_000);

  it("down from 16:50 to 20:10: nothing is posted late; the step is skipped and the ledger lists it for the digest", async () => {
    const t = await start({ start: vnDate(2026, 12, 26, 16, 45) });
    await until(t, 26, 16, 50);
    await t.bot.stop(); // the power cut: nothing runs until the bot is back
    await t.clock.set(vnDate(2026, 12, 26, 20, 10));
    await t.restart();
    await until(t, 26, 21, 0);
    expect([G.old, G.plain, G.fresh].map((g) => posts(t, g).length)).toEqual([0, 0, 0]);
    expect(step(t, DEADLINE_B22)).toBe("skipped");
    expect(step(t, "deadline:B1.7:2026-W52")).toBe("skipped");
    const skipped = db(t).prepare("SELECT \"key\" FROM f_reminders_steps WHERE state = 'skipped' AND due_at >= ? ORDER BY \"key\"").all(vnDate(2026, 12, 26, 0, 0).toISOString()) as { key: string }[];
    expect(skipped.map((r) => r.key)).toEqual(["deadline:B1.7:2026-W52", "deadline:B1.9:2026-W52", DEADLINE_B22]);
  }, 240_000);

  it("a one-hour post held by quiet hours past the lesson's start is dropped, never sent late; the step is skipped", async () => {
    const t = await start({ start: vnDate(2026, 12, 23, 16, 0) });
    // Quiet hours over the lesson (18:00): the post due at 17:00 waits in the queue until after the lesson started.
    t.bot.services.settings.setOverride("outbox", "quietStart", "16:30", "test", "test");
    t.bot.services.settings.setOverride("outbox", "quietEnd", "18:30", "test", "test");
    await until(t, 23, 19, 0);
    expect(posts(t, G.fresh).filter((x) => x.includes("còn khoảng"))).toEqual([]);
    expect(step(t, `soon:${WED}`)).toBe("skipped");
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM outbox WHERE feature = 'reminders' AND state = 'queued'").get()).toEqual({ n: 0 });
  }, 240_000);

  it("sending stopped over the Saturday window and resumed after it: the deadline post is dropped, never sent late", async () => {
    const t = await start({ start: vnDate(2026, 12, 26, 16, 45) });
    t.bot.services.settings.setOverride("outbox", "paused", true, "test", "test");
    await until(t, 26, 20, 5);
    t.bot.services.settings.setOverride("outbox", "paused", false, "test", "test");
    await until(t, 26, 21, 0);
    expect([G.old, G.plain, G.fresh].map((g) => posts(t, g).length)).toEqual([0, 0, 0]);
    expect(step(t, DEADLINE_B22)).toBe("skipped");
  }, 240_000);

  it("down over the evening-before window: the day-before post is skipped, the one-hour post still goes out", async () => {
    const t = await start({ start: vnDate(2026, 12, 22, 19, 0) });
    await t.bot.stop();
    await t.clock.set(vnDate(2026, 12, 22, 21, 30));
    await t.restart();
    await until(t, 23, 17, 5);
    expect(step(t, `tomorrow:${WED}`)).toBe("skipped");
    expect(posts(t, G.fresh)).toHaveLength(1);
    expect(posts(t, G.fresh)[0]).toContain("60 phút");
  }, 240_000);
});

describe("reminders: a person already did it (RF-5)", () => {
  it("a TA's 'Hạn cuối nộp bài tối nay' at 15:00 means no bot post for that class, in any Unicode form or without diacritics; a parent's does not count", async () => {
    const t = await start({ start: vnDate(2026, 12, 26, 14, 0) });
    classes(t).upsert("B2.2", { ta: TA }, "test");
    classes(t).upsert("B1.7", { ta: TA }, "test");
    await t.clock.set(vnDate(2026, 12, 26, 15, 0));
    await t.say(G.old, TA, "Hạn cuối nộp bài tối nay".normalize("NFD"));
    await t.say(G.plain, TA, "han cuoi nop bai toi nay nhe cac con");
    await t.say(G.fresh, PARENT, "Cô ơi hạn cuối nộp bài là mấy giờ ạ?");
    await until(t, 26, 18, 0);
    expect(posts(t, G.old).filter((m) => m.includes("hạn cuối nộp bài"))).toEqual([]);
    expect(posts(t, G.plain).filter((m) => m.includes("Nhắc các con"))).toEqual([]);
    expect(posts(t, G.fresh).filter((m) => m.includes("Nhắc các con"))).toHaveLength(1);
    expect(db(t).prepare('SELECT state, "by" FROM f_reminders_steps WHERE "key" = ?').get(DEADLINE_B22)).toEqual({ state: "by-person", by: TA });
  }, 240_000);

  it("a staff text before 12:00 on Saturday is not the deadline reminder", async () => {
    const t = await start({ start: vnDate(2026, 12, 26, 9, 0) });
    classes(t).upsert("B2.2", { ta: TA }, "test");
    await t.say(G.old, TA, "Hạn cuối nộp bài tối nay");
    await until(t, 26, 17, 5);
    expect(posts(t, G.old)).toHaveLength(1); // the bot posted: the earlier text was not the reminder
  }, 240_000);

  it("(confirm) a TA posts while BQL's approval waits: BQL's later 'ok' posts nothing second", async () => {
    const t = await start({ mode: "confirm", start: vnDate(2026, 12, 26, 16, 0) });
    classes(t).upsert("B2.2", { ta: TA }, "test");
    await until(t, 26, 17, 5);
    const before = bqlCodes(t).length;
    expect(before).toBe(3);
    await t.say(G.old, TA, "Nhắc các con hạn cuối nộp bài tối nay");
    for (const code of bqlCodes(t)) await t.say(CONTROL, BQL, `${code} ok`);
    await t.flush();
    expect(posts(t, G.old).filter((m) => m.includes("Nhắc các con: tối nay"))).toEqual([]);
    expect(posts(t, G.plain)).toHaveLength(1);
  }, 240_000);

  it("the day-before post: a staff text with the lesson time and 'mai' / 'tomorrow' (from 12:00 the day before) replaces it; the one-hour post likewise with '1 tiếng' / 'hour'", async () => {
    const t = await start({ start: vnDate(2026, 12, 22, 9, 0) });
    classes(t).upsert("B1.9", { ta: TA }, "test");
    await t.say(G.fresh, TA, "mai 18h hoc nhe"); // 09:00: before 12:00 the day before: not counted
    await until(t, 22, 13, 0);
    await t.say(G.fresh, TA, "Ngày mai 18h lớp mình học nhé các con");
    await until(t, 22, 21, 0);
    expect(posts(t, G.fresh).filter((m) => m.includes("Nhắc lớp B1.9"))).toEqual([]);
    await until(t, 23, 16, 30);
    await t.say(G.fresh, TA, "Còn 1 tiếng nữa là 18:00 học rồi");
    await until(t, 23, 18, 30);
    expect(posts(t, G.fresh).filter((m) => m.includes("hôm nay"))).toEqual([]);
    expect(step(t, `tomorrow:${WED}`)).toBe("by-person");
    expect(step(t, `soon:${WED}`)).toBe("by-person");
  }, 240_000);

  it("a staff text naming another time or only 'mai' does not replace the post", async () => {
    const t = await start({ start: vnDate(2026, 12, 22, 13, 0) });
    classes(t).upsert("B1.9", { ta: TA }, "test");
    await t.say(G.fresh, TA, "Mai lớp mình học lúc 8h nhé"); // 8h is not 18:00
    await t.say(G.fresh, TA, "Mai các con nhớ làm bài");
    await until(t, 22, 20, 5);
    expect(posts(t, G.fresh).filter((m) => m.includes("Nhắc lớp B1.9"))).toHaveLength(1);
  }, 240_000);

  it("reads clock times in the usual spellings, and not a longer number", () => {
    expect(mentionsTime("hoc luc 20h nhe", 20, 0)).toBe(true);
    expect(mentionsTime("hoc luc 20:00 nhe", 20, 0)).toBe(true);
    expect(mentionsTime("hoc luc 20 gio nhe", 20, 0)).toBe(true);
    expect(mentionsTime("hoc luc 8h nhe", 8, 0)).toBe(true);
    expect(mentionsTime("hoc luc 08:00 nhe", 8, 0)).toBe(true);
    expect(mentionsTime("hoc luc 18h nhe", 8, 0)).toBe(false);
    expect(mentionsTime("hoc luc 20h30 nhe", 20, 0)).toBe(false);
    expect(mentionsTime("hoc luc 20h30 nhe", 20, 30)).toBe(true);
    expect(mentionsTime("hoc luc 20:30", 20, 30)).toBe(true);
    expect(mentionsTime("hoc luc 120h", 20, 0)).toBe(false);
  });
});

describe("reminders: the timetable changes (RF-2)", () => {
  it("a session cancelled after the day-before post gets no one-hour post and nothing at its old time", async () => {
    const t = await start();
    await until(t, 22, 20, 5);
    expect(posts(t, G.fresh)).toHaveLength(1);
    expect(calendar(t).cancel(WED, "GV ốm", "bql")).toBe(true);
    await until(t, 23, 19, 0);
    expect(posts(t, G.fresh)).toHaveLength(1);
    expect(step(t, `soon:${WED}`)).toBeUndefined();
  }, 240_000);

  it("a session cancelled before the day-before time gets neither post", async () => {
    const t = await start();
    await until(t, 22, 12, 0);
    calendar(t).cancel(WED, "nghỉ lễ", "bql");
    await until(t, 23, 19, 0);
    expect(posts(t, G.fresh)).toEqual([]);
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM f_reminders_steps WHERE \"key\" LIKE '%B1.9%'").get()).toEqual({ n: 0 });
  }, 240_000);

  it("a session moved after the day-before window: the old time gets nothing, the new time gets the one-hour post", async () => {
    const t = await start();
    await until(t, 22, 21, 30);
    expect(posts(t, G.fresh)).toHaveLength(1); // the day-before post at 20:00, for 18:00
    classes(t).setSlots("B1.9", [{ weekday: 3, start: "19:00", durationMin: 90 }], "2026-12-21", "test");
    calendar(t).generate("B1.9", "2026-12-21", 21);
    expect(calendar(t).get(WED)?.status).toBe("superseded");
    await until(t, 23, 17, 30);
    expect(posts(t, G.fresh)).toHaveLength(1);
    await until(t, 23, 18, 5);
    expect(posts(t, G.fresh)).toHaveLength(2);
    expect(posts(t, G.fresh)[1]).toContain("19:00 hôm nay");
    // The moved session was added after its day-before window closed: it was never due for that post.
    expect(step(t, "tomorrow:B1.9-2026-12-23-1900")).toBeUndefined();
  }, 240_000);
});

describe("reminders: a class without exactly one main group (RF-3)", () => {
  it("(auto) with two main groups nothing is posted to the class, one alert names it, the other classes are not affected", async () => {
    const t = await start({ twoMainOnPlain: true });
    await until(t, 26, 18, 0);
    expect(posts(t, G.plain)).toEqual([]);
    expect(posts(t, "g-chinh-b1-7-cu")).toEqual([]);
    expect(posts(t, G.old)).toHaveLength(1);
    expect(step(t, "deadline:B1.7:2026-W52")).toBe("failed");
    const a = alerts(t, "reminders-no-main:B1.7:%");
    expect(a).toHaveLength(1);
    expect(a[0]?.title_vi).toContain("B1.7");
    expect(a[0]?.title_en).toContain("B1.7");
    // Later in the day and after a restart: still one alert.
    await t.restart();
    await until(t, 26, 23, 0);
    expect(alerts(t, "reminders-no-main:B1.7:%")).toHaveLength(1);
  }, 240_000);
});

describe("reminders: shape", () => {
  it("has its defaults in defaults.yaml", () => {
    const yaml = loadDefaultsYaml(fileURLToPath(new URL("../../config/defaults.yaml", import.meta.url)));
    expect(yaml.values[FEATURE]).toEqual(REMINDERS_DEFAULTS);
    expect(REMINDERS_DEFAULTS).toEqual({ deadlineAt: { weekday: 6, at: "17:00" }, deadlineUntil: "20:00", newClassWeeks: 4, dayBeforeAt: "20:00", dayBeforeUntil: "21:00", soonBeforeMin: 60 });
  });

  it("has additive migrations on its own tables", () => {
    for (const m of remindersMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

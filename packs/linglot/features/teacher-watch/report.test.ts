import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type AttachmentRef, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, SessionCalendar, type Slot } from "../../src/index.js";

const FEATURE = "teacher-watch";
const GV = "gv-thay-son";
const PARENT = "ph-nguyen-an";
const MAIN = "g-chinh-b2-2";
/** B2.2 on Monday and Wednesday, 18:00 to 19:30. */
const SESSION = "B2.2-2026-12-21-1800";
const WED = "B2.2-2026-12-23-1800";
const RULE = "Điều 22: Gửi báo cáo buổi học muộn; Điều 19 b";

/** An invented report with every section, the Workbook named and a recording link. */
const FULL = [
  "BÁO CÁO BUỔI HỌC – LỚP B2.2 – 21/12",
  "1. Sĩ số: 8/10 (vắng: Trần Minh Khoa, Lê Thu Hà)",
  "2. Nội dung: Unit 5 – Reading",
  "3. Bài tập: Workbook trang 40–41",
  "4. Record: https://us02web.zoom.us/rec/share/AbC123xyz Passcode: Xy7#k2",
  "5. Buổi sau: Unit 5 – Listening",
  "Phạm Minh Hiền: ⭐⭐⭐⭐⭐ Phát biểu tích cực",
].join("\n");
/** The same report without the recording link and without the Workbook. */
const BARE = ["BÁO CÁO BUỔI HỌC – LỚP B2.2", "1. Sĩ số: 10/10", "2. Nội dung: Unit 5 – Reading", "3. Bài tập: K12 bài 5", "5. Buổi sau: Unit 5 – Listening"].join("\n");
/** Two of the five sections and no heading: the rules are unsure. */
const BORDERLINE = "Nội dung hôm nay các em học Unit 5, bài tập K12 bài 5 nhé";
const PHOTOS: AttachmentRef[] = [1, 2, 3].map((i) => ({ kind: "photo", refId: `p-${i}` }));

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const classes = (t: TestBot) => new ClassStore({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
const calendar = (t: TestBot) => new SessionCalendar({ db: t.bot.services.db, clock: t.clock, classes: classes(t), emit: () => {} });

async function start(o: { mode?: Mode; start?: Date; slots?: Slot[] } = {}): Promise<TestBot> {
  tb = await createTestBot({ pack: createLinglotPack(), start: o.start ?? vnDate(2026, 12, 21, 17, 0), enabled: [FEATURE], modes: { [FEATURE]: o.mode ?? "auto" }, heartbeatMs: 3_600_000 });
  const t = tb;
  const c = classes(t);
  c.upsert("B2.2", { gvId: GV, startDate: "2026-12-01" }, "test");
  c.setSlots("B2.2", o.slots ?? [{ weekday: 1, start: "18:00", durationMin: 90 }, { weekday: 3, start: "18:00", durationMin: 90 }], "2026-11-02", "test");
  calendar(t).generate("B2.2", "2026-12-21", 14);
  const d = t.bot.services.directory;
  d.upsertGroup({ zaloId: MAIN, name: "Lớp B2.2 - Thầy Sơn", memberCount: 20 });
  d.classifyGroup(MAIN, { kind: "main", classId: "B2.2", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
  // Silence the link steps of this file: every lesson has its Zoom link on time.
  t.bot.services.settings.setOverride(FEATURE, "linkNudgeBeforeMin", 1, "test", "test");
  t.bot.services.settings.setOverride(FEATURE, "linkAlertBeforeMin", 0, "test", "test");
  return t;
}

const db = (t: TestBot) => t.bot.services.db;
const sentTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const reportDms = (t: TestBot): string[] => sentTo(t, GV).filter((x) => /báo cáo buổi học/iu.test(x));
const nudges = (t: TestBot): string[] => reportDms(t).filter((x) => x.includes("chưa có báo cáo"));
const missingDms = (t: TestBot): string[] => reportDms(t).filter((x) => x.includes("Còn thiếu"));
type LapseRow = { person_id: string; rule: string; subject_key: string; shadow: number; evidence: string };
const lapses = (t: TestBot): LapseRow[] => db(t).prepare("SELECT person_id, rule, subject_key, shadow, evidence FROM p_linglot_lapses ORDER BY observed_at").all() as LapseRow[];
const reports = (t: TestBot): { session_id: string; fields_json: string }[] => db(t).prepare("SELECT session_id, fields_json FROM p_linglot_session_reports").all() as { session_id: string; fields_json: string }[];

/** Moves the clock to a Vietnam time, sending what falls due. */
async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  const target = vnDate(2026, 12, d, h, m).getTime();
  await t.run(target - t.clock.now().getTime());
  await t.flush();
}

/** The lesson's link, so no link DM or alert gets in the way. */
async function link(t: TestBot): Promise<void> {
  await t.say(MAIN, GV, "Link Zoom: https://zoom.us/j/81234567890");
}

describe("teacher-watch: the lesson report (GV-3, GV-4)", () => {
  it("a report at end + 2 h 59 min is on time: no lapse, and it is stored with the session held", async () => {
    const t = await start();
    const seen: unknown[] = [];
    (t.bot.services.events as unknown as { on(n: string, f: (e: unknown) => void): void }).on("report.received", (e) => void seen.push(e));
    await until(t, 21, 17, 50);
    await link(t);
    await until(t, 21, 22, 29);
    await t.say(MAIN, GV, FULL);
    await until(t, 21, 22, 40);
    expect(lapses(t)).toEqual([]);
    expect(nudges(t)).toHaveLength(1);
    expect(missingDms(t)).toEqual([]);
    const s = calendar(t).get(SESSION);
    expect([s?.status, s?.reportAt, s?.recordingUrl]).toEqual(["held", vnDate(2026, 12, 21, 22, 29), "https://us02web.zoom.us/rec/share/AbC123xyz"]);
    const r = calendar(t).reportOf(SESSION);
    expect(r?.absentees).toEqual(["Trần Minh Khoa", "Lê Thu Hà"]);
    expect(r?.ratings).toEqual([{ name: "Phạm Minh Hiền", stars: 5, comment: "Phát biểu tích cực" }]);
    expect(r?.fields).toMatchObject({ headcount: { present: 8, total: 10 }, content: "Unit 5 – Reading", passcode: "Xy7#k2", nextLesson: "Unit 5 – Listening", workbook: true });
    expect(seen).toEqual([{ sessionId: SESSION, classId: "B2.2", by: GV, at: vnDate(2026, 12, 21, 22, 29) }]);
    // The recording link in the report is not a Zoom meeting link.
    expect(db(t).prepare("SELECT session_id FROM f_teacher_watch_links").all()).toEqual([{ session_id: SESSION }]);
  }, 60_000);

  for (const mode of ["auto", "confirm"] as const) {
    it(`(${mode}) no report: one nudge at end + 2 h and one fact at end + 3 h, none twice across restarts`, async () => {
      const t = await start({ mode });
      await until(t, 21, 17, 50);
      await link(t);
      await until(t, 21, 21, 29);
      expect(nudges(t)).toEqual([]);
      await until(t, 21, 21, 30);
      expect(nudges(t)).toHaveLength(1);
      expect(nudges(t)[0]).toContain("B2.2");
      expect(nudges(t)[0]).toContain("21/12");
      expect(nudges(t)[0]).toMatch(/BÁO CÁO BUỔI HỌC \d+ – LỚP B2\.2/u);
      await t.restart();
      await until(t, 21, 22, 29);
      expect(lapses(t)).toEqual([]);
      await until(t, 21, 22, 30);
      expect(lapses(t).map((l) => [l.person_id, l.rule, l.subject_key, l.shadow])).toEqual([[GV, RULE, SESSION, 0]]);
      await t.restart();
      await until(t, 21, 23, 30);
      expect(nudges(t)).toHaveLength(1);
      expect(lapses(t)).toHaveLength(1);
      // The report comes at last: its time is added to the fact, and no second fact.
      await until(t, 21, 23, 40);
      await t.say(MAIN, GV, FULL);
      expect(calendar(t).get(SESSION)?.status).toBe("held");
      expect(lapses(t)).toHaveLength(1);
      expect(lapses(t)[0]?.evidence).toContain("23:40");
    }, 60_000);
  }

  it("(shadow) the nudge is only a draft and the fact is marked shadow", async () => {
    const t = await start({ mode: "shadow" });
    await until(t, 21, 17, 50);
    await link(t);
    await until(t, 21, 22, 40);
    expect(nudges(t)).toEqual([]);
    const drafts = db(t).prepare("SELECT thread_id, message_json FROM outbox WHERE state = 'draft' AND feature = ?").all(FEATURE) as { thread_id: string; message_json: string }[];
    expect(drafts.filter((d) => d.message_json.includes("chưa có báo cáo")).map((d) => d.thread_id)).toEqual([GV]);
    expect(lapses(t).map((l) => l.shadow)).toEqual([1]);
  }, 60_000);

  it("a report without a recording link and without the Workbook: exactly one DM naming both", async () => {
    const t = await start();
    await until(t, 21, 17, 50);
    await link(t);
    await until(t, 21, 20, 0);
    await t.say(MAIN, GV, BARE);
    await t.say(MAIN, GV, BARE);
    await until(t, 21, 22, 40);
    expect(missingDms(t)).toHaveLength(1);
    expect(missingDms(t)[0]).toContain("Link record");
    expect(missingDms(t)[0]).toContain("Workbook");
    expect(missingDms(t)[0]).not.toContain("chưa đọc được");
    expect(nudges(t)).toEqual([]);
    expect(t.ai.calls).toEqual([]);
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM p_linglot_assignments").get()).toEqual({ n: 0 });
  }, 60_000);

  it("a report with 3 photos counts as the Workbook: the assignment is due on the §2.2 date, and no DM", async () => {
    const t = await start();
    await until(t, 21, 17, 50);
    await link(t);
    await until(t, 21, 20, 0);
    await t.say(MAIN, GV, `${BARE}\n4. Record: https://zoom.us/rec/share/Pp1`, { attachments: PHOTOS });
    await until(t, 21, 22, 40);
    expect(missingDms(t)).toEqual([]);
    const rows = db(t).prepare("SELECT kind, iso_week, due_at, session_id FROM p_linglot_assignments").all();
    // A Monday lesson: the Workbook is due on Friday of the same week, 23:59.
    expect(rows).toEqual([{ kind: "workbook", iso_week: "2026-W52", due_at: vnDate(2026, 12, 25, 23, 59).toISOString(), session_id: SESSION }]);
  }, 60_000);

  it("lines the rules cannot read go to the AI once; what it reads fills the gaps", async () => {
    const t = await start();
    t.ai.reply(() => true, { content: "Unit 5 – Reading", unreadable: [] });
    await until(t, 21, 17, 50);
    await link(t);
    await until(t, 21, 20, 0);
    const text = ["BÁO CÁO BUỔI HỌC – LỚP B2.2", "Sĩ số: 10/10", "Hôm nay cả lớp đọc Unit 5 – Reading", "Bài tập: Workbook trang 40", "Record: https://zoom.us/rec/share/Pp1", "Buổi sau: Unit 6"].join("\n");
    await t.say(MAIN, GV, text);
    await until(t, 21, 22, 40);
    expect(t.ai.calls.map((c) => [c.method, c.tier])).toEqual([["extract", "fast"]]);
    expect(calendar(t).reportOf(SESSION)?.fields).toMatchObject({ content: "Unit 5 – Reading" });
    expect(calendar(t).reportOf(SESSION)?.unparsed).toEqual([]);
    expect(missingDms(t)).toEqual([]);
  }, 60_000);

  it("an unreadable line is named in the one DM when the AI does not answer", async () => {
    const t = await start();
    t.ai.failWith(new Error("no key"));
    await until(t, 21, 17, 50);
    await link(t);
    await until(t, 21, 20, 0);
    await t.say(MAIN, GV, `${FULL}\nabc xyz chưa rõ`);
    await until(t, 21, 22, 40);
    expect(missingDms(t)).toHaveLength(1);
    expect(missingDms(t)[0]).toContain("abc xyz chưa rõ");
    expect(missingDms(t)[0]).not.toContain("Link record");
    expect(reports(t).map((r) => r.session_id)).toEqual([SESSION]);
  }, 60_000);

  it("borderline text: the AI decides; 'other' or a failure is not a report, 'report' with 0.9 is", async () => {
    const t = await start();
    t.ai.reply(/hôm nay/u, { choice: "other", confidence: 0.95 });
    await until(t, 21, 17, 50);
    await link(t);
    await until(t, 21, 20, 0);
    await t.say(MAIN, GV, BORDERLINE);
    expect(reports(t)).toEqual([]);
    t.ai.failWith(new Error("timeout"));
    await t.say(MAIN, GV, BORDERLINE);
    expect(reports(t)).toEqual([]);
    t.ai.recover();
    t.ai.reply(/buổi này/u, { choice: "report", confidence: 0.9 });
    await t.say(MAIN, GV, "Nội dung buổi này: Unit 5, bài tập K12 bài 5");
    expect(reports(t).map((r) => r.session_id)).toEqual([SESSION]);
    expect(t.ai.calls.filter((c) => c.method === "classify").every((c) => c.tier === "fast")).toBe(true);
  });

  it("a report posted by a parent is ignored", async () => {
    const t = await start();
    await until(t, 21, 17, 50);
    await link(t);
    await until(t, 21, 20, 0);
    await t.say(MAIN, PARENT, FULL);
    expect(reports(t)).toEqual([]);
    expect(calendar(t).get(SESSION)?.status).toBe("planned");
  });

  it("a report for a cancelled lesson's date is attached to no session", async () => {
    const t = await start();
    expect(calendar(t).cancel(SESSION, "GV ốm", "bql-lan")).toBe(true);
    await until(t, 21, 20, 0);
    await t.say(MAIN, GV, FULL);
    await until(t, 21, 22, 40);
    expect(reports(t)).toEqual([]);
    expect(calendar(t).get(SESSION)?.status).toBe("cancelled");
    expect(reportDms(t)).toEqual([]);
    expect(lapses(t)).toEqual([]);
  }, 60_000);

  it("a report's recording link does not count as the Zoom link of a later lesson the same day", async () => {
    const t = await start({ slots: [{ weekday: 1, start: "18:00", durationMin: 60 }, { weekday: 1, start: "20:00", durationMin: 60 }] });
    await until(t, 21, 17, 50);
    await link(t);
    await until(t, 21, 19, 30);
    await t.say(MAIN, GV, FULL);
    expect(db(t).prepare("SELECT session_id FROM f_teacher_watch_links").all()).toEqual([{ session_id: SESSION }]);
    expect(calendar(t).get(SESSION)?.status).toBe("held");
  });

  it("a simulated week: one nudge and one fact for the lesson without a report, nothing for the one with", async () => {
    const t = await start({ start: vnDate(2026, 12, 21, 12, 0) });
    await until(t, 21, 17, 50);
    await link(t);
    await until(t, 21, 20, 0);
    await t.say(MAIN, GV, FULL);
    await until(t, 23, 17, 50);
    await link(t);
    await until(t, 28, 12, 0);
    expect(nudges(t)).toHaveLength(1);
    expect(nudges(t)[0]).toContain("23/12");
    expect(lapses(t).map((l) => l.subject_key)).toEqual([WED]);
  }, 120_000);

  it("a complete report with comments written without stars: stored with them, no AI call and no DM", async () => {
    const t = await start();
    await until(t, 21, 17, 50);
    await link(t);
    await until(t, 21, 20, 0);
    await t.say(MAIN, GV, `${FULL}\nNhận xét:\n- An: tiến bộ, phát biểu tốt\n- Bình: cần chú ý hơn`);
    await until(t, 21, 22, 40);
    expect(missingDms(t)).toEqual([]);
    expect(t.ai.calls).toEqual([]);
    const r = calendar(t).reportOf(SESSION);
    expect(r?.unparsed).toEqual([]);
    expect(r?.ratings).toEqual([
      { name: "Phạm Minh Hiền", stars: 5, comment: "Phát biểu tích cực" },
      { name: "An", comment: "tiến bộ, phát biểu tốt" },
      { name: "Bình", comment: "cần chú ý hơn" },
    ]);
  }, 60_000);

  it("a reposted report goes to no other lesson: an earlier unreported lesson the same day keeps its nudge and fact", async () => {
    const t = await start({ slots: [{ weekday: 1, start: "18:00", durationMin: 60 }, { weekday: 1, start: "20:00", durationMin: 60 }] });
    const seen: unknown[] = [];
    (t.bot.services.events as unknown as { on(n: string, f: (e: unknown) => void): void }).on("report.received", (e) => void seen.push(e));
    const late = "B2.2-2026-12-21-2000";
    await until(t, 21, 17, 50);
    await link(t);
    await until(t, 21, 19, 50);
    await link(t);
    await until(t, 21, 21, 10);
    await t.say(MAIN, GV, BARE);
    await until(t, 21, 21, 20);
    await t.say(MAIN, GV, `${BARE}\n4. Record: https://zoom.us/rec/share/Pp1`);
    await until(t, 21, 22, 10);
    expect(reports(t).map((r) => r.session_id)).toEqual([late]);
    expect(calendar(t).reportOf(late)?.receivedAt).toEqual(vnDate(2026, 12, 21, 21, 10));
    expect(calendar(t).get(SESSION)?.status).toBe("planned");
    expect(seen).toHaveLength(1);
    expect(lapses(t).filter((l) => l.rule === RULE).map((l) => l.subject_key)).toEqual([SESSION]);
    expect(nudges(t).filter((x) => x.includes("18:00"))).toHaveLength(1);
  }, 60_000);

  it("a daily class: a late report naming its date goes to that lesson, not to the one that has started since", async () => {
    const daily = ([1, 2, 3, 4, 5, 6, 7] as const).map((weekday) => ({ weekday, start: "18:00", durationMin: 90 }));
    const t = await start({ slots: daily });
    const tue = "B2.2-2026-12-22-1800";
    await until(t, 21, 17, 50);
    await link(t);
    await until(t, 22, 17, 50);
    await link(t);
    expect(lapses(t).filter((l) => l.rule === RULE).map((l) => l.subject_key)).toEqual([SESSION]);
    // Monday's report, after Tuesday's lesson has started; then Tuesday's own report.
    await until(t, 22, 18, 30);
    await t.say(MAIN, GV, FULL);
    await until(t, 22, 20, 0);
    await t.say(MAIN, GV, FULL.replace("21/12", "22/12"));
    await until(t, 22, 22, 40);
    expect(calendar(t).reportOf(SESSION)?.receivedAt).toEqual(vnDate(2026, 12, 22, 18, 30));
    expect(calendar(t).reportOf(tue)?.receivedAt).toEqual(vnDate(2026, 12, 22, 20, 0));
    const facts = lapses(t).filter((l) => l.rule === RULE);
    expect(facts.map((l) => l.subject_key)).toEqual([SESSION]);
    expect(facts[0]?.evidence).toContain("18:30");
    expect(nudges(t).filter((x) => x.includes("22/12"))).toEqual([]);
  }, 60_000);
});

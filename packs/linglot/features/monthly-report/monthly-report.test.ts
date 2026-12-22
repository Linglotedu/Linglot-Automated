import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, SessionCalendar, StudentStore } from "../../src/index.js";
import { buildReport, periodOf, renderReport, type Ctx } from "./engine.js";
import { monthlyReportMigrations } from "./migrations.js";

/**
 * Monthly report (Phase 4 plan, Task 7): on the 1st at 08:00 the control group gets last month's numbers per GV and for the
 * centre, once even across a restart at 08:00:30; confirmed and pending lapses are counted apart, dismissed and trial-mode
 * facts not at all; only the management may ask for it; the AI share is a percentage, never an amount. Invented names and ids.
 */

const FEATURE = "monthly-report";
const CLASS = "B2.2";
const CLASS2 = "B1.7";
const GV = "gv-co-lan";
const GV2 = "gv-thay-nam";
const BQL = "bql-co-ha";
const CONTROL = "control";
const TEST = "test";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const db = (t: TestBot) => t.bot.services.db;
const ctxOf = (t: TestBot): Ctx => t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx;

/** B2.2 (cô Lan, Tuesdays 20:00) and B1.7 (thầy Nam); five students in B2.2. */
async function start(at: Date, mode: Mode = "auto"): Promise<TestBot> {
  tb = await createTestBot({ pack: createLinglotPack(), start: at, modes: { [FEATURE]: mode }, machine: { admins: ["tri-admin"], controlGroupId: CONTROL, testGroupId: TEST }, heartbeatMs: 3_600_000 });
  const t = tb;
  const classes = new ClassStore({ db: db(t), clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
  classes.upsert(CLASS, { gvId: GV, startDate: "2026-11-03" }, "test");
  classes.upsert(CLASS2, { gvId: GV2, startDate: "2026-11-03" }, "test");
  t.bot.services.directory.grantRole(GV, "gv", { classId: CLASS });
  t.bot.services.directory.grantRole(BQL, "bql");
  classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 105 }], "2026-11-01", "test");
  new SessionCalendar({ db: db(t), clock: t.clock, classes, emit: () => {} }).generate(CLASS, "2026-11-01", 90);
  new StudentStore(db(t), t.clock).addMany(CLASS, ["Lê An", "Đỗ Đức Minh", "Trần Thu Hà"].map((name, i) => ({ name, row: i + 1 })));
  return t;
}

const at = (d: string): string => new Date(d).toISOString();
function lapse(t: TestBot, o: { person: string; classId?: string; kind: string; rule: string; subject: string; at: string; shadow?: boolean }): string {
  const id = randomUUID();
  db(t)
    .prepare("INSERT INTO p_linglot_lapses (id, person_id, class_id, rule, subject_key, evidence, covered_by_bot, shadow, observed_at, kind) VALUES (?, ?, ?, ?, ?, '', 0, ?, ?, ?)")
    .run(id, o.person, o.classId ?? null, o.rule, o.subject, o.shadow === true ? 1 : 0, at(o.at), o.kind);
  return id;
}

/** November 2026 as the data layer holds it, for cô Lan's class and thầy Nam's. */
function seedNovember(t: TestBot): void {
  db(t).prepare("UPDATE p_linglot_sessions SET status = 'held' WHERE class_id = ? AND date IN ('2026-11-03', '2026-11-10', '2026-11-17')").run(CLASS);
  db(t).prepare("UPDATE p_linglot_sessions SET status = 'cancelled', n = NULL WHERE class_id = ? AND date = '2026-11-24'").run(CLASS);
  const confirmed = lapse(t, { person: GV, classId: CLASS, kind: "report-late", rule: "Điều 22: Gửi báo cáo muộn", subject: "s-1", at: "2026-11-10T16:00:00Z" });
  lapse(t, { person: GV, classId: CLASS, kind: "report-late", rule: "Điều 22: Gửi báo cáo muộn", subject: "s-2", at: "2026-11-17T16:00:00Z" });
  const dismissed = lapse(t, { person: GV, classId: CLASS, kind: "report-late", rule: "Điều 22: Gửi báo cáo muộn", subject: "s-3", at: "2026-11-20T16:00:00Z" });
  lapse(t, { person: GV, classId: CLASS, kind: "report-late", rule: "Điều 22: Gửi báo cáo muộn", subject: "s-4", at: "2026-11-21T16:00:00Z", shadow: true });
  lapse(t, { person: GV, classId: CLASS, kind: "report-late", rule: "Điều 22: Gửi báo cáo muộn", subject: "s-0", at: "2026-10-30T16:00:00Z" });
  lapse(t, { person: GV, classId: CLASS, kind: "zoom-link-late", rule: "Điều 22: Gửi link Zoom muộn", subject: "s-5", at: "2026-11-12T10:00:00Z" });
  lapse(t, { person: GV2, classId: CLASS2, kind: "plan-late", rule: "Điều 19 b: Kế hoạch tuần nộp muộn", subject: "B1.7:2026-W46", at: "2026-11-14T10:00:00Z" });
  const c = ctxOf(t);
  c.pack.lapseDecisions.decide(confirmed, "confirmed", BQL);
  c.pack.lapseDecisions.decide(dismissed, "dismissed", BQL, "mất điện");
  db(t).prepare("INSERT INTO p_linglot_grading_batches (id, class_id, iso_week, state, approved_by, approved_at, created_at) VALUES ('b-1', ?, '2026-W46', 'approved', ?, ?, ?)").run(CLASS, GV, at("2026-11-10T05:00:00Z"), at("2026-11-09T05:00:00Z"));
  const turn = db(t).prepare("INSERT INTO p_linglot_rotation (class_id, iso_week, student_id, set_by, set_at, done_by, done_at) VALUES (?, ?, 'st-1', 'bot', ?, ?, ?)");
  turn.run(CLASS, "2026-W45", at("2026-11-02T01:00:00Z"), GV, at("2026-11-05T10:00:00Z"));
  db(t).prepare("INSERT INTO p_linglot_rotation (class_id, iso_week, student_id, set_by, set_at) VALUES (?, '2026-W46', 'st-2', 'bot', ?)").run(CLASS, at("2026-11-09T01:00:00Z"));
  db(t).prepare("INSERT INTO p_linglot_test_cycles (class_id, cycle, students, midterm_scores, final_scores, comments, closed_at) VALUES (?, 1, 3, 3, 3, 3, ?)").run(CLASS, at("2026-11-28T03:00:00Z"));
  const flag = db(t).prepare("INSERT INTO p_linglot_flags (id, student_id, class_id, type, rule, state, shadow, raised_at, closed_by, closed_at, close_reason) VALUES (?, ?, ?, ?, 'Điều 12.2', ?, ?, ?, ?, ?, ?)");
  flag.run("f-1", "st-1", CLASS, "absent", "open", 0, at("2026-11-12T03:00:00Z"), null, null, null);
  flag.run("f-2", "st-2", CLASS, "missing-work", "closed", 0, at("2026-11-02T03:00:00Z"), GV, at("2026-11-20T03:00:00Z"), "ổn rồi");
  flag.run("f-3", "st-3", CLASS, "absent", "open", 1, at("2026-11-15T03:00:00Z"), null, null, null);
}

const texts = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
async function until(t: TestBot, d: number, h: number, m: number, s = 0): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() + s * 1000 - t.clock.now().getTime());
  await t.flush();
}

describe("monthly-report: the numbers", () => {
  it("counts each GV's month from the facts: confirmed and pending apart, dismissed, trial and other months left out", async () => {
    const t = await start(vnDate(2026, 12, 1, 7, 58));
    seedNovember(t);
    const c = ctxOf(t);
    const asked = periodOf(vnDate(2026, 12, 1, 8, 0), {});
    if (!asked.ok) throw new Error("no period");
    const { people } = buildReport(c, asked.period, new Map([[GV, "Cô Lan"]]));
    const lan = people.find((p) => p.name === "Cô Lan");
    expect(lan).toMatchObject({
      classes: CLASS, held: 3, cancelled: 1, reportC: 1, reportP: 1, linkC: 0, linkP: 1, planC: 0, planP: 0, otherC: 0, otherP: 0,
      batches: 1, avgHours: "24", cycles: 1, raised: 2, closed: 1,
    });
    expect(people.find((p) => p.classes === CLASS2)).toMatchObject({ held: 0, planP: 1, planC: 0, reportP: 0, batches: 0, avgHours: "-" });
  }, 120_000);

  it("shows the AI share as a percentage of the limit (a past month as last seen), 'not counted' for Đạt đầu ra, and no amount of money", async () => {
    const t = await start(vnDate(2026, 12, 1, 7, 58));
    seedNovember(t);
    const c = ctxOf(t);
    c.db.prepare("INSERT INTO f_monthly_report_ai (month, percent, at) VALUES ('2026-11', 37.5, ?)").run(at("2026-11-30T16:00:00Z"));
    const asked = periodOf(vnDate(2026, 12, 1, 8, 0), {});
    if (!asked.ok) throw new Error("no period");
    const text = renderReport(c, buildReport(c, asked.period, new Map([[GV, "Cô Lan"]])));
    expect(text.vi).toContain("Báo cáo tháng 11/2026 (01/11 đến 30/11)");
    expect(text.vi).toContain("37.5%");
    expect(text.vi).toContain("Đạt đầu ra: chưa tính");
    expect(text.en).toContain("not counted yet");
    expect(`${text.vi}\n${text.en}`).not.toMatch(/USD|VND|\$|đồng|dollar/iu);
  }, 120_000);
});

describe("monthly-report: the step and the command", () => {
  it("goes to the control group once on the 1st at 08:00, even after a restart at 08:00:30, and to no other place", async () => {
    const t = await start(vnDate(2026, 12, 1, 7, 58));
    seedNovember(t);
    await until(t, 1, 8, 0, 30);
    await t.restart();
    await until(t, 1, 8, 30);
    const sent = t.channel.sent.filter((m) => (m.text ?? "").includes("Báo cáo tháng 11/2026"));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.threadId).toBe(CONTROL);
    expect(texts(t, CONTROL).join("\n")).toContain("Đạt đầu ra: chưa tính");
  }, 240_000);

  it("is for the management only: BQL asks in words and gets the report; a GV is refused; a month to come is refused with the next step", async () => {
    const t = await start(vnDate(2026, 12, 21, 10, 0));
    seedNovember(t);
    const run = (zaloId: string, args: Record<string, unknown>) => t.bot.services.commands.run({ action: "report.monthly", args, requester: { kind: "person", zaloId, threadId: zaloId === BQL ? CONTROL : zaloId }, reason: "test" });
    expect((await run(GV, {})).status).toBe("denied");
    t.ai.reply(hears(/bao cao thang 11/), calls("report.monthly", { month: 11 }));
    await t.say(CONTROL, BQL, "báo cáo tháng 11");
    await t.flush();
    expect(texts(t, CONTROL).some((x) => x.includes("Báo cáo tháng 11/2026"))).toBe(true);
    expect(periodOf(vnDate(2026, 12, 21, 10, 0), { month: 1, year: 2027 }).ok).toBe(false);
  }, 120_000);

  it("reads the month asked for: nothing means last month, a month number the latest one not in the future, this month up to now", () => {
    const now = vnDate(2026, 12, 21, 10, 0);
    const nov = periodOf(now, {});
    expect(nov.ok && nov.period).toMatchObject({ year: 2026, month: 11, partial: false, from: vnDate(2026, 11, 1, 0, 0), to: vnDate(2026, 12, 1, 0, 0) });
    expect(periodOf(now, { month: 12 })).toMatchObject({ ok: true, period: { year: 2026, month: 12, partial: true, to: now } });
    expect(periodOf(now, { which: "this" })).toMatchObject({ ok: true, period: { month: 12, partial: true } });
    expect(periodOf(now, { month: 1 })).toMatchObject({ ok: true, period: { year: 2026, month: 1, partial: false } });
    expect(periodOf(vnDate(2027, 1, 10, 9, 0), { month: 12 })).toMatchObject({ ok: true, period: { year: 2026, month: 12, partial: false } });
    expect(periodOf(vnDate(2027, 1, 10, 9, 0), {})).toMatchObject({ ok: true, period: { year: 2026, month: 12 } });
  });
});

describe("monthly-report: pieces", () => {
  it("migrations are additive and use the feature's own tables", () => {
    for (const m of monthlyReportMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

import { afterEach, describe, expect, it } from "vitest";
import { vnDate } from "@linglot/core";
import type { TestBot } from "@linglot/testkit/test-bot";
import { approvals, askRows, calendar, db, dm, draftsTo, GV, GV2, MAIN, photo, sentTo, startWeeklyPlan, toGv, until, WEEK as TEST_WEEK, type Options } from "../../test/fixtures/weekly-plan-bot.js";
import type { SessionRecord } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { buildPlan, renderPlan } from "./draft.js";

const CLS: ClassRecord = { id: "B2.2", level: "B2", kind: "group", ta: "bot", status: "active", cycleLength: 26, cycleOffset: 0 };
/** The week of Monday 28/12/2026 to Sunday 3/1/2027. */
const WEEK = "2026-W53";

/** A session of B2.2 on the Vietnam day (y, m, d) from `h`:00 to `h`:00 plus `min`. */
function session(m: number, d: number, n: number, h = 20, min = 105, y = 2026): SessionRecord {
  const startAt = vnDate(y, m, d, h, 0);
  const date = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return { id: `B2.2-${date}-${String(h).padStart(2, "0")}00`, classId: "B2.2", date, startAt, endAt: new Date(startAt.getTime() + min * 60_000), n, cycle: 1, status: "planned", createdAt: vnDate(2026, 12, 1) };
}

const tasksOf = (p: ReturnType<typeof buildPlan>): Record<string, string[]> => Object.fromEntries(p.days.filter((d) => d.tasks.length > 0).map((d) => [d.label.vi, d.tasks]));
const dueOf = (p: ReturnType<typeof buildPlan>): string[] => p.assignments.map((a) => `${a.kind}${a.sessionId ? `@${a.sessionId.slice(5, 15)}` : ""} ${a.dueAt.toISOString()}`);
const vn = (m: number, d: number, y = 2026): string => vnDate(y, m, d, 23, 59).toISOString();

describe("buildPlan", () => {
  it("one session a week (Monday 20:00): the lesson, K12 on Thursday, Workbook on Friday, the Saturday deadline", () => {
    const p = buildPlan({ cls: CLS, week: WEEK, sessions: [session(12, 21, 11), session(12, 28, 12)], saturdayDeadline: "23:59", supplementary: [] });
    expect(p.header).toBe("KẾ HOẠCH TUẦN LỚP B2.2 (28/12–03/01)\nGiờ học: Thứ 2 20:00–21:45\nTuần này không có bài bổ trợ");
    expect(p.days.map((d) => d.label.vi)).toEqual(["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "CN"]);
    expect(tasksOf(p)).toEqual({
      "Thứ 2": ["Buổi học 12 (20:00–21:45): học bài, nhận Workbook"],
      "Thứ 5": ["Nộp bài K12 buổi 12 (hạn 23:59)"],
      "Thứ 6": ["Nộp Workbook buổi 12 (hạn 23:59)"],
      "Thứ 7": ["Nộp Shadowing, Tóm tắt, Vở ghi (hạn 23:59)", "Hạn cuối bổ sung bài còn thiếu (23:59)"],
    });
    // The Monday 21/12 lesson's homework fell due the week before: it is not in this plan.
    expect(dueOf(p)).toEqual([
      `k12@2026-12-28 ${vn(12, 31)}`,
      `workbook@2026-12-28 ${vn(1, 1, 2027)}`,
      `shadowing ${vn(1, 2, 2027)}`,
      `summary ${vn(1, 2, 2027)}`,
      `notebook ${vn(1, 2, 2027)}`,
    ]);
  });

  it("two sessions a week (Monday and Thursday): the Thursday lesson's homework waits for the following Saturday", () => {
    const sessions = [session(12, 21, 9), session(12, 24, 10), session(12, 28, 11), session(12, 31, 12)];
    const p = buildPlan({ cls: CLS, week: WEEK, sessions, saturdayDeadline: "23:59", supplementary: [] });
    expect(p.header).toContain("Giờ học: Thứ 2 20:00–21:45; Thứ 5 20:00–21:45");
    expect(tasksOf(p)).toEqual({
      "Thứ 2": ["Buổi học 11 (20:00–21:45): học bài, nhận Workbook"],
      "Thứ 5": ["Buổi học 12 (20:00–21:45): học bài, nhận Workbook", "Nộp bài K12 buổi 11 (hạn 23:59)"],
      "Thứ 6": ["Nộp Workbook buổi 11 (hạn 23:59)"],
      // The Thursday 24/12 lesson (n = 10): both pieces of homework are due on the Saturday of this week.
      "Thứ 7": ["Nộp bài K12 buổi 10 (hạn 23:59)", "Nộp Workbook buổi 10 (hạn 23:59)", "Nộp Shadowing, Tóm tắt, Vở ghi (hạn 23:59)", "Hạn cuối bổ sung bài còn thiếu (23:59)"],
    });
    expect(p.assignments.map((a) => a.kind)).toEqual(["k12", "workbook", "k12", "workbook", "shadowing", "summary", "notebook"]);
    expect(p.assignments.filter((a) => a.sessionId?.includes("12-24")).map((a) => a.dueAt.toISOString())).toEqual([vn(1, 2, 2027), vn(1, 2, 2027)]);
    // The Thursday 31/12 lesson's homework is due on 9/1: next week's plan.
    expect(p.assignments.some((a) => a.sessionId?.includes("12-31"))).toBe(false);
  });

  it("a Sunday class: last Sunday's homework is due this Saturday, this Sunday's lesson is the last day", () => {
    const sessions = [session(12, 27, 20, 19, 90), session(1, 3, 21, 19, 90, 2027)];
    const p = buildPlan({ cls: CLS, week: WEEK, sessions, saturdayDeadline: "23:59", supplementary: [] });
    expect(tasksOf(p)).toEqual({
      "Thứ 7": ["Nộp bài K12 buổi 20 (hạn 23:59)", "Nộp Workbook buổi 20 (hạn 23:59)", "Nộp Shadowing, Tóm tắt, Vở ghi (hạn 23:59)", "Hạn cuối bổ sung bài còn thiếu (23:59)"],
      CN: ["Buổi học 21 (19:00–20:30): học bài, nhận Workbook"],
    });
    expect(dueOf(p).slice(0, 2)).toEqual([`k12@2026-12-27 ${vn(1, 2, 2027)}`, `workbook@2026-12-27 ${vn(1, 2, 2027)}`]);
  });

  it("supplementary work: named in the header, a task and an assignment due at the Saturday deadline", () => {
    const supplementary = [
      { kind: "photo" as const, mediaRef: "ref-1", at: "2026-12-25T10:00:00.000Z" },
      { kind: "text" as const, text: "Làm thêm bài 3 trang 45", at: "2026-12-25T10:01:00.000Z" },
    ];
    const p = buildPlan({ cls: CLS, week: WEEK, sessions: [session(12, 28, 12)], saturdayDeadline: "23:59", supplementary });
    expect(p.header).toContain("Bài bổ trợ: 2 mục, gửi ngay sau kế hoạch này");
    expect(tasksOf(p)["Thứ 7"]).toEqual(["Nộp Shadowing, Tóm tắt, Vở ghi (hạn 23:59)", "Nộp bài bổ trợ (hạn 23:59)", "Hạn cuối bổ sung bài còn thiếu (23:59)"]);
    expect(p.assignments.find((a) => a.kind === "supplementary")?.dueAt.toISOString()).toBe(vn(1, 2, 2027));
  });

  it("a class's own due weekdays and Saturday deadline time apply", () => {
    const p = buildPlan({ cls: CLS, week: WEEK, sessions: [session(12, 28, 12)], saturdayDeadline: "21:00", supplementary: [], dueOverrides: { k12: 3, workbook: 4 } });
    expect(tasksOf(p)["Thứ 4"]).toEqual(["Nộp bài K12 buổi 12 (hạn 23:59)"]);
    expect(tasksOf(p)["Thứ 5"]).toEqual(["Nộp Workbook buổi 12 (hạn 23:59)"]);
    expect(tasksOf(p)["Thứ 7"]).toContain("Hạn cuối bổ sung bài còn thiếu (21:00)");
  });

  it("the text for people: the header, then one line per day with tasks, labels in the language asked", () => {
    const p = buildPlan({ cls: CLS, week: WEEK, sessions: [session(12, 28, 12)], saturdayDeadline: "23:59", supplementary: [] });
    expect(renderPlan(p, "vi").split("\n")).toEqual([
      "KẾ HOẠCH TUẦN LỚP B2.2 (28/12–03/01)",
      "Giờ học: Thứ 2 20:00–21:45",
      "Tuần này không có bài bổ trợ",
      "",
      "Thứ 2: Buổi học 12 (20:00–21:45): học bài, nhận Workbook",
      "Thứ 5: Nộp bài K12 buổi 12 (hạn 23:59)",
      "Thứ 6: Nộp Workbook buổi 12 (hạn 23:59)",
      "Thứ 7: Nộp Shadowing, Tóm tắt, Vở ghi (hạn 23:59); Hạn cuối bổ sung bài còn thiếu (23:59)",
    ]);
    expect(renderPlan(p, "en")).toContain("Mon: Buổi học 12");
  });
});

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});
const start = async (o: Options = {}): Promise<TestBot> => (tb = await startWeeklyPlan(o));
const weekOf = (t: TestBot, classId = "B2.2") =>
  db(t).prepare("SELECT status, plan_text, plan_approved_by, supplementary_json FROM p_linglot_weeks WHERE class_id = ? AND iso_week = ?").get(classId, TEST_WEEK) as
    | { status: string; plan_text: string | null; plan_approved_by: string | null; supplementary_json: string }
    | undefined;
const SATURDAY = vnDate(2026, 12, 26, 17, 55);
const alerts = (t: TestBot, key: string) => db(t).prepare("SELECT level, title_vi, title_en FROM alerts WHERE key = ?").all(key) as { level: string; title_vi: string; title_en: string }[];

describe("weekly-plan: the draft for the GV's approval", () => {
  it("(confirm) Saturday 18:00: exactly one approval DM to the GV with the whole plan, none to BQL, nothing posted", async () => {
    const t = await start({ start: SATURDAY });
    await until(t, 26, 17, 59);
    expect(approvals(t)).toEqual([]);
    await until(t, 26, 18, 0);
    expect(approvals(t)).toHaveLength(1);
    const text = approvals(t)[0] ?? "";
    expect(text).toContain("KẾ HOẠCH TUẦN LỚP B2.2 (28/12–03/01)");
    expect(text).toContain("Giờ học: Thứ 2 20:00–21:45");
    expect(text).toContain("Thứ 2: Buổi học");
    expect(text).toContain("Thứ 5: Nộp bài K12 buổi");
    expect(text).toContain("Thứ 6: Nộp Workbook buổi");
    expect(text).toContain("Thứ 7: Nộp Shadowing, Tóm tắt, Vở ghi (hạn 23:59)");
    expect(text).toContain("Tuần này không có bài bổ trợ");
    expect(text).toContain("Mon: ");
    expect(text).toContain("10:00");
    // One approval, asked of the GV and no one else (Điều 15): not of BQL, not in the control room.
    expect(askRows(t)).toBe(1);
    const ask = db(t).prepare("SELECT to_json FROM asks").get() as { to_json: string };
    expect(JSON.parse(ask.to_json)).toEqual({ zaloIds: [GV] });
    expect(sentTo(t, "control")).toEqual([]);
    expect(sentTo(t, MAIN)).toEqual([]);
    expect(weekOf(t)?.status).toBe("drafting");
    // A restart and an hour more adds no second approval.
    await t.restart();
    await until(t, 26, 19, 30);
    expect(approvals(t)).toHaveLength(1);
    expect(askRows(t)).toBe(1);
  }, 120_000);

  it("a Sunday class: the plan carries last Sunday's homework on its Saturday deadline, and this Sunday's lesson", async () => {
    const t = await start({ start: SATURDAY, sunday: true });
    await until(t, 26, 18, 5);
    expect(approvals(t)).toHaveLength(1);
    const text = approvals(t, GV2)[0] ?? "";
    expect(text).toContain("KẾ HOẠCH TUẦN LỚP B1.7 (28/12–03/01)");
    expect(text).toMatch(/Thứ 7: Nộp bài K12 buổi \d+ \(hạn 23:59\); Nộp Workbook buổi \d+ \(hạn 23:59\); Nộp Shadowing/u);
    expect(text).toMatch(/CN: Buổi học \d+ \(19:00–20:30\)/u);
    expect(text).not.toContain("Thứ 5: Nộp bài K12");
    expect(askRows(t)).toBe(2);
  }, 120_000);

  it("the GV's \"ok\" stores the plan and the supplementary work as approved by the GV, and posts nothing yet", async () => {
    const t = await start({ start: SATURDAY });
    await dm(t, GV, "Gửi sớm"); // Saturday 17:55, inside the window: after the ask, before the draft
    await dm(t, GV, "", [photo(1), photo(2)]);
    const seen: unknown[] = [];
    (t.bot.services.events as unknown as { on(n: string, f: (e: unknown) => void): void }).on("week.plan.approved", (e) => void seen.push(e));
    await until(t, 26, 18, 5);
    expect(approvals(t)[0]).toContain("Bài bổ trợ: 3 mục");
    expect(approvals(t)[0]).toContain("Bài bổ trợ gửi kèm: 3 mục");
    await dm(t, GV, "ok");
    await t.flush();
    const w = weekOf(t);
    expect(w?.status).toBe("approved");
    expect(w?.plan_approved_by).toBe(GV);
    expect(w?.plan_text).toContain("KẾ HOẠCH TUẦN LỚP B2.2");
    expect(JSON.parse(w?.supplementary_json ?? "[]")).toHaveLength(3);
    expect(seen).toEqual([{ classId: "B2.2", isoWeek: TEST_WEEK, by: GV }]);
    expect(sentTo(t, MAIN)).toEqual([]);
    expect(toGv(t, "Đã duyệt kế hoạch tuần")).toHaveLength(1);
  }, 120_000);

  it("the approval shows the GV's text items word for word and the photo count, so a stray DM cannot slip into the post unseen", async () => {
    const t = await start({ start: SATURDAY });
    await dm(t, GV, "Gửi sớm");
    await dm(t, GV, "Lớp nào đang trễ bài vậy?");
    await dm(t, GV, "", [photo(1), photo(2)]);
    await until(t, 26, 18, 5);
    const text = approvals(t)[0] ?? "";
    expect(text).toContain("- Gửi sớm");
    expect(text).toContain("- Lớp nào đang trễ bài vậy?");
    expect(text).toContain("2 ảnh");
  }, 120_000);

  it("\"không có\" means no supplementary work in the plan, even when the GV sent items afterwards", async () => {
    const t = await start({ start: SATURDAY });
    await dm(t, GV, "không có");
    await dm(t, GV, "Gửi nhầm");
    await until(t, 26, 18, 5);
    expect(approvals(t)[0]).toContain("Tuần này không có bài bổ trợ");
    expect(approvals(t)[0]).not.toContain("Bài bổ trợ gửi kèm");
    await dm(t, GV, "ok");
    await t.flush();
    expect(JSON.parse(weekOf(t)?.supplementary_json ?? "x")).toEqual([]);
  }, 120_000);

  it("(shadow) the approval and the post are drafts, the GV is never asked, the week stays drafting", async () => {
    const t = await start({ start: SATURDAY, mode: "shadow" });
    await dm(t, GV, "Làm thêm bài 4");
    await until(t, 26, 18, 5);
    expect(askRows(t)).toBe(0);
    // Nothing of the plan reaches anyone: the only message sent is the bot's own help reply to the GV's text.
    expect(t.channel.sent.filter((m) => (m.text ?? "").includes("KẾ HOẠCH") || (m.text ?? "").includes("bài bổ trợ"))).toEqual([]);
    expect(sentTo(t, MAIN)).toEqual([]);
    expect(draftsTo(t, GV).filter((x) => x.includes("soạn kế hoạch tuần 28/12"))).toHaveLength(1);
    const post = draftsTo(t, MAIN);
    expect(post).toHaveLength(2);
    expect(post[0]).toContain("KẾ HOẠCH TUẦN LỚP B2.2");
    expect(post[1]).toBe("Làm thêm bài 4");
    expect(weekOf(t)?.status).toBe("drafting");
    expect(weekOf(t)?.plan_approved_by).toBeNull();
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM p_linglot_assignments").get()).toEqual({ n: 0 });
    // An hour later and after a restart: still one of each.
    await t.restart();
    await until(t, 26, 19, 30);
    expect(draftsTo(t, MAIN)).toHaveLength(2);
  }, 120_000);

  it("a class with no GV: no draft, one warning that names the class", async () => {
    const t = await start({ start: SATURDAY, noGv: true });
    await until(t, 26, 18, 30);
    await until(t, 26, 20, 0);
    expect(askRows(t)).toBe(0);
    const a = alerts(t, `plan-no-gv:B2.2:${TEST_WEEK}`);
    expect(a).toHaveLength(1);
    expect(a[0]?.level).toBe("warn");
    expect(a[0]?.title_vi).toContain("B2.2");
    expect(a[0]?.title_en).toContain("B2.2");
  }, 120_000);

  it("an answer after the Sunday deadline stores nothing: the GV is told, the week was skipped at 10:00", async () => {
    const t = await start({ start: SATURDAY });
    await until(t, 26, 18, 5);
    expect(approvals(t)).toHaveLength(1);
    await until(t, 27, 10, 30);
    await dm(t, GV, "ok");
    await t.flush();
    expect(weekOf(t)?.status).toBe("skipped");
    expect(weekOf(t)?.plan_approved_by).toBeNull();
    expect(toGv(t, "quá hạn duyệt")).toHaveLength(1);
  }, 120_000);

  it("the bot was down over the draft window (back at 09:05 Sunday): the draft is skipped, never made late", async () => {
    const t = await start({ start: vnDate(2026, 12, 27, 9, 5) });
    await until(t, 27, 9, 30);
    expect(askRows(t)).toBe(0);
    expect(approvals(t)).toEqual([]);
    expect(db(t).prepare(`SELECT state FROM f_weekly_plan_steps WHERE key = 'draft:B2.2:${TEST_WEEK}'`).get()).toEqual({ state: "skipped" });
  }, 60_000);

  it("a week of run(): one ask, no reminder after the GV's photos, one approval, then the GV's ok", async () => {
    const t = await start({ start: vnDate(2026, 12, 21, 0, 0) });
    await until(t, 25, 10, 0);
    expect(toGv(t, "có bài bổ trợ không")).toHaveLength(1);
    await dm(t, GV, "", [photo(1), photo(2), photo(3)]);
    await until(t, 26, 21, 0);
    expect(toGv(t, "nhắc lại")).toEqual([]);
    expect(approvals(t)).toHaveLength(1);
    expect(approvals(t)[0]).toContain("Bài bổ trợ gửi kèm: 3 mục");
    await dm(t, GV, "ok");
    await until(t, 27, 7, 0);
    expect(weekOf(t)?.status).toBe("approved");
    expect(toGv(t, "có bài bổ trợ không")).toHaveLength(1);
    expect(approvals(t)).toHaveLength(1);
    expect(calendar(t).list("B2.2", vnDate(2026, 12, 28), vnDate(2027, 1, 3, 23, 59), { status: ["planned"] })).toHaveLength(1);
  }, 240_000);
});

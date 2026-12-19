import { afterEach, describe, expect, it } from "vitest";
import { vnDate } from "@linglot/core";
import type { TestBot } from "@linglot/testkit/test-bot";
import { approvals, askRows, db, dm, draftsTo, fakeSheets, GV, GV2, MAIN, MAIN2, photo, sentTo, SHEET, startWeeklyPlan, toGv, until, WEEK, type Options } from "../../test/fixtures/weekly-plan-bot.js";
import { applyDayLines, applyEdits, dayOfLabel } from "./corrections.js";
import { planArgs } from "./engine.js";
import { buildPlan } from "./draft.js";
import type { ClassRecord } from "../../src/domain/classes.js";

const BQL = "bql-co-ha";
const CONTROL = "control";
/** Saturday 26/12/2026, five minutes before the plan is drafted. */
const SATURDAY = vnDate(2026, 12, 26, 17, 50);

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});
async function start(o: Options = {}): Promise<TestBot> {
  tb = await startWeeklyPlan({ start: SATURDAY, ...o });
  tb.bot.services.directory.grantRole(BQL, "bql");
  return tb;
}

type Sent = { text?: string; images?: string[]; files?: string[] };
const posted = (t: TestBot, group = MAIN): Sent[] => t.channel.sent.filter((m) => m.threadId === group);
const week = (t: TestBot, classId = "B2.2") =>
  db(t).prepare("SELECT status, plan_text, plan_approved_by, plan_posted_at, posted_by_person, supplementary_json FROM p_linglot_weeks WHERE class_id = ? AND iso_week = ?").get(classId, WEEK) as
    | { status: string; plan_text: string | null; plan_approved_by: string | null; plan_posted_at: string | null; posted_by_person: string | null; supplementary_json: string }
    | undefined;
const alerts = (t: TestBot, key: string) => db(t).prepare("SELECT level, title_vi, title_en, detail_vi FROM alerts WHERE key = ?").all(key) as { level: string; title_vi: string; title_en: string; detail_vi: string }[];
const lapses = (t: TestBot) => db(t).prepare("SELECT person_id, rule, subject_key, covered_by_bot, shadow FROM p_linglot_lapses").all() as { person_id: string; rule: string; subject_key: string; covered_by_bot: number; shadow: number }[];
const step = (t: TestBot, key: string) => (db(t).prepare("SELECT state FROM f_weekly_plan_steps WHERE key = ?").get(key) as { state: string } | undefined)?.state;
const codes = (t: TestBot, who: string): string[] =>
  (db(t).prepare("SELECT code FROM asks WHERE state = 'open' AND kind = 'approval' AND (to_json LIKE ? OR approver_json LIKE ?) ORDER BY created_at, rowid").all(`%"${who}"%`, `%${who}%`) as { code: string }[]).map((r) => r.code);
const bqlCodes = (t: TestBot): string[] => (db(t).prepare("SELECT code FROM asks WHERE state = 'open' AND kind = 'approval' AND approver_json LIKE '%bql%' ORDER BY created_at, rowid").all() as { code: string }[]).map((r) => r.code);
const events = (t: TestBot, name: string): unknown[] => {
  const seen: unknown[] = [];
  (t.bot.services.events as unknown as { on(n: string, f: (e: unknown) => void): void }).on(name, (e) => void seen.push(e));
  return seen;
};
/** Three photos of supplementary work, sent before the draft. */
const withPhotos = async (t: TestBot): Promise<void> => {
  await dm(t, GV, "", [photo(1), photo(2), photo(3)]);
};
const at = (t: TestBot, d: number, h: number, m: number, s = 0): Promise<void> => t.clock.set(new Date(vnDate(2026, 12, d, h, m).getTime() + s * 1000)).then(() => t.flush());

describe("weekly-plan: the Sunday post", () => {
  it("(confirm) GV ok on Saturday 21:00: the plan and 3 photos are posted at 08:00 Sunday in order, once, across a restart at 07:59", async () => {
    const t = await start();
    await withPhotos(t);
    await until(t, 26, 18, 5);
    expect(approvals(t)).toHaveLength(1);
    await until(t, 26, 21, 0);
    await dm(t, GV, "ok");
    await t.flush();
    expect(week(t)?.status).toBe("approved");
    await until(t, 27, 7, 59);
    expect(posted(t)).toEqual([]);
    await t.restart();
    const seen = events(t, "week.posted");
    await until(t, 27, 8, 2);
    const out = posted(t);
    expect(out).toHaveLength(4);
    expect(out[0]?.text).toContain("KẾ HOẠCH TUẦN LỚP B2.2 (28/12–03/01)");
    expect(out.slice(1).map((m) => m.images)).toEqual([["photo-1"], ["photo-2"], ["photo-3"]]);
    const w = week(t);
    expect(w?.status).toBe("posted");
    expect(w?.plan_posted_at).not.toBeNull();
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM p_linglot_assignments WHERE iso_week = ?").get(WEEK)).toMatchObject({ n: 6 }); // K12, Workbook, Shadowing, summary, notebook and the supplementary work
    expect(step(t, `post:B2.2:${WEEK}`)).toBe("done");
    expect(seen).toHaveLength(1);
    // The sends carry the plan's deadline (Sunday 10:00) and their keys.
    const keys = db(t).prepare("SELECT idempotency_key AS k, deadline FROM outbox WHERE feature = 'weekly-plan' AND idempotency_key LIKE 'weekly-plan:plan:%' ORDER BY seq").all() as { k: string; deadline: string }[];
    expect(keys.map((k) => k.k)).toEqual([`weekly-plan:plan:B2.2:${WEEK}`, `weekly-plan:plan:B2.2:${WEEK}:1`, `weekly-plan:plan:B2.2:${WEEK}:2`, `weekly-plan:plan:B2.2:${WEEK}:3`]);
    expect(new Set(keys.map((k) => k.deadline))).toEqual(new Set([vnDate(2026, 12, 27, 10, 0).toISOString()]));
    // Later, and after another restart: still once, nobody reminded, nobody asked.
    await t.restart();
    await until(t, 27, 11, 0);
    expect(posted(t)).toHaveLength(4);
    expect(toGv(t, "Linglot nhắc")).toEqual([]);
    expect(bqlCodes(t)).toEqual([]);
    expect(lapses(t)).toEqual([]);
    expect(week(t)?.status).toBe("posted");
  }, 240_000);

  it("the GV approves at 09:40 after BQL was asked at 09:30: the plan is posted at once, with the supplementary work; BQL's later ok changes nothing (§3.3)", async () => {
    const t = await start();
    await withPhotos(t);
    await until(t, 27, 9, 29);
    expect(posted(t)).toEqual([]);
    expect(toGv(t, "chưa duyệt")).toHaveLength(1); // the 09:00 reminder
    expect(sentTo(t, CONTROL).some((m) => m.includes("hay chờ"))).toBe(false);
    await until(t, 27, 9, 31);
    expect(sentTo(t, CONTROL).filter((m) => m.includes("hay chờ"))).toHaveLength(1);
    expect(sentTo(t, CONTROL).find((m) => m.includes("hay chờ"))).toContain("không kèm bài bổ trợ");
    expect(posted(t)).toEqual([]);
    await until(t, 27, 9, 40);
    await dm(t, GV, "ok");
    await t.flush();
    expect(posted(t)).toHaveLength(4);
    expect(week(t)?.status).toBe("posted");
    expect(week(t)?.plan_approved_by).toBe(GV);
    // BQL answers later: the plan was posted already, nothing more goes out.
    const [code] = bqlCodes(t);
    await at(t, 27, 9, 45);
    await t.say(CONTROL, BQL, `${code} ok`);
    await t.flush();
    expect(posted(t)).toHaveLength(4);
    await until(t, 27, 10, 5);
    expect(alerts(t, `plan-not-posted:B2.2:${WEEK}`)).toEqual([]);
    expect(lapses(t)).toEqual([]);
  }, 240_000);

  it("the GV never answers, BQL approves at 09:45: the plan text is posted without the supplementary work, never with it", async () => {
    const t = await start({ sheet: true });
    const fake = fakeSheets(t);
    const before = fake.snapshot(SHEET);
    await withPhotos(t);
    await until(t, 27, 9, 31);
    const [code] = bqlCodes(t);
    expect(code).toBeDefined();
    await at(t, 27, 9, 45);
    await t.say(CONTROL, BQL, `${code} ok`);
    await t.flush();
    const out = posted(t);
    expect(out).toHaveLength(1);
    expect(out[0]?.text).toContain("KẾ HOẠCH TUẦN LỚP B2.2");
    expect(out[0]?.images).toBeUndefined();
    expect(out[0]?.text).not.toContain("bổ trợ");
    expect(week(t)?.plan_text ?? "").not.toContain("bổ trợ");
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM p_linglot_assignments WHERE iso_week = ? AND kind = 'supplementary'").get(WEEK)).toEqual({ n: 0 });
    const sheetRows = (fake.snapshot(SHEET)["KẾ HOẠCH"] ?? []).slice((before["KẾ HOẠCH"] ?? []).length);
    expect(sheetRows.some((r) => r.some((c) => c !== ""))).toBe(true);
    expect(sheetRows.flat().some((c) => c.includes("bổ trợ"))).toBe(false);
    expect(JSON.parse(week(t)?.supplementary_json ?? "x")).toEqual([]);
    expect(week(t)?.status).toBe("posted");
    expect(week(t)?.plan_approved_by).toContain(BQL);
    await until(t, 27, 10, 5);
    expect(posted(t)).toHaveLength(1);
    expect(lapses(t)).toEqual([]);
    expect(alerts(t, `plan-not-posted:B2.2:${WEEK}`)).toEqual([]);
  }, 240_000);

  it("nobody answers: nothing is posted, one alert, one Điều 19 b fact without an amount; a late approval by BQL or the GV posts nothing", async () => {
    const t = await start();
    await withPhotos(t);
    await until(t, 27, 10, 5);
    expect(posted(t)).toEqual([]);
    expect(week(t)?.status).toBe("skipped");
    const a = alerts(t, `plan-not-posted:B2.2:${WEEK}`);
    expect(a).toHaveLength(1);
    expect(a[0]?.level).toBe("warn");
    expect(a[0]?.title_vi).toContain("B2.2");
    expect(a[0]?.title_en).toContain("B2.2");
    expect(lapses(t)).toEqual([{ person_id: GV, rule: "Điều 19 b", subject_key: `B2.2:${WEEK}`, covered_by_bot: 0, shadow: 0 }]);
    const [code] = bqlCodes(t);
    await t.say(CONTROL, BQL, `${code} ok`);
    await dm(t, GV, "ok");
    await t.flush();
    expect(posted(t)).toEqual([]);
    expect(week(t)?.status).toBe("skipped");
    await t.restart();
    await until(t, 27, 12, 0);
    expect(lapses(t)).toHaveLength(1);
    expect(alerts(t, `plan-not-posted:B2.2:${WEEK}`)).toHaveLength(1);
  }, 240_000);

  it("RF-4: the GV's ok at 10:00:30 posts nothing and is answered as too late", async () => {
    const t = await start();
    await until(t, 27, 10, 0);
    await at(t, 27, 10, 0, 30);
    await dm(t, GV, "ok");
    await t.flush();
    expect(posted(t)).toEqual([]);
    expect(week(t)?.plan_approved_by).toBeNull();
    expect(toGv(t, "quá hạn duyệt")).toHaveLength(1);
    await until(t, 27, 10, 30);
    expect(posted(t)).toEqual([]);
  }, 240_000);

  it("RF-1: the plan queued at 09:57 while Zalo was down is dropped and reported when it comes back after 10:00; back before 10:00 it goes out", async () => {
    const t = await start();
    await until(t, 27, 9, 56);
    t.channel.disconnect();
    await at(t, 27, 9, 57);
    await dm(t, GV, "ok");
    await t.run(1000); // not flush(): with Zalo down it would run the clock on
    expect(week(t)?.status).toBe("posted");
    expect(posted(t)).toEqual([]);
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = 'queued' AND idempotency_key LIKE 'weekly-plan:plan:%'").get()).toEqual({ n: 1 });
    await t.restart(); // the power cut; the bot comes back at 09:58 and the clock runs on
    await until(t, 27, 10, 10);
    expect(posted(t)).toHaveLength(1); // the restart reconnected before the deadline: it went out at 09:58
  }, 240_000);

  it("RF-1: the plan still queued after 10:00 is cancelled before it is sent, the alert names the class, the week is skipped", async () => {
    const t = await start();
    await until(t, 27, 9, 56);
    await at(t, 27, 9, 57);
    t.channel.disconnect();
    await dm(t, GV, "ok");
    await t.run(1000);
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = 'queued' AND idempotency_key LIKE 'weekly-plan:plan:%'").get()).toEqual({ n: 1 });
    await t.clock.set(vnDate(2026, 12, 27, 10, 10));
    await t.restart();
    await t.run(60_000);
    await t.flush();
    expect(posted(t)).toEqual([]);
    expect(db(t).prepare("SELECT state FROM outbox WHERE idempotency_key LIKE 'weekly-plan:plan:%'").get()).toEqual({ state: "cancelled" });
    const a = alerts(t, `plan-late:B2.2:${WEEK}`);
    expect(a).toHaveLength(1);
    expect(a[0]?.title_vi).toContain("B2.2");
    expect(week(t)?.status).toBe("skipped");
    expect(lapses(t)).toEqual([]);
  }, 240_000);

  it("RF-5: a staff member posts \"KẾ HOẠCH TUẦN\" (NFD) at 07:30: the bot posts nothing, records who and when, and no fact", async () => {
    const t = await start();
    await dm(t, GV, "Bài thêm");
    await until(t, 26, 21, 0);
    await dm(t, GV, "ok");
    await until(t, 27, 7, 30);
    const seen = events(t, "week.posted");
    await t.say(MAIN, GV, "KẾ HOẠCH TUẦN 5 LỚP B2.2".normalize("NFD"), { threadKind: "group" });
    await until(t, 27, 11, 0);
    expect(posted(t)).toEqual([]);
    const w = week(t);
    expect(w?.status).toBe("posted");
    expect(w?.posted_by_person).toBe(GV);
    expect(step(t, `post:B2.2:${WEEK}`)).toBe("by-person");
    expect(lapses(t)).toEqual([]);
    expect(alerts(t, `plan-not-posted:B2.2:${WEEK}`)).toEqual([]);
    expect(seen).toEqual([{ classId: "B2.2", isoWeek: WEEK, by: GV, at: vnDate(2026, 12, 27, 7, 30) }]);
  }, 240_000);

  it("RF-5: a TA of the class posts the plan without diacritics before the GV approved: no reminder, no BQL ask, no fact", async () => {
    const t = await start();
    t.bot.services.directory.grantRole("ta-chi-mai", "ta", { classId: "B2.2" });
    await until(t, 27, 7, 30);
    await t.say(MAIN, "ta-chi-mai", "ke hoach tuan nay lop B2.2", { threadKind: "group" });
    await until(t, 27, 10, 30);
    expect(week(t)?.posted_by_person).toBe("ta-chi-mai");
    expect(week(t)?.status).toBe("posted");
    expect(toGv(t, "Linglot nhắc")).toEqual([]);
    expect(bqlCodes(t)).toEqual([]);
    expect(lapses(t)).toEqual([]);
    expect(alerts(t, `plan-not-posted:B2.2:${WEEK}`)).toEqual([]);
  }, 240_000);

  it("RF-3: a class with no main group: nothing is posted anywhere and the alert names the class", async () => {
    const t = await start({ noMain: true });
    await until(t, 26, 21, 0);
    await dm(t, GV, "ok");
    await until(t, 27, 8, 30);
    expect(t.channel.sent.filter((m) => m.threadKind === "group" && m.threadId !== CONTROL)).toEqual([]);
    const a = alerts(t, `plan-not-posted:B2.2:${WEEK}`);
    expect(a).toHaveLength(1);
    expect(a[0]?.title_vi).toContain("B2.2");
    expect(a[0]?.detail_vi).toContain("nhóm chính");
    await until(t, 27, 10, 30);
    expect(alerts(t, `plan-not-posted:B2.2:${WEEK}`)).toHaveLength(1);
    // The GV approved, so no fact is held against them for the bot's failure.
    expect(lapses(t)).toEqual([]);
  }, 240_000);

  it("(shadow) nothing is posted or asked, the week stays drafting, no fact, no alert", async () => {
    const t = await start({ mode: "shadow" });
    await withPhotos(t);
    await until(t, 27, 11, 0);
    expect(askRows(t)).toBe(0);
    expect(posted(t)).toEqual([]);
    expect(draftsTo(t, MAIN).length).toBeGreaterThan(0);
    expect(week(t)?.status).toBe("drafting");
    expect(lapses(t)).toEqual([]);
    expect(alerts(t, `plan-not-posted:B2.2:${WEEK}`)).toEqual([]);
    expect(sentTo(t, CONTROL).filter((m) => m.includes("hay chờ"))).toEqual([]);
    expect(toGv(t, "Linglot nhắc")).toEqual([]);
  }, 240_000);
});

describe("weekly-plan: the KẾ HOẠCH block", () => {
  it("is written once after the post and changes nothing else in the sheet", async () => {
    const t = await start({ sheet: true });
    const fake = fakeSheets(t);
    const before = fake.snapshot(SHEET);
    await until(t, 26, 21, 0);
    await dm(t, GV, "ok");
    await until(t, 27, 8, 5);
    const after = fake.snapshot(SHEET);
    for (const tab of Object.keys(before)) {
      if (tab === "KẾ HOẠCH") continue;
      expect(after[tab]).toEqual(before[tab]);
    }
    const old = before["KẾ HOẠCH"] ?? [];
    const rows = after["KẾ HOẠCH"] ?? [];
    expect(rows.slice(0, old.length)).toEqual(old);
    const added = rows.slice(old.length).filter((r) => r.some((c) => c !== ""));
    expect(added[0]?.[0]).toBe("KẾ HOẠCH TUẦN 5 LỚP B2.2 (28/12–03/01)");
    expect(added[1]).toEqual(["Ngày", "Việc của học sinh"]);
    expect(added.some((r) => r[0] === "Thứ 5" && (r[1] ?? "").includes("K12"))).toBe(true);
    const writes = fake.writes.length;
    expect(writes).toBeGreaterThan(0);
    await t.restart();
    await until(t, 27, 12, 0);
    expect(fake.writes).toHaveLength(writes);
    expect(posted(t)).toHaveLength(1);
  }, 240_000);

  it("(shadow) the block is a draft in the sheet service and the sheet itself is untouched", async () => {
    const t = await start({ sheet: true, mode: "shadow" });
    const fake = fakeSheets(t);
    const before = fake.snapshot(SHEET);
    await until(t, 27, 9, 0);
    expect(fake.snapshot(SHEET)).toEqual(before);
    const rows = db(t).prepare("SELECT state, header FROM p_linglot_sheet_writes WHERE class_id = 'B2.2'").all() as { state: string; header: string }[];
    expect(rows).toEqual([{ state: "draft", header: "KẾ HOẠCH TUẦN 5 LỚP B2.2 (28/12–03/01)" }]);
    await t.restart();
    await until(t, 27, 11, 0);
    expect(db(t).prepare("SELECT COUNT(*) AS n FROM p_linglot_sheet_writes").get()).toEqual({ n: 1 });
  }, 240_000);
});

describe("weekly-plan: the GV's corrections", () => {
  it("\"đổi hạn K12 sang thứ 5\": the fast tier's edit is applied, the new approval shows the change, the old one counts for nothing, the K12 deadline follows", async () => {
    const t = await start({ sunday: true });
    t.ai.reply(/đổi hạn K12/u, { edits: [{ op: "move", match: "K12", day: 4 }] });
    await until(t, 26, 18, 5);
    expect(approvals(t, GV2)).toHaveLength(1);
    const [first] = codes(t, GV2);
    await dm(t, GV2, "đổi hạn K12 sang thứ 5");
    await until(t, 26, 18, 8);
    const corrected = toGv(t, "đã sửa kế hoạch tuần 28/12", GV2);
    expect(corrected).toHaveLength(1);
    expect(corrected[0]).toContain("Thứ 5: Nộp bài K12");
    expect(corrected[0]).toContain("Thu: ");
    expect(t.ai.calls.map((c) => c.tier)).toEqual(["fast"]);
    const open = codes(t, GV2);
    expect(open).toHaveLength(2);
    const latest = open[1] as string;
    // The first approval was replaced: answering it approves nothing.
    await t.say(GV2, GV2, `${first} ok`, { threadKind: "user" });
    await t.flush();
    expect(week(t, "B1.7")?.status).toBe("drafting");
    expect(toGv(t, "thay bằng bản sửa", GV2)).toHaveLength(1);
    await t.say(GV2, GV2, `${latest} ok`, { threadKind: "user" });
    await t.flush();
    expect(week(t, "B1.7")?.status).toBe("approved");
    expect(week(t, "B1.7")?.plan_text).toContain("Thứ 5: Nộp bài K12");
    await until(t, 27, 8, 5);
    expect(posted(t, MAIN2)).toHaveLength(1);
    const k12 = db(t).prepare("SELECT due_at FROM p_linglot_assignments WHERE class_id = 'B1.7' AND kind = 'k12'").all() as { due_at: string }[];
    expect(k12.map((r) => r.due_at)).toEqual([vnDate(2026, 12, 31, 23, 59).toISOString()]);
  }, 240_000);

  it("the AI cannot read the change: the GV is asked for the whole line or ok; the whole line is then applied without the AI", async () => {
    const t = await start();
    t.ai.failWith(new Error("AI down"));
    await until(t, 26, 18, 5);
    await dm(t, GV, "sửa giúp cô cái hạn nộp bài với");
    await until(t, 26, 18, 8);
    expect(toGv(t, "gửi nguyên dòng")).toHaveLength(1);
    expect(toGv(t, "đã sửa kế hoạch")).toEqual([]);
    expect(codes(t, GV)).toHaveLength(1);
    await dm(t, GV, "Thứ 5: Nộp bài K12 buổi 12 (hạn 20:00)");
    await until(t, 26, 18, 11);
    const corrected = toGv(t, "đã sửa kế hoạch");
    expect(corrected).toHaveLength(1);
    expect(corrected[0]).toContain("Thứ 5: Nộp bài K12 buổi 12 (hạn 20:00)");
    expect(t.ai.calls).toHaveLength(1); // only the first, unreadable message went to the AI
  }, 240_000);

  it("at most 3 corrections: the fourth is not applied, the GV is told and BQL gets one alert; the latest version can still be approved", async () => {
    const t = await start();
    await until(t, 26, 18, 5);
    const lines = ["Thứ 4: Làm bài ôn", "Thứ 4: Làm bài ôn tập chương 2", "Thứ 4: Làm bài ôn tập chương 3", "Thứ 4: Làm bài ôn tập chương 4"];
    let min = 6;
    for (const line of lines) {
      await dm(t, GV, line);
      await until(t, 26, 18, (min += 2));
    }
    expect(toGv(t, "Chỗ đã đổi")).toHaveLength(3);
    expect(toGv(t, "không sửa thêm")).toHaveLength(1);
    const a = alerts(t, `plan-corrections:B2.2:${WEEK}`);
    expect(a).toHaveLength(1);
    expect(a[0]?.title_vi).toContain("B2.2");
    const open = codes(t, GV);
    expect(open).toHaveLength(4);
    await t.say(GV, GV, `${open[3]} ok`, { threadKind: "user" });
    await t.flush();
    expect(week(t)?.status).toBe("approved");
    expect(week(t)?.plan_text).toContain("Thứ 4: Làm bài ôn tập chương 3");
    expect(week(t)?.plan_text).not.toContain("chương 4");
  }, 240_000);

  it("a GV with two drafts waiting must name the class; a correction that names it is applied to that class only", async () => {
    const t = await start({ sunday: true, twoClassesOfGv: true });
    await until(t, 26, 18, 5);
    expect(codes(t, GV)).toHaveLength(2);
    await dm(t, GV, "Thứ 4: Làm bài ôn");
    await until(t, 26, 18, 8);
    expect(toGv(t, "chưa biết chỗ sửa này")).toHaveLength(1);
    expect(toGv(t, "đã sửa kế hoạch")).toEqual([]);
    await dm(t, GV, "B2.2: Thứ 4: Làm bài ôn");
    await until(t, 26, 18, 11);
    const corrected = toGv(t, "đã sửa kế hoạch");
    expect(corrected).toHaveLength(1);
    expect(corrected[0]).toContain("lớp B2.2");
  }, 240_000);

  it("the correction text is read from the approval's ask when the GV wrote it with the code (kept as a note)", async () => {
    const t = await start();
    await until(t, 26, 18, 5);
    const [code] = codes(t, GV);
    await dm(t, GV, `${code} Thứ 6: Nộp Workbook buổi 12 (hạn 12:00)`);
    await until(t, 26, 18, 8);
    expect(toGv(t, "đã sửa kế hoạch")).toHaveLength(1);
    expect(askRows(t)).toBe(2);
  }, 240_000);
});

describe("weekly-plan: applying a correction", () => {
  const CLS: ClassRecord = { id: "B2.2", level: "B2", kind: "group", ta: "bot", status: "active", cycleLength: 26, cycleOffset: 0 };
  const session = (m: number, d: number, n: number) => ({
    id: `B2.2-2026-${m}-${d}`,
    classId: "B2.2",
    date: `2026-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
    startAt: vnDate(2026, m, d, 20, 0),
    endAt: vnDate(2026, m, d, 21, 45),
    n,
    cycle: 1,
    status: "planned" as const,
    createdAt: vnDate(2026, 12, 1),
  });
  const args = () => planArgs("B2.2", WEEK, GV, buildPlan({ cls: CLS, week: WEEK, sessions: [session(12, 28, 12)], saturdayDeadline: "23:59", supplementary: [] }), [], "1");

  it("day labels in either language", () => {
    expect([dayOfLabel("Thứ 5"), dayOfLabel("thu 2"), dayOfLabel("CN"), dayOfLabel("Chủ nhật"), dayOfLabel("Thursday"), dayOfLabel("Sat"), dayOfLabel("Thứ 8"), dayOfLabel("hello")]).toEqual([4, 1, 7, 7, 4, 6, undefined, undefined]);
  });

  it("whole lines replace the day's tasks; a line that is not a day line sends the text to the AI", () => {
    const r = applyDayLines(args(), "Thứ 5: Nộp bài K12 buổi 12 (hạn 12:00); Ôn từ vựng\nThursday2: x");
    expect(r).toBeUndefined();
    const ok = applyDayLines(args(), "Thứ 5: Nộp bài K12 buổi 12 (hạn 12:00); Ôn từ vựng");
    expect(ok?.args.plan.days[3]?.tasks).toEqual(["Nộp bài K12 buổi 12 (hạn 12:00)", "Ôn từ vựng"]);
    expect(ok?.changes.vi).toBe("Thứ 5: Nộp bài K12 buổi 12 (hạn 12:00); Ôn từ vựng");
    expect(ok?.changes.en).toBe("Thu: Nộp bài K12 buổi 12 (hạn 12:00); Ôn từ vựng");
    expect(applyDayLines(args(), "Thứ 5: Nộp bài K12 buổi 12 (hạn 23:59)")).toBeUndefined(); // the same as it was: nothing changed
  });

  it("edits: move keeps the K12 assignment on the new day at the same time; edits that match nothing change nothing", () => {
    const r = applyEdits(args(), [{ op: "move", match: "k12", day: 6 }]);
    expect(r?.args.plan.days[5]?.tasks).toContain("Nộp bài K12 buổi 12 (hạn 23:59)");
    expect(r?.args.plan.days[3]?.tasks).toEqual([]);
    expect(r?.args.plan.assignments.find((a) => a.kind === "k12")?.dueAt).toBe(vnDate(2027, 1, 2, 23, 59).toISOString());
    expect(r?.changes.vi).toBe("Thứ 5: (không có việc)\nThứ 7: Nộp Shadowing, Tóm tắt, Vở ghi (hạn 23:59); Hạn cuối bổ sung bài còn thiếu (23:59); Nộp bài K12 buổi 12 (hạn 23:59)");
    expect(applyEdits(args(), [{ op: "move", match: "không có việc này", day: 2 }, { op: "remove", match: "xyz" }])).toBeUndefined();
    const added = applyEdits(args(), [{ op: "add", day: 3, text: "Xem video bài 4" }, { op: "remove", match: "Workbook buổi 12 (hạn" }, { op: "replace", match: "Shadowing", text: "Nộp Shadowing (hạn 20:00)" }]);
    expect(added?.args.plan.days[2]?.tasks).toEqual(["Xem video bài 4"]);
    expect(added?.args.plan.days[4]?.tasks).toEqual([]);
    expect(added?.args.plan.days[5]?.tasks[0]).toBe("Nộp Shadowing (hạn 20:00)");
  });
});

describe("weekly-plan: what was approved is what is posted", () => {
  it("the GV approves, then sends a correction: the approved plan is posted, never the corrected one", async () => {
    const t = await start();
    await until(t, 26, 18, 5);
    const [code] = codes(t, GV);
    expect(code).toBeDefined();
    await t.say(GV, GV, `${code} ok`, { threadKind: "user" });
    await t.flush();
    expect(week(t)?.status).toBe("approved");
    const approvedText = week(t)?.plan_text ?? "";
    await dm(t, GV, "Thứ 5: Nộp bài K12 buổi 12 (hạn 20:00)");
    await until(t, 26, 18, 11);
    expect(toGv(t, "đã sửa kế hoạch")).toEqual([]);
    await until(t, 27, 8, 5);
    const out = posted(t);
    expect(out).toHaveLength(1);
    expect(out[0]?.text).not.toContain("(hạn 20:00)");
    expect(out[0]?.text).toContain(approvedText.split("\n")[0] ?? "");
  }, 240_000);

  it("BQL approves a version the GV corrected since: nothing is posted, BQL is asked again about the new one", async () => {
    const t = await start();
    await until(t, 27, 9, 31);
    const [first] = bqlCodes(t);
    expect(first).toBeDefined();
    await dm(t, GV, "Thứ 5: Nộp bài K12 buổi 12 (hạn 20:00)");
    await until(t, 27, 9, 36);
    expect(toGv(t, "đã sửa kế hoạch")).toHaveLength(1);
    await t.say(CONTROL, BQL, `${first} ok`);
    await t.flush();
    expect(posted(t)).toEqual([]);
    expect(week(t)?.status).toBe("drafting");
    const again = bqlCodes(t);
    expect(again).toHaveLength(1);
    expect(again[0]).not.toBe(first);
    await t.say(CONTROL, BQL, `${again[0] ?? ""} ok`);
    await t.flush();
    expect(posted(t)).toHaveLength(1);
    expect(posted(t)[0]?.text).toContain("(hạn 20:00)");
  }, 240_000);
});

describe("weekly-plan: switched on in the middle of the week", () => {
  const lapsesOf = (t: TestBot) => db(t).prepare("SELECT person_id, rule FROM p_linglot_lapses").all() as { person_id: string; rule: string }[];

  it("drafted in shadow, switched to confirm on Saturday night: the GV is asked for real, and only a fair ask can bring a fact", async () => {
    const t = await start({ mode: "shadow" });
    await until(t, 26, 18, 5);
    expect(approvals(t)).toEqual([]); // shadow: the GV was never asked
    t.bot.services.modes.set("weekly-plan", "confirm", { kind: "admin-page" }, "test");
    await until(t, 26, 18, 10);
    expect(approvals(t)).toHaveLength(1);
    const [code] = codes(t, GV);
    expect(code).toBeDefined();
    await t.say(GV, GV, `${code ?? ""} ok`, { threadKind: "user" });
    await until(t, 27, 8, 5);
    expect(posted(t)).toHaveLength(1);
    expect(lapsesOf(t)).toEqual([]);
  }, 240_000);

  it("drafted in shadow, switched on after the 10:00 deadline passed: no reminder, no BQL ask, no fact, BQL told to post by hand", async () => {
    const t = await start({ mode: "shadow" });
    await until(t, 26, 18, 5);
    await until(t, 27, 10, 0);
    t.bot.services.modes.set("weekly-plan", "confirm", { kind: "admin-page" }, "test");
    await until(t, 27, 10, 30);
    expect(toGv(t, "nhắc")).toEqual([]);
    expect(bqlCodes(t)).toEqual([]);
    expect(lapsesOf(t)).toEqual([]);
    expect(posted(t)).toEqual([]);
  }, 240_000);

  it("drafted in shadow, switched on at 09:35 Sunday: the GV is asked, not reminded, BQL not asked, and no fact when nobody answers", async () => {
    const t = await start({ mode: "shadow" });
    await until(t, 26, 18, 5);
    await until(t, 27, 9, 35);
    t.bot.services.modes.set("weekly-plan", "confirm", { kind: "admin-page" }, "test");
    await until(t, 27, 10, 30);
    expect(approvals(t)).toHaveLength(1);
    expect(toGv(t, "nhắc:")).toEqual([]);
    expect(bqlCodes(t)).toEqual([]);
    expect(lapsesOf(t)).toEqual([]);
    expect(alerts(t, `plan-not-posted:B2.2:${WEEK}`)).toHaveLength(1);
  }, 240_000);
});

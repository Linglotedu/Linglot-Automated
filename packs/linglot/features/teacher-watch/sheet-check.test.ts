import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, SessionCalendar, StudentStore } from "../../src/index.js";
import { FakeSheets } from "../../test/fixtures/fake-sheets.js";
import { sandboxSheet } from "../../test/fixtures/sandbox-sheet.js";

const FEATURE = "teacher-watch";
const GV = "gv-thay-son";
const SHEET = "sheet-b2-2";
/** B2.2 on Monday and Wednesday, 18:00 to 19:30. */
const SESSION = "B2.2-2026-12-21-1800";
const NAMES = ["Phạm Minh Hiền", "Na Uy", "Trần Bảo Châu", "Lê Gia Huy"];
const DANH_SACH = "DANH SÁCH B2.2";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type Column = "filled" | "empty" | "missing";

/**
 * The made-up class sheet with attendance where the real sheets keep it (one date column per lesson in DANH SÁCH) and the
 * GV's report blocks in GV CHÍNH: the lesson of 14/12 is complete; the lesson of 21/12 as asked.
 */
function classSheet(o: { block: boolean; column: Column }): Record<string, string[][]> {
  const base = sandboxSheet("B2.2");
  const head = ["STT", "Họ tên", "Ngày vào lớp", "14/12", ...(o.column === "missing" ? [] : ["21/12"])];
  base[DANH_SACH] = [head, ...NAMES.map((n, i) => [String(i + 1), n, "07/09/2026", "ok", ...(o.column === "missing" ? [] : [o.column === "filled" ? (i === 1 ? "no" : "ok") : ""])])];
  base["GV CHÍNH"] = [
    ["BÁO CÁO BUỔI 6 – 14/12/2026"],
    ["Sĩ số", "4/4"],
    ...(o.block ? [[], ["BÁO CÁO BUỔI 7 – 21/12/2026"], ["Sĩ số", "2/4"]] : []),
  ];
  return base;
}

const classes = (t: TestBot) => new ClassStore({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
const calendar = (t: TestBot) => new SessionCalendar({ db: t.bot.services.db, clock: t.clock, classes: classes(t), emit: () => {} });

type Setup = { mode?: Mode; block?: boolean; column?: Column; report?: boolean; sheetId?: string | null; roster?: boolean; names?: string[]; absentees?: string[]; present?: number };

async function start(o: Setup = {}): Promise<{ t: TestBot; fake: FakeSheets }> {
  const fake = new FakeSheets({ [SHEET]: classSheet({ block: o.block ?? true, column: o.column ?? "filled" }) });
  // After the lesson: its Zoom-link steps have closed, so only the sheet check speaks to the GV.
  tb = await createTestBot({ pack: createLinglotPack({ sheets: fake }), start: vnDate(2026, 12, 21, 20, 0), enabled: [FEATURE, "classes-timetable"], modes: { [FEATURE]: o.mode ?? "auto" }, heartbeatMs: 3_600_000 });
  const t = tb;
  const c = classes(t);
  c.upsert("B2.2", { gvId: GV, startDate: "2026-12-01", ...(o.sheetId === null ? {} : { sheetId: o.sheetId ?? SHEET }) }, "test");
  c.setSlots("B2.2", [{ weekday: 1, start: "18:00", durationMin: 90 }, { weekday: 3, start: "18:00", durationMin: 90 }], "2026-11-02", "test");
  calendar(t).generate("B2.2", "2026-12-21", 14);
  if (o.roster !== false) new StudentStore(t.bot.services.db, t.clock).addMany("B2.2", (o.names ?? NAMES).map((name, i) => ({ name, row: i + 2 })));
  if (o.report !== false) {
    calendar(t).recordReport(SESSION, {
      receivedAt: vnDate(2026, 12, 21, 19, 45),
      fields: {
        headcount: { present: o.present ?? 2, total: 4 },
        content: "Unit 5 – Reading",
        homework: "Workbook trang 40–41",
        recordingUrl: "https://us02web.zoom.us/rec/share/AbC123xyz",
        passcode: "Xy7#k2",
        nextLesson: "Unit 5 – Listening",
        workbook: true,
        attachments: 0,
      },
      ratings: [{ name: "Phạm Minh Hiền", stars: 5, comment: "Phát biểu tích cực" }],
      absentees: o.absentees ?? ["Na Uy", "Gia Huy"],
      unparsed: [],
      recordingUrl: "https://us02web.zoom.us/rec/share/AbC123xyz",
    });
  }
  t.bot.services.settings.setOverride("classes-timetable", "writePeopleTabs", true, "test", "test");
  return { t, fake };
}

/** Moves the clock to a Vietnam time, sending what falls due. */
async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  const target = vnDate(2026, 12, d, h, m).getTime();
  await t.run(target - t.clock.now().getTime());
  await t.flush();
}

const sentTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const offers = (t: TestBot): string[] => sentTo(t, GV).filter((x) => x.includes("Bảng tính lớp B2.2"));
const drafts = (t: TestBot): string[] =>
  (t.bot.services.db.prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND thread_id = ?").all(GV) as { message_json: string }[]).map(
    (r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "",
  );
const asks = (t: TestBot): number => (t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM asks").get() as { n: number }).n;
/** The GV answers in the direct message thread. */
const answer = (t: TestBot, text: string) => t.say(GV, GV, text, { threadKind: "user" });

/** Every cell that differs between two copies of a spreadsheet, as "tab!A1: before → after". */
function diff(before: Record<string, string[][]>, after: Record<string, string[][]>): string[] {
  const out: string[] = [];
  for (const tab of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[tab] ?? [];
    const b = after[tab] ?? [];
    for (let r = 0; r < Math.max(a.length, b.length); r++) {
      const ra = a[r] ?? [];
      const rb = b[r] ?? [];
      for (let c = 0; c < Math.max(ra.length, rb.length); c++) {
        const va = ra[c] ?? "";
        const vb = rb[c] ?? "";
        if (va !== vb) out.push(`${tab}!${String.fromCharCode(65 + c)}${r + 1}: ${va} → ${vb}`);
      }
    }
  }
  return out;
}

describe("teacher-watch: the next-morning sheet check (GV-7, Watch, not Do)", () => {
  it("block and attendance column present: no message, nothing written", async () => {
    const { t, fake } = await start();
    await until(t, 22, 8, 5);
    expect(sentTo(t, GV)).toEqual([]);
    expect(asks(t)).toBe(0);
    expect(fake.writes).toEqual([]);
  }, 60_000);

  it("nothing before the check time; a lesson without a report or a class without a sheet gets no offer", async () => {
    const { t, fake } = await start({ column: "empty", report: false });
    await until(t, 22, 7, 59);
    await until(t, 22, 8, 5);
    // (The lesson without a report gets the report reminder of the evening; the sheet check stays silent.)
    expect(offers(t)).toEqual([]);
    expect(asks(t)).toBe(0);
    expect(fake.calls).toEqual([]);
  }, 60_000);

  it("no spreadsheet link: no message to the GV, one line for the morning digest", async () => {
    const { t, fake } = await start({ column: "empty", sheetId: null });
    await until(t, 22, 8, 5);
    expect(sentTo(t, GV)).toEqual([]);
    expect(fake.calls).toEqual([]);
    const lines = t.bot.services.db.prepare("SELECT level, key, title_vi, title_en FROM alerts WHERE key LIKE 'sheet-check:%'").all() as { level: string; key: string; title_vi: string; title_en: string }[];
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: "info", key: "sheet-check:B2.2:2026-12-21" });
    expect(lines[0]?.title_vi).toContain("B2.2");
  }, 60_000);

  it("sheet unreachable (no key): no message to the GV, one line for the morning digest", async () => {
    const { t, fake } = await start({ column: "empty" });
    fake.failing = new Error("Google chưa có khóa / no key");
    await until(t, 22, 8, 5);
    expect(sentTo(t, GV)).toEqual([]);
    const n = (t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE key = 'sheet-check:B2.2:2026-12-21' AND level = 'info'").get() as { n: number }).n;
    expect(n).toBe(1);
  }, 60_000);

  for (const mode of ["auto", "confirm"] as const) {
    it(`(${mode}) attendance column empty: one offer; "ok" fills only that column; a second "ok" or a rerun adds nothing`, async () => {
      const { t, fake } = await start({ mode, column: "empty" });
      await until(t, 22, 8, 5);
      expect(offers(t)).toHaveLength(1);
      const offer = offers(t)[0] ?? "";
      expect(offer).toContain("21/12");
      expect(offer).toContain("điểm danh");
      expect(offer).toMatch(/Na Uy: no/u);
      expect(offer).toMatch(/Lê Gia Huy: no/u);
      expect(offer).toMatch(/Phạm Minh Hiền: ok/u);
      expect(fake.writes).toEqual([]);

      const before = fake.snapshot(SHEET);
      await answer(t, "ok");
      await t.flush();
      expect(diff(before, fake.snapshot(SHEET))).toEqual([`${DANH_SACH}!E2:  → ok`, `${DANH_SACH}!E3:  → no`, `${DANH_SACH}!E4:  → ok`, `${DANH_SACH}!E5:  → no`]);
      const reply = sentTo(t, GV).filter((x) => x.includes("Em đã ghi"));
      expect(reply).toHaveLength(1);

      const writes = fake.writes.length;
      const sent = t.channel.sent.length;
      await answer(t, "ok");
      await t.flush();
      // The bot is restarted and the check runs again at a new time: the column is filled now, so nothing more.
      t.bot.services.settings.setOverride(FEATURE, "sheetCheckAt", "09:00", "test", "test");
      await t.restart();
      t.bot.services.scheduler.regenerate(FEATURE);
      await until(t, 22, 9, 5);
      expect(fake.writes.length).toBe(writes);
      expect(offers(t)).toHaveLength(1);
      expect(sentTo(t, GV).filter((x) => x.includes("Em đã ghi"))).toHaveLength(1);
      expect(t.channel.sent.length - sent).toBeLessThanOrEqual(1);
    }, 60_000);
  }

  it("an absentee it cannot match (a nickname): no attendance written, the GV is asked to fill it by hand", async () => {
    const { t, fake } = await start({ column: "empty", absentees: ["Na Uy", "Bin"] });
    await until(t, 22, 8, 5);
    expect(offers(t)).toHaveLength(1);
    expect(offers(t)[0]).toContain("không điền cột điểm danh");
    expect(offers(t)[0]).toContain("Bin");
    expect(offers(t)[0]).not.toMatch(/: ok/u);
    expect(asks(t)).toBe(0);
    await answer(t, "ok");
    await t.flush();
    expect(fake.writes).toEqual([]);
  }, 60_000);

  it("a headcount that disagrees with the class list, or two students with the same name: no attendance written", async () => {
    const { t, fake } = await start({ column: "empty", absentees: ["Na Uy"], present: 2 });
    await until(t, 22, 8, 5);
    expect(offers(t)[0]).toContain("Sĩ số trong báo cáo (2/4) không khớp danh sách lớp (3/4)");
    expect(asks(t)).toBe(0);
    await t.close();
    tb = undefined;
    const twins = await start({ column: "empty", names: ["Phạm Minh Hiền", "Na Uy", "Na Uy", "Lê Gia Huy"], absentees: ["Lê Gia Huy"], present: 3 });
    await until(twins.t, 22, 8, 5);
    expect(offers(twins.t)[0]).toContain("trùng tên");
    expect(asks(twins.t)).toBe(0);
    expect(fake.writes).toEqual([]);
    expect(twins.fake.writes).toEqual([]);
  }, 120_000);

  it("writes each value on the student's own row", async () => {
    const { t, fake } = await start({ column: "empty", absentees: ["Lê Gia Huy"], present: 3 });
    await until(t, 22, 8, 5);
    const before = fake.snapshot(SHEET);
    await answer(t, "ok");
    await t.flush();
    expect(diff(before, fake.snapshot(SHEET))).toEqual([`${DANH_SACH}!E2:  → ok`, `${DANH_SACH}!E3:  → ok`, `${DANH_SACH}!E4:  → ok`, `${DANH_SACH}!E5:  → no`]);
  }, 60_000);

  it("GV CHÍNH block missing: one offer; on \"ok\" the block is appended once from the report, and never twice", async () => {
    const { t, fake } = await start({ block: false, column: "filled" });
    await until(t, 22, 8, 5);
    expect(offers(t)).toHaveLength(1);
    expect(offers(t)[0]).toContain("BÁO CÁO BUỔI");
    const n = calendar(t).get(SESSION)?.n;
    const header = `BÁO CÁO BUỔI ${String(n)} – 21/12/2026`;
    expect(offers(t)[0]).toContain(header);
    const before = fake.snapshot(SHEET);
    await answer(t, "ok");
    await t.flush();
    const changed = diff(before, fake.snapshot(SHEET));
    expect(changed.every((c) => c.startsWith("GV CHÍNH!"))).toBe(true);
    const tab = fake.sheets[SHEET]?.["GV CHÍNH"] ?? [];
    expect(tab.filter((r) => r[0] === header)).toHaveLength(1);
    const at = tab.findIndex((r) => r[0] === header);
    expect(tab.slice(at + 1, at + 8)).toEqual([
      ["Sĩ số", "2/4"],
      ["Vắng", "Na Uy, Gia Huy"],
      ["Nội dung", "Unit 5 – Reading"],
      ["Bài tập", "Workbook trang 40–41"],
      ["Link record", "https://us02web.zoom.us/rec/share/AbC123xyz Passcode: Xy7#k2"],
      ["Buổi sau", "Unit 5 – Listening"],
      ["Phạm Minh Hiền", "⭐⭐⭐⭐⭐ Phát biểu tích cực"],
    ]);
    const appends = fake.writes.filter((w) => w.op === "append").length;
    await answer(t, "ok");
    await t.flush();
    expect(fake.writes.filter((w) => w.op === "append").length).toBe(appends);
  }, 60_000);

  it("no date column: the offer says the column is missing and nothing is written, even after \"ok\"", async () => {
    const { t, fake } = await start({ column: "missing" });
    await until(t, 22, 8, 5);
    expect(offers(t)).toHaveLength(1);
    expect(offers(t)[0]).toContain("chưa có cột 21/12");
    expect(asks(t)).toBe(0);
    await answer(t, "ok");
    await t.flush();
    expect(fake.writes).toEqual([]);
    expect(fake.sheets[SHEET]?.[DANH_SACH]?.[0]).toEqual(["STT", "Họ tên", "Ngày vào lớp", "14/12"]);
  }, 60_000);

  it("no date column and no block: the offer covers the block and names the missing column; \"ok\" writes only the block", async () => {
    const { t, fake } = await start({ block: false, column: "missing" });
    await until(t, 22, 8, 5);
    expect(offers(t)).toHaveLength(1);
    expect(offers(t)[0]).toContain("chưa có cột 21/12");
    await answer(t, "ok");
    await t.flush();
    expect(fake.writes.length).toBeGreaterThan(0);
    expect(fake.writes.every((w) => w.tab === "GV CHÍNH")).toBe(true);
  }, 60_000);

  it("shadow: the offer is only a draft, nobody is asked and the sheet is unchanged", async () => {
    const { t, fake } = await start({ mode: "shadow", block: false, column: "empty" });
    const before = fake.snapshot(SHEET);
    await until(t, 22, 8, 5);
    expect(sentTo(t, GV)).toEqual([]);
    expect(asks(t)).toBe(0);
    const d = drafts(t).filter((x) => x.includes("Bảng tính lớp B2.2"));
    expect(d).toHaveLength(1);
    expect(d[0]).toContain("Na Uy: no");
    await answer(t, "ok");
    await t.flush();
    expect(fake.writes).toEqual([]);
    expect(diff(before, fake.snapshot(SHEET))).toEqual([]);
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM p_linglot_sheet_writes").get()).toEqual({ n: 0 });
  }, 60_000);

  it("the mornings after two lessons: each lesson is checked once, the day after it", async () => {
    const { t } = await start({ column: "empty" });
    await until(t, 24, 9, 0);
    // Only the lesson of 21/12 has a report; the later lessons have none, so nothing is offered for them.
    expect(offers(t)).toHaveLength(1);
    expect(asks(t)).toBe(1);
  }, 120_000);
});

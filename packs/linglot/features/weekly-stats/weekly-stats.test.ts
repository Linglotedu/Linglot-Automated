import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type AiInput, type Mode } from "@linglot/core";
import { calls, createTestBot, hears, resultsOf, silent, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, FeatureReads, ImportStore, ScoreStore, StudentStore, SubmissionStore, WeekStore, type LinglotEmit, type LinglotEvents } from "../../src/index.js";
import { FakeSheets } from "../../test/fixtures/fake-sheets.js";
import { parseCorrection, parseEdit } from "./edits.js";
import type { Ctx } from "./engine.js";
import { weeklyStatsMigrations } from "./migrations.js";
import { looksLikeStats } from "./observers.js";

/**
 * The weekly stats (BS-1 §6, §9, §10, §14): Monday 09:00 the table is shown in both groups, 11:00 the post with its comment
 * and the private notes; unmarked work asked for at 09:00 and every hour from 11:00 until a table is seen in the main group;
 * nothing critical about a child in the main group; a “không” holds the table back, and the operations group is told.
 */

const FEATURE = "weekly-stats";
const CLASS = "B2.2";
const WEEK = "2026-W52";
const GV = "gv-co-lan";
const BQL = "bql-co-ha";
const CONTROL = "control";
const TEACHERS = "g-gv-b2-2";
const MG = "g-mg-b2-2";
const PG_HA = "g-pg-b2-2-ha";
const PG_AN = "g-pg-b2-2-an";
const SHEET = "sheet-b2-2";
const OWN = "THỬ NGHIỆM TRỢ GIẢNG";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type World = { t: TestBot; fake: FakeSheets; an: string; ha: string; minh: string; wb: string; posted: LinglotEvents["stats.posted"][] };

/**
 * B2.2 on Monday 28/12 at 08:55, with its three groups, the private groups of An and Hà, and its file. Last week's plan set a
 * Workbook, TAK12 and the notebook. An did everything well; Hà lacks the notebook; Minh handed in his Workbook, marked or not.
 */
async function start(o: { mode?: Mode; submissions?: Mode; grading?: Mode; at?: Date; marked?: boolean; k12?: boolean; teachers?: boolean; /** The tables of the weekly check of the main groups, which itself is off. */ check?: boolean } = {}): Promise<World> {
  const fake = new FakeSheets({ [SHEET]: { "THỐNG KÊ BÀI TẬP": [["Họ Tên", "Tuần 15 (14/12 - 20/12)"], ["", "Workbook", "K12"], ["Lê An", "9", "Tốt"]] } });
  tb = await createTestBot({
    pack: createLinglotPack({ sheets: fake }), start: o.at ?? vnDate(2026, 12, 28, 8, 55), enabled: [FEATURE, "classes-timetable", "teacher-watch", "submissions", ...(o.grading ? ["grading"] : []), ...(o.check ? ["post-check"] : [])],
    modes: { [FEATURE]: o.mode ?? "auto", "teacher-watch": "auto", submissions: o.submissions ?? "auto", ...(o.grading ? { grading: o.grading } : {}), ...(o.check ? { "post-check": "off" as const } : {}) }, heartbeatMs: 3_600_000,
  });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  const s = { db, clock: t.clock, emit: () => {} };
  new ClassStore({ ...s, directory: d }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07", sheetId: SHEET }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  d.grantRole(BQL, "bql");
  // The class has been with him since the course began.
  const [an, ha, minh] = new StudentStore(db, { now: () => vnDate(2026, 9, 7, 8, 0) }).addMany(CLASS, [{ name: "Lê An", row: 1 }, { name: "Trần Thu Hà", row: 2 }, { name: "Đỗ Đức Minh", row: 3 }]).map((x) => x.id) as [string, string, string];
  const group = (id: string, kind: "main" | "teachers" | "private", subjectId?: string): void => {
    d.upsertGroup({ zaloId: id, name: id, memberCount: 4 });
    d.classifyGroup(id, { kind, classId: CLASS, ...(subjectId ? { subjectId } : {}), confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
  };
  group(MG, "main");
  if (o.teachers !== false) group(TEACHERS, "teachers");
  group(PG_AN, "private", an);
  group(PG_HA, "private", ha);
  t.familiesOn();
  const w = new WeekStore(s);
  w.upsert(CLASS, WEEK, { startDate: "2026-12-21", status: "posted" }, "test");
  const set = (kind: "workbook" | "k12" | "notebook", day: number): string => w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind, title: kind, dueAt: vnDate(2026, 12, day, 23, 59) });
  const [wb, k12, book] = [set("workbook", 24), set("k12", 25), set("notebook", 26)];
  const scores = new ScoreStore(s);
  const mark = (studentId: string, value: number): void => scores.record({ classId: CLASS, isoWeek: WEEK, studentId, kind: "workbook", assignmentId: wb, value, source: "bot", returnedAt: vnDate(2026, 12, 24, 21, 0) });
  const tak = (studentId: string, correct: number): void => scores.record({ classId: CLASS, isoWeek: WEEK, studentId, kind: "k12", assignmentId: k12, correct, assigned: 20, source: "import" });
  const hand = (studentId: string, assignmentId: string): void =>
    void new SubmissionStore(s).record({ studentId, classId: CLASS, isoWeek: WEEK, assignmentId, mediaIds: ["m"], receivedAt: vnDate(2026, 12, 24, 20, 0), sourceMsgId: `${studentId}-${assignmentId}`, classifiedBy: "rule", confidence: 0.9 });
  mark(an, 9.5);
  mark(ha, 8);
  if (o.marked !== false) mark(minh, 6);
  hand(minh, wb);
  hand(an, book);
  hand(minh, book);
  if (o.k12 !== false) {
    tak(an, 19);
    tak(ha, 18);
    tak(minh, 4);
    new ImportStore(s).record({ classId: CLASS, isoWeek: WEEK, source: "k12", by: BQL, rows: 3, unplaced: [], late: 0, complete: true, at: vnDate(2026, 12, 27, 20, 15) });
  }
  const posted: World["posted"] = [];
  (t.bot.services.events as unknown as { on(n: "stats.posted", f: (e: LinglotEvents["stats.posted"]) => void): void }).on("stats.posted", (e) => void posted.push(e));
  return { t, fake, an, ha, minh, wb, posted };
}

/** Drawing a picture takes real time, which the fake clock does not wait for: runs on until nothing new is written. */
async function quiet(t: TestBot): Promise<void> {
  const count = (): number => (t.bot.services.db.prepare("SELECT (SELECT COUNT(*) FROM outbox) + (SELECT COUNT(*) FROM asks) AS n").get() as { n: number }).n;
  let last = -1;
  for (let same = 0, i = 0; i < 400 && same < 8; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    await t.run(0);
    const n = count();
    same = n === last ? same + 1 : 0;
    last = n;
  }
  await t.flush();
}
async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
  await quiet(t);
}
const sent = (t: TestBot, thread: string) => t.channel.sent.filter((m) => m.threadId === thread);
const texts = (t: TestBot, thread: string): string[] => sent(t, thread).map((m) => m.text ?? "");
const round = (t: TestBot) => t.bot.services.db.prepare("SELECT round, status, approved_by FROM f_weekly_stats_rounds WHERE class_id = ? AND iso_week = ?").get(CLASS, WEEK);
/** The table as it stands, row by row. */
const table = (t: TestBot): string[][] => {
  const r = t.bot.services.db.prepare("SELECT args_json AS a FROM f_weekly_stats_rounds WHERE class_id = ?").get(CLASS) as { a: string };
  return (JSON.parse(r.a) as { table: { rows: { name: string; cells: { text: string }[] }[] } }).table.rows.map((x) => [x.name, ...x.cells.map((c) => c.text)]);
};
const openAsks = (t: TestBot): number => (t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM asks WHERE state = 'open'").get() as { n: number }).n;
/** The scores as a feature writes them, with the pack's event. */
const store = (t: TestBot): ScoreStore => {
  const bus = t.bot.services.events as unknown as { emit(n: string, e: unknown): Promise<void> };
  const emit: LinglotEmit = (n, e) => void bus.emit(n, e);
  return new ScoreStore({ db: t.bot.services.db, clock: t.clock, emit });
};

describe("weekly-stats: a complete table", () => {
  it("09:00 the picture and the words in both groups; 11:00 the post with nobody asked, then the private notes; the file", async () => {
    const { t, fake, posted } = await start();
    await until(t, 28, 9, 2);
    expect(table(t)).toEqual([["Lê An", "9,5", "Rất tốt", "Đã nộp"], ["Trần Thu Hà", "8", "Rất tốt", "Chưa nộp"], ["Đỗ Đức Minh", "6", "Không đạt", "Đã nộp"]]);
    for (const g of [TEACHERS, CONTROL]) {
      const [asked, word, ...more] = sent(t, g);
      expect(more).toEqual([]);
      expect(existsSync(asked?.images?.[0] ?? "")).toBe(true);
      expect(asked?.text).toContain("11:00 em đăng lên nhóm chính kèm lời này");
      expect([word?.text, word?.files?.map((f) => basename(f))]).toEqual([undefined, ["Thong-ke-bai-tap-B2.2-tuan-21-12-den-27-12.docx"]]);
    }
    expect(sent(t, MG)).toEqual([]);

    await until(t, 28, 10, 58);
    expect(sent(t, MG)).toEqual([]);
    await t.restart();
    await until(t, 28, 11, 2);
    const [post, ...more] = sent(t, MG);
    expect(more).toEqual([]);
    // The families get the picture alone.
    expect([post?.images?.length, post?.files]).toEqual([1, undefined]);
    expect(post?.text).toBe("Thống kê bài tập lớp B2.2, tuần 21/12 - 27/12.\nTuần này 2/3 bạn làm đủ bài.\nKhen các bạn làm tốt nhất tuần: Lê An (Workbook 9,5; TAK12 Rất tốt).\nTuần mới các em tiếp tục cố gắng nhé.");
    // Nothing critical about a child in the words for the class: neither of the two others is named, nothing is said to be missing.
    expect(post?.text).not.toMatch(/Hà|Minh|thiếu|chưa|nhắc/u);
    // stats.posted followed the outbox's word that the table went out (the listener above belongs to the bot before the restart).
    expect(posted).toEqual([]);
    expect(t.bot.services.db.prepare("SELECT sent_at IS NOT NULL AS sent FROM f_weekly_stats_rounds").get()).toEqual({ sent: 1 });
    expect(texts(t, PG_HA)).toEqual([expect.stringMatching(/^Hà ơi, tuần vừa rồi em làm TAK12 rất tốt, \S+ khen em\. Em còn thiếu vở ghi, tuần này em cố gắng nộp đủ giúp \S+ nhé\.$/u)]);
    expect(sent(t, PG_AN)).toEqual([]);
    // The week in Vinh's own tab, numbered on from the teachers'; their tab is only read.
    expect(fake.sheets[SHEET]?.[OWN]?.slice(0, 4)).toEqual([["Họ và tên", "Tuần 16 (21/12 - 27/12)"], ["", "Workbook", "K12", "Vở ghi"], ["Lê An", "9.5", "Rất tốt", "Đã nộp"], ["Trần Thu Hà", "8", "Rất tốt", "Chưa nộp"]]);
    const theirs = fake.sheets[SHEET]?.["THỐNG KÊ BÀI TẬP"] ?? [];
    expect(theirs).toEqual([["Họ Tên", "Tuần 15 (14/12 - 20/12)"], ["", "Workbook", "K12"], ["Lê An", "9", "Tốt"]]);

    await until(t, 28, 13, 0);
    expect([sent(t, MG).length, sent(t, PG_HA).length, texts(t, TEACHERS).filter((x) => x.includes("ơi,")).length]).toEqual([1, 1, 0]);
  }, 240_000);

  it("a class that is off on Monday hears nothing of it, neither teachers nor families; the next day its teachers are asked for what is left", async () => {
    const { t } = await start({ marked: false });
    const { db, directory } = t.bot.services;
    new ClassStore({ db, clock: t.clock, directory, emit: () => {} }).addBreak(CLASS, "2026-12-26", "2026-12-28", "nghỉ lễ", "test");
    await until(t, 29, 6, 58);
    for (const g of [TEACHERS, MG, PG_AN, PG_HA]) expect(texts(t, g)).toEqual([]);
    await until(t, 29, 7, 35);
    expect(texts(t, TEACHERS)).toEqual([expect.stringContaining("chưa chấm")]);
    for (const g of [MG, PG_AN, PG_HA]) expect(texts(t, g)).toEqual([]);
    // Left out on purpose: the morning report does not name it as missed.
    expect(new FeatureReads({ db }).skippedSince(vnDate(2026, 12, 28))).toEqual([]);
  }, 120_000);

  it("somebody says “không”: it is not posted, the operations group hears why, and a corrected one goes out", async () => {
    const { t, posted } = await start();
    // Somebody of the class's teacher group whom nobody has named as its teacher.
    t.bot.services.db.prepare("INSERT INTO p_linglot_group_members (group_id, person_id, name) VALUES (?, ?, ?)").run(TEACHERS, "co-moi", "Cô Mới");
    await until(t, 28, 9, 2);
    await t.say(TEACHERS, "co-moi", "không");
    await until(t, 28, 11, 2);
    expect(sent(t, MG)).toEqual([]);
    expect(texts(t, CONTROL).filter((x) => x.includes("B2.2: có người bảo chưa đăng bảng này"))).toHaveLength(1);
    await until(t, 28, 22, 1);
    expect(round(t)).toMatchObject({ status: "skipped" });
    expect([sent(t, MG).length, sent(t, PG_HA).length, posted.length]).toEqual([0, 0, 0]);
  }, 240_000);

  it("a week the file never got, and nothing waits for any more, goes in after the next start", async () => {
    const { t, fake } = await start({ at: vnDate(2026, 12, 28, 9, 20) });
    t.bot.services.db.prepare("INSERT INTO f_weekly_stats_steps (key, state, at) VALUES (?, 'done', ?)").run(`file-week:${CLASS}:2026-W53`, vnDate(2026, 12, 28, 9, 0).toISOString());
    await until(t, 28, 9, 23);
    expect(fake.sheets[SHEET]?.[OWN]?.slice(0, 3)).toEqual([["Họ và tên", "Tuần 16 (21/12 - 27/12)"], ["", "Workbook", "K12", "Vở ghi"], ["Lê An", "9.5", "Rất tốt", "Đã nộp"]]);
  }, 240_000);

  it("Google busy when the week is to be written, then the file not shared with him yet: it goes in by itself once it can, before the new week", async () => {
    const { t, fake, an } = await start();
    const { weeks, submissions } = (t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx).pack;
    fake.failing = new Error("Google is busy");
    await until(t, 28, 9, 4);
    fake.failing = undefined;
    fake.readOnly = true;
    await until(t, 28, 9, 14);
    fake.readOnly = false;
    const assignmentId = weeks.addAssignment({ classId: CLASS, isoWeek: "2026-W53", kind: "notebook", title: "Vở ghi", dueAt: vnDate(2026, 12, 28, 23, 59) });
    submissions.record({ studentId: an, classId: CLASS, isoWeek: "2026-W53", assignmentId, mediaIds: ["m"], receivedAt: vnDate(2026, 12, 28, 9, 14), sourceMsgId: "new", classifiedBy: "ai", confidence: 1 });
    await until(t, 28, 9, 17);
    expect(fake.sheets[SHEET]?.[OWN]?.flat() ?? []).not.toContain("Lê An");
    await until(t, 28, 9, 40);
    const rows = fake.sheets[SHEET]?.[OWN] ?? [];
    expect(rows.filter((r) => r[0] === "Họ và tên").map((r) => r[1])).toEqual(["Tuần 16 (21/12 - 27/12)", "Tuần 17 (28/12 - 3/1)"]);
    expect(rows.filter((r) => r[0] === "Lê An")).toEqual([["Lê An", "9.5", "Rất tốt", "Đã nộp"], ["Lê An", "", "", "Đã nộp"]]);
  }, 240_000);

  it("a hand-in that turns out to be none of the homework leaves the file too", async () => {
    const { t, fake, an } = await start();
    const row = (): string[] | undefined => fake.sheets[SHEET]?.[OWN]?.[2];
    await until(t, 28, 9, 4);
    expect(row()).toEqual(["Lê An", "9.5", "Rất tốt", "Đã nộp"]);
    const { submissions } = (t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx).pack;
    const notes = submissions.forWeek(CLASS, WEEK).find((s) => s.studentId === an);
    submissions.reclassify(notes?.id ?? "", { isoWeek: WEEK, classifiedBy: "person", confidence: 1 });
    await until(t, 28, 9, 8);
    expect(row()).toEqual(["Lê An", "9.5", "Rất tốt", ""]);
  }, 240_000);

  it("a main group where Zalo shows his table to nobody: its teachers get it to post, and what follows a table follows theirs", async () => {
    const { t, posted } = await start();
    t.channel.hides.add(MG);
    for (const m of [2, 4, 6]) await until(t, 28, 11, m);
    expect([sent(t, MG).length, sent(t, PG_HA).length, posted.length]).toEqual([0, 0, 0]);
    const asked = sent(t, TEACHERS).at(-1);
    expect([asked?.images?.length, asked?.files?.map((f) => basename(f))]).toEqual([1, ["Thong-ke-bai-tap-B2.2-tuan-21-12-den-27-12.docx"]]);
    expect(asked?.text).toMatch(/Zalo không hiện lên nhóm chính.*kèm lời này ạ:\n\nThống kê bài tập lớp B2\.2/su);
    expect(texts(t, CONTROL).filter((x) => /B2\.2: .* nhờ thầy cô đăng rồi$/su.test(x))).toHaveLength(1);
    // A correction makes a new version, and that one is tried again.
    await t.say(TEACHERS, GV, "sửa Workbook của Minh thành 7,5");
    for (const m of [40, 42]) await until(t, 28, 11, m);
    expect(texts(t, TEACHERS).filter((x) => x.includes("Zalo không hiện lên nhóm chính"))).toHaveLength(2);

    await t.say(MG, GV, "Thống kê tuần 21/12 - 27/12\n1. Lê An: Workbook 9,5 · TAK12 Rất tốt\n2. Trần Thu Hà: Workbook 8 · TAK12 Rất tốt");
    await until(t, 28, 11, 50);
    expect([posted.map((p) => p.by), sent(t, PG_HA).length]).toEqual([[GV], 1]);
    const before = texts(t, TEACHERS).length;
    await until(t, 28, 21, 0);
    expect(texts(t, TEACHERS)).toHaveLength(before);
  }, 240_000);

  it("the table as a Word file, of every class that has one", async () => {
    const { t } = await start();
    const out = await t.bot.services.commands.run({ action: "stats.file", args: {}, requester: { kind: "person", zaloId: BQL, threadId: CONTROL }, reason: "test" });
    expect(out.result?.images).toBeUndefined();
    const [file] = out.result?.files ?? [];
    expect(basename(file ?? "")).toBe("Thong-ke-bai-tap-cac-lop-tuan-21-12-den-27-12.docx");
    const Words = createRequire(import.meta.url)("word-extractor") as new () => { extract(b: Buffer): Promise<{ getBody(): string }> };
    const body = (await new Words().extract(readFileSync(file as string))).getBody();
    for (const said of [`Thống kê bài tập lớp ${CLASS}`, "Tuần 21/12 - 27/12", "Lê An", "9,5"]) expect(body).toContain(said);
  }, 120_000);

  it("what was not handed in is in red letters, what is incomplete in orange; the table is shown again to whoever asks", async () => {
    const { t, fake } = await start();
    const sheet = fake.sheets[SHEET] as Record<string, string[][]>;
    sheet["THỐNG KÊ BÀI TẬP"] = [["Họ Tên", "Tuần 16 (21/12 - 27/12)", ""], ["", "Workbook", "K12"], ["Lê An", "9", "Tốt, thiếu 1 bài"]];
    const ask = async (week: string) => {
      const out = await t.bot.services.commands.run({ action: "stats.file", args: { classId: CLASS, week }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" });
      expect(out.status).toBe("done");
      return out.result;
    };
    // The week in their own words, or their whole message; of one without homework there is nothing to show.
    for (const said of ["tuần rồi", "tuần 21-27/12", "cho cô xem bảng của tuần 21/12 - 27/12", "lập giúp cô bảng thống kê lớp B2. 2"]) expect((await ask(said))?.messageVi, said).toContain("tuần 21/12 - 27/12");
    expect(await ask("thống kê tuần này nhé")).toMatchObject({ data: { ok: false }, messageVi: expect.stringContaining("tuần 28/12 - 03/01") as string });
    const shown = await ask("tuần rồi");
    // The Word file goes with the picture.
    expect([shown?.images?.length, shown?.files?.map((f) => basename(f))]).toEqual([1, ["Thong-ke-bai-tap-B2.2-tuan-21-12-den-27-12.docx"]]);
    const [picture] = shown?.images ?? [];
    const img = await loadImage(picture as string);
    const g = createCanvas(img.width, img.height).getContext("2d");
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, img.width, img.height).data;
    const seen = new Set<string>();
    for (let i = 0; i < px.length; i += 4) seen.add(`${px[i]},${px[i + 1]},${px[i + 2]}`);
    expect(["208,22,22", "201,106,0"].map((c) => seen.has(c))).toEqual([true, true]);
  }, 120_000);

  it("“sửa …” in the teacher group makes a new version, and that one is posted", async () => {
    const { t, minh } = await start();
    await until(t, 28, 9, 2);
    await t.say(TEACHERS, GV, "sửa Workbook của Minh thành 7,5");
    await quiet(t);
    expect(openAsks(t)).toBe(1);
    const version = sent(t, TEACHERS).at(-1);
    expect(version?.images).toHaveLength(1);
    expect(version?.text).toContain("Workbook của Đỗ Đức Minh: 6 → 7,5");
    await t.say(TEACHERS, GV, "sửa: bỏ khen An");
    await quiet(t);
    expect(texts(t, CONTROL).at(-1)).toContain("không khen riêng Lê An");
    await until(t, 28, 11, 2);
    expect(sent(t, MG)).toHaveLength(1);
    expect(texts(t, MG)[0]).not.toContain("Lê An");
    expect(table(t)[2]).toEqual(["Đỗ Đức Minh", "7,5", "Không đạt", "Đã nộp"]);
    expect(store(t).forWeek(CLASS, WEEK).find((s) => s.studentId === minh && s.kind === "workbook")).toMatchObject({ value: 7.5, source: "gv" });
  }, 240_000);

  it("a correction after a yes is what goes out; one it cannot read is asked about; a stranger's changes nothing", async () => {
    const { t } = await start();
    await until(t, 28, 9, 2);
    await t.say(TEACHERS, GV, "duyệt");
    await quiet(t);
    await t.say(TEACHERS, "nguoi-la", "sửa Workbook của An thành 1");
    await t.say(TEACHERS, GV, "sửa: xem lại giúp cô");
    await quiet(t);
    expect(round(t)).toMatchObject({ round: 1, status: "approved" });
    expect(texts(t, TEACHERS).at(-1)).toContain("Em chưa hiểu cần sửa gì");
    await t.say(TEACHERS, GV, "sửa TAK12 của An thành Tốt");
    await until(t, 28, 11, 2);
    expect(sent(t, MG)).toHaveLength(1);
    expect(texts(t, MG)[0]).toContain("Lê An (Workbook 9,5; TAK12 Tốt)");
  }, 240_000);

  it("words typed in the file that are no mark or state never reach the main group: “–” there, as written for the teachers", async () => {
    const { t, fake, posted } = await start();
    const people = fake.sheets[SHEET]?.["THỐNG KÊ BÀI TẬP"] as string[][];
    people.push([], ["Họ Tên", "Tuần 16 (21/12 - 27/12)"], ["", "Workbook"], ["Đỗ Đức Minh", "lười, nợ phí"]);
    await until(t, 28, 9, 2);
    expect(table(t)[2]?.[1]).toBe("–");
    expect(texts(t, TEACHERS).some((x) => x.includes("“lười, nợ phí”"))).toBe(true);
    await t.say(TEACHERS, GV, "duyệt");
    await until(t, 28, 11, 30);
    expect(sent(t, MG)).toHaveLength(1);
    const families = t.channel.sent.filter((m) => [MG, PG_AN, PG_HA].includes(m.threadId)).map((m) => m.text ?? "");
    expect(families.some((x) => /lười|nợ phí/u.test(x))).toBe(false);
    expect(posted).toHaveLength(1);
  }, 240_000);

  it("a mark corrected in the file is shown again before it counts", async () => {
    const { t, fake } = await start();
    await until(t, 28, 9, 2);
    const people = fake.sheets[SHEET]?.["THỐNG KÊ BÀI TẬP"] as string[][];
    people.push([], ["Họ Tên", "Tuần 16 (21/12 - 27/12)"], ["", "Workbook"], ["Đỗ Đức Minh", "8"]);
    await until(t, 28, 9, 20);
    expect(table(t)[2]?.[1]).toBe("8");
    expect(texts(t, TEACHERS).filter((x) => x.includes("làm lại rồi ạ: Workbook của Đỗ Đức Minh: 6 → 8"))).toHaveLength(1);
    expect(openAsks(t)).toBe(1);
  }, 240_000);

  it("the best notebook, never one with a face or an address, goes with the post and can be left out", async () => {
    const { t, an, minh } = await start();
    const db = t.bot.services.db;
    for (const id of [an, minh]) {
      const sub = (db.prepare("SELECT s.id AS id FROM p_linglot_submissions s JOIN p_linglot_assignments a ON a.id = s.assignment_id WHERE s.student_id = ? AND a.kind = 'notebook'").get(id) as { id: string }).id;
      const ref = `vo-${id === an ? "an" : "minh"}`;
      t.channel.addMedia(ref, ref, "image/png");
      db.prepare("INSERT INTO f_submissions_media (msg_id, submission_id, attachments_json, at) VALUES (?, ?, ?, 'x')").run(ref, sub, JSON.stringify([{ kind: "photo", refId: ref, url: "https://photo.example.test/v.jpg" }]));
    }
    let n = 0;
    t.ai.reply((i) => (i.images?.length ?? 0) > 0, () => (n++ === 0 ? { readable: true, complete: 10, neat: 10, personal: true } : { readable: true, complete: 9, neat: 8, personal: false }));
    await until(t, 28, 9, 2);
    expect(n).toBe(2);
    expect(sent(t, TEACHERS).find((m) => m.images)?.images).toHaveLength(2);
    expect(texts(t, TEACHERS).join("\n")).toContain("Khen vở ghi tuần này của bạn Đỗ Đức Minh: ghi bài đầy đủ, chữ rõ ràng, sạch đẹp.");
    await t.say(TEACHERS, GV, "sửa: bỏ khen vở");
    await quiet(t);
    const before = [sent(t, TEACHERS).length, sent(t, CONTROL).length];
    await t.say(TEACHERS, GV, "duyệt", { msgId: "yes" });
    await until(t, 28, 11, 2);
    // The yes gets a 👍, and nobody a line about it.
    expect([[sent(t, TEACHERS).length, sent(t, CONTROL).length], t.channel.reactions.map((r) => [r.ref.msgId, r.emoji])]).toEqual([before, [["yes", "👍"]]]);
    expect(sent(t, MG)[0]?.images).toHaveLength(1);
    expect(texts(t, MG)[0]).not.toContain("vở");
  }, 240_000);

  it("(shadow) drafts only: nobody is asked, nobody is reminded", async () => {
    const { t } = await start({ mode: "shadow" });
    await until(t, 28, 11, 10);
    expect(t.channel.sent.filter((m) => [MG, TEACHERS, PG_HA, CONTROL].includes(m.threadId) && /thống kê|bảng/iu.test(m.text ?? ""))).toEqual([]);
    const drafts = new Map((t.bot.services.db.prepare("SELECT thread_id AS g, COUNT(*) AS n FROM outbox WHERE state = 'draft' AND feature = ? GROUP BY thread_id").all(FEATURE) as { g: string; n: number }[]).map((x) => [x.g, x.n]));
    expect([drafts.get(MG), drafts.get(PG_HA), openAsks(t)]).toEqual([1, 1, 0]);
  }, 240_000);
});

describe("weekly-stats: marks are missing", () => {
  const asks = (t: TestBot): string[] => texts(t, TEACHERS).filter((x) => x.includes("chưa có thống kê tuần vì còn bài Workbook của Đỗ Đức Minh chưa chấm"));

  it("a Workbook he has the photos of is his to mark: the teachers hear of it only when it is still unmarked at 10:00", async () => {
    const { t } = await start({ marked: false, grading: "auto" });
    // The class has its book and a key; the photo does not open, so he cannot mark it after all.
    const { pack } = t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx;
    pack.books.set(CLASS, "Prepare 5", GV);
    pack.keys.approve(pack.keys.draft({ bookId: "Prepare 5", page: 24, items: [{ exercise: "1", item: "1", answers: ["went"] }], by: GV }).id, GV);
    const his: LinglotEvents["work.unmarked"][] = [];
    (t.bot.services.events as unknown as { on(n: "work.unmarked", f: (e: LinglotEvents["work.unmarked"]) => void): void }).on("work.unmarked", (e) => void his.push(e));
    await until(t, 28, 9, 50);
    expect(his).toEqual([{ classId: CLASS, submissionIds: [expect.any(String)] }]);
    expect(texts(t, TEACHERS)).toEqual([]);
    await until(t, 28, 10, 6);
    expect(texts(t, TEACHERS)).toEqual([expect.stringContaining("còn bài Workbook của Đỗ Đức Minh chưa chấm")]);
    expect(his).toHaveLength(1);
  }, 60_000);

  it("what he is still marking at 10:00 is asked of nobody", async () => {
    const { t } = await start({ marked: false, grading: "auto" });
    const { pack } = t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx;
    pack.books.set(CLASS, "Prepare 5", GV);
    pack.busy.add("grading:tick"); // the pieces before this one take him that long
    await until(t, 28, 10, 20);
    expect(texts(t, TEACHERS)).toEqual([]);
    // Two tries met a busy model: he has it again in a moment.
    t.bot.services.db.prepare("UPDATE f_grading_queue SET attempts = 2").run();
    await until(t, 28, 10, 30);
    expect(texts(t, TEACHERS)).toEqual([]);
    pack.busy.delete("grading:tick");
    await until(t, 28, 10, 45);
    expect(texts(t, TEACHERS)).toEqual([expect.stringContaining("còn bài Workbook của Đỗ Đức Minh chưa chấm")]);
  }, 60_000);

  it("09:00 what is unmarked with the note about pay; from 11:00 every hour until a teacher's picture of the table", async () => {
    const { t, posted } = await start({ marked: false });
    await until(t, 28, 9, 2);
    expect(texts(t, TEACHERS)).toEqual([expect.stringMatching(/lớp B2\.2 còn bài Workbook của Đỗ Đức Minh chưa chấm.*trước 11:00.*sẽ bị trừ lương/u)]);
    await until(t, 28, 11, 2);
    expect(sent(t, MG)).toEqual([]);
    expect(asks(t)).toHaveLength(1);
    expect(texts(t, CONTROL).filter((x) => x.includes("B2.2: còn bài Workbook của Đỗ Đức Minh chưa chấm"))).toHaveLength(1);
    await until(t, 28, 13, 10);
    expect(asks(t)).toHaveLength(3);
    expect(t.bot.services.db.prepare("SELECT person_id, subject_key FROM p_linglot_lapses").all()).toEqual([{ person_id: GV, subject_key: `stats:${CLASS}:${WEEK}` }]);

    // A picture of something else does not stop it; the class's results do.
    let reads = 0;
    t.ai.reply((i) => (i.images?.length ?? 0) > 0, () => (reads++ === 0 ? { isResults: false, names: [] } : { isResults: true, names: ["An", "Trần Thu Hà"] }));
    const post = async (id: string): Promise<void> => {
      t.channel.addMedia(id, id, "image/png");
      await t.say(MG, GV, "", { msgId: id, attachments: [{ kind: "photo", refId: id, url: `https://photo.example.test/${id}.jpg` }] });
    };
    await post("trang-sach");
    await until(t, 28, 14, 10);
    expect(asks(t)).toHaveLength(4);
    await post("bang-ket-qua");
    await until(t, 28, 17, 0);
    expect(asks(t)).toHaveLength(4);
    expect(posted.map((e) => e.by)).toEqual([GV]);
    // Hà surely lacks the notebook; the table itself was the teacher's.
    expect(texts(t, PG_HA).filter((x) => x.includes("còn thiếu vở ghi"))).toHaveLength(1);
    expect(sent(t, MG)).toEqual([]);
  }, 240_000);

  it("what turns up unmarked late on Monday evening waits until the teachers are written to again in the morning", async () => {
    const { t } = await start({ marked: false, at: vnDate(2026, 12, 28, 23, 0) });
    await until(t, 29, 6, 55);
    expect(texts(t, TEACHERS)).toEqual([]);
    await until(t, 29, 7, 40);
    expect(texts(t, TEACHERS)).toEqual([expect.stringContaining("còn bài Workbook của Đỗ Đức Minh chưa chấm")]);
  }, 240_000);

  it("a table typed out, or “thống kê B2.2 đăng rồi”, stops it too; talk about the stats does not", async () => {
    const { t } = await start({ marked: false });
    await until(t, 28, 11, 2);
    await t.say(MG, GV, "Cô đang làm thống kê, các con chờ chút nhé");
    await until(t, 28, 12, 10);
    expect(asks(t)).toHaveLength(2);
    await t.say(MG, GV, "Thống kê tuần 21/12 - 27/12\n1. Lê An: Workbook 9,5 · TAK12 Rất tốt\n2. Trần Thu Hà: Workbook 8 · TAK12 Rất tốt");
    await until(t, 28, 14, 10);
    expect(asks(t)).toHaveLength(2);
    await tb?.close();

    const b = await start({ marked: false });
    await until(b.t, 28, 11, 2);
    b.t.ai.reply(hears(/thong ke b2\.2 dang roi/), calls("stats.seen", { classId: CLASS }));
    await b.t.say(CONTROL, BQL, "thống kê B2.2 đăng rồi");
    await until(b.t, 28, 13, 0);
    expect(asks(b.t)).toHaveLength(1);
  }, 240_000);

  it("the mark comes after 11:00, typed into the file: the hourly message stops, the table is shown and posted half an hour later", async () => {
    const { t, fake } = await start({ marked: false });
    await until(t, 28, 11, 2);
    const people = fake.sheets[SHEET]?.["THỐNG KÊ BÀI TẬP"] as string[][];
    people.push([], ["Họ Tên", "Tuần 16 (21/12 - 27/12)"], ["", "Workbook"], ["Đỗ Đức Minh", "7/5"]);
    await until(t, 28, 11, 15);
    expect(table(t)[2]).toEqual(["Đỗ Đức Minh", "7,5", "Không đạt", "Đã nộp"]);
    // It names the time it really goes out.
    expect(texts(t, TEACHERS).filter((x) => /11:(?:3|4)\d em đăng lên nhóm chính/u.test(x))).toHaveLength(1);
    expect(sent(t, MG)).toEqual([]);
    await until(t, 28, 13, 0);
    expect(sent(t, MG)).toHaveLength(1);
    expect(asks(t)).toHaveLength(1);
  }, 240_000);

  it("a change seen in the minute the table is due: the new version is the one that goes out, half an hour later, and a “không” still stops it", async () => {
    const { t, an } = await start();
    await until(t, 28, 10, 54);
    store(t).record({ classId: CLASS, isoWeek: WEEK, studentId: an, kind: "workbook", value: 6.5, source: "gv" });
    await until(t, 28, 11, 3);
    expect(round(t)).toMatchObject({ round: 2, status: "drafting" });
    expect(texts(t, TEACHERS).at(-1)).toMatch(/không thì 11:30 em đăng/u);
    expect(sent(t, MG)).toEqual([]);
    await until(t, 28, 11, 32);
    expect(sent(t, MG)).toHaveLength(1);
    expect(round(t)).toMatchObject({ round: 2, status: "posted" });
  }, 240_000);

  it("a table shown a few minutes before the time: they have ten minutes for it", async () => {
    const { t, minh } = await start({ marked: false });
    await until(t, 28, 10, 52);
    store(t).record({ classId: CLASS, isoWeek: WEEK, studentId: minh, kind: "workbook", value: 7.5, source: "gv" });
    await until(t, 28, 11, 2);
    expect(round(t)).toMatchObject({ round: 1, status: "drafting" });
    expect(sent(t, MG)).toEqual([]);
    await until(t, 28, 11, 8);
    expect(sent(t, MG)).toHaveLength(1);
  }, 240_000);

  it("K12's list nobody sent is no teacher's fault: the teachers hear of no marks, the operations group does, and the table waits", async () => {
    const { t, an, ha, minh } = await start({ k12: false });
    await until(t, 28, 10, 50);
    expect(texts(t, TEACHERS)).toEqual([expect.stringMatching(/gửi thống kê bài tập tuần 21\/12 - 27\/12 của lớp B2\.2 lên nhóm chính/u)]);
    await until(t, 28, 11, 2);
    expect(texts(t, TEACHERS).filter((x) => x.includes("chưa chấm"))).toEqual([]);
    expect(texts(t, CONTROL).filter((x) => x.includes("B2.2: em chưa nhận được TAK12 trên K12"))).toHaveLength(1);
    expect(round(t)).toBeUndefined();
    for (const id of [an, ha, minh]) store(t).record({ classId: CLASS, isoWeek: WEEK, studentId: id, kind: "k12", correct: 16, assigned: 20, source: "import" });
    new ImportStore({ db: t.bot.services.db, clock: t.clock }).record({ classId: CLASS, isoWeek: WEEK, source: "k12", by: BQL, rows: 3, unplaced: [], late: 0, complete: true });
    await until(t, 28, 11, 10);
    expect(round(t)).toEqual({ round: 1, status: "drafting", approved_by: null });
    expect(texts(t, CONTROL).filter((x) => x.includes("chưa đăng được"))).toHaveLength(1);
  }, 240_000);

  it("with no teacher group the main teacher is shown it alone, and the code they are given works there", async () => {
    const { t } = await start({ teachers: false });
    await until(t, 28, 9, 2);
    const how = texts(t, GV).find((x) => x.includes("không” nhé")) ?? "";
    expect(how).toMatch(/#A\d+/u);
    await t.say(GV, GV, `${/#A\d+/u.exec(how)?.[0] ?? ""} không`, { threadKind: "user" });
    await until(t, 28, 11, 2);
    expect(sent(t, MG)).toEqual([]);
  }, 240_000);
});

describe("weekly-stats: the table is asked for from Sunday 20:00 on (BS-12)", () => {
  const TA = "ta-co-mai";
  /** Sunday 27/12 at 19:50, with an assistant, no mark for the last Workbook. */
  const sunday = async (o: Parameters<typeof start>[0] = {}): Promise<World> => {
    const w = await start({ marked: false, at: vnDate(2026, 12, 27, 19, 50), ...o });
    const { db, directory } = w.t.bot.services;
    new ClassStore({ db, clock: w.t.clock, directory, emit: () => {} }).upsert(CLASS, { ta: TA }, "test");
    directory.grantRole(TA, "ta", { classId: CLASS });
    return w;
  };
  const asked = (t: TestBot): string[] => texts(t, TEACHERS).filter((x) => x.includes("nhóm chính") && !x.includes("trừ lương"));
  const marks = (t: TestBot): number => texts(t, TEACHERS).filter((x) => x.includes("trừ lương")).length;

  it("the assistant is asked at the close and again every two hours, not at night, until a table is in the main group", async () => {
    const { t, posted } = await sunday();
    await until(t, 27, 20, 5);
    expect(asked(t)).toEqual(["Cô (Thầy) ơi, thầy (cô) gửi thống kê bài tập tuần 21/12 - 27/12 của lớp B2.2 lên nhóm chính giúp em nhé, cho kịp tiến độ chung của trung tâm ạ."]);
    expect(sent(t, TEACHERS).map((m) => m.mentionIds)).toEqual([[TA]]);
    await until(t, 27, 22, 10);
    await until(t, 28, 6, 55);
    expect(asked(t).slice(1)).toEqual(["Cô (Thầy) ơi, em chưa thấy thống kê bài tập tuần 21/12 - 27/12 trên nhóm chính lớp B2.2 ạ. Thầy (cô) gửi giúp em nhé; đăng rồi thì nhắn em “đăng rồi” ạ."]);
    await until(t, 28, 7, 5);
    expect(asked(t)).toHaveLength(3);
    // From 09:00 on it is the missing marks he speaks of, at their own pace: never both.
    await until(t, 28, 13, 10);
    expect([asked(t).length, marks(t)]).toEqual([3, 4]);
    await t.say(MG, TA, "Thống kê tuần 21/12 - 27/12\nAn: 9,5\nHà: 8");
    await until(t, 28, 18, 0);
    expect([asked(t).length, marks(t), posted.map((e) => e.by)]).toEqual([3, 4, [TA]]);
  }, 240_000);

  it("nobody is asked for what may be there: a post still to be looked at, and a table the weekly check has recognised", async () => {
    const { t, posted } = await sunday({ check: true });
    const at = vnDate(2026, 12, 27, 19, 55);
    const post = t.bot.services.db.prepare("INSERT INTO f_post_check_waiting (msg_id, group_id, sender_id, at, state) VALUES ('p1', ?, ?, ?, 'waiting')");
    post.run(MG, TA, at.toISOString());
    await until(t, 27, 20, 20);
    expect(asked(t)).toEqual([]);
    t.bot.services.db.prepare("UPDATE f_post_check_waiting SET state = 'done'").run();
    await (t.bot.services.events as unknown as { emit(n: "results.seen", e: LinglotEvents["results.seen"]): Promise<void> }).emit("results.seen", { classId: CLASS, isoWeek: WEEK, by: TA, at });
    await until(t, 28, 12, 0);
    expect([asked(t), posted.map((e) => [e.by, e.isoWeek])]).toEqual([[], [[TA, WEEK]]]);
  }, 240_000);

  it("“gửi rồi nhé” after he asked is written down, and he asks no more", async () => {
    const { t } = await sunday();
    t.ai.reply(hears(/gui roi nhe/), (i: AiInput) => (resultsOf(i).length === 0 ? { tools: [{ action: "stats.seen", args: { classId: CLASS } }] } : silent));
    await until(t, 27, 20, 3);
    expect(asked(t)).toHaveLength(1);
    await t.say(TEACHERS, TA, "cô gửi rồi nhé");
    await until(t, 28, 12, 0);
    expect(asked(t)).toHaveLength(1);
  }, 240_000);

  it("a table posted on Sunday afternoon, or the word that it is posted, is that week's: nobody is asked", async () => {
    const { t, posted } = await sunday({ at: vnDate(2026, 12, 27, 17, 0) });
    await t.say(MG, TA, "Thống kê tuần 21/12 - 27/12\nAn: 9,5\nHà: 8");
    await until(t, 28, 12, 0);
    expect([sent(t, TEACHERS), posted.map((e) => [e.by, e.isoWeek])]).toEqual([[], [[TA, WEEK]]]);
    await tb?.close();
    const again = await sunday();
    await until(again.t, 27, 20, 5);
    await again.t.bot.services.commands.run({ action: "stats.seen", args: { classId: CLASS }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" });
    await until(again.t, 28, 12, 0);
    expect(sent(again.t, TEACHERS)).toHaveLength(1);
  }, 240_000);

  it("switched off by the management for a class: nothing; in trial mode, and in a class he has not started with: one draft", async () => {
    const { t } = await sunday();
    t.bot.services.settings.setOverride(FEATURE, "askForPost", false, "test", "test", CLASS);
    await until(t, 27, 22, 30);
    expect(sent(t, TEACHERS)).toEqual([]);
    for (const trial of [true, false]) {
      await tb?.close();
      const w = await sunday(trial ? { mode: "shadow" } : {});
      if (!trial) w.t.bot.services.settings.setOverride("outbox", "classes", ["B1.9"], "test", "test");
      await until(w.t, 27, 22, 30);
      const drafts = w.t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE thread_id = ? AND state = 'draft'").get(TEACHERS) as { n: number };
      expect([sent(w.t, TEACHERS), drafts.n]).toEqual([[], 1]);
    }
  }, 240_000);
});

describe("weekly-stats: the week closes on Sunday at 20:00, and marks enter the file as they come", () => {
  it("a class he began with in the middle of the week: nobody is written down as missing", async () => {
    const { t, fake } = await start({ at: vnDate(2026, 12, 27, 19, 50), mode: "shadow" });
    await until(t, 27, 20, 3);
    expect(fake.sheets[SHEET]?.[OWN]?.[3]).toEqual(["Trần Thu Hà", "8", "Rất tốt"]);
  }, 240_000);

  it("a class he begins with on a Monday: last week's work goes in first, then the new week", async () => {
    const { t, fake } = await start({ mode: "shadow", submissions: "shadow" });
    new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).addAssignment({ classId: CLASS, isoWeek: "2026-W53", kind: "workbook", title: "workbook", dueAt: vnDate(2026, 12, 31, 23, 59) });
    await until(t, 28, 10, 0);
    expect(fake.sheets[SHEET]?.[OWN]).toBeUndefined();
    t.bot.services.modes.set("submissions", "auto", { kind: "admin-page" }, "test");
    await until(t, 28, 10, 3);
    expect(fake.sheets[SHEET]?.[OWN]?.filter((r) => r[1]?.startsWith("Tuần"))).toEqual([["Họ và tên", "Tuần 16 (21/12 - 27/12)"], ["Họ và tên", "Tuần 17 (28/12 - 3/1)"]]);
    expect(fake.sheets[SHEET]?.[OWN]?.[2]).toEqual(["Lê An", "9.5", "Rất tốt", "Đã nộp"]);
  }, 240_000);

  it("while the posts are drafts: the new week stands there, work and marks go in as they come, what is missing only after the close", async () => {
    const { t, fake, minh, ha, wb } = await start({ at: vnDate(2026, 12, 27, 19, 50), marked: false, mode: "shadow" });
    // He took in homework of this class before this week.
    new SubmissionStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).record({ studentId: ha, classId: CLASS, isoWeek: "2026-W51", mediaIds: ["m"], receivedAt: vnDate(2026, 12, 16, 20, 0), sourceMsgId: "before", classifiedBy: "rule", confidence: 0.9 });
    const own = (): string[][] | undefined => fake.sheets[SHEET]?.[OWN]?.slice(1);
    await until(t, 27, 19, 52);
    expect(own()).toEqual([["", "Workbook", "K12", "Vở ghi"], ["Lê An", "9.5", "Rất tốt", "Đã nộp"], ["Trần Thu Hà", "8", "Rất tốt"], ["Đỗ Đức Minh", "Đã nộp", "Không đạt", "Đã nộp"]]);
    store(t).record({ classId: CLASS, isoWeek: WEEK, studentId: minh, kind: "workbook", assignmentId: wb, value: 8.6, source: "bot" });
    await until(t, 27, 19, 55);
    expect(own()?.[3]).toEqual(["Đỗ Đức Minh", "8.6", "Không đạt", "Đã nộp"]);
    expect(own()?.[2]).toEqual(["Trần Thu Hà", "8", "Rất tốt"]);
    await until(t, 27, 20, 3);
    expect(t.bot.services.db.prepare("SELECT status FROM p_linglot_weeks WHERE class_id = ? AND iso_week = ?").get(CLASS, WEEK)).toEqual({ status: "closed" });
    expect(own()?.[2]).toEqual(["Trần Thu Hà", "8", "Rất tốt", "Chưa nộp"]);
    expect(t.channel.sent).toEqual([]);
  }, 240_000);

  it("work a colleague says was done, before there is a table: it counts as handed in, and the table and the file take it from there", async () => {
    const { t, fake, minh } = await start({ at: vnDate(2026, 12, 27, 21, 9), k12: false, mode: "shadow" });
    const correct = async (student: string, value: string) => (await t.bot.services.commands.run({ action: "stats.correct", args: { classId: CLASS, student, kind: "k12", value }, requester: { kind: "person", zaloId: BQL, threadId: CONTROL }, reason: "test" })).result;
    expect((await correct("Minh", "Đã hoàn thành"))?.messageVi).toBe("{{Me}} ghi TAK12 tuần 21/12 - 27/12 của Đỗ Đức Minh là hoàn thành rồi ạ; bảng thống kê thứ 2 lấy theo đó.");
    await until(t, 27, 21, 12);
    expect(fake.sheets[SHEET]?.[OWN]?.find((r) => r[0] === "Đỗ Đức Minh")?.[2]).toBe("Hoàn thành");
    // A result is entered with its own tool, a name nobody has is asked for, and on a Wednesday the last table is long posted.
    expect((await correct("Minh", "Tốt"))?.data).toMatchObject({ ok: false, need: expect.stringContaining("scores.enter") as string });
    expect((await correct("Quốc Khánh", "đã nộp"))?.data).toMatchObject({ ok: false, need: "họ tên đúng của bạn" });
    await t.clock.leap(vnDate(2026, 12, 30, 9, 0).getTime() - t.clock.now().getTime());
    expect((await correct("Hà", "Đã hoàn thành"))?.data).toMatchObject({ ok: false });
    expect(new SubmissionStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).forWeek(CLASS, WEEK).filter((s) => s.sourceMsgId.startsWith("mark:")).map((s) => s.studentId)).toEqual([minh]);
  }, 240_000);

  it("work sent after the week closed: the answer names whose it is, and where the class counts it the table does too", async () => {
    const { t, ha } = await start();
    const s = t.bot.services;
    const assignmentId = (s.db.prepare("SELECT id FROM p_linglot_assignments WHERE class_id = ? AND kind = 'notebook'").get(CLASS) as { id: string }).id;
    new SubmissionStore({ db: s.db, clock: t.clock, emit: () => {} }).record({ studentId: ha, classId: CLASS, isoWeek: WEEK, assignmentId, mediaIds: ["m9"], receivedAt: vnDate(2026, 12, 27, 20, 5), sourceMsgId: "late", classifiedBy: "rule", confidence: 0.9 });
    const ask = async () => (await s.commands.run({ action: "stats.file", args: { classId: CLASS }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" })).result?.messageVi ?? "";
    expect(await ask()).toContain("bài gửi sau giờ chốt tuần nên bảng tính là chưa làm: Trần Thu Hà (Vở ghi)");
    s.settings.setOverride("weekly-stats", "lateCounts", true, "test", "test", CLASS);
    expect(await ask()).not.toContain("giờ chốt tuần");
    await until(t, 28, 9, 2);
    expect(table(t)[1]).toEqual(["Trần Thu Hà", "8", "Rất tốt", "Đã nộp"]);
  }, 120_000);

  it("asked in the chat he writes now and says how the week stands; nothing where he does not take in the homework", async () => {
    const { t, fake, minh } = await start({ at: vnDate(2026, 12, 27, 19, 50), marked: false, mode: "shadow" });
    new SubmissionStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).record({ studentId: minh, classId: CLASS, isoWeek: WEEK, mediaIds: ["m2"], receivedAt: vnDate(2026, 12, 26, 9, 0), sourceMsgId: "loose", classifiedBy: "rule", confidence: 0.4 });
    const ask = (args: object = { classId: CLASS }, zaloId = BQL) => t.bot.services.commands.run({ action: "stats.file", args, requester: { kind: "person", zaloId, threadId: zaloId === BQL ? CONTROL : zaloId }, reason: "test" });
    // A teacher of one class: not every class at once, and not somebody else's.
    const untouched = structuredClone(fake.sheets[SHEET]);
    expect((await ask({}, GV)).status).toBe("denied");
    expect((await ask({ classId: "B1.7" }, GV)).status).toBe("denied");
    expect(fake.sheets[SHEET]).toEqual(untouched);
    const own = (await ask()).result;
    expect(own?.data).toMatchObject({ ok: true, week: "21/12 - 27/12", link: expect.stringMatching(/#gid=\d+$/u) as string });
    expect(own?.messageVi).toContain("chờ chấm bài Workbook của Đỗ Đức Minh");
    expect(own?.messageVi).toContain("chưa rõ là bài nào: Đỗ Đức Minh (26/12)");
    expect(own?.messageVi).toContain(`ghi luôn vào tab ${OWN} trong file của lớp`);
    expect(fake.sheets[SHEET]?.[OWN]?.[2]).toEqual(["Lê An", "9.5", "Rất tốt", "Đã nộp"]);
    // No class named: every class, a page each in one Word file.
    const all = (await ask({})).result;
    expect([all?.images, all?.files?.length, all?.messageVi?.includes(`của lớp ${CLASS} trong tệp Word này`)]).toEqual([undefined, 1, true]);
    t.bot.services.modes.set("submissions", "shadow", { kind: "scheduler" }, "test");
    const before = structuredClone(fake.sheets[SHEET]);
    (fake.sheets[SHEET]?.[OWN]?.[2] as string[])[1] = "";
    (before?.[OWN]?.[2] as string[])[1] = "";
    expect((await ask()).result?.data).toMatchObject({ ok: false });
    expect(fake.sheets[SHEET]).toEqual(before);
  }, 240_000);
});

describe("weekly-stats: pieces", () => {
  it("reads a correction for each kind, never a value outside its scale", () => {
    expect(parseCorrection("workbook", "9,5")).toMatchObject({ state: "mark", text: "9,5", value: 9.5, corrected: true });
    expect(parseCorrection("k12", "18/20")).toMatchObject({ text: "Rất tốt" });
    expect(parseCorrection("k12", "tốt".normalize("NFD"))).toMatchObject({ text: "Tốt" });
    expect(parseCorrection("shadowing", "95")).toMatchObject({ text: "95%" });
    expect(parseCorrection("notebook", "chưa nộp")).toMatchObject({ state: "missing" });
    for (const [k, v] of [["workbook", "95"], ["k12", "giỏi lắm"], ["summary", "AI"]] as const) expect(parseCorrection(k, v), v).toBeUndefined();
  });

  it("reads what an approver asks to change, names and values word for word", () => {
    expect(parseEdit("sửa Workbook của bạn Đỗ Đức Minh thành 8,6")).toEqual({ edit: { what: "cell", kind: "workbook", student: "Đỗ Đức Minh", value: "8,6" } });
    expect(parseEdit("#A4 sửa: vở chữa bài viết của An là đã nộp")).toEqual({ edit: { what: "cell", kind: "writing_fix", student: "An", value: "đã nộp" } });
    expect(parseEdit("B2.2: sửa bài viết của An thành 7")).toMatchObject({ classId: "B2.2", edit: { kind: "summary" } });
    expect(parseEdit("sửa: bỏ khen vở")).toEqual({ edit: { what: "book" } });
    expect(parseEdit("sửa: bỏ khen bạn Hà")).toEqual({ edit: { what: "praise", student: "Hà" } });
    expect(parseEdit("cô sửa bài cho các con rồi nhé")).toBeUndefined();
  });

  it("recognises a person's weekly stats by the rows of this class, not by talk", () => {
    const roster = [{ id: "s1", name: "Lê An" }, { id: "s2", name: "Đỗ Đức Minh" }];
    expect(looksLikeStats("Thống kê tuần 16\nAn - WB 9 | TAK12 Rất tốt\nĐức Minh - WB 8".normalize("NFD"), 2, roster)).toBe(true);
    expect(looksLikeStats("Thống kê tuần 16\nTèo - WB 9\nNa - WB 8", 2, roster)).toBe(false);
    expect(looksLikeStats("Thống kê tạm thời\nAn: 9\nĐức Minh: 8", 2, roster)).toBe(false);
    expect(looksLikeStats("đã gửi thống kê rồi", 1, roster)).toBe(false);
  });

  it("migrations are additive and use the feature's own tables", () => {
    for (const m of weeklyStatsMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

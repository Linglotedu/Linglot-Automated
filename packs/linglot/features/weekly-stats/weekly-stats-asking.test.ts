import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type AiInput } from "@linglot/core";
import { calls, hears, resultsOf, silent, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, ImportStore, SubmissionStore, WeekStore, type LinglotEvents } from "../../src/index.js";
import type { Ctx } from "./engine.js";
import { FEATURE, CLASS, WEEK, GV, BQL, CONTROL, TEACHERS, MG, PG_HA, SHEET, OWN, type World, statsBot, until, sent, texts, round, table, store } from "../../test/fixtures/weekly-stats-bot.js";

/** The weekly stats before the table is complete: marks still missing, the asking from Sunday evening on, and how the week closes. */

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const start = async (...args: Parameters<typeof statsBot>): Promise<World> => {
  const world = await statsBot(...args);
  tb = world.t;
  return world;
};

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

  it("no week named: the table is of the week they are talking about, and so is what they say behind it", async () => {
    const { t, ha } = await start({ at: vnDate(2026, 12, 29, 22, 20) });
    const s = t.bot.services;
    const notes = new WeekStore({ db: s.db, clock: t.clock, emit: () => {} }).addAssignment({ classId: CLASS, isoWeek: "2026-W53", kind: "notebook", title: "Vở ghi", dueAt: vnDate(2026, 12, 29, 23, 59) });
    const run = async (action: string, args: object, words = ""): Promise<string> =>
      (await s.commands.run({ action, args: { classId: CLASS, ...args }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, words, reason: "test" })).result?.messageVi ?? "";
    const says = async (text: string): Promise<void> => {
      s.outbox.enqueue({ threadId: TEACHERS, threadKind: "group", text }, { priority: 1, idempotencyKey: text, feature: "core-admin", correlationId: text, cleared: "core-admin", reader: { audience: "staff" } });
      await t.flush();
      await t.clock.leap(5_000);
    };
    // Nothing was said before: on a Tuesday it is the table that is due, last week's.
    expect(await run("stats.file", {})).toContain("tuần 21/12 - 27/12");
    await says("Dạ tuần này mới có vở ghi của Lê An ạ.");
    expect(await run("stats.file", {})).toContain("tuần 28/12 - 03/01");
    await says("Dạ em ghi bảng thống kê tuần 28/12 - 03/01 vào file lớp rồi ạ.");
    expect(await run("submission.mark", { student: "Hà", kind: "notebook", week: "this" }, "Hà gửi bản quét rồi nhé")).toContain("Trần Thu Hà đã nộp Vở ghi (Vở ghi) (tuần 28/12–03/01)");
    expect(new SubmissionStore({ db: s.db, clock: t.clock, emit: () => {} }).forWeek(CLASS, "2026-W53").filter((x) => x.assignmentId === notes).map((x) => x.studentId)).toEqual([ha]);
    // A week they name is the one they get.
    expect(await run("stats.file", { week: "tuần trước" })).toContain("tuần 21/12 - 27/12");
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

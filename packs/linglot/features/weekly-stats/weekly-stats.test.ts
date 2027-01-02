import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate } from "@linglot/core";
import { calls, isTurn, messageOf, says, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, FeatureReads } from "../../src/index.js";
import { parseCorrection, parseEdit } from "./edits.js";
import type { Ctx } from "./engine.js";
import { weeklyStatsMigrations } from "./migrations.js";
import { looksLikeStats } from "./observers.js";
import { FEATURE, CLASS, WEEK, GV, BQL, CONTROL, TEACHERS, MG, PG_HA, PG_AN, SHEET, OWN, type World, statsBot, quiet, until, sent, texts, round, table, openAsks, store } from "../../test/fixtures/weekly-stats-bot.js";

/**
 * The weekly stats (BS-1 §6, §9, §10, §14): Monday 09:00 the table is shown in both groups, 11:00 the post with its comment
 * and the private notes; unmarked work asked for at 09:00 and every hour from 11:00 until a table is seen in the main group;
 * nothing critical about a child in the main group; a “không” holds the table back, and the operations group is told.
 */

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

  it("a question that does not open is tried again, but the same table is shown once, and the operations group hears why it is not posted", async () => {
    const { t } = await start();
    const { pack } = t.bot.services.plugins.ctxOf(FEATURE) as unknown as Ctx;
    const run = pack.run.bind(pack);
    pack.run = (c) => (c.action === "stats.post" ? Promise.resolve({ status: "failed", messageVi: "", messageEn: "" } as never) : run(c));
    await until(t, 28, 9, 40);
    expect([TEACHERS, CONTROL].map((g) => sent(t, g).filter((m) => (m.images?.length ?? 0) > 0).length)).toEqual([1, 1]);
    // The table is drawn anew at every look, which takes a slow machine a moment: some more looks, and it is still said once.
    for (const [h, m] of [[11, 2], [11, 12], [11, 22], [11, 32]] as const) await until(t, 28, h, m);
    expect([sent(t, MG), texts(t, CONTROL).filter((x) => x.includes("chưa mở được câu hỏi duyệt bảng")).length]).toEqual([[], 1]);
  }, 240_000);

  it("a class that is off on Monday hears nothing of it, neither teachers nor families; the next day its teachers are asked for what is left", async () => {
    const { t } = await start({ writing: true });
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

describe("weekly-stats: a “không” after the table went out", () => {
  const posted = async (): Promise<World> => {
    const world = await start({ extra: ["control-room", "class-insight"] });
    await until(world.t, 28, 11, 2);
    expect(sent(world.t, MG)).toHaveLength(1);
    return world;
  };
  const ask = async (t: TestBot, thread: string, who: string, text: string): Promise<void> => {
    await t.say(thread, who, text);
    await t.flush();
  };
  const run = (t: TestBot, action: string, args: Record<string, unknown> = {}) =>
    t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId: BQL, threadId: CONTROL }, reason: "test" });

  it("is read by him, who is told when and where it went; the tool says so too, and nothing is called refused or unsent", async () => {
    const { t } = await posted();
    expect(openAsks(t)).toBe(0);
    t.ai.reply(isTurn, says("Dạ bảng đó em đăng lúc 11:00 rồi ạ, cô muốn em thu hồi không?"));
    for (const [thread, who] of [[TEACHERS, GV], [CONTROL, BQL]] as const) {
      await ask(t, thread, who, "không");
      const given = t.ai.calls.filter((c) => isTurn(c.input)).at(-1)?.input.text ?? "";
      expect(given).toMatch(new RegExp(`Hôm nay em đã đăng ở nhóm chính: 11:0\\d 28/12, nhóm "${MG}": «Thống kê bài tập lớp B2.2`, "u"));
      expect(texts(t, thread).at(-1)).toBe("Dạ bảng đó em đăng lúc 11:00 rồi ạ, cô muốn em thu hồi không?");
    }
    expect(texts(t, CONTROL).join()).not.toContain("bị từ chối");
    expect(t.channel.unsent).toEqual([]);
    const held = (await run(t, "control.cancelHeld")).result?.data as { wentOut: string[] };
    expect(held.wentOut[0]).toMatch(new RegExp(`^11:0\\d, nhóm "${MG}": Thống kê bài tập lớp B2.2`, "u"));
    // A day later it neither "expires" as unsent nor is news.
    await t.run(25 * 3_600_000);
    expect(texts(t, CONTROL).join()).not.toContain("đã hết hạn");
  }, 240_000);

  it("takes the table back from the main group on a clear word, and then says it is taken back", async () => {
    const { t } = await posted();
    t.ai.reply((i) => isTurn(i) && messageOf(i).includes("thu hồi đi"), calls("zalo.unsend", { group: MG })).reply(isTurn, says("Dạ em gỡ rồi ạ."));
    await ask(t, TEACHERS, GV, "thu hồi đi em");
    expect(t.channel.unsent.map((r) => r.threadId)).toContain(MG);
    await ask(t, TEACHERS, GV, "Vinh ơi đăng chưa em");
    expect(t.ai.calls.filter((c) => isTurn(c.input)).at(-1)?.input.text).toContain("(đã thu hồi)");
    expect(((await run(t, "control.cancelHeld")).result?.data as { wentOut: string[] }).wentOut.join()).not.toContain(MG);
  }, 240_000);

  it("when Zalo no longer takes it back, says so and offers a correction", async () => {
    const { t } = await posted();
    t.channel.unsend = () => Promise.reject(new Error("too old"));
    const data = (await run(t, "zalo.unsend", { group: MG })).result?.data as { ok: boolean; why: string };
    expect(data).toMatchObject({ ok: false });
    expect(data.why).toContain("đính chính");
  }, 240_000);
});

import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, Families, NO_END, SessionCalendar, StudentStore, SubmissionStore, WeekStore, type AssignmentKind, type LinglotEvents } from "../../src/index.js";
import { FakeSheets } from "../../test/fixtures/fake-sheets.js";
import { lastDayOf } from "./actions.js";
import { nudgesMigrations } from "./migrations.js";

/**
 * Chasing homework (BS-1 §6, §7): one private message per child at each of the week's times, about that child's own work
 * only, never to a child who is sick, whose family is not switched on, or who has nothing missing.
 */

const FEATURE = "nudges";
const CLASS = "B2.2";
const WEEK = "2026-W52";
const GV = "gv-co-lan";
const SG = "g-staff";
const MG = "g-mg-b2-2";
const PG = { hien: "g-pg-b2-2-hien", an: "g-pg-b2-2-an", ha: "g-pg-b2-2-ha", minh: "g-pg-b2-2-minh" } as const;
const CHILD = "hs-an";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type Kid = keyof typeof PG;
type World = { t: TestBot; ids: Record<Kid, string>; work: Partial<Record<AssignmentKind, string>>; got: (kid: Kid, kind: AssignmentKind) => void };

/** The week of 21/12 in B2.2: notebook Tuesday, Shadowing Wednesday, Workbook Thursday, TAK12 Friday, the corrections Saturday. Minh's family is not switched on. */
const PLAN: [AssignmentKind, number][] = [["notebook", 22], ["shadowing", 23], ["workbook", 24], ["k12", 25], ["supplementary", 26]];
/** As the plan's reader writes them. */
const TITLES: Partial<Record<AssignmentKind, string>> = { notebook: "Vở ghi", summary: "Letter", supplementary: "Bài bổ trợ" };

/** `known`: when the class came to him; Monday morning, so he saw its whole week. */
async function start(o: { mode?: Mode; at: Date; known?: Date; /** More features than the ones the chasing needs. */ extra?: string[]; joined?: Partial<Record<Kid, Date>>; plan?: [AssignmentKind, number][]; modes?: Record<string, Mode>; /** The statistics tab of the class's file. */ stats?: string[][] }): Promise<World> {
  tb = await createTestBot({ pack: createLinglotPack(o.stats === undefined ? {} : { sheets: new FakeSheets({ s: { "THỐNG KÊ BÀI TẬP": o.stats } }) }), start: o.at, enabled: [FEATURE, "control-room", "submissions", ...(o.extra ?? []), ...Object.keys(o.modes ?? {})], modes: { [FEATURE]: o.mode ?? "auto", submissions: "auto", ...o.modes }, heartbeatMs: 3_600_000 });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  const emit = (): void => {};
  new ClassStore({ db, clock: t.clock, directory: d, emit }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07", ...(o.stats === undefined ? {} : { sheetId: "s" }) }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  const names = ["Phạm Minh Hiền", "Lê An", "Trần Thu Hà", "Đỗ Đức Minh"];
  const [hien, an, ha, minh] = new StudentStore(db, { now: () => o.known ?? vnDate(2026, 12, 21, 8, 0) }).addMany(CLASS, names.map((name, i) => ({ name, row: i + 1 }))).map((s) => s.id) as [string, string, string, string];
  const ids = { hien, an, ha, minh };
  const person = { source: "person" as const, detail: "test", at: t.clock.now() };
  for (const k of Object.keys(PG) as Kid[]) {
    d.upsertGroup({ zaloId: PG[k], name: PG[k], memberCount: 4 });
    d.classifyGroup(PG[k], { kind: "private", classId: CLASS, subjectId: ids[k], confidence: 1, evidence: person });
  }
  d.setMemberRole(PG.an, CHILD, { role: "hs", confidence: 1, evidence: person });
  d.upsertGroup({ zaloId: MG, name: MG, memberCount: 30 });
  d.classifyGroup(MG, { kind: "main", classId: CLASS, confidence: 1, evidence: person });
  d.upsertGroup({ zaloId: SG, name: SG, memberCount: 8 });
  d.classifyGroup(SG, { kind: "staff", confidence: 1, evidence: person });
  const w = new WeekStore({ db, clock: t.clock, emit });
  const work: World["work"] = {};
  for (const [kind, day] of o.plan ?? PLAN) work[kind] = w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind, title: TITLES[kind] ?? `${kind} buổi 12`, dueAt: vnDate(2026, 12, day, 23, 59) });
  const subs = new SubmissionStore({ db, clock: t.clock, emit });
  let n = 0;
  const got = (kid: Kid, kind: AssignmentKind): void => {
    n++;
    subs.record({ studentId: ids[kid], classId: CLASS, isoWeek: WEEK, assignmentId: work[kind] as string, mediaIds: [`p${n}`], receivedAt: t.clock.now(), sourceMsgId: `got-${n}`, classifiedBy: "rule", confidence: 0.9 });
  };
  t.familiesOn();
  for (const [k, at] of Object.entries(o.joined ?? {}) as [Kid, Date][]) db.prepare("UPDATE dir_groups SET created_at = ? WHERE zalo_id = ?").run(at.toISOString(), PG[k]);
  d.setVoice(PG.minh, false, "test");
  return { t, ids, work, got };
}

async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
  await t.flush();
}
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const draftsTo = (t: TestBot, thread: string): string[] =>
  (t.bot.services.db.prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND thread_id = ? ORDER BY rowid").all(thread) as { message_json: string }[]).map(
    (r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "",
  );
const run = (t: TestBot, action: string, zaloId: string, threadId: string, args: Record<string, unknown>) =>
  t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId, threadId }, reason: "test" });
const ok = (t: TestBot) => t.say(GV, GV, "ok", { threadKind: "user" });
const families = (t: TestBot) => new Families({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory });
/** The pack's events ride on the platform's bus, typed there with the core's events only. */
const bus = (t: TestBot) => t.bot.services.events as unknown as { emit<K extends keyof LinglotEvents>(name: K, e: LinglotEvents[K]): Promise<void> };

const SATURDAY = "Em hoàn thành toàn bộ bài tập trong tuần để giáo viên chấm và thống kê.";

describe("nudges: the week", () => {
  it("says which week a book of corrected work is about: due on Monday it is last week's, due on Friday this week's", async () => {
    for (const [day, said] of [[21, "writing_fix buổi 12 tuần trước"], [24, "writing_fix buổi 12"]] as const) {
      await tb?.close();
      const { t } = await start({ at: vnDate(2026, 12, day, 19, 20), plan: [["writing_fix", day]] });
      await until(t, day, 19, 40);
      expect(textsTo(t, PG.an)).toEqual([`An ơi, em còn thiếu ${said}. Em nộp vào nhóm này giúp thầy nhé.`]);
    }
  });

  it("one child on time, one who says it is done, one sick: each hears only what is theirs", async () => {
    const { t, ids, got } = await start({ at: vnDate(2026, 12, 22, 19, 20) });
    got("hien", "notebook");
    families(t).pauseUntilBack(ids.ha, "handoff", "sick");
    await until(t, 22, 19, 29);
    expect(t.channel.sent).toEqual([]);
    await until(t, 22, 19, 40);
    expect(textsTo(t, PG.hien)).toEqual([]);
    expect(textsTo(t, PG.an)).toEqual(["An ơi, em còn thiếu vở ghi. Em nộp vào nhóm này giúp thầy nhé."]);
    // Nothing is asked about a second time the same evening.
    await until(t, 22, 21, 50);
    expect(textsTo(t, PG.an)).toHaveLength(1);

    // Wednesday: one message names all of it, yesterday's too.
    await until(t, 23, 19, 40);
    expect(textsTo(t, PG.an).slice(1)).toEqual(["An ơi, em còn thiếu vở ghi và Shadowing. Em nộp vào nhóm này giúp thầy nhé."]);
    expect(textsTo(t, PG.hien)).toEqual(["Hiền ơi, em còn thiếu Shadowing. Em nộp vào nhóm này giúp thầy nhé."]);
    t.ai.reply(hears(/lam xong shadowing/), calls("homework.claim", { kinds: ["shadowing"], text: "em làm xong shadowing rồi ạ" }));
    await t.say(PG.an, CHILD, "em làm xong shadowing rồi ạ");
    // Recorded and liked, not answered.
    await until(t, 23, 21, 40);
    expect(t.channel.reactions).toHaveLength(1);
    expect(textsTo(t, PG.an)).toHaveLength(2);
    expect(textsTo(t, PG.hien)).toHaveLength(1);

    // Friday: the day's message at 19:30, and nothing more after the table.
    await until(t, 25, 19, 0);
    got("hien", "workbook");
    const before = { hien: textsTo(t, PG.hien).length, an: textsTo(t, PG.an).length };
    await until(t, 25, 20, 30);
    await bus(t).emit("stats.friday", { classId: CLASS, isoWeek: WEEK, at: t.clock.now() });
    await t.flush();
    await until(t, 25, 22, 30);
    expect(textsTo(t, PG.hien).slice(before.hien)).toEqual(["Hiền ơi, em còn thiếu Shadowing và TAK12. Em nộp vào nhóm này giúp thầy nhé."]);
    expect(textsTo(t, PG.an).slice(before.an)).toEqual(["An ơi, em còn thiếu vở ghi, Workbook và TAK12. Em nộp vào nhóm này giúp thầy nhé."]);

    // Saturday: the same words to everyone, nothing at 19:30.
    await until(t, 26, 20, 0);
    expect(textsTo(t, PG.hien).at(-1)).toBe(SATURDAY);
    expect(textsTo(t, PG.an).at(-1)).toBe(SATURDAY);
    for (const k of ["shadowing", "k12", "supplementary"] as const) got("hien", k);
    const saturday = textsTo(t, PG.hien).length;

    // Sunday at nine: only the one still missing something, in cô Hà's words, and nothing in the evening.
    await until(t, 27, 8, 55);
    expect(textsTo(t, PG.an).at(-1)).toBe(SATURDAY);
    await until(t, 27, 9, 10);
    expect(textsTo(t, PG.an).at(-1)).toMatch(/^An ơi, em khẩn trương hoàn thành các BT đang thiếu: /u);
    await until(t, 27, 21, 0);
    expect(textsTo(t, PG.hien)).toHaveLength(saturday);
    expect(textsTo(t, PG.an).at(-1)).toBe("An ơi, em khẩn trương hoàn thành các BT đang thiếu: vở ghi, Workbook, TAK12 và bài bổ trợ. Hạn chấm bài 20h tối nay, sau giờ này GV không chấm nữa, mong em nạp đúng hạn để được chấm!");

    expect(textsTo(t, PG.ha)).toEqual([]);
    expect(textsTo(t, PG.minh)).toEqual([]);
    expect(textsTo(t, MG)).toEqual([]);
  }, 240_000);

  it("asks for nothing the teachers wrote in the class's file as handed in or marked, though none of it reached him", async () => {
    const { t } = await start({
      at: vnDate(2026, 12, 27, 7, 50),
      plan: [["notebook", 22], ["shadowing", 23], ["workbook", 24], ["k12", 25]],
      stats: [
        ["Họ Tên", "Tuần 16 (21/12 - 27/12)"], ["", "Workbook", "Shadowing", "K12", "Vở ghi"],
        ["Phạm Minh Hiền", "8.5", "Đã nộp", "Đã nộp", "Đã nộp"], ["Lê An", "Đã nộp", "", "Chưa làm", ""],
      ],
    });
    await until(t, 27, 9, 10);
    expect(textsTo(t, PG.hien)).toEqual([]);
    expect(textsTo(t, PG.an)).toEqual([expect.stringContaining("các BT đang thiếu: vở ghi, Shadowing và TAK12.")]);
    expect(textsTo(t, PG.ha)).toEqual([expect.stringContaining("các BT đang thiếu: vở ghi, Shadowing, Workbook và TAK12.")]);
  }, 120_000);

  it("a child excused for a good reason hears nothing until Saturday 19:30, then what is still missing", async () => {
    const { t, ids } = await start({ at: vnDate(2026, 12, 26, 18, 0) });
    const f = families(t);
    const to = f.excusedUntil(t.clock.now());
    expect(to).toEqual(vnDate(2026, 12, 26, 19, 30));
    f.excuse(ids.an, to!, "handoff");
    await until(t, 26, 19, 20);
    expect(textsTo(t, PG.an)).toEqual([]);
    const others = textsTo(t, PG.hien).length;
    await until(t, 26, 19, 45);
    expect(textsTo(t, PG.an)).toHaveLength(1);
    expect(textsTo(t, PG.an)[0]).toMatch(/^An ơi, em còn thiếu vở ghi.*Em nộp vào nhóm này giúp thầy nhé\.$/u);
    expect(textsTo(t, PG.hien)).toHaveLength(others);
    expect(f.excusedUntil(t.clock.now())).toBeUndefined();
  }, 60_000);

  it("a restart on the minute sends once, and the list at 21:00 on Friday repeats nothing the day already named", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 25, 19, 25) });
    await until(t, 25, 19, 30);
    await t.restart();
    await until(t, 25, 19, 45);
    expect(textsTo(t, PG.hien)).toHaveLength(1);
    await until(t, 25, 20, 59);
    expect(textsTo(t, PG.hien)).toHaveLength(1);
    await until(t, 25, 21, 10);
    expect(textsTo(t, PG.hien)).toHaveLength(1);
    await bus(t).emit("stats.friday", { classId: CLASS, isoWeek: WEEK, at: t.clock.now() });
    await t.flush();
    expect(textsTo(t, PG.hien)).toHaveLength(1);
  }, 240_000);

  it("taken on in the middle of the week he asks what is still open, and tells nobody that it is missing", async () => {
    // The writing of this class is a letter: he calls it that, never by the name another class's work has.
    const { t, got } = await start({ at: vnDate(2026, 12, 24, 19, 25), known: vnDate(2026, 12, 24, 18, 0), plan: [...PLAN, ["summary", 23]] });
    got("an", "workbook");
    await until(t, 25, 20, 59);
    expect(textsTo(t, PG.hien)).toEqual([]);
    await until(t, 25, 21, 10);
    expect(textsTo(t, PG.hien)).toEqual(["Hiền ơi, bài tuần này có vở ghi, Shadowing, letter, Workbook và TAK12. Em còn bài nào chưa nộp thì làm xong trong tối thứ 7 giúp thầy nhé, để thầy chấm và thống kê cho kịp."]);
    expect(textsTo(t, PG.an).at(-1)).not.toContain("Workbook");
    // A colleague who asks hears it too, and so does the one who has him remind the class.
    expect((await run(t, "homework.missing", GV, SG, { classId: CLASS })).result?.messageVi).toContain("không thấy bài cả lớp nộp trước đó");
    expect((await run(t, "homework.claim", CHILD, PG.an, { text: "em nộp rồi ạ", kinds: ["notebook"] })).result?.messageVi).not.toContain("chưa thấy ảnh");
    await until(t, 27, 9, 10);
    expect(textsTo(t, PG.hien).at(-1)).toMatch(/^Hiền ơi, bài tuần này có .*\. Em còn bài nào chưa nạp thì khẩn trương hoàn thành nhé\. Hạn chấm bài 20h tối nay, sau giờ này GV không chấm nữa, mong em nạp đúng hạn để được chấm!$/u);
    expect(textsTo(t, PG.hien).join()).not.toContain("còn thiếu");
  }, 240_000);

  it("asks only the children whose group he came into in the middle of the week, and takes their word for what they handed in", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 25, 19, 25), joined: { hien: vnDate(2026, 12, 23, 16, 10) } });
    await until(t, 25, 19, 45);
    expect(textsTo(t, PG.an)[0]).toContain("còn thiếu");
    expect(textsTo(t, PG.hien)).toEqual([]);
    const missing = (await run(t, "homework.missing", GV, SG, { classId: CLASS })).result?.messageVi ?? "";
    expect(missing).toContain("không thấy bài Phạm Minh Hiền nộp trước đó");
    // On paper too, where he answers families: he did not see what came before he was there, and does not ask for the photo again.
    t.bot.services.settings.setOverride("qa", "answers", true, "test", "test");
    const said = await run(t, "homework.claim", CHILD, PG.an, { text: "em gửi vở ghi rồi mà thầy", kinds: ["notebook"] });
    expect(said.result?.messageVi).toContain("chưa thấy ảnh");
    t.bot.services.directory.setMemberRole(PG.hien, "u-hien", { role: "hs", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    const believed = await run(t, "homework.claim", "u-hien", PG.hien, { text: "em gửi vở ghi rồi mà thầy", kinds: ["notebook"] });
    expect(believed.result?.messageVi).toContain("ghi nhận em đã xong");
    await until(t, 27, 9, 10);
    expect(textsTo(t, PG.an).at(-1)).toContain("đang thiếu");
    expect(textsTo(t, PG.hien).at(-1)).toMatch(/Em còn bài nào chưa nạp thì khẩn trương/u);
    expect(textsTo(t, PG.hien).at(-1)).not.toContain("vở ghi");
  }, 240_000);

  it("in trial mode everything is a draft, also for a family not switched on yet", async () => {
    const { t } = await start({ mode: "shadow", at: vnDate(2026, 12, 22, 19, 28) });
    await until(t, 22, 19, 40);
    expect(t.channel.sent).toEqual([]);
    expect(draftsTo(t, PG.hien)).toHaveLength(1);
    expect(draftsTo(t, PG.minh)).toHaveLength(1);
  }, 240_000);

  it("a message missed while the bot was off is dropped, and a child with a photo not placed yet is left alone", async () => {
    const { t, ids } = await start({ at: vnDate(2026, 12, 22, 21, 5) });
    await until(t, 22, 21, 20);
    expect(t.channel.sent).toEqual([]);
    expect(t.bot.services.db.prepare("SELECT state FROM f_nudges_steps WHERE \"key\" = ?").get(`nudges:${CLASS}:2026-12-22:daily`)).toEqual({ state: "skipped" });
    await until(t, 23, 18, 0);
    new SubmissionStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).record({ studentId: ids.an, classId: CLASS, isoWeek: WEEK, mediaIds: ["x"], receivedAt: t.clock.now(), sourceMsgId: "x", classifiedBy: "rule", confidence: 0.5 });
    await until(t, 23, 19, 40);
    expect(textsTo(t, PG.an)).toEqual([]);
    expect(textsTo(t, PG.hien)).toHaveLength(1);
  }, 240_000);

  it("tells nobody that work is missing while their photos wait for an AI that is away, however long ago they came", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 9, 0) });
    t.channel.addMedia("p", "ảnh", "image/jpeg");
    t.ai.failWith(Object.assign(new Error("HTTP 402"), { name: "AiUnavailableError", called: true, away: true }));
    await t.say(PG.an, CHILD, "", { msgId: "anh", attachments: [{ kind: "photo", refId: "p", url: "https://photo.example.test/p.jpg" }] });
    await until(t, 24, 19, 40);
    expect(textsTo(t, PG.an)).toEqual([]);
    expect(textsTo(t, PG.hien)).toHaveLength(2);
  }, 240_000);

  it("asks for the notes of a lesson only once it is over: not half an hour before it begins", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 22, 19, 20), plan: [["notebook", 22], ["k12", 22]] });
    const { db } = t.bot.services;
    const classes = new ClassStore({ db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
    classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 105 }], "2026-12-21", "test");
    new SessionCalendar({ db, clock: t.clock, classes, emit: () => {} }).generate(CLASS, "2026-12-21", 7);
    await until(t, 22, 21, 40);
    expect(textsTo(t, PG.an)).toEqual(["An ơi, em còn thiếu TAK12. Em nộp vào nhóm này giúp thầy nhé."]);
    await until(t, 23, 19, 40);
    expect(textsTo(t, PG.an).slice(1)).toEqual(["An ơi, em còn thiếu vở ghi và TAK12. Em nộp vào nhóm này giúp thầy nhé."]);
  }, 60_000);

  it("a class taught on Saturday evening hears of its Workbook once the lesson's report is in", async () => {
    const { t, got } = await start({ at: vnDate(2026, 12, 26, 21, 0), plan: [["workbook", 27]] });
    const db = t.bot.services.db;
    const classes = new ClassStore({ db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
    classes.setSlots(CLASS, [{ weekday: 6, start: "19:00", durationMin: 105 }], "2026-12-21", "test");
    const calendar = new SessionCalendar({ db, clock: t.clock, classes, emit: () => {} });
    calendar.generate(CLASS, "2026-12-21", 7);
    const session = calendar.list(CLASS, vnDate(2026, 12, 26), vnDate(2026, 12, 27))[0]!;
    got("an", "workbook");
    await until(t, 26, 21, 5);
    expect(t.channel.sent).toEqual([]);
    calendar.recordReport(session.id, { receivedAt: t.clock.now(), fields: {}, ratings: [], absentees: [], unparsed: [] });
    for (let i = 0; i < 2; i++) await bus(t).emit("report.received", { sessionId: session.id, classId: CLASS, by: GV, at: t.clock.now() });
    await t.flush();
    expect(textsTo(t, PG.hien)).toEqual(["Các em hoàn thành Workbook và nạp trong ngày Chủ nhật nhé. (Trước 20h)"]);
    expect(textsTo(t, PG.an)).toEqual([]);
  }, 240_000);
});

describe("nudges: a teacher's requests", () => {
  it("reminds a whole class in private only, after the read-back", async () => {
    const { t, ids, got } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    for (const [k] of PLAN) got("an", k);
    families(t).pauseUntilBack(ids.ha, GV, "test");
    const out = await run(t, "homework.remindClass", GV, SG, { classId: CLASS, kind: "workbook" });
    expect(out.status).toBe("done");
    await t.flush();
    const readBack = textsTo(t, GV).join("\n");
    expect(readBack).toContain("Nhắc riêng 1 bạn lớp B2.2 còn thiếu bài: Phạm Minh Hiền");
    expect(readBack).toContain("Trần Thu Hà (đang tạm dừng nhắc)");
    expect(readBack).toContain("Đỗ Đức Minh (nhóm riêng chưa rõ hoặc đã tắt)");
    await ok(t);
    await t.flush();
    expect(textsTo(t, MG)).toEqual([]);
    expect(textsTo(t, PG.hien)).toEqual(["Hiền ơi, em còn thiếu Workbook (hạn thứ 5, 24/12). Em nộp vào nhóm này giúp thầy nhé."]);
    const again = await run(t, "homework.remindClass", GV, SG, { classId: CLASS });
    expect(again.result?.messageVi).toContain("nhắc lớp B2.2 lúc 10:00 rồi");
  }, 240_000);

  it("whoever a colleague had reminded today hears nothing more that day; the others get the day's reminder", async () => {
    const { t, got } = await start({ at: vnDate(2026, 12, 23, 19, 0) });
    got("an", "workbook");
    expect((await run(t, "homework.remindClass", GV, SG, { classId: CLASS, kind: "workbook" })).status).toBe("done");
    await ok(t);
    await until(t, 23, 19, 45);
    expect(textsTo(t, PG.hien)).toEqual(["Hiền ơi, em còn thiếu Workbook (hạn thứ 5, 24/12). Em nộp vào nhóm này giúp thầy nhé."]);
    expect(textsTo(t, PG.an)).toEqual(["An ơi, em còn thiếu vở ghi và Shadowing. Em nộp vào nhóm này giúp thầy nhé."]);
  }, 240_000);

  it("asked for the whole class after the evening's own reminder, he says when that was and sends nothing twice; a child named is reminded", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 19, 25), extra: ["class-insight", "family-qa", "late-students", "grading"] });
    const onRecord = async (): Promise<unknown> => ((await run(t, "class.open", GV, SG, { classId: CLASS })).result?.data as { iDid?: Record<string, unknown> }).iDid?.homeworkReminders;
    expect(await onRecord()).toBe("hôm nay chưa nhắc bạn nào");
    await until(t, 23, 19, 45);
    expect(await onRecord()).toMatch(/^hôm nay đã nhắc \d bạn, lần cuối 19:3\d$/u);
    expect((await run(t, "homework.remindClass", GV, SG, { classId: CLASS })).result?.messageVi).toMatch(/nhắc các bạn lớp \S+ còn thiếu bài lúc 19:3\d hôm nay rồi ạ/u);
    await run(t, "homework.remindClass", GV, SG, { classId: CLASS, students: ["Hiền"] });
    await ok(t);
    await t.flush();
    expect([PG.hien, PG.an].map((g) => textsTo(t, g).length)).toEqual([2, 1]);
  }, 240_000);

  it("a class taken on this week and reminded on Friday evening is not reminded again at 21:00", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 25, 20, 30), known: vnDate(2026, 12, 25, 18, 0) });
    expect((await run(t, "homework.remindClass", GV, SG, { classId: CLASS })).status).toBe("done");
    await ok(t);
    await until(t, 25, 21, 15);
    expect(textsTo(t, PG.hien)).toEqual([expect.stringMatching(/^Hiền ơi, bài tuần này có /u)]);
    expect(textsTo(t, PG.an)).toHaveLength(1);
  }, 240_000);

  it("sends what somebody said yes to while he only drafts what he does by himself, to the students the question named", async () => {
    const { t } = await start({ mode: "shadow", at: vnDate(2026, 12, 22, 20, 28) });
    const { commands } = t.bot.services;
    const args = { classId: CLASS, kind: "notebook", students: ["Hiền", "Lê An"], nonce: "yes-1" };
    const question = commands.info("homework.remindClass")?.readBack?.(args);
    expect(question?.vi).toContain("Phạm Minh Hiền, Lê An (lớp B2.2)");
    expect(question?.vi).not.toContain("Trần Thu Hà");
    const out = await commands.run({ action: "homework.remindClass", args, requester: { kind: "person", zaloId: GV, threadId: SG }, reason: "test", agreed: true });
    expect(out.messageVi).toContain("Đã nhắc riêng 2 bạn lớp B2.2: Phạm Minh Hiền, Lê An");
    expect(out.messageVi).not.toContain("Chế độ thử");
    await t.run(180_000);
    await t.flush();
    expect(textsTo(t, PG.hien)).toHaveLength(1);
    expect(textsTo(t, PG.an)).toHaveLength(1);
    expect(textsTo(t, PG.ha)).toEqual([]);
  }, 240_000);

  it("a yes in quiet hours goes in the morning, also while he only drafts", async () => {
    const { t } = await start({ mode: "shadow", at: vnDate(2026, 12, 22, 23, 40) });
    await t.bot.services.commands.run({ action: "homework.remindClass", args: { classId: CLASS, kind: "workbook", students: ["Hiền"], nonce: "yes-2" }, requester: { kind: "person", zaloId: GV, threadId: SG }, reason: "test", agreed: true });
    await until(t, 23, 6, 10);
    expect(textsTo(t, PG.hien)).toHaveLength(1);
  }, 240_000);

  it("a reminder approved in quiet hours is checked again in the morning", async () => {
    const { t, got } = await start({ at: vnDate(2026, 12, 22, 23, 40) });
    for (const [k, v] of [["quietStart", "23:30"], ["quietEnd", "06:00"]] as const) t.bot.services.settings.setOverride("outbox", k, v, "tri", "quiet hours for this test");
    await run(t, "homework.remindClass", GV, SG, { classId: CLASS, kind: "workbook" });
    await t.flush();
    expect(textsTo(t, GV).join("\n")).toContain("Đang giờ im lặng nên tin đi lúc 06:00 23/12.");
    await ok(t);
    await t.flush();
    got("hien", "workbook");
    await until(t, 23, 6, 10);
    expect(textsTo(t, PG.hien)).toEqual([]);
    expect(textsTo(t, PG.an)).toHaveLength(1);
  }, 240_000);

  it.each([["the class's GV", GV, undefined], ["the management", "bql-ha", "bql"]] as const)("nudges the student when %s asks for it in the family's group, in plain words", async (_, who, role) => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    if (role) t.bot.services.directory.grantRole(who, role);
    t.ai.reply(hears(/nhac ban nop bai/), calls("homework.remindStudent"));
    await t.say(PG.hien, who, "Vinh nhắc bạn nộp bài nhé");
    await t.flush();
    expect(textsTo(t, PG.hien)).toHaveLength(1);
  }, 240_000);

  it("reminds the student of the family group the GV asks in, at once, once a day", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    expect((await run(t, "homework.remindStudent", GV, PG.hien, {})).status).toBe("done");
    await t.flush();
    expect(textsTo(t, PG.hien)).toHaveLength(1);
    const again = await run(t, "homework.remindStudent", GV, PG.hien, {});
    expect(again.result?.messageVi).toContain("đã nhắc Phạm Minh Hiền rồi");
    // Anyone who is not the class's staff gets nothing.
    const parent = await run(t, "homework.remindStudent", "ph-me-hien", PG.hien, {});
    expect(parent.result?.messageVi).toBeUndefined();
  }, 240_000);

  it("leaves a sick child alone with no end, until the teacher says they are back", async () => {
    const { t, ids } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const fam = families(t);
    const out = await run(t, "student.pause", GV, SG, { classId: CLASS, student: "Phạm Minh Hiền" });
    expect(out.result?.messageVi).toContain("cho đến khi bạn đi học lại");
    expect(fam.pausedUntil(ids.hien)).toEqual(NO_END);
    // A day the teacher names takes the place of "until they are back".
    await run(t, "student.pause", GV, SG, { classId: CLASS, student: "Phạm Minh Hiền", until: "27/12" });
    expect(fam.pausedUntil(ids.hien)).toEqual(vnDate(2026, 12, 28, 0, 0));
    t.ai.reply(hears(/hien lop b2\.2 di hoc lai/), calls("student.resume", { classId: CLASS, student: "Phạm Minh Hiền" }));
    await t.say(GV, GV, "Phạm Minh Hiền lớp B2.2 đi học lại rồi ạ", { threadKind: "user" });
    await t.flush();
    expect(textsTo(t, GV).at(-1)).toContain("nhắc bài lại cho Phạm Minh Hiền");
    expect(fam.pausedUntil(ids.hien)).toBeUndefined();
  }, 240_000);

  it("lets a chuyên môn act only on the classes of their own level, and a GV only on their own class", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const d = t.bot.services.directory;
    d.grantRole("cm-b1", "chuyen_mon", { classId: "B1" });
    d.grantRole("cm-b2", "chuyen_mon", { classId: "B2" });
    d.grantRole("gv-b17", "gv", { classId: "B1.7" });
    expect((await run(t, "homework.remindClass", "cm-b1", SG, { classId: CLASS })).status).toBe("denied");
    expect((await run(t, "homework.remindClass", "gv-b17", SG, { classId: CLASS })).status).toBe("denied");
    expect((await run(t, "student.pause", "gv-b17", SG, { classId: CLASS, student: "Phạm Minh Hiền" })).status).toBe("denied");
    expect((await run(t, "homework.remindClass", "cm-b2", SG, { classId: CLASS })).status).not.toBe("denied");
  }, 240_000);
});

describe("nudges: pieces", () => {
  it("reads the last day of a pause", () => {
    expect(lastDayOf("27/12", "2026-12-23")).toBe("2026-12-27");
    expect(lastDayOf("3/1", "2026-12-23")).toBe("2027-01-03");
    expect(lastDayOf("2027-01-05", "2026-12-23")).toBe("2027-01-05");
    expect(lastDayOf("31/02", "2026-12-23")).toBeUndefined();
    expect(lastDayOf("mai", "2026-12-23")).toBe("2026-12-24");
    expect(lastDayOf("hết tuần này", "2026-12-23")).toBe("2026-12-27");
    expect(lastDayOf("lúc nào đó", "2026-12-23")).toBeUndefined();
  });

  it("migrations are additive and use the feature's own tables", () => {
    for (const m of nudgesMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});


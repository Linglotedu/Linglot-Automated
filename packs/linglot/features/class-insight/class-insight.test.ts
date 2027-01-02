import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type Mode } from "@linglot/core";
import { calls, createTestBot, hears, resultsOf, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, NoticeStore, ScoreStore, SessionCalendar, StudentStore, SubmissionStore, WeekStore, type Slot } from "../../src/index.js";
import type { AiInput } from "@linglot/core";
import { classInsightMigrations } from "./migrations.js";

/**
 * Staff and management insight and the pre-class brief (feature architecture §4.8; scenarios §3, §5, §6, §8.D): which classes
 * are behind and why, answered by direct message when asked in a family's group; a GV cannot see every class; the brief
 * reaches the GV 30 minutes before a lesson and never for a cancelled one; staff.remind reads back before it goes; the morning
 * message names late work with the family's reason.
 */

const FEATURE = "class-insight";
const CONTROL = "control";
const SELF = "fake-account";
const TAG = { mentions: [SELF] };
const BQL = "bql-co-ha";
const GV = "gv-co-lan";
const GV_B17 = "gv-thay-son";
const GV_C12 = "gv-co-hoa";
const PARENT = "ph-me-hien";
const PG = "g-pg-b2-2-hien";
const WEEK = "2026-W52";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type World = { t: TestBot; b22: string[]; b17: string[] };

const stores = (t: TestBot) => {
  const db = t.bot.services.db;
  const classes = new ClassStore({ db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
  return {
    classes,
    calendar: new SessionCalendar({ db, clock: t.clock, classes, emit: () => {} }),
    students: new StudentStore(db, { now: () => vnDate(2026, 9, 7, 8, 0) }), // known since the course began
    weeks: new WeekStore({ db, clock: t.clock, emit: () => {} }),
    subs: new SubmissionStore({ db, clock: t.clock, emit: () => {} }),
    scores: new ScoreStore({ db, clock: t.clock, emit: () => {} }),
    notices: new NoticeStore({ db, emit: () => {} }),
  };
};

/**
 * December 2026. B2.2 (Cô Lan, Tuesday 20:00; its plan is posted, K12 due Thursday 24/12: 4 of 5 handed in), B1.7 (Thầy Sơn,
 * Tuesday 19:00; plan posted, Workbook due Friday 25/12: 2 of 5) and C1.2 (Cô Hoa, Wednesday 20:00; lessons, no plan this week).
 * Hiền's family group in B2.2 is confirmed; BQL Cô Hà.
 */
async function start(o: { at: Date; mode?: Mode; modes?: Record<string, Mode>; extra?: string[] }): Promise<World> {
  tb = await createTestBot({
    pack: createLinglotPack(),
    start: o.at,
    // A class's record also reads what hand-ins, the answers to families and the lesson links have on file.
    enabled: [FEATURE, "control-room", "family-qa", "late-students", "submissions", ...(o.extra ?? []), ...Object.keys(o.modes ?? {})],
    modes: { ...o.modes, [FEATURE]: o.mode ?? "auto" },
    heartbeatMs: 3_600_000,
  });
  const t = tb;
  const d = t.bot.services.directory;
  const s = stores(t);
  const slots: Record<string, [string, Slot]> = {
    "B2.2": [GV, { weekday: 2, start: "20:00", durationMin: 105 }],
    "B1.7": [GV_B17, { weekday: 2, start: "19:00", durationMin: 90 }],
    "C1.2": [GV_C12, { weekday: 3, start: "20:00", durationMin: 90 }],
  };
  for (const [id, [gv, slot]] of Object.entries(slots)) {
    s.classes.upsert(id, { gvId: gv, startDate: "2026-09-07" }, "test");
    d.grantRole(gv, "gv", { classId: id });
    s.classes.setSlots(id, [slot], "2026-09-01", "test");
    s.calendar.generate(id, "2026-12-14", 21);
  }
  d.grantRole(BQL, "bql");
  const b22 = s.students
    .addMany("B2.2", ["Phạm Minh Hiền", "Lê An", "Trần Thu Hà", "Đỗ Đức Minh", "Vũ Hoàng Nam"].map((name, i) => ({ name, row: i + 1 })))
    .map((x) => x.id);
  const b17 = s.students
    .addMany("B1.7", ["Ngô Thảo", "Bùi Khánh", "Đinh Long", "Mai Quỳnh", "Hồ Vy"].map((name, i) => ({ name, row: i + 1 })))
    .map((x) => x.id);
  s.students.addMany("C1.2", [{ name: "Lý Gia Bảo", row: 1 }, { name: "Tạ Minh Châu", row: 2 }]);

  for (const c of ["B2.2", "B1.7"]) s.weeks.upsert(c, WEEK, { startDate: "2026-12-21", status: "posted" }, "test");
  const k12 = s.weeks.addAssignment({ classId: "B2.2", isoWeek: WEEK, kind: "k12", title: "K12 buổi 12", dueAt: vnDate(2026, 12, 24, 23, 59) });
  const wb = s.weeks.addAssignment({ classId: "B1.7", isoWeek: WEEK, kind: "workbook", title: "Workbook buổi 12", dueAt: vnDate(2026, 12, 25, 23, 59) });
  let n = 0;
  const got = (classId: string, studentId: string, assignmentId: string, isoWeek = WEEK): void => {
    n += 1;
    s.subs.record({ studentId, classId, isoWeek, assignmentId, mediaIds: [`m-${n}`], receivedAt: t.clock.now(), sourceMsgId: `msg-${n}`, classifiedBy: "rule", confidence: 0.9 });
  };
  for (const id of b22.slice(1)) got("B2.2", id, k12);
  for (const id of b17.slice(0, 2)) got("B1.7", id, wb);

  const person = { source: "person" as const, detail: "test", at: t.clock.now() };
  d.upsertGroup({ zaloId: PG, name: PG, memberCount: 4 });
  d.classifyGroup(PG, { kind: "private", classId: "B2.2", subjectId: b22[0] as string, confidence: 1, evidence: person });
  d.setMemberRole(PG, PARENT, { role: "ph", confidence: 1, evidence: person });
  t.familiesOn();
  return { t, b22, b17 };
}

/** Asks for the tool and passes on whatever it answered, a refusal or a read-back included. */
const relays = (action: string, args: Record<string, unknown> = {}) => (i: AiInput): unknown => {
  const last = resultsOf(i).filter((r) => r.action === action).at(-1);
  return last ? { reply: last.text } : { tools: [{ action, args }] };
};
const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const dm = (t: TestBot, from: string, text: string) => t.say(from, from, text, { threadKind: "user" });
async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
  await t.flush();
}

describe("class-insight: which classes are behind (scenarios §6, §8.D)", () => {
  it("BQL asking in a family's group gets one line there and the answer by direct message", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    // That one line is read by the family: it goes out once answers to families run.
    t.bot.services.modes.set("family-qa", "auto", { kind: "admin-page" }, "test");
    t.ai.reply(hears(/lop nao dang cham/), calls("progress.overview", { behindOnly: true }));
    await t.say(PG, BQL, "@Linglot lớp nào đang chậm?", TAG);
    await t.flush();
    const here = textsTo(t, PG);
    expect(here).toHaveLength(1);
    expect(here[0]).not.toMatch(/B1\.7|C1\.2|%/u);
    const answer = textsTo(t, BQL).join("\n");
    expect(answer).toContain("có 2 lớp đang chậm:");
    expect(answer).toContain("- B1.7: mới 40 % bài đã nộp (Workbook 40 % (hạn 25/12))");
    expect(answer).toContain("- C1.2: chưa có kế hoạch tuần");
    expect(answer).toContain("Các lớp khác (1) ổn.");
    expect(answer).not.toContain("B2.2:");
  }, 120_000);

  it("the class's record says what came in today and yesterday, by student with the time, and says so when nothing did", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const cameIn = async (nonce: string): Promise<unknown> => {
      const out = await t.bot.services.commands.run({ action: "class.open", args: { classId: "B1.7", nonce }, requester: { kind: "person", zaloId: BQL, threadId: CONTROL }, reason: "test" });
      return (out.result?.data as Record<string, unknown>).cameIn;
    };
    const both = ["Ngô Thảo: 10:00 Workbook", "Bùi Khánh: 10:00 Workbook"];
    expect(await cameIn("1")).toEqual({ today: both, yesterday: "chưa nhận được bài nào" });
    await until(t, 24, 9, 0);
    // Handed in by a teacher's word: nothing came to him, so no hour is named.
    const { students, weeks, subs } = stores(t);
    const child = students.list("B1.7").find((s) => !both.some((x) => x.startsWith(s.name)))!;
    subs.mark({ studentId: child.id, classId: "B1.7", isoWeek: WEEK, assignmentId: weeks.assignments("B1.7", WEEK)[0]!.id, by: GV_B17 });
    expect(await cameIn("2")).toEqual({ today: "chưa nhận được bài nào", yesterday: both });
    const record = await t.bot.services.commands.run({ action: "student.open", args: { student: child.name, classId: "B1.7" }, requester: { kind: "person", zaloId: BQL, threadId: CONTROL }, reason: "test" });
    expect(JSON.stringify(record.result?.data)).toContain("Workbook: đã nộp, theo lời thầy cô");
  }, 120_000);

  it("the class's record says what he wrote to its families today, and what may not have arrived; the homework reminders are counted, not listed", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const { commands, outbox } = t.bot.services;
    const wrote = async (nonce: string): Promise<unknown> => {
      const out = await commands.run({ action: "class.open", args: { classId: "B2.2", nonce }, requester: { kind: "person", zaloId: BQL, threadId: CONTROL }, reason: "test" });
      return ((out.result?.data as Record<string, unknown>).iDid as Record<string, unknown> | undefined)?.wroteToFamiliesToday;
    };
    expect(await wrote("1")).toBeUndefined();
    const put = (threadId: string, text: string, feature: string, more: object = {}): string =>
      outbox.enqueue({ threadId, threadKind: "group", text, ...more }, { priority: 1, idempotencyKey: `${threadId}:${text}`, feature, correlationId: "t" }).id;
    const ids = [put(PG, "Bài mẫu của tuần này đây em nhé.", "control-room", { images: ["a.png", "b.png"] }), put(PG, "Tối nay lớp mình học lúc 20h nhé.", "core-admin"), put(PG, "Em còn thiếu Workbook nhé.", "nudges"), put(CONTROL, "Dạ em gửi rồi ạ.", "core-pipeline")];
    ids.forEach((id, n) => outbox.update(id, n === 0 ? { state: "failed", reason: "uncertain delivery" } : { state: "sent" }));
    const name = t.bot.services.directory.group(PG)?.name;
    expect(await wrote("2")).toEqual([`10:00 “${name}”: «Bài mẫu của tuần này đây em nhé.» kèm 2 ảnh (không chắc đã tới)`, `10:00 “${name}”: «Tối nay lớp mình học lúc 20h nhé.»`]);
  }, 120_000);

  it("a student's record tells a mark of his own only where a teacher passed the work on; else it is handed in", async () => {
    const { t, b17 } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const his = { classId: "B1.7", isoWeek: WEEK, kind: "workbook" as const, value: 6.5, source: "bot" as const };
    stores(t).scores.record({ ...his, studentId: b17[0] ?? "" });
    stores(t).scores.record({ ...his, studentId: b17[1] ?? "", returnedAt: vnDate(2026, 12, 22, 21, 0) });
    const record = async (student: string): Promise<string> =>
      JSON.stringify((await t.bot.services.commands.run({ action: "student.open", args: { classId: "B1.7", student }, requester: { kind: "person", zaloId: BQL, threadId: CONTROL }, reason: "test" })).result?.data);
    expect(await record("Ngô Thảo")).toContain("đã nộp lúc");
    expect(await record("Ngô Thảo")).not.toContain("6.5");
    expect(await record("Bùi Khánh")).toContain("6.5");
  }, 120_000);

  it("the groups he is in are counted, kind by kind; one of no class stands apart", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const d = t.bot.services.directory;
    for (const n of [1, 2, 3]) {
      d.upsertGroup({ zaloId: `g-b17-${n}`, name: `B1.7 Bạn ${n}`, memberCount: 3 });
      d.classifyGroup(`g-b17-${n}`, { kind: "private", classId: "B1.7", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    }
    d.upsertGroup({ zaloId: "g-la", name: "Nhóm lạ", memberCount: 3 });
    const open = async (args: Record<string, unknown>): Promise<Record<string, unknown>> =>
      (await t.bot.services.commands.run({ action: "zalo.open", args, requester: { kind: "person", zaloId: BQL, threadId: CONTROL }, reason: "test" })).result?.data as Record<string, unknown>;
    const of = await open({ classId: "B1.7" });
    expect(of.groups).toMatchObject({ "nhóm riêng": { count: 3, names: ["B1.7 Bạn 1", "B1.7 Bạn 2", "B1.7 Bạn 3"] } });
    expect(JSON.stringify(of.groups)).not.toContain("Nhóm lạ");
    expect(JSON.stringify(of.ofNoClass)).toContain("Nhóm lạ");
    expect((await open({})).groups).toMatchObject({ "nhóm riêng": { count: 4 } });
  }, 120_000);

  it("the record of a class he has not started in says that he only drafts there, and what starts him", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const says = async (classId: string, nonce: string): Promise<unknown> =>
      ((await t.bot.services.commands.run({ action: "class.open", args: { classId, nonce }, requester: { kind: "person", zaloId: BQL, threadId: CONTROL }, reason: "test" })).result?.data as Record<string, unknown>).notStarted;
    expect(await says("B2.2", "1")).toBeUndefined();
    t.bot.services.settings.setOverride("outbox", "classes", ["B1.7"], "test", "test");
    expect(await says("B2.2", "2")).toContain("“Vinh bắt đầu với lớp B2.2”");
    expect(await says("B1.7", "3")).toBeUndefined();
  }, 120_000);

  it("a GV asking for every class is refused (by the access table), and still sees their own class's week", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    t.ai.reply(hears(/lop nao dang cham/), relays("progress.overview", { behindOnly: true }));
    t.ai.reply(hears(/lop b2\.2 tuan nay/), { reply: "Kế hoạch đăng rồi, K12 còn mỗi Hiền chưa nộp." });
    await dm(t, GV, "lớp nào đang chậm?");
    await t.flush();
    const refused = textsTo(t, GV).join("\n");
    expect(refused).toContain("không được dùng ở đây");
    expect(refused).not.toMatch(/B1\.7|C1\.2|%/u);

    await dm(t, GV, "lớp B2.2 tuần này thế nào?");
    await t.flush();
    // The class's record lay open before he read the question: no tool had to be picked.
    expect(textsTo(t, GV).at(-1)).toBe("Kế hoạch đăng rồi, K12 còn mỗi Hiền chưa nộp.");
    const read = t.ai.calls.at(-1)?.input.text ?? "";
    expect(read).toContain("HỒ SƠ ĐANG MỞ (class.open)");
    expect(read).toMatch(/"notHandedIn":\["Phạm Minh Hiền"\]/u);
    // Another teacher's class is not opened for them.
    t.ai.reply(hears(/b1\.7/), { reply: "Lớp đó không phải lớp mình." });
    await dm(t, GV, "B1.7 thì sao?");
    await t.flush();
    expect(t.ai.calls.at(-1)?.input.text ?? "").not.toContain("HỒ SƠ ĐANG MỞ");
  }, 120_000);

  it("has the record of the student a colleague speaks of open, and of their class, whichever class came up before; none they may not see", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0), modes: { "family-qa": "auto" } });
    t.ai.reply(hears(/./), { reply: "Dạ." });
    const opened = async (thread: string, who: string, text: string): Promise<string[]> => {
      await (thread === who ? dm(t, who, text) : t.say(thread, who, text, TAG));
      await t.flush();
      return [...(t.ai.calls.at(-1)?.input.text ?? "").matchAll(/HỒ SƠ ĐANG MỞ \((\S+)\):\n(.*)/gu)].map((m) => `${m[1]} ${/"(?:student|classId)":"([^"]+)"/u.exec(m[2] ?? "")?.[1]}`);
    };
    const hien = ["class.open B2.2", "student.open Phạm Minh Hiền"];
    expect(await opened(CONTROL, BQL, "@Linglot lớp C1.2 thế nào rồi?")).toEqual(["class.open C1.2"]);
    expect(await opened(CONTROL, BQL, "@Linglot bài của bạn minh hiền em chấm chưa")).toEqual(hien);
    expect(await opened(CONTROL, BQL, "@Linglot thế bạn ấy nộp K12 chưa")).toEqual(hien);
    expect(await opened(CONTROL, BQL, "@Linglot còn bạn an lớp này?")).toEqual(["class.open B2.2", "student.open Lê An"]);
    expect(await opened(CONTROL, BQL, "@Linglot lớp B1.7 thì sao")).toEqual(["class.open B1.7"]);
    expect(await opened(PG, BQL, "@Linglot bạn ấy nộp bài chưa")).toEqual(hien);
    expect(await opened(GV_C12, GV_C12, "Phạm Minh Hiền nộp bài chưa")).toEqual([]);
  }, 120_000);

  it("a chuyên môn scoped to one level does not see every class", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const LEAD = "lead-b2";
    t.bot.services.directory.grantRole(LEAD, "chuyen_mon", { classId: "B2" });
    t.ai.reply(hears(/lop nao dang cham/), calls("progress.overview", { behindOnly: true }));
    await dm(t, LEAD, "lớp nào đang chậm?");
    await t.flush();
    const all = textsTo(t, LEAD).join("\n");
    expect(all).not.toMatch(/B1\.7|C1\.2/u);
  }, 120_000);

  it("week.summary gives the management the week in a few lines", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    t.ai.reply(hears(/tuan nay on khong/), calls("week.summary"));
    await t.say(CONTROL, BQL, "tuần này ổn không?");
    await t.flush();
    const s = textsTo(t, CONTROL).join("\n");
    expect(s).toContain("Tuần 21/12–27/12, 3 lớp đang học:");
    expect(s).toContain("- Bài đã nộp: 60 % (6/10 lượt bài đã hoặc sắp đến hạn)");
    expect(s).toContain("- Lớp đang chậm: B1.7, C1.2");
  }, 120_000);
});

describe("class-insight: staff.remind", () => {
  it("reads back what waits, sends one direct message to the GV after 'ok', and not twice a day", async () => {
    const { t, b22 } = await start({ at: vnDate(2026, 12, 23, 10, 0), extra: ["handoff"] });
    t.bot.services.db
      .prepare("INSERT INTO f_handoff_waiting (msg_id, thread_id, class_id, student_id, sender_id, at, state) VALUES (?, ?, ?, ?, ?, ?, 'waiting')")
      .run("m-parent-1", PG, "B2.2", b22[0], PARENT, vnDate(2026, 12, 23, 8, 0).toISOString());
    // Run straight, as the feature does it: the chat's own read-back of the tool is a separate matter from the one this feature asks.
    const remind = () => t.bot.services.commands.run({ action: "staff.remind", args: { classId: "B2.2" }, requester: { kind: "person", zaloId: BQL, threadId: CONTROL }, reason: "test" });
    await remind();
    await t.flush();
    expect(textsTo(t, GV)).toEqual([]);
    expect(textsTo(t, BQL).join("\n")).toContain("nhắn riêng giáo viên lớp B2.2 nhắc: trả lời 1 tin của phụ huynh đang chờ. Đúng không ạ?");
    await dm(t, BQL, "ok");
    await t.flush();
    const sent = textsTo(t, GV);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("lớp B2.2 còn việc đang chờ");
    expect(sent[0]).toContain("trả lời 1 tin của phụ huynh đang chờ");

    const again = await remind();
    await t.flush();
    expect(again.result?.messageVi).toContain("lúc 10:00 hôm nay rồi");
    expect(textsTo(t, GV)).toHaveLength(1);
  }, 120_000);
});

describe("class-insight: taking back what he sent", () => {
  it("two answers of one minute are two: he picks the one they mean by its seconds, and the other one stays", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const TG = "g-gv-b2-2";
    t.bot.services.directory.upsertGroup({ zaloId: TG, name: "GV B2.2", memberCount: 4 });
    t.bot.services.directory.classifyGroup(TG, { kind: "teachers", classId: "B2.2", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    for (const text of ["Dạ em ghi rồi ạ.", "Dạ bảng đây ạ."]) {
      t.bot.services.outbox.enqueue({ threadId: TG, threadKind: "group", text }, { priority: 1, idempotencyKey: text, feature: "core-pipeline", correlationId: text });
      await t.run(20_000);
      await t.flush();
    }
    expect(textsTo(t, TG)).toHaveLength(2);
    const unsend = async (args: Record<string, unknown>) =>
      (await t.bot.services.commands.run({ action: "zalo.unsend", args, requester: { kind: "person", zaloId: GV, threadId: TG }, reason: "test" })).result?.data as { ok?: boolean; sendings?: string[] } | undefined;
    const asked = await unsend({});
    expect(asked).toMatchObject({ ok: false });
    expect(asked?.sendings).toEqual([expect.stringMatching(/^10:00:\d\d 23\/12: Dạ bảng đây ạ\.$/u), expect.stringMatching(/^10:00:\d\d 23\/12: Dạ em ghi rồi ạ\.$/u)]);
    expect((await unsend({ time: "10:00" }))?.sendings).toEqual(asked?.sendings);
    expect(t.channel.unsent).toEqual([]);
    await unsend({ time: asked?.sendings?.[0]?.split(": ")[0] });
    const last = t.bot.services.db.prepare("SELECT sent_msg_id AS id FROM outbox WHERE idempotency_key LIKE 'Dạ bảng đây ạ.%'").get() as { id: string };
    expect(t.channel.unsent.map((x) => x.msgId)).toEqual([last.id]);
  }, 60_000);
});

describe("class-insight: pinning what somebody gives him", () => {
  it("puts the words to the top of the group they were said in, with a 👍 and no question; where he may not pin they go as a message and he says so", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const TG = "g-gv-b2-2";
    t.bot.services.directory.upsertGroup({ zaloId: TG, name: "GV B2.2", memberCount: 4 });
    t.bot.services.directory.classifyGroup(TG, { kind: "teachers", classId: "B2.2", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    t.ai.reply(hears(/ghim giup/), (i: AiInput) => ({ tools: [resultsOf(i).length === 0 ? { action: "zalo.pin", args: { text: "Thứ 6 thi giữa kỳ, 19h có mặt." } } : { action: "just_like", args: {} }] }));
    await t.say(TG, GV, "@Linglot ghim giúp chị: Thứ 6 thi giữa kỳ, 19h có mặt.", TAG);
    await t.flush();
    expect(t.channel.notes.map((n) => [n.threadId, n.text])).toEqual([[TG, "Thứ 6 thi giữa kỳ, 19h có mặt."]]);
    expect([textsTo(t, TG), t.channel.reactions.length]).toEqual([[], 1]);
    // "Gỡ xuống" takes the note away, as it does with a message.
    await t.bot.services.commands.run({ action: "zalo.unsend", args: {}, requester: { kind: "person", zaloId: GV, threadId: TG }, reason: "test" });
    expect(t.channel.notes).toEqual([]);
    t.channel.pinsNot.add(CONTROL);
    await t.say(CONTROL, BQL, "@Linglot ghim giúp cô: Thứ 6 thi giữa kỳ, 19h có mặt.", TAG);
    await t.flush();
    expect(textsTo(t, CONTROL)).toEqual(["Thứ 6 thi giữa kỳ, 19h có mặt.", "Nhóm này không cho em ghim nên em gửi thành tin ạ. Trưởng nhóm bật cho thành viên ghim, hoặc cho Linglot làm phó nhóm thì em ghim được."]);
    expect(t.channel.notes).toEqual([]);
  }, 60_000);

  it("pins nothing where families read, nor in the centre-wide staff group, whoever asks", async () => {
    const { t } = await start({ at: vnDate(2026, 12, 23, 10, 0) });
    const d = t.bot.services.directory;
    const pin = async (threadId: string): Promise<unknown> => {
      const out = await t.bot.services.commands.run({ action: "zalo.pin", args: { text: "Mai nghỉ" }, requester: { kind: "person", zaloId: BQL, threadId }, reason: "test" });
      await t.flush();
      return out.result?.data;
    };
    for (const [id, kind] of [["g-main", "main"], ["g-11", "one_to_one"], ["g-online", "staff"]] as const) {
      d.upsertGroup({ zaloId: id, name: id, memberCount: 9 });
      d.classifyGroup(id, { kind, ...(kind === "staff" ? {} : { classId: "B2.2" }), confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    }
    for (const where of ["g-main", "g-11", "g-online", PG, BQL, "g-nobody-knows"]) expect(await pin(where), where).toMatchObject({ ok: false, why: "chỉ ghim được ở nhóm giáo viên, nhóm vận hành và nhóm thử" });
    expect([t.channel.notes, t.channel.sent]).toEqual([[], []]);
    expect(await pin("test")).toMatchObject({ ok: true });
    expect(t.channel.notes.map((n) => n.threadId)).toEqual(["test"]);
  }, 60_000);
});

describe("class-insight: pieces", () => {
  it("migrations are additive and use the feature's own tables", () => {
    for (const m of classInsightMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

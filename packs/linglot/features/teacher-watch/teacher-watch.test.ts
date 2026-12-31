import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type IncomingEvent, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import type { Ctx } from "../../src/common.js";
import { ClassStore, createLinglotPack, SessionCalendar, StudentStore, SubmissionStore, WeekStore, type Slot } from "../../src/index.js";
import { NoticeStore } from "../../src/domain/notices.js";
import { ScoreStore } from "../../src/domain/scores.js";
import { TeacherTasks, type TeacherTask } from "../../src/domain/teacher-tasks.js";
import { FakeSheets } from "../../test/fixtures/fake-sheets.js";
import { LINK_RULE } from "./engine.js";
import { nextStep } from "./follow-up.js";
import { teacherWatchMigrations } from "./migrations.js";
import { REPORT_RULE } from "./report.js";
import { attendanceOf, hasDate } from "./sheet-check.js";
import { WATCH_DEFAULTS } from "./settings.js";

const FEATURE = "teacher-watch";
const CLASS = "B1.9";
const GV = "u-gv-lan";
const TA = "u-ta-mai";
const PARENT = "u-ph-1";
const MAIN = "g-chinh";
const TEACHERS = "g-gv";
const CONTROL = "control";
const SHEET = "sheet-b1-9";
/** B1.9 on Tuesday and Friday, 20:00 to 21:45; the first lesson of the course on Tuesday 22/12. */
const TUE = `${CLASS}-2026-12-22-2000`;
const FRI = `${CLASS}-2026-12-25-2000`;
const ROOM = "https://us02web.zoom.us/j/81234567890?pwd=abcDEF";
const REC = "https://us02web.zoom.us/rec/share/AbC123xyz";
const report = (o: { head?: string; body?: string; record?: string } = {}): string =>
  [o.head ?? `BÁO CÁO BUỔI HỌC – LỚP ${CLASS}`, "1. Sĩ số: 4/4", `2. Nội dung: ${o.body ?? "Unit 5 – Reading"}`, "3. Bài tập: Workbook trang 40", ...(o.record === undefined ? [] : [`4. Record: ${o.record}`]), "5. Buổi sau: Unit 6"].join("\n");

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const classes = (t: TestBot) => new ClassStore({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, emit: () => {} });
const calendar = (t: TestBot) => new SessionCalendar({ db: t.bot.services.db, clock: t.clock, classes: classes(t), emit: () => {} });
const tasks = (t: TestBot) => new TeacherTasks({ db: t.bot.services.db, clock: t.clock });

type Options = { mode?: Mode; modes?: Record<string, Mode>; start?: Date; ta?: boolean; teacherGroup?: boolean; slots?: Slot[]; sheet?: Record<string, string[][]>; confirmedMain?: boolean };
async function start(o: Options = {}): Promise<TestBot> {
  const t = (tb = await createTestBot({
    pack: createLinglotPack({ sheets: new FakeSheets({ [SHEET]: o.sheet ?? {} }) }),
    start: o.start ?? vnDate(2026, 12, 22, 19, 0),
    enabled: [FEATURE, "control-room", ...Object.keys(o.modes ?? {})],
    modes: { [FEATURE]: o.mode ?? "auto", ...o.modes },
    heartbeatMs: 3_600_000,
  }));
  const d = t.bot.services.directory;
  const group = (id: string, name: string, kind: "main" | "teachers", source: "person" | "rule"): void => {
    d.upsertGroup({ zaloId: id, name, memberCount: 4 });
    d.classifyGroup(id, { kind, classId: CLASS, confidence: 1, evidence: { source, detail: "test", at: t.clock.now() } });
  };
  group(MAIN, `${CLASS} NHÓM CHÍNH`, "main", o.confirmedMain === false ? "rule" : "person");
  if (o.teacherGroup !== false) group(TEACHERS, `GV ${CLASS}`, "teachers", "person");
  const c = classes(t);
  c.upsert(CLASS, { gvId: GV, startDate: "2026-12-22", ...(o.ta ? { ta: TA } : {}), ...(o.sheet ? { sheetId: SHEET } : {}) }, "test");
  c.setSlots(CLASS, o.slots ?? [{ weekday: 2, start: "20:00", durationMin: 105 }, { weekday: 5, start: "20:00", durationMin: 105 }], "2026-11-02", "test");
  calendar(t).generate(CLASS, "2026-12-21", 14);
  t.bot.services.db.prepare("INSERT INTO p_linglot_staff_names (person_id, name, title, set_by, set_at) VALUES (?, 'Lan', 'cô', 'test', '')").run(GV);
  return t;
}

const sentTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const toTeachers = (t: TestBot): string[] => sentTo(t, TEACHERS);
const lapses = (t: TestBot, rule: string): { subject_key: string; shadow: number; evidence: string }[] =>
  t.bot.services.db.prepare("SELECT subject_key, shadow, evidence FROM p_linglot_lapses WHERE rule = ?").all(rule) as { subject_key: string; shadow: number; evidence: string }[];

/** Moves the clock to a Vietnam time of December 2026, sending what falls due. */
async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
}
const post = (t: TestBot, text: string, o: Partial<IncomingEvent> = {}) => t.say(MAIN, GV, text, o);
/** The message id of the last thing Vinh sent to the teachers. */
const lastId = (t: TestBot): string =>
  (t.bot.services.db.prepare("SELECT sent_msg_id AS id FROM outbox WHERE thread_id = ? AND state = 'sent' ORDER BY sent_at DESC, seq DESC LIMIT 1").get(TEACHERS) as { id: string }).id;
async function react(t: TestBot, by: string, targetMsgId: string, emoji: string): Promise<void> {
  t.channel.deliver({ kind: "reaction", threadId: TEACHERS, senderId: by, reaction: { emoji, targetMsgId } });
  await t.run(0);
}

const LINK_ASK = "Cô Lan ơi, lớp B1.9 học lúc 20:00 hôm nay mà em chưa thấy link phòng học trên nhóm chính. Cô gửi link giúp em nhé.";
const REPORT_ASK = "Cô Lan ơi, em chưa thấy báo cáo buổi học hôm nay của lớp B1.9 trên nhóm chính. Cô gửi giúp để phụ huynh nắm được bài nhé.";
const RECORD_ASK = "Cô Lan ơi, em chưa thấy link record trong báo cáo buổi học hôm nay của lớp B1.9. Cô bổ sung giúp để học viên xem lại nhé.";
const SEEN = "Cô Lan ơi, cô đã nhận được tin nhắn chưa ạ? (nhờ gửi đáp án trang 12)";
const AGAIN = "Cô Lan ơi, em nhắc lại việc này với ạ: gửi báo cáo buổi học ngày 22/12 lớp B1.9 lên nhóm chính. Cô làm sớm giúp em nhé.";

describe("before a lesson (BS-11)", () => {
  const students = (t: TestBot) => new StudentStore(t.bot.services.db, t.clock);
  const join = (t: TestBot, ...names: string[]) => students(t).addMany(CLASS, names.map((name, i) => ({ name, row: 20 + i })));
  /** A class of seven, known since the evening before the first lesson; the last one was put on the list a little later. */
  const running = async (o: Options = {}): Promise<TestBot> => {
    const t = await start({ start: vnDate(2026, 12, 21, 23, 30), ...o });
    t.bot.services.settings.setOverride(FEATURE, "beforeLesson.first", 3, "test", "test");
    students(t).addMany(CLASS, ["Lê An", "Trần Bình", "Vũ Chi", "Đỗ Dương", "Hồ Giang", "Mai Khôi"].map((name, i) => ({ name, row: i + 1 })));
    await until(t, 21, 23, 40);
    join(t, "Phan Oanh");
    await until(t, 22, 10, 30);
    return t;
  };
  const about = (t: TestBot, re: RegExp): string[] => toTeachers(t).filter((x) => re.test(x));
  const welcome = (name: string, first: string): string =>
    `Cô Lan ơi, lớp B1.9 có bạn mới: ${name}. Các bước khi nhận bạn mới, cô làm giúp em nhé:\n1. Chào phụ huynh và bạn trong nhóm riêng.\n2. Gửi tài liệu, file sách, hướng dẫn làm bài và nộp bài.\n3. Buổi đầu, ${first}, giữ bạn ở lại 5 phút để hướng dẫn cách nộp bài tập của trung tâm.\n4. Hai buổi sau, để ý xem bạn học có tốt không, có hòa nhập được với lớp không.`;
  const WELCOME = welcome("Gia Hưng", "thứ 3 (22/12)");

  it("a new student: the welcome, the first lesson, the two after it, then who stays, which a heart does not answer", async () => {
    const t = await running();
    join(t, "Gia Hưng");
    await until(t, 22, 10, 32);
    expect(toTeachers(t)).toEqual([WELCOME]);
    await react(t, GV, lastId(t), "❤");
    expect(tasks(t).openTasks()).toEqual([]);
    await until(t, 22, 19, 44);
    expect(toTeachers(t)).toEqual([WELCOME]);
    await until(t, 22, 19, 46);
    expect(toTeachers(t).at(-1)).toBe("Cô Lan ơi, 15 phút nữa lớp B1.9 học. Đây là buổi đầu của Gia Hưng: cuối buổi giữ bạn ở lại 5 phút để hướng dẫn cách nộp bài tập của trung tâm giúp em nhé.");
    await t.restart();
    await until(t, 25, 19, 46);
    expect(toTeachers(t).at(-1)).toBe("Cô Lan ơi, 15 phút nữa lớp B1.9 học. Cô để ý giúp em Gia Hưng (buổi thứ 2): bạn học có tốt không, có hòa nhập được với lớp không nhé.");
    await until(t, 29, 19, 46);
    expect(toTeachers(t).at(-1)).toContain("Gia Hưng (buổi thứ 3)");
    expect(about(t, /chốt sĩ số/u)).toEqual([]);
    await until(t, 30, 12, 0);
    expect(about(t, /chốt sĩ số/u)).toEqual(["Cô Lan ơi, Gia Hưng học lớp B1.9 được 3 buổi rồi ạ. Bạn có theo kịp và học chính thức luôn không? Cô trả lời giúp em để chốt sĩ số nhé."]);
    const open = () => tasks(t).openTasks().filter((x) => x.key.includes("who-stays")).length;
    await react(t, GV, (t.bot.services.db.prepare("SELECT sent_msg_id AS id FROM outbox WHERE idempotency_key LIKE '%who-stays%'").get() as { id: string }).id, "❤");
    expect(open()).toBe(1);
    await t.say(TEACHERS, GV, "Hưng theo được, học chính thức em nhé");
    expect(open()).toBe(0);
    expect(about(t, /bạn mới|buổi đầu/u)).toHaveLength(2);
  }, 120_000);

  it("one more joins minutes after his last word to the teachers: he does not wait the usual hour", async () => {
    const t = await running();
    join(t, "Gia Hưng");
    await until(t, 22, 10, 32);
    join(t, "Kiều Vân");
    await until(t, 22, 10, 33);
    expect(about(t, /Kiều Vân/u)).toEqual([]);
    await until(t, 22, 10, 36);
    expect(about(t, /Kiều Vân/u)).toEqual([welcome("Kiều Vân", "thứ 3 (22/12)")]);
    // On a day off as well: somebody is at it right now. The lesson named is the first after the break.
    classes(t).addBreak(CLASS, "2026-12-22", "2026-12-23", "Nghỉ", "test");
    join(t, "Hà My");
    await until(t, 22, 10, 41);
    expect(about(t, /Hà My/u)).toEqual([welcome("Hà My", "thứ 6 (25/12)")]);
  }, 120_000);

  it("joined a few minutes before the lesson: one message with both; a lesson the student is off for does not count; a new list of the class is nobody new", async () => {
    const t = await running();
    await until(t, 22, 19, 50);
    const [hung] = join(t, "Gia Hưng");
    await until(t, 22, 19, 53);
    expect(about(t, /Gia Hưng/u)).toEqual(["Cô Lan ơi, 9 phút nữa lớp B1.9 học. Đây là buổi đầu của Gia Hưng: cô chào bạn, gửi tài liệu và file sách, cuối buổi giữ bạn ở lại 5 phút để hướng dẫn cách nộp bài tập của trung tâm giúp em nhé."]);
    t.bot.services.db.prepare("INSERT INTO p_linglot_absences (session_id, student_id, class_id, present, excused, set_by, set_at) VALUES (?, ?, ?, 0, 1, 'test', '')").run(FRI, hung?.id, CLASS);
    // In a group of her own since the day before: she was in the class, and only the list did not have her.
    const d = t.bot.services.directory;
    d.upsertGroup({ zaloId: "g-tu", name: "B1.9 Minh Tú", memberCount: 4 });
    await until(t, 23, 9, 0);
    const [tu] = join(t, "Minh Tú");
    d.classifyGroup("g-tu", { kind: "private", classId: CLASS, subjectId: tu?.id ?? "", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    await until(t, 24, 10, 0);
    join(t, "Bảo Lâm", "Cao Minh", "Đinh Ngọc", "Quách Nhi", "Tạ Phúc", "Lý Quân", "Ngô Sơn", "Hà My", "Kiều Vân");
    await until(t, 25, 20, 30);
    expect(about(t, /Gia Hưng/u)).toHaveLength(1);
    await until(t, 29, 19, 46);
    expect(about(t, /Gia Hưng/u).at(-1)).toContain("Gia Hưng (buổi thứ 2)");
    expect(about(t, /Bảo Lâm|Minh Tú|Phan Oanh/u)).toEqual([]);
  }, 120_000);

  it("a class that is really new is watched as a whole and its headcount asked for; a second course of a class is not new", async () => {
    const plan = (t: TestBot, heading: string): void => {
      new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).upsert(CLASS, "2026-W52", { startDate: "2026-12-21", planText: heading }, "test");
      calendar(t).applyPlan(CLASS, { monday: "2026-12-21", days: [{ date: "2026-12-22", lessons: [{ start: "20:00", n: 2 }] }, { date: "2026-12-25", lessons: [{ start: "20:00", n: 3 }] }] });
    };
    const t = await running();
    plan(t, "KẾ HOẠCH TUẦN 1 LỚP B1.9 (21/12 - 27/12)");
    await until(t, 22, 19, 46);
    expect(toTeachers(t)).toEqual(["Cô Lan ơi, 15 phút nữa lớp B1.9 học. Đây là buổi 2 của lớp mới: cô theo dõi cả lớp giúp em, bạn nào còn non thì mình chuyển lớp thấp hơn hoặc cho rút khỏi khóa sớm nhé."]);
    await until(t, 26, 12, 0);
    expect(about(t, /để chốt sĩ số/u)).toEqual(["Cô Lan ơi, lớp mới B1.9 học được 3 buổi rồi ạ. Bạn nào học chính thức, bạn nào nên chuyển lớp thấp hơn hoặc rút khỏi khóa? Cô trả lời giúp em để chốt sĩ số nhé."]);
    await t.close();
    const t2 = await running();
    plan(t2, "ĐỢT 2: KẾ HOẠCH TUẦN 1 LỚP B1.9 (21/12 - 27/12)");
    await until(t2, 26, 12, 0);
    expect(about(t2, /lớp mới|phút nữa|sĩ số/u)).toEqual([]);
  }, 120_000);

  it("(every) also a lesson with nothing new in it", async () => {
    const t = await running();
    t.bot.services.settings.setOverride(FEATURE, "beforeLesson.every", true, "test", "test");
    t.bot.services.settings.setOverride(FEATURE, "beforeLesson.first", 0, "test", "test");
    join(t, "Gia Hưng");
    await until(t, 22, 19, 46);
    expect(toTeachers(t)).toEqual(["Cô Lan ơi, 15 phút nữa lớp B1.9 học. Cô chuẩn bị vào lớp giúp em nhé."]);
  }, 60_000);

  it("who asked to be away is named in it, not in a message of its own", async () => {
    const t = await running({ modes: { "late-students": "auto" } });
    t.bot.services.settings.setOverride(FEATURE, "beforeLesson.every", true, "test", "test");
    t.bot.services.settings.setOverride(FEATURE, "beforeLesson.first", 0, "test", "test");
    const id = (join(t, "Gia Hưng")[0] as { id: string }).id;
    new NoticeStore({ db: t.bot.services.db, emit: () => {} }).add({ kind: "absence", threadId: "x", studentId: id, classId: CLASS, text: "Tối nay con nghỉ ạ", at: vnDate(2026, 12, 22, 18, 0) });
    await until(t, 22, 19, 50);
    expect(toTeachers(t)).toEqual(["Cô Lan ơi, 15 phút nữa lớp B1.9 học, hôm nay Gia Hưng xin nghỉ. Cô chuẩn bị vào lớp giúp em nhé."]);
  }, 60_000);
});

describe("the lesson link", () => {
  it("none at 5 minutes before: the main teacher is tagged in the teacher group once, across a restart", async () => {
    const t = await start();
    await until(t, 22, 19, 54);
    expect(toTeachers(t)).toEqual([]);
    await until(t, 22, 19, 56);
    expect(toTeachers(t)).toEqual([LINK_ASK]);
    expect(t.channel.sent.at(-1)?.mentionIds).toEqual([GV]);
    await t.restart();
    // The link arrives late: a fact for the management, and nobody is told a second time.
    await post(t, ROOM);
    await until(t, 22, 21, 40);
    expect(toTeachers(t)).toEqual([LINK_ASK]);
    expect(lapses(t, LINK_RULE).map((l) => [l.subject_key, l.shadow])).toEqual([[TUE, 0]]);
    expect([sentTo(t, MAIN), sentTo(t, GV)]).toEqual([[], []]);
  });

  it("on time: nothing; a parent's link does not count; a link sent as a card does", async () => {
    const t = await start();
    await t.say(MAIN, PARENT, `Con vào link này ạ ${ROOM}`);
    expect(calendar(t).get(TUE)?.zoomLinkAt).toBeUndefined();
    await post(t, "", { attachments: [{ kind: "link", refId: "l-1", url: ROOM }] });
    await until(t, 22, 21, 40);
    expect(calendar(t).get(TUE)?.zoomLinkAt).toBeDefined();
    expect(toTeachers(t)).toEqual([]);
    expect(lapses(t, LINK_RULE)).toEqual([]);
  });

  it("a cancelled lesson, and a class whose main group nobody confirmed, are not asked about", async () => {
    const t = await start();
    calendar(t).cancel(TUE, "nghỉ", "test");
    await until(t, 23, 9, 0);
    expect(toTeachers(t)).toEqual([]);
    await t.close();
    const t2 = await start({ confirmedMain: false });
    await until(t2, 23, 9, 0);
    expect(toTeachers(t2)).toEqual([]);
    expect(lapses(t2, REPORT_RULE)).toEqual([]);
  });

  it("(shadow) drafts only, facts marked shadow, no task to follow up; (off) nothing", async () => {
    const t = await start({ mode: "shadow" });
    await until(t, 23, 12, 0);
    expect(toTeachers(t)).toEqual([]);
    const drafts = t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = 'draft' AND feature = ? AND thread_id = ?").get(FEATURE, TEACHERS);
    expect(drafts).toEqual({ n: 2 });
    expect(lapses(t, REPORT_RULE).map((l) => l.shadow)).toEqual([1]);
    expect(tasks(t).openTasks()).toEqual([]);
    await t.close();
    const t2 = await start({ mode: "off" });
    await until(t2, 23, 12, 0);
    expect([toTeachers(t2), lapses(t2, REPORT_RULE)]).toEqual([[], []]);
  });
});

/** After a lesson whose link came on time. */
async function afterLesson(o: Options = {}): Promise<TestBot> {
  const t = await start(o);
  await post(t, ROOM);
  return t;
}

describe("the lesson report", () => {
  it("59 minutes after the lesson is in time: no message", async () => {
    const t = await afterLesson();
    await until(t, 22, 22, 44);
    await post(t, report({ record: REC }));
    await until(t, 23, 12, 0);
    expect(toTeachers(t)).toEqual([]);
    expect(lapses(t, REPORT_RULE)).toEqual([]);
    expect(calendar(t).get(TUE)).toMatchObject({ status: "held", recordingUrl: REC });
    // The plan sets the homework now, not the report.
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM p_linglot_assignments").get()).toEqual({ n: 0 });
  });

  it("a 20:00 lesson across the night: asked at 22:45, again at 07:00, the operations group at 09:00; each once, across restarts", async () => {
    const t = await afterLesson();
    await until(t, 22, 22, 44);
    expect(toTeachers(t)).toEqual([]);
    await until(t, 22, 22, 46);
    expect(toTeachers(t)).toEqual([REPORT_ASK]);
    await t.restart();
    await until(t, 23, 6, 59);
    expect(toTeachers(t)).toEqual([REPORT_ASK]);
    // "Đã nhận được tin nhắn chưa" (23:45) and the 8-hour reminder (06:45) both waited for 07:00: one message.
    await until(t, 23, 7, 1);
    expect(toTeachers(t)).toEqual([REPORT_ASK, AGAIN]);
    await t.restart();
    await until(t, 23, 8, 59);
    expect(sentTo(t, CONTROL).filter((x) => x.includes("hai lần"))).toEqual([]);
    await until(t, 23, 9, 2);
    const told = sentTo(t, CONTROL).filter((x) => x.includes("hai lần"));
    expect(told).toEqual(["Lớp B1.9: em đã nhắc cô Lan hai lần mà chưa thấy xong:\n- gửi báo cáo buổi học ngày 22/12 lớp B1.9 lên nhóm chính\nEm báo để mọi người nắm ạ."]);
    expect(lapses(t, REPORT_RULE).map((l) => l.subject_key)).toEqual([TUE]);
    // The report comes at last, naming its day: the task closes and the fact gets its time.
    await post(t, report({ head: `BÁO CÁO BUỔI HỌC – LỚP ${CLASS} – 22/12`, record: REC }));
    expect(tasks(t).openTasks()).toEqual([]);
    expect(lapses(t, REPORT_RULE)[0]?.evidence).toContain("09:02 23/12");
    await until(t, 24, 12, 0);
    expect(toTeachers(t)).toHaveLength(2);
    expect(sentTo(t, CONTROL).filter((x) => x.includes("hai lần"))).toHaveLength(1);
  }, 60_000);

  it("off at the time and back in the middle of the night: the first request waits for the morning", async () => {
    const t = await afterLesson();
    await t.bot.stop();
    await t.clock.advance(vnDate(2026, 12, 23, 1, 0).getTime() - t.clock.now().getTime());
    await t.restart();
    await until(t, 23, 6, 59);
    expect(toTeachers(t)).toEqual([]);
    await until(t, 23, 7, 1);
    expect(toTeachers(t)).toEqual([REPORT_ASK.replace("hôm nay", "hôm qua")]);
  });

  it("no recording link: asked 5 minutes after the report; one sent apart, before or after it, is enough", async () => {
    const t = await afterLesson();
    await until(t, 22, 21, 50);
    await post(t, report());
    await until(t, 22, 21, 54);
    expect(toTeachers(t)).toEqual([]);
    await until(t, 22, 21, 56);
    expect(toTeachers(t)).toEqual([RECORD_ASK]);
    await post(t, "https://drive.google.com/file/d/abc/view");
    expect(calendar(t).get(TUE)?.recordingUrl).toBe("https://drive.google.com/file/d/abc/view");
    expect(tasks(t).openTasks()).toEqual([]);
    await t.close();
    for (const order of ["before", "after"]) {
      const t2 = await afterLesson();
      await until(t2, 22, 21, 50);
      if (order === "before") await post(t2, `Link record đây ạ: ${REC}`);
      await post(t2, report());
      await until(t2, 22, 21, 53);
      if (order === "after") await post(t2, `Link record đây ạ: ${REC}`);
      await until(t2, 23, 12, 0);
      expect(toTeachers(t2)).toEqual([]);
      await t2.close();
    }
  }, 60_000);

  it("a link to something else is not a recording; one at the end of the report is", async () => {
    const t = await afterLesson();
    await until(t, 22, 21, 50);
    await post(t, `${report()}\nhttps://drive.google.com/file/d/xyz/view`);
    expect(calendar(t).get(TUE)?.recordingUrl).toBe("https://drive.google.com/file/d/xyz/view");
    await t.close();
    const t2 = await afterLesson();
    await until(t2, 22, 21, 50);
    await post(t2, "Các em làm thêm bài nghe ở đây nhé https://youtu.be/abc");
    expect(calendar(t2).get(TUE)?.recordingUrl).toBeUndefined();
  });

  it("a wrong date or number is asked about at once; the report still counts; a word from the teacher ends it", async () => {
    const t = await afterLesson();
    await until(t, 22, 21, 50);
    await post(t, report({ head: `BÁO CÁO BUỔI HỌC 3 – LỚP ${CLASS} – 21/12`, record: REC }));
    await t.flush();
    expect(toTeachers(t)).toEqual(["Cô Lan ơi, báo cáo lớp B1.9 vừa gửi ghi ngày 21/12, buổi 3, mà theo lịch em có thì là ngày 22/12, buổi 1. Cô xem lại giúp em nhé."]);
    expect(calendar(t).get(TUE)?.status).toBe("held");
    await t.say(TEACHERS, GV, "ừ cô gõ nhầm");
    expect(tasks(t).openTasks()).toEqual([]);
    await until(t, 23, 12, 0);
    expect(toTeachers(t)).toHaveLength(1);
  });

  it("says so when the number it goes by stands in the plan of the class's file", async () => {
    const t = await afterLesson();
    calendar(t).applyPlan(CLASS, { monday: "2026-12-21", days: [{ date: "2026-12-22", lessons: [{ start: "20:00", n: 19 }] }] });
    await until(t, 22, 21, 50);
    await post(t, report({ head: "BÁO CÁO BUỔI 15", record: REC }));
    await t.flush();
    expect(toTeachers(t)).toEqual(["Cô Lan ơi, báo cáo lớp B1.9 vừa gửi ghi buổi 15, mà theo lịch em có thì là buổi 19 (số ghi trong tab KẾ HOẠCH). Cô xem lại giúp em nhé."]);
  });

  it("last lesson's heading on a new report: it goes to the new lesson; the same report sent again goes to none", async () => {
    const t = await afterLesson();
    const head = `BÁO CÁO BUỔI HỌC 1 – LỚP ${CLASS} – 22/12`;
    await until(t, 22, 21, 50);
    await post(t, report({ head, record: REC }));
    await t.clock.leap(69 * 3_600_000);
    await until(t, 25, 19, 30);
    await post(t, ROOM);
    await until(t, 25, 21, 50);
    await post(t, report({ head, record: REC }));
    expect(calendar(t).get(FRI)?.status).toBe("planned");
    await post(t, report({ head, body: "Unit 6 – Listening", record: REC }));
    await t.flush();
    expect(calendar(t).get(FRI)?.status).toBe("held");
    expect(toTeachers(t).at(-1)).toContain("ghi ngày 22/12, buổi 1, mà theo lịch em có thì là ngày 25/12, buổi 2");
    // Sent again with the right heading: nothing more to ask.
    await post(t, report({ head: `BÁO CÁO BUỔI HỌC 2 – LỚP ${CLASS} – 25/12`, body: "Unit 6 – Listening", record: REC }));
    expect(tasks(t).openTasks()).toEqual([]);
  });

  it("a teacher who numbers lessons another way is asked once, not after every lesson", async () => {
    const t = await afterLesson();
    await until(t, 22, 21, 50);
    await post(t, report({ head: "BÁO CÁO BUỔI 11", record: REC }));
    await t.say(TEACHERS, GV, "đúng rồi em, lớp tính từ khóa trước");
    await t.clock.leap(69 * 3_600_000);
    await until(t, 25, 19, 30);
    await post(t, ROOM);
    await until(t, 25, 21, 50);
    await post(t, report({ head: "BÁO CÁO BUỔI 12", body: "Unit 6", record: REC }));
    await t.flush();
    expect(calendar(t).get(FRI)?.status).toBe("held");
    expect(toTeachers(t)).toHaveLength(1);
  });

  it("a report sent as a picture counts; another picture does not, and none is looked at once the report is there", async () => {
    const t = await afterLesson();
    const picture = (n: number) => ({ attachments: [{ kind: "photo" as const, refId: `r${n}`, url: `https://photo.example.test/r${n}.jpg` }] });
    await until(t, 22, 21, 50);
    t.ai.reply(/trang sách/u, { report: false, confidence: 0.95 });
    t.ai.reply(/báo cáo đây/u, { report: true, confidence: 0.95, text: "BÁO CÁO BUỔI HỌC 1 (22/12)\nSĩ số: 4/4\nNội dung: Unit 9 - Reading\nDặn dò: Ghi từ mới vào vở\nRecord: bổ sung sau\nBuổi sau: Unit 10" });
    for (const n of [1, 2, 3]) t.channel.addMedia(`r${n}`, Buffer.from([0xff, 0xd8, 0xff, 0xe0, n]), "image/jpeg");
    await post(t, "trang sách nhé", picture(1));
    expect(calendar(t).get(TUE)?.status).toBe("planned");
    await post(t, "báo cáo đây ạ", picture(2));
    expect(calendar(t).reportOf(TUE)?.fields).toMatchObject({ headcount: { present: 4, total: 4 }, content: "Unit 9 - Reading", attachments: 0 });
    const calls = t.ai.calls.length;
    await post(t, "thêm ảnh lớp", picture(3));
    expect(t.ai.calls.length).toBe(calls);
    await until(t, 22, 23, 0);
    expect(toTeachers(t)).toEqual([RECORD_ASK]);
    expect(lapses(t, REPORT_RULE)).toEqual([]);
  });

  describe("a picture that comes while the AI is away", () => {
    async function away(): Promise<TestBot> {
      const t = await afterLesson();
      t.ai.reply(/báo cáo đây/u, { report: true, confidence: 0.95, text: "BÁO CÁO BUỔI HỌC 1 (22/12)\nSĩ số: 4/4\nNội dung: Unit 9 - Reading\nDặn dò: Ghi từ mới vào vở" });
      t.ai.failWith(Object.assign(new Error("HTTP 402"), { name: "AiUnavailableError", called: true, away: true }));
      t.channel.addMedia("r1", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]), "image/jpeg");
      await until(t, 22, 21, 50);
      await post(t, "báo cáo đây ạ", { attachments: [{ kind: "photo", refId: "r1", url: "https://photo.example.test/r1.jpg" }] });
      await until(t, 22, 22, 47);
      await t.clock.leap(10 * 3_600_000);
      await until(t, 23, 9, 0);
      expect(toTeachers(t)).toEqual([]);
      expect(lapses(t, REPORT_RULE)).toEqual([]);
      return t;
    }

    it("is read once it is back, and the report counts from when it was sent", async () => {
      const t = await away();
      t.ai.recover();
      await until(t, 23, 9, 2);
      // The job reads the photo's file on its own time, which the test's clock does not wait for.
      await vi.waitFor(() => expect(calendar(t).reportOf(TUE)).toMatchObject({ receivedAt: vnDate(2026, 12, 22, 21, 50), fields: { content: "Unit 9 - Reading" } }), 10_000);
      await until(t, 23, 9, 5);
      expect(toTeachers(t)).toEqual([RECORD_ASK.replace("hôm nay", "hôm qua")]);
      expect(lapses(t, REPORT_RULE)).toEqual([]);
    });

    it("is given up after 20 hours: then the report is asked for", async () => {
      const t = await away();
      await t.clock.leap(8.7 * 3_600_000);
      await until(t, 23, 17, 55);
      // The job reads the photo's file on its own time; the minute after that asks.
      await vi.waitFor(async () => {
        await t.run(60_000);
        expect(toTeachers(t)).toEqual([REPORT_ASK.replace("hôm nay", "hôm qua")]);
      }, 10_000);
    });
  });

  it("students rated together: the model gives each their stars; a name the report does not have is dropped", async () => {
    const t = await afterLesson();
    await until(t, 22, 21, 50);
    t.ai.reply(/ĐÁNH GIÁ HỌC SINH/u, { ratings: [{ name: "Minh Anh", stars: 5, comment: "Rất tích cực" }, { name: "Bảo Châu", stars: 5, comment: "Rất tích cực" }, { name: "Ai Đó", stars: 1 }] });
    await post(t, "BÁO CÁO BUỔI HỌC 1 (22/12)\nSĩ số: 4/4\nNội dung học: Unit 9\nDặn dò: ghi từ mới\nNội dung dự kiến: Unit 10\n5. ĐÁNH GIÁ HỌC SINH ⭐ - Theo 3 tiêu chí\n⭐⭐⭐⭐⭐ Minh Anh, Bảo Châu Rất tích cực");
    expect(calendar(t).reportOf(TUE)).toMatchObject({ fields: { content: "Unit 9", nextLesson: "Unit 10" }, ratings: [{ name: "Minh Anh", stars: 5, comment: "Rất tích cực" }, { name: "Bảo Châu", stars: 5, comment: "Rất tích cực" }] });
  });

  it("borderline text: the fast model decides, and a failure is not a report; a parent's report is ignored", async () => {
    const t = await afterLesson();
    await until(t, 22, 21, 50);
    await t.say(MAIN, PARENT, report());
    t.ai.failWith(new Error("timeout"));
    await post(t, "Nội dung hôm nay các em học Unit 5, bài tập K12 bài 5 nhé");
    expect(calendar(t).get(TUE)?.status).toBe("planned");
    t.ai.recover();
    t.ai.reply(/buổi này/u, { choice: "report", confidence: 0.9 });
    await post(t, "Nội dung buổi này: Unit 5, bài tập K12 bài 5");
    expect(calendar(t).get(TUE)?.status).toBe("held");
  });
});

describe("the follow-ups", () => {
  const ask = (t: TestBot, o: { every?: number } = {}, page = 12): void => {
    const sent = t.bot.services.outbox.enqueue({ threadId: TEACHERS, threadKind: "group", text: `Cô Lan ơi, cô gửi đáp án trang ${page} giúp em nhé.` }, { priority: 1, idempotencyKey: `k${page}`, feature: FEATURE, correlationId: "k" });
    tasks(t).open({ key: `other:key:B1.9:${page}`, classId: CLASS, personId: GV, text: { vi: `gửi đáp án trang ${page}`, en: `send the key of page ${page}` }, outboxId: sent.id, ...o });
  };
  const quietWeek = { start: vnDate(2026, 12, 23, 9, 0) };

  it("no heart or reply in 1 hour: asked whether it was seen, once", async () => {
    const t = await start(quietWeek);
    ask(t);
    await until(t, 23, 9, 59);
    expect(toTeachers(t)).toHaveLength(1);
    await until(t, 23, 10, 3);
    expect(toTeachers(t).slice(1)).toEqual([SEEN]);
    await until(t, 23, 16, 55);
    expect(toTeachers(t)).toHaveLength(2);
  });

  it("never on the heels of another message: whether it was seen is asked once for all of it, an hour after the last; a reminder waits half an hour", async () => {
    const t = await start(quietWeek);
    ask(t);
    await until(t, 23, 9, 40);
    ask(t, {}, 13);
    await until(t, 23, 10, 38);
    expect(toTeachers(t)).toHaveLength(2);
    await until(t, 23, 10, 43);
    expect(toTeachers(t).slice(2)).toEqual([SEEN.replace(/ \(nhờ .*/u, "")]);
    // The first is asked again after 8 hours, at 17:00: a new request ten minutes before pushes that back.
    await until(t, 23, 16, 50);
    ask(t, {}, 14);
    await until(t, 23, 17, 18);
    expect(toTeachers(t).slice(3)).toEqual([expect.stringContaining("trang 14")]);
    await until(t, 23, 17, 23);
    expect(toTeachers(t).slice(4)).toEqual(["Cô Lan ơi, em nhắc lại việc này với ạ: gửi đáp án trang 12. Cô làm sớm giúp em nhé."]);
  }, 60_000);

  it("a heart stops that question but not the 8-hour reminder; a heart taken back is none", async () => {
    const t = await start(quietWeek);
    ask(t);
    await t.flush();
    await react(t, GV, lastId(t), "");
    expect(tasks(t).get("other:key:B1.9:12")?.ackedAt).toBeUndefined();
    await react(t, GV, lastId(t), "❤");
    await until(t, 23, 16, 55);
    expect(toTeachers(t)).toHaveLength(1);
    await until(t, 23, 17, 3);
    expect(toTeachers(t).at(-1)).toBe("Cô Lan ơi, em nhắc lại việc này với ạ: gửi đáp án trang 12. Cô làm sớm giúp em nhé.");
    tasks(t).done("other:key:B1.9:12");
    await until(t, 24, 12, 0);
    expect(toTeachers(t)).toHaveLength(2);
    expect(sentTo(t, CONTROL).filter((x) => x.includes("hai lần"))).toEqual([]);
  });

  it("another teacher's word does not count for her, their heart on the message does", async () => {
    const t = await start({ ...quietWeek, ta: true });
    ask(t);
    await t.flush();
    await t.say(TEACHERS, TA, "chào cả nhà");
    expect(tasks(t).get("other:key:B1.9:12")?.ackedAt).toBeUndefined();
    await react(t, TA, lastId(t), "👍");
    expect(tasks(t).get("other:key:B1.9:12")?.ackedBy).toBe(TA);
  });

  describe("when the management gives the work to a colleague by tagging them", () => {
    const BOSS = "u-bql";
    const AGAIN_BOTH = "Thầy cô ơi, em nhắc lại việc này với ạ: gửi đáp án trang 12. Thầy cô làm sớm giúp em nhé.";
    const tagged = (t: TestBot): (string[] | undefined)[] => t.channel.sent.filter((m) => m.threadId === TEACHERS).map((m) => m.mentionIds);
    const toldControl = (t: TestBot): (string | undefined)[] => sentTo(t, CONTROL).filter((x) => x.includes("chưa thấy xong")).map((x) => x.split("\n")[0]);
    async function asked(): Promise<TestBot> {
      const t = await start({ ...quietWeek, ta: true });
      t.bot.services.directory.grantRole(BOSS, "bql");
      const add = t.bot.services.db.prepare("INSERT INTO p_linglot_group_members (group_id, person_id, name) VALUES (?, ?, ?)");
      for (const [id, name] of [[BOSS, "Nguyễn Hoa"], [GV, "Lan Trần"], [TA, "Mai"], ["u-mai-anh", "Mai Anh"], ["u-new", ""]] as const) add.run(TEACHERS, id, name);
      ask(t);
      await t.flush();
      return t;
    }

    it.each([["@Mai gui lai cho Hs", TA, "Mai"], ["nhờ @mai anh gửi giúp cô Lan nhé", "u-mai-anh", "Mai Anh"]])("“%s”: nobody is asked whether they saw it, the reminder tags both, the operations group hears both names", async (line, colleague, name) => {
      const t = await asked();
      await t.say(TEACHERS, BOSS, line);
      await until(t, 23, 16, 55);
      expect(toTeachers(t)).toHaveLength(1);
      await until(t, 23, 17, 3);
      expect(toTeachers(t).slice(1)).toEqual([AGAIN_BOTH]);
      expect(tagged(t).at(-1)).toEqual([colleague, GV]);
      await until(t, 23, 19, 6);
      expect(toldControl(t)).toEqual([`Lớp B1.9: em đã nhắc ${name} và cô Lan mà chưa thấy xong:`]);
    });

    it("after the reminder: the colleague is reminded once before the operations group hears of it", async () => {
      const t = await asked();
      await until(t, 23, 17, 5);
      await t.say(TEACHERS, BOSS, "@Mai gửi giúp nhé");
      await until(t, 23, 19, 6);
      expect(toTeachers(t).slice(3)).toEqual([AGAIN_BOTH]);
      expect(tagged(t).at(-1)).toEqual([TA, GV]);
      expect(toldControl(t)).toEqual([]);
      await until(t, 23, 22, 0);
      expect(toTeachers(t)).toHaveLength(4);
      expect(toldControl(t)).toEqual(["Lớp B1.9: em đã nhắc Mai và cô Lan mà chưa thấy xong:"]);
    });

    it("a teacher tagging a manager, or the one asked tagged first: it stays theirs", async () => {
      const t = await asked();
      await t.say(TEACHERS, TA, "@Nguyễn Hoa cô ơi mai mấy giờ họp ạ");
      await until(t, 23, 10, 3);
      expect(toTeachers(t).slice(1)).toEqual([SEEN]);
      await t.say(TEACHERS, BOSS, "@Lan Trần gửi sớm nhé");
      await t.say(TEACHERS, BOSS, "@Mai tối nay vào lớp sớm 10 phút nhé");
      await until(t, 23, 17, 3);
      expect(tagged(t).at(-1)).toEqual([GV]);
    });
  });

  it("somebody is named in the main teacher's place (`asked` of the class): what was already asked and what comes next tag them, not the main teacher", async () => {
    const t = await start({ start: vnDate(2026, 12, 22, 9, 0) });
    t.bot.services.db.prepare("INSERT INTO p_linglot_group_members (group_id, person_id, name) VALUES (?, ?, 'Mai')").run(TEACHERS, TA);
    ask(t);
    await t.flush();
    t.bot.services.settings.setOverride(FEATURE, "asked", TA, "test", "test", CLASS);
    await until(t, 22, 20, 0);
    const later = t.channel.sent.filter((m) => m.threadId === TEACHERS).slice(1);
    expect(later.map((m) => [m.mentionIds, ["Cô (Thầy) ơi", "đã nhận được", "em nhắc lại", "link phòng học"].filter((w) => m.text?.includes(w))])).toEqual([
      [[TA], ["Cô (Thầy) ơi", "đã nhận được"]], [[TA], ["Cô (Thầy) ơi", "em nhắc lại"]], [[TA], ["Cô (Thầy) ơi", "link phòng học"]],
    ]);
    // The fact for the management stays the main teacher's.
    await until(t, 23, 1, 0);
    expect(t.bot.services.db.prepare("SELECT DISTINCT person_id AS id FROM p_linglot_lapses").all()).toEqual([{ id: GV }]);
  });

  it("somebody is named in the main teacher's place: any line of theirs shows that what was asked of the main teacher before is seen", async () => {
    const t = await start({ ...quietWeek, ta: true });
    t.bot.services.db.prepare("INSERT INTO p_linglot_group_members (group_id, person_id, name) VALUES (?, ?, 'Mai')").run(TEACHERS, TA);
    ask(t);
    await t.flush();
    t.bot.services.settings.setOverride(FEATURE, "asked", TA, "test", "test", CLASS);
    await t.say(TEACHERS, TA, "vâng để em xem");
    expect(tasks(t).get("other:key:B1.9:12")?.ackedBy).toBe(TA);
    await until(t, 23, 16, 55);
    expect(toTeachers(t)).toHaveLength(1);
  });

  it("sending stopped: nothing is followed up while the request itself still waits", async () => {
    const t = await start(quietWeek);
    t.bot.services.settings.setOverride("outbox", "paused", true, "test", "test");
    ask(t);
    await until(t, 23, 20, 0);
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE thread_id = ?").get(TEACHERS)).toEqual({ n: 1 });
  });

  it("a task with its own pace is repeated as it stands, not at night", async () => {
    const t = await start({ start: vnDate(2026, 12, 23, 20, 0) });
    ask(t, { every: 60 });
    await until(t, 23, 23, 59);
    expect(toTeachers(t).slice(1)).toEqual(["gửi đáp án trang 12", "gửi đáp án trang 12"]);
    await until(t, 24, 7, 2);
    expect(toTeachers(t)).toHaveLength(4);
  });

  it("while something is repeated at its own pace, nobody is asked besides whether the rest was seen", async () => {
    const t = await start(quietWeek);
    ask(t, { every: 60 });
    ask(t, {}, 13);
    await until(t, 23, 11, 5);
    expect(toTeachers(t).slice(2)).toEqual(["gửi đáp án trang 12", "gửi đáp án trang 12"]);
  });

  it("a class without a teacher group: the main teacher alone, and their answer there counts", async () => {
    const t = await start({ teacherGroup: false });
    await post(t, ROOM);
    await until(t, 22, 22, 46);
    expect(sentTo(t, GV)).toEqual([REPORT_ASK]);
    await t.say(GV, GV, "để cô gửi", { threadKind: "user" });
    expect(tasks(t).openTasks()[0]?.ackedBy).toBe(GV);
  });

  it("nextStep walks the ladder", () => {
    const at = (min: number): Date => new Date(min * 60_000);
    const task = (o: Partial<TeacherTask> = {}): TeacherTask => ({ key: "k", classId: CLASS, text: { vi: "x", en: "x" }, openedAt: at(0), ...o });
    const step = (t: TeacherTask, min: number) => nextStep(t, at(0), at(min), WATCH_DEFAULTS);
    expect([step(task(), 59), step(task(), 60), step(task({ ackedAt: at(5) }), 60), step(task({ seenAskedAt: at(60) }), 479)]).toEqual([undefined, "seen-asked", undefined, undefined]);
    expect([step(task({ ackedAt: at(5) }), 480), step(task({ remindedAt: at(500) }), 619), step(task({ remindedAt: at(500) }), 620), step(task({ remindedAt: at(500), escalatedAt: at(620) }), 9999)]).toEqual(["reminded", undefined, "escalated", undefined]);
    expect([step(task({ every: 60 }), 59), step(task({ every: 60 }), 60), step(task({ every: 60, doneAt: at(1) }), 60)]).toEqual([undefined, "again", undefined]);
  });
});

describe("Saturday 21:30 and the class file", () => {
  const WEEK = "2026-W52";
  const summary = (t: TestBot): void => {
    new WeekStore({ db: t.bot.services.db, clock: t.clock, emit: () => {} }).addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "summary", title: "Tóm tắt video", dueAt: vnDate(2026, 12, 26, 23, 59) });
  };
  const SATURDAY = { start: vnDate(2026, 12, 26, 21, 0), ta: true };

  it("work unmarked: the assistant is asked in the fixed words, and only whether it was seen after the night", async () => {
    const t = await start(SATURDAY);
    summary(t);
    await until(t, 26, 21, 29);
    expect(toTeachers(t)).toEqual([]);
    await until(t, 27, 6, 59);
    expect(toTeachers(t)).toEqual(["Cô (Thầy) ơi, đang thiếu một số bài chưa chấm, thầy (cô) chấm ngay để thống kê kịp thời vào tối chủ nhật."]);
    expect(t.channel.sent.find((m) => m.threadId === TEACHERS)?.mentionIds).toEqual([TA]);
    await until(t, 27, 23, 0);
    expect(toTeachers(t).slice(1)).toEqual(["Cô (Thầy) ơi, thầy (cô) đã nhận được tin nhắn chưa ạ? (nhờ chấm bài tuần này của lớp B1.9)"]);
    expect(sentTo(t, CONTROL).filter((x) => x.includes("hai lần"))).toEqual([]);
  });

  it("of the Workbooks only the one the teacher marks by hand is asked for, by the student's name, of the main teacher", async () => {
    const t = await start({ ...SATURDAY, modes: { "hand-marked": "auto" } });
    const db = t.bot.services.db;
    const o = { db, clock: t.clock, emit: () => {} };
    const [an, minh] = new StudentStore(db, t.clock).addMany(CLASS, [{ name: "Lê An", row: 1 }, { name: "Phạm Minh Khôi", row: 2 }]).map((s) => s.id) as [string, string];
    const assignmentId = new WeekStore(o).addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: "Workbook", dueAt: vnDate(2026, 12, 25, 23, 59) });
    const { handMarked, submissions } = (t.bot.services.plugins.ctxOf("teacher-watch") as unknown as Ctx).pack;
    for (const studentId of [an, minh]) submissions.record({ studentId, classId: CLASS, isoWeek: WEEK, assignmentId, mediaIds: ["m"], receivedAt: vnDate(2026, 12, 25, 20, 0), sourceMsgId: studentId, classifiedBy: "rule", confidence: 1 });
    handMarked.replace(CLASS, WEEK, [an], "bot");
    await until(t, 26, 21, 31);
    expect(toTeachers(t).at(-1)).toBe("Cô Lan ơi, đang thiếu một số bài chưa chấm (Workbook chấm tay của Lê An), cô chấm ngay để thống kê kịp thời vào tối chủ nhật.");
    expect(t.channel.sent.findLast((m) => m.threadId === TEACHERS)?.mentionIds).toEqual([GV]);
  });

  it("no such work, or every child has a mark: nothing", async () => {
    const t = await start(SATURDAY);
    await until(t, 26, 22, 0);
    expect(toTeachers(t)).toEqual([]);
    await t.close();
    const t2 = await start(SATURDAY);
    summary(t2);
    const students = new StudentStore(t2.bot.services.db, t2.clock);
    students.addMany(CLASS, [{ name: "Phạm Minh Khôi", row: 2 }]);
    const id = students.list(CLASS)[0]?.id ?? "";
    const o = { db: t2.bot.services.db, clock: t2.clock, emit: () => {} };
    new ScoreStore(o).record({ classId: CLASS, isoWeek: WEEK, studentId: id, kind: "summary", value: 8, source: "gv" });
    // A Workbook that was handed in waits for no mark.
    const assignmentId = new WeekStore(o).addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "workbook", title: "Workbook", dueAt: vnDate(2026, 12, 25, 23, 59) });
    new SubmissionStore(o).record({ studentId: id, classId: CLASS, isoWeek: WEEK, assignmentId, mediaIds: ["m"], receivedAt: vnDate(2026, 12, 25, 20, 0), sourceMsgId: "wb", classifiedBy: "rule", confidence: 1 });
    await until(t2, 26, 22, 0);
    expect(toTeachers(t2)).toEqual([]);
  });

  it("the morning after: what the file lacks, once; filled in by the time of the reminder, nothing more", async () => {
    const sheet = { "GV CHÍNH": [["Ngày", "Nội dung"], ["19/12", "Unit 4"]], "DANH SÁCH": [["STT", "Họ và tên", "19/12", "22/12"], ["1", "Phạm Minh Khôi", "ok", ""]] };
    const t = await start({ sheet });
    await post(t, ROOM);
    await until(t, 22, 21, 50);
    await post(t, report({ record: REC }));
    await until(t, 23, 8, 2);
    expect(toTeachers(t)).toEqual(["Cô Lan ơi, trong file lớp B1.9 em chưa thấy báo cáo (tab GV CHÍNH) và điểm danh (tab DANH SÁCH) của buổi học hôm qua. Cô điền giúp em nhé."]);
    await t.say(TEACHERS, GV, "ok em");
    sheet["GV CHÍNH"].push(["22/12", "Unit 5"]);
    (sheet["DANH SÁCH"][1] as string[])[3] = "ok";
    await until(t, 23, 20, 0);
    expect(toTeachers(t)).toHaveLength(1);
    expect(tasks(t).openTasks()).toEqual([]);
  });

  it("reads dates wherever the file keeps them, and judges no layout it does not know", () => {
    expect(hasDate([["", "Buổi 5 (22/12/2026)"]], 22, 12)).toBe(true);
    expect(hasDate([["2/12"], ["22/1"]], 22, 12)).toBe(false);
    expect(attendanceOf([["Họ tên", "Buổi 1"], ["An", ""]], 22, 12)).toBe("unknown");
    expect(attendanceOf([["Họ tên", "19/12"], ["An", "ok"]], 22, 12)).toBe("missing");
    expect(attendanceOf([["Họ tên", "22/12/2026"], ["An", "ok"]], 22, 12)).toBe("there");
  });
});

describe("shape", () => {
  it("has its defaults in defaults.yaml and additive migrations on its own tables", () => {
    expect(loadDefaultsYaml(fileURLToPath(new URL("../../config/defaults.yaml", import.meta.url))).values[FEATURE]).toEqual(WATCH_DEFAULTS);
    for (const m of teacherWatchMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

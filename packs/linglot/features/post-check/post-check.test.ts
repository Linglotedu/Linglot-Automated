import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type AiInput, type AttachmentRef, type IncomingEvent, type OldMessagesPage } from "@linglot/core";
import { passTo } from "@linglot/testkit/simulate";
import { calls, createTestBot, isTurn, messageOf, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, People, SessionCalendar, WeekStore, type LinglotEvents } from "../../src/index.js";
import { renderTable, type Cell } from "../../src/media/table-image.js";
import { postCheckMigrations } from "./migrations.js";

/**
 * The weekly check of the main groups (BS-9): what the staff of every class post, seen in groups he has nothing on record about, and
 * the management's two tables. Invented names and ids.
 */

// What a table says is read where it is drawn.
vi.mock(import("../../src/media/table-image.js"), { spy: true });

const FEATURE = "post-check";
const CONTROL = "control";
const BOSS = "bql-ha";
const GV = "gv-lan";
/** The AI account refuses every call. */
const AWAY = Object.assign(new Error("HTTP 402"), { name: "AiUnavailableError", called: true, away: true });

const HOMEWORK = "Thầy Cô giao bài tập tuần này: Shadowing bài 5, TAK12 đề 12, viết tóm tắt video. Các con làm đủ nhé!";
const PLAN = "KẾ HOẠCH TUẦN 13 (28/12 - 03/01)\nThứ 2: Nộp Shadowing\nThứ 3: HỌC BUỔI 13 lúc 20h\nThứ 5: Tự học, làm TAK12\nThứ 6: Nghỉ Tết dương lịch\nThứ 7: HỌC BUỔI 14 lúc 20h";
const LAST_PLAN = "KẾ HOẠCH TUẦN 12 (21/12 - 27/12)\nThứ 2: Nộp Shadowing\nThứ 3: HỌC BUỔI 11 lúc 20h\nThứ 5: Tự học, làm TAK12\nThứ 7: HỌC BUỔI 12 lúc 20h";
const REPORT = "BÁO CÁO BUỔI HỌC 11 – LỚP A2.4 – 22/12/2026\n1. Sĩ số: 8/10 (vắng: Trần Khoa, Lê Hà)\n2. Nội dung: Unit 5 – Reading\n3. Bài tập về nhà: Workbook trang 40";
const RECORD = "Record buổi 11 https://us02web.zoom.us/rec/share/AbC123xyz Passcode: Xy7#k2";

/** What the model says of a post, by words in its caption. */
const SEEN: Record<string, object> = {
  "KH tuần mới": { kind: "plan", date: "28/12 - 03/01", days: [{ day: "Thứ 2", text: "Nộp Shadowing" }, { day: "Thứ 3", text: "HỌC BUỔI 13 lúc 20h" }, { day: "Thứ 6", text: "Nghỉ Tết dương lịch" }, { day: "Thứ 7", text: "HỌC BUỔI 15 lúc 20h" }] },
  // Weeks written from Sunday to Sunday; the hour above the table; who practises speaking when.
  "KH từ CN trước": { kind: "plan", date: "20-26/12", heading: "GIAI ĐOẠN 2\nKẾ HOẠCH TUẦN 8 (20-26/12)", days: [{ day: "CN", text: "HỌC BUỔI 8 lúc 20h" }, { day: "Thứ 2", text: "Làm Workbook" }, { day: "Thứ 7", text: "Nộp Workbook" }, { day: "CN", text: "HỌC BUỔI 9 lúc 20h" }] },
  "KH từ CN này": { kind: "plan", date: "27/12-2/1", heading: "GIAI ĐOẠN 2\nKẾ HOẠCH TUẦN 9 (27/12-2/1)", days: [{ day: "CN", text: "HỌC BUỔI 10 lúc 20h" }, { day: "Thứ 2", text: "Làm Workbook" }, { day: "Thứ 7", text: "Nghỉ lễ" }, { day: "CN", text: "Nghỉ lễ" }] },
  "KH giờ ghi ở trên": { kind: "plan", date: null, heading: "KẾ HOẠCH TUẦN 20 (21/12- 27/12)\nLớp học 19h45 tối thứ 4", days: [{ day: "Thứ 2", text: "Nộp vở ghi" }, { day: "Thứ 4", text: "HỌC BUỔI 46 với thầy An" }, { day: "CN", text: "Nộp TAK12" }] },
  "Lịch nói": { kind: "plan", date: "21/12 - 27/12", heading: "KẾ HOẠCH SPEAKING TUẦN 8 (21/12 - 27/12)", days: [{ day: "T6", text: "Buổi 1 18:00-18:30 An, Lan" }] },
  "không giao bài tập bổ trợ": { kind: "no-homework" },
  "giao bài tập tuần này": { kind: "homework" },
  "Báo cáo buổi 12": { kind: "report", date: "26/12", lesson: 12 },
  "Kết quả tuần": { kind: "results", date: "21/12" },
};

let t: TestBot;
afterEach(async () => {
  await t.close();
  vi.clearAllMocks();
});

const at = (d: number, h: number, m = 0): Date => (d > 9 ? vnDate(2026, 12, d, h, m) : vnDate(2027, 1, d, h, m));
const main = (cls: string): string => `main-${cls}`;
const db = () => t.bot.services.db;
const deps = () => ({ db: db(), clock: t.clock, emit: () => {} });
const classes = () => new ClassStore({ ...deps(), directory: t.bot.services.directory });

function group(id: string, name: string, kind: "main" | "one_to_one" | "staff", classId?: string): void {
  const d = t.bot.services.directory;
  d.upsertGroup({ zaloId: id, name, memberCount: 9 });
  d.classifyGroup(id, { kind, ...(classId === undefined ? {} : { classId }), confidence: 0.9, evidence: { source: "rule", detail: "test", at: t.clock.now() } });
}

/** Main groups with nothing else on record, whose teacher is known by the staff group only. Each has an older message, so its history reaches back far enough. */
async function start(when: Date, groups: string[], settings: Record<string, unknown> = {}): Promise<void> {
  t = await createTestBot({ pack: createLinglotPack(), start: when, enabled: [FEATURE, "classes-timetable"], modes: { "classes-timetable": "off" }, settings, heartbeatMs: 3_600_000 });
  t.bot.services.directory.grantRole(BOSS, "bql");
  group("staff", "GIÁO VIÊN LINGLOT", "staff");
  new People({ ...deps(), directory: t.bot.services.directory, classes: classes() }).keepMembers("staff", [{ id: GV }]);
  for (const cls of groups) {
    group(main(cls), `${cls} NHÓM CHÍNH`, "main", cls);
    wrote(main(cls), at(10, 8), "Chào cả lớp");
  }
  t.ai.reply((i) => (i.text ?? "").startsWith("Posted on "), (i: AiInput) => ({
    posts: [...(i.text ?? "").matchAll(/^(?:\(.*\)\n)?Message (\d+), .*$/gmu)].map(([lines, n]) => ({ message: Number(n), kind: "other", date: null, lesson: null, days: null, ...Object.entries(SEEN).find(([words]) => lines.includes(words))?.[1] })),
  }));
}

let files = 0;
function photo(): { attachments: AttachmentRef[] } {
  const refId = `p${++files}`;
  t.channel.addMedia(refId, refId, "image/png");
  return { attachments: [{ kind: "photo", refId, url: `https://photo.example.test/${refId}.jpg` }] };
}
/** In the group's history, from before he looked into it. */
const wrote = (threadId: string, when: Date, text: string, o: Partial<IncomingEvent> = {}): void => t.channel.wrote({ threadId, at: when, senderId: GV, text, ...o });
const post = (cls: string, text: string, o: Partial<IncomingEvent> = {}, by = GV): Promise<void> => t.say(main(cls), by, text, o);

/** Reading a picture and drawing a table take real time, which the pretended clock does not wait for. */
async function settled(): Promise<void> {
  const busy = (): boolean => db().prepare("SELECT 1 FROM jobs WHERE last_status = 'running' AND key LIKE ?").get(`${FEATURE}%`) !== undefined;
  while (busy()) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    await t.run(100);
  }
}
/** On to a moment of these weeks, in steps of five minutes. */
async function to(d: number, h: number, m = 0): Promise<void> {
  await passTo(t, at(d, h, m));
  await settled();
  await t.flush();
}
/** Every single minute, so that nobody takes the time that passes for a time without a connection. */
async function minutes(n: number): Promise<void> {
  await t.run(n * 60_000);
  await settled();
  await t.flush();
}

const texts = (): string[] => t.channel.sent.map((m) => `${m.threadId}: ${m.text ?? ""}`);
const say = (c: Cell): string => (typeof c === "string" ? c : `${c.text}${c.fill === undefined ? "" : ` (${c.fill})`}`);
/** The rows of the last table drawn, without their number; the notes are red. */
function rows(): string[][] {
  const drawn = vi.mocked(renderTable).mock.lastCall?.[0];
  expect(drawn?.rows.every((r) => { const note = r.at(-1); return typeof note === "object" && note.ink === "red"; })).toBe(true);
  return (drawn?.rows ?? []).map((r) => r.slice(1).map(say));
}
const looks = (): [string, number][] => t.ai.calls.map((c) => [c.tier, c.input.images?.length ?? 0]);

describe("post-check: Sunday's table", () => {
  it("says at 11:10 what every class posted, and once more at 20:00 while something is missing; nobody else hears of it", async () => {
    await start(at(27, 9), ["B1.5", "A2.4", "C1.2"]);
    // Posted on Saturday, before he looked into the group.
    wrote(main("A2.4"), at(26, 21), "KH tuần mới nhé cả lớp", photo());
    wrote(main("A2.4"), at(26, 21, 1), "", photo());
    wrote(main("A2.4"), at(22, 21, 50), REPORT);
    await to(27, 9, 10);
    await post("A2.4", HOMEWORK);
    // The words before a picture say what it is.
    await post("B1.5", "Thầy cô giao bài tập tuần này nhé");
    await t.run(20_000);
    await post("B1.5", "", photo());
    await to(27, 11, 9);
    expect(texts()).toEqual([]);
    await to(27, 11, 10);
    expect(texts()).toEqual(["control: Em kiểm tra bài tập bổ trợ và kế hoạch tuần 28/12 - 03/01 lúc 11h10 ạ.\nChưa có: B1.5 (kế hoạch), C1.2 (cả hai)."]);
    expect(t.channel.sent[0]?.images?.map((p) => existsSync(p))).toEqual([true]);
    expect(t.channel.sent[0]?.files?.map((p) => basename(p))).toEqual(["Kiem-tra-bai-bo-tro-va-ke-hoach-tuan-28-12-den-03-01.docx"]);
    expect(rows()).toEqual([
      ["A2.4", "Rồi", "Rồi", "Chưa đúng thứ tự buổi (buổi 13 rồi 15)"],
      ["B1.5", "Rồi", "Chưa (strong)", ""],
      ["C1.2", "Chưa (strong)", "Chưa (strong)", ""],
    ]);
    // The two pictures of one post in one look; the report needed none.
    expect(looks()).toEqual([["look", 2], ["fast", 0], ["look", 1]]);
    expect(t.ai.calls[2]?.input.text).toBe("Posted on Sunday (27/12):\n(the same person, 9:10: Thầy cô giao bài tập tuần này nhé)\nMessage 1, 9:10, picture 1: ");

    await to(27, 12, 25);
    await post("B1.5", PLAN);
    await to(27, 20);
    expect(texts()).toHaveLength(2);
    expect(texts()[1]).toBe("control: Em kiểm tra lại bài tập bổ trợ và kế hoạch tuần 28/12 - 03/01 lúc 20h ạ.\nChưa có: C1.2 (cả hai).\nChậm: B1.5 (kế hoạch).");
    expect(rows()[1]).toEqual(["B1.5", "Rồi", "Chậm (light)", "kế hoạch đưa 12h25 CN"]);
    // A plan typed out is known by the rules.
    expect(looks()).toHaveLength(3);
    await t.restart();
    await to(27, 22);
    expect(texts()).toHaveLength(2);
    expect(t.channel.reactions).toEqual([]);
  }, 120_000);

  it("reads once more what it read with an older question", async () => {
    await start(at(27, 8), ["A2.4"]);
    await minutes(3);
    await post("A2.4", "KH tuần mới", photo());
    await post("A2.4", "Tuần tới lớp mình nghỉ lễ, cô không giao bài tập bổ trợ các con nhé", { msgId: "none" });
    await minutes(6);
    const kept = (): unknown[] => db().prepare('SELECT kind, date, days_json, "none" FROM f_post_check_posts ORDER BY kind').all();
    const read = kept();
    expect(read).toMatchObject([{ kind: "homework", none: 1 }, { kind: "plan", date: "2026-12-28", none: 0 }]);
    db().prepare("UPDATE f_post_check_posts SET kind = 'results', days_json = NULL WHERE kind = 'plan'").run();
    db().prepare("UPDATE f_post_check_waiting SET reading = 1").run();
    const before = t.ai.calls.length;
    await minutes(3);
    expect(kept()).toEqual(read);
    expect(t.ai.calls.length).toBeGreaterThan(before);
    await to(27, 11, 10);
    expect(rows()).toEqual([["A2.4", "Không có", "Rồi", "giáo viên báo tuần này không có bài tập bổ trợ; Chưa đúng thứ tự buổi (buổi 13 rồi 15)"]]);
  }, 120_000);

  it("takes a plan posted on Friday for the coming week; started for another class only, the table goes out all the same; with all there it is one line, and the last one", async () => {
    await start(at(25, 8), ["A2.4"], { "outbox.classes": ["B1.7"] });
    await to(25, 8, 10);
    await post("A2.4", PLAN);
    await post("A2.4", HOMEWORK);
    await to(27, 11, 10);
    await to(27, 20, 5);
    expect(texts()).toEqual(["control: Em kiểm tra bài tập bổ trợ và kế hoạch tuần 28/12 - 03/01 lúc 11h10 ạ. Lớp nào cũng đủ và đúng giờ."]);
    expect(rows()).toEqual([["A2.4", "Rồi", "Rồi", ""]]);
  }, 120_000);

  it("waits for posts nobody has looked at while the AI is away, an hour at most, and then calls them unknown", async () => {
    await start(at(27, 10), ["A2.4"]);
    await to(27, 10, 10);
    await post("A2.4", PLAN);
    t.ai.failWith(AWAY);
    await post("A2.4", HOMEWORK);
    await to(27, 11, 25);
    expect(texts()).toEqual([]);
    t.ai.recover();
    await to(27, 11, 35);
    expect(texts()).toEqual([expect.stringContaining("lúc 11h30 ạ. Lớp nào cũng đủ và đúng giờ.")]);
    await t.close();

    await start(at(27, 10), ["A2.4"]);
    await to(27, 10, 10);
    await post("A2.4", PLAN);
    t.ai.failWith(AWAY);
    await post("A2.4", HOMEWORK);
    await to(27, 12, 10);
    expect(texts()).toEqual(["control: Em kiểm tra bài tập bổ trợ và kế hoạch tuần 28/12 - 03/01 lúc 12h10 ạ.\nChỗ ghi “?” là em chưa dám chắc, lý do em ghi ở cột ghi chú."]);
    expect(rows()).toEqual([["A2.4", "?", "Rồi", "có bài đăng đang chờ xem"]]);
    // What waited may be all there by the evening: the table comes once more.
    t.ai.recover();
    await to(27, 20);
    expect(texts()[1]).toContain("kiểm tra lại bài tập bổ trợ và kế hoạch tuần 28/12 - 03/01 lúc 20h ạ. Lớp nào cũng đủ và đúng giờ.");
  }, 120_000);

  it("cut off from Zalo when it is due, it comes once what was posted meanwhile is read", async () => {
    await start(at(27, 10), ["A2.4"]);
    await minutes(5);
    t.channel.disconnect();
    await minutes(40);
    wrote(main("A2.4"), t.clock.now(), PLAN);
    wrote(main("A2.4"), t.clock.now(), HOMEWORK);
    await minutes(35);
    t.channel.reconnect();
    await minutes(8);
    expect(texts()).toEqual([]);
    await minutes(5);
    expect(texts()).toEqual([expect.stringContaining("lúc 11h30 ạ. Lớp nào cũng đủ và đúng giờ.")]);
  }, 120_000);

  it("never sends a table whose hours have passed: the program was off, or it could not be sent", async () => {
    const states = () => db().prepare(`SELECT "key", state FROM f_post_check_steps ORDER BY "key"`).all();
    await start(at(27, 10), ["A2.4"]);
    await to(27, 10, 10);
    await t.bot.stop();
    await t.clock.advance(4.5 * 3_600_000);
    await t.restart();
    await to(27, 21);
    expect(states()).toEqual([{ key: "sunday:2026-W53", state: "skipped" }]);
    await t.close();

    await start(at(27, 10), ["A2.4"]);
    // The connection goes while the table is drawn.
    vi.mocked(renderTable).mockImplementationOnce(() => {
      t.channel.disconnect();
      return Promise.resolve(Buffer.from("picture"));
    });
    await minutes(4 * 60 + 15);
    expect(vi.mocked(renderTable).mock.calls).toHaveLength(1);
    t.channel.reconnect();
    await minutes(5);
    expect(states()).toEqual([{ key: "sunday:2026-W53", state: "skipped" }]);
    expect(texts()).toEqual([]);
  }, 120_000);

  it("notes a file of somebody he does not know, without looking at it", async () => {
    await start(at(27, 10), ["A2.4", "B1.5"]);
    group("oto", "IELTS - BẢO CHÂU 1-1", "one_to_one");
    wrote("oto", at(10, 8), "Chào em");
    await to(27, 10, 10);
    await post("A2.4", "Kế hoạch đây ạ", photo(), "somebody");
    await post("B1.5", HOMEWORK, {}, "somebody");
    // In a 1-1 group the family posts.
    await t.say("oto", "somebody", "", photo());
    await to(27, 11, 10);
    expect(rows()).toEqual([
      ["A2.4", "Chưa (strong)", "Chưa (strong)", "có file từ tài khoản chưa nhận diện"],
      ["B1.5", "Chưa (strong)", "Chưa (strong)", ""],
      ["BẢO CHÂU", "Chưa (strong)", "Chưa (strong)", ""],
    ]);
    expect(looks()).toEqual([]);
  }, 120_000);

  it("tries a picture that does not come three times, and then does not know", async () => {
    await start(at(27, 10), ["A2.4"]);
    await to(27, 10, 10);
    await post("A2.4", HOMEWORK, { attachments: [{ kind: "photo", refId: "gone" }] });
    await to(27, 11, 10);
    expect(rows()).toEqual([["A2.4", "?", "?", "có bài đăng chưa đọc được"]]);
    expect(t.channel.downloads.filter((a) => a.refId === "gone")).toHaveLength(3);
    expect(looks()).toEqual([]);
  }, 120_000);

  it("counts what a person posts from his own account, and not what he sends himself", async () => {
    await start(at(27, 10), ["A2.4", "B1.5"]);
    await to(27, 10, 10);
    // Live it is only known that something was sent; what it was is in the group's history.
    for (const [text, o] of [[PLAN, {}], ["giao bài tập tuần này", photo()], ["Vâng ạ", {}]] as const) {
      const own = { fromSelf: true, senderId: "fake-account", msgId: `own-${text.length}`, ...o };
      await post("A2.4", text, own);
      wrote(main("A2.4"), t.clock.now(), text, own);
    }
    t.bot.services.outbox.enqueue({ threadId: main("B1.5"), threadKind: "group", text: HOMEWORK }, { feature: "reminders", correlationId: "x", idempotencyKey: "x", priority: 1, cleared: "ask:test" });
    await to(27, 11, 10);
    expect(rows()).toEqual([["A2.4", "Rồi", "Rồi", ""], ["B1.5", "Chưa (strong)", "Chưa (strong)", ""]]);
    expect(looks()).toEqual([["look", 1]]);
  }, 120_000);
});

describe("post-check: Monday's table", () => {
  it("judges the statistics and every lesson's report and recording by the plan he saw", async () => {
    await start(at(28, 12), ["A2.4", "B1.5"]);
    wrote(main("A2.4"), at(20, 9), LAST_PLAN);
    wrote(main("A2.4"), at(22, 21, 55), REPORT);
    wrote(main("A2.4"), at(22, 22, 5), RECORD);
    wrote(main("A2.4"), at(27, 9), "Báo cáo buổi 12", photo());
    wrote(main("A2.4"), at(28, 8), "Kết quả tuần", photo());
    await to(28, 13, 9);
    expect(texts()).toEqual([]);
    await to(28, 13, 10);
    expect(texts()).toEqual([
      "control: Em kiểm tra thống kê bài tập và báo cáo buổi học tuần 21/12 - 27/12 lúc 13h10 ạ.\nChưa có: B1.5 (thống kê).\nChậm: A2.4 (báo cáo).\nChỗ ghi “?” là em chưa dám chắc, lý do em ghi ở cột ghi chú.",
    ]);
    expect(rows()).toEqual([
      ["A2.4", "Kịp thời", "T3 Kịp thời, T7 Chậm (light)", "báo cáo T7 đưa 9h CN; T7 chưa có record"],
      ["B1.5", "Chưa (strong)", "?", "chưa thấy lịch tuần này"],
    ]);
  }, 120_000);

  it("dates the lessons by the day's name in the picture, and takes no link to join one for its recording", async () => {
    await start(at(28, 12), ["A2.4", "B1.5"]);
    const typed = (n: number, cls: string, date: string): string => `BÁO CÁO BUỔI HỌC ${n} – LỚP ${cls} – ${date}/2026\n1. Sĩ số: 8/10\n2. Nội dung: Unit 5 – Reading\n3. Bài tập về nhà: Workbook trang 40`;
    wrote(main("A2.4"), at(20, 9), "KH từ CN trước", photo());
    wrote(main("A2.4"), at(20, 22), "Lịch nói", photo());
    wrote(main("A2.4"), at(27, 19, 55), "Thầy gửi link phòng học https://us02web.zoom.us/j/1234567890?pwd=AbC123xyz");
    wrote(main("A2.4"), at(27, 22, 34), typed(10, "A2.4", "27/12"));
    wrote(main("A2.4"), at(27, 22, 38), "KH từ CN này", photo());
    wrote(main("B1.5"), at(20, 9), "KH giờ ghi ở trên", photo());
    wrote(main("B1.5"), at(24, 9), typed(46, "B1.5", "24/12"));
    await to(28, 13, 9);
    await to(28, 13, 10);
    expect(rows()).toEqual([
      ["A2.4", "Chưa (strong)", "Kịp thời", "chưa có record"],
      ["B1.5", "Chưa (strong)", "Chậm (light)", "báo cáo ghi ngày 24/12, kế hoạch là ngày 23/12; báo cáo đưa 9h T5; chưa có record"],
    ]);
  }, 120_000);

  it("counts what his other features know of a class on record", async () => {
    await start(at(28, 12), ["B1.7", "B1.8", "B1.9", "B1.10", "B2.2"]);
    for (const id of ["B1.7", "B1.8", "B1.9", "B1.10", "B2.2"]) classes().upsert(id, { startDate: "2026-11-17" }, "test");
    const calendar = new SessionCalendar({ ...deps(), classes: classes() });
    const lessonOf = (id: string): string => {
      classes().setSlots(id, [{ weekday: 3, start: "20:00", durationMin: 105 }], "2026-11-01", "test");
      calendar.generate(id, "2026-12-21", 14);
      return calendar.list(id, at(21, 0), at(28, 0))[0]?.id ?? "";
    };
    // Its only lesson was called off after the plan was posted: no report is missing, but the homework went on.
    wrote(main("B1.10"), at(20, 9), LAST_PLAN);
    calendar.cancel(lessonOf("B1.10"), "cô ốm", "test");
    calendar.recordReport(lessonOf("B1.7"), { receivedAt: at(23, 22), recordingUrl: "https://us02web.zoom.us/rec/share/AbC123xyz", fields: {}, ratings: [], absentees: [], unparsed: [] });
    await (t.bot.services.events as unknown as { emit(name: "stats.posted", e: LinglotEvents["stats.posted"]): Promise<void> }).emit("stats.posted", { classId: "B1.7", isoWeek: "2026-W52", by: GV, at: at(28, 11) });
    classes().addBreak("B1.8", "2026-12-21", "2026-12-27", "nghỉ hè", "test");
    // He came to know this class after its lesson: only the plan in its file has it.
    calendar.applyPlan("B2.2", { monday: "2026-12-21", days: [{ date: "2026-12-21", lessons: [{ start: "20:00", n: 14 }] }, { date: "2026-12-22", lessons: [] }] });
    wrote(main("B2.2"), at(21, 22), "BÁO CÁO BUỔI HỌC 14 – LỚP B2.2 – 21/12/2026\n1. Sĩ số: 9/10\n2. Nội dung: Unit 6\n3. Bài tập về nhà: Workbook trang 41");
    wrote(main("B2.2"), at(21, 22, 5), RECORD);
    // A class that is over has no row.
    classes().upsert("B1.9", { status: "ended" }, "test");
    await to(28, 13, 10);
    expect(rows()).toEqual([["B1.7", "Kịp thời", "Kịp thời", ""], ["B1.8", "Nghỉ", "Nghỉ", ""], ["B1.10", "Chưa (strong)", "Nghỉ", ""], ["B2.2", "Chưa (strong)", "Kịp thời", ""]]);
    new WeekStore(deps()).upsert("B1.7", "2026-W53", { postedByPerson: { by: GV, at: at(27, 12).toISOString() } }, "test");
    await to(28, 13, 15);
    expect(await ask("Lớp nào chưa đưa kế hoạch?", { what: "homework-plan" })).toContain("Chậm: B1.7 (kế hoạch).");
  }, 120_000);

  it("waits on a public holiday for the next day the centre works, with the limit as it was", async () => {
    await start(at(28, 12), ["B1.7", "B1.8"]);
    for (const id of ["B1.7", "B1.8"]) classes().upsert(id, { startDate: "2026-11-17" }, "test");
    classes().addBreak("B1.7", "2026-12-28", "2026-12-28", "nghỉ lễ", "test");
    await to(29, 8);
    expect(texts()).toEqual([]);
    await post("B1.7", "Kết quả tuần", photo());
    await to(29, 13, 10);
    expect(texts()).toEqual([expect.stringContaining("tuần 21/12 - 27/12 lúc 13h10 ạ.\nChưa có: B1.8 (thống kê).\nChậm: B1.7 (thống kê).")]);
  }, 120_000);
});

describe("post-check: a group's history", () => {
  it("is read once, back to the Friday before last week; one that is refused three times is known from when he saw it", async () => {
    await start(at(21, 8), ["A2.4", "B1.5"]);
    t.channel.historyRefused.add(main("B1.5"));
    const reads = (cls: string): number => t.channel.historyReads.filter((r) => r.groupId === main(cls)).length;
    await minutes(120);
    expect([reads("A2.4"), reads("B1.5")]).toEqual([1, 3]);
    // A group he joins later is read the same way; the others never again. Nothing in it does not say that nothing was posted before.
    group(main("C1.2"), "C1.2 NHÓM CHÍNH", "main", "C1.2");
    await minutes(120);
    expect([reads("A2.4"), reads("B1.5"), reads("C1.2")]).toEqual([1, 3, 1]);
    expect(db().prepare("SELECT group_id AS id, read_from AS since, read_at IS NOT NULL AS read FROM f_post_check_groups ORDER BY rowid").all()).toEqual([
      { id: main("A2.4"), since: at(11, 0).toISOString(), read: 1 }, { id: main("B1.5"), since: at(21, 8, 1).toISOString(), read: 1 }, { id: main("C1.2"), since: at(21, 10, 1).toISOString(), read: 1 },
    ]);
  }, 120_000);

  it("is read page by page, four at most, a few seconds apart; what is older than the last page stays unknown", async () => {
    await start(at(27, 10), []);
    group(main("A2.4"), "A2.4 NHÓM CHÍNH", "main", "A2.4");
    const asked: { before: string; at: number }[] = [];
    vi.spyOn(t.channel, "oldMessages").mockImplementation((_id: string, from?: { before: string }) => {
      asked.push({ before: from?.before ?? "", at: t.clock.now().getTime() });
      const n = asked.length;
      const message = { kind: "message", msgId: `m${n}`, threadId: main("A2.4"), threadKind: "group", senderId: GV, senderName: "", text: n === 2 ? PLAN : "vâng ạ", mentions: [], attachments: [], ref: { msgId: `m${n}`, cliMsgId: "", threadId: main("A2.4"), threadKind: "group" }, at: at(27 - n, 9) } satisfies IncomingEvent;
      return Promise.resolve<OldMessagesPage>({ messages: [message], next: { before: `m${n}`, old: false } });
    });
    await minutes(5);
    expect(asked.map((a) => a.before)).toEqual(["", "m1", "m2", "m3"]);
    expect(asked.slice(1).every((a, i) => a.at - (asked[i]?.at ?? 0) >= 3_000)).toBe(true);
    expect(db().prepare("SELECT read_from FROM f_post_check_groups").get()).toEqual({ read_from: at(23, 9).toISOString() });
    await to(27, 11, 10);
    expect(rows()).toEqual([["A2.4", "Chưa (strong)", "Rồi", ""]]);
  }, 120_000);
});

/** The management asks in the operations group; the model picks the tool. What Vinh answers. */
async function ask(text: string, args: Record<string, unknown>, who = BOSS): Promise<string> {
  t.ai.reply((i) => isTurn(i) && messageOf(i).includes(text), calls("posts.check", args));
  const thread = who === BOSS ? CONTROL : who;
  await t.say(thread, who, text, thread === who ? { threadKind: "user" } : {});
  await to(t.clock.now().getUTCDate(), t.clock.now().getUTCHours() + 7, t.clock.now().getUTCMinutes());
  return texts().filter((x) => x.startsWith(`${thread}: `)).at(-1) ?? "";
}

describe("posts.check", () => {
  it("gives the management the table of any week at any time, and a teacher none", async () => {
    await start(at(30, 9), ["A2.4", "B1.5"]);
    wrote(main("A2.4"), at(26, 9), PLAN);
    wrote(main("A2.4"), at(26, 9, 30), HOMEWORK);
    wrote(main("A2.4"), at(20, 9), LAST_PLAN);
    wrote(main("A2.4"), at(20, 10), HOMEWORK);
    await to(30, 9, 10);
    expect(await ask("Lớp nào chưa đưa kế hoạch?", { what: "homework-plan" })).toBe("control: Em kiểm tra bài tập bổ trợ và kế hoạch tuần 28/12 - 03/01 lúc 9h10 ạ.\nChưa có: B1.5 (cả hai).");
    expect(t.channel.sent.at(-1)?.images).toHaveLength(1);
    expect(await ask("tuần trước thì sao", { what: "homework-plan", when: "tuần trước" })).toContain("tuần 21/12 - 27/12 lúc 9h10 ạ.\nChưa có: B1.5 (cả hai).");
    expect(await ask("báo cáo tuần của 22/12", { what: "stats-reports", when: "22/12" })).toContain("Chưa có: A2.4 (cả hai), B1.5 (thống kê).");
    // Before the limit nobody is late.
    expect(await ask("thống kê tuần này", { what: "stats-reports", when: "tuần này" })).toContain("Chưa có: A2.4 (báo cáo).\nHạn là 13h Thứ 2 (04/01), hiện chưa có: A2.4 (thống kê), B1.5 (thống kê).");
    expect(await ask("tuần khỉ thì sao", { what: "stats-reports", when: "tuần khỉ" })).toContain("chưa hiểu “tuần khỉ” là tuần nào");
    const before = vi.mocked(renderTable).mock.calls.length;
    await ask("lớp nào chưa đưa bài?", { what: "homework-plan" }, GV);
    expect(vi.mocked(renderTable).mock.calls).toHaveLength(before);
    expect(t.channel.sent.filter((m) => m.threadId === GV).every((m) => m.images === undefined)).toBe(true);
  }, 120_000);

  it("gives the same table as a Word file, which the answer in the chat carries", async () => {
    await start(at(30, 9), ["A2.4"]);
    await to(30, 9, 10);
    await ask("gửi bảng bằng file word", { what: "homework-plan", word: true });
    const last = t.channel.sent.at(-1);
    expect(last?.images).toBeUndefined();
    expect(last?.files?.map((f) => basename(f))).toEqual(["Kiem-tra-bai-bo-tro-va-ke-hoach-tuan-28-12-den-03-01.docx"]);
    const out = await t.bot.services.commands.run({ action: "posts.check", args: { what: "stats-reports", word: true }, requester: { kind: "person", zaloId: BOSS, threadId: CONTROL }, reason: "test" });
    const Words = createRequire(import.meta.url)("word-extractor") as new () => { extract(b: Buffer): Promise<{ getBody(): string }> };
    const body = (await new Words().extract(readFileSync(out.result?.files?.[0] as string))).getBody();
    for (const said of ["Kiểm tra thống kê bài tập và báo cáo buổi học", "A2.4"]) expect(body).toContain(said);
  }, 120_000);

  it("says that posts are still being looked at", async () => {
    await start(at(27, 10), ["A2.4"]);
    await to(27, 10, 10);
    await post("A2.4", HOMEWORK);
    expect(await ask("lớp nào chưa đưa bài?", { what: "homework-plan" })).toContain("\nEm còn đang xem vài bài đăng, lát nữa bảng có thể đổi ạ.");
  }, 120_000);
});

describe("post-check: what is kept", () => {
  it("lets go of what it looked at after a week, keeps that a post could not be read, and never keeps words with what was recognised", async () => {
    await start(at(27, 10), ["A2.4"]);
    await to(27, 10, 10);
    await post("A2.4", HOMEWORK);
    await post("A2.4", HOMEWORK, { attachments: [{ kind: "photo", refId: "gone" }] });
    await to(27, 10, 30);
    const waiting = () => db().prepare("SELECT state, event_json IS NULL AS emptied FROM f_post_check_waiting ORDER BY state").all();
    expect(waiting()).toEqual([{ state: "done", emptied: 0 }, { state: "failed", emptied: 0 }]);
    await to(4, 4);
    expect(waiting()).toEqual([{ state: "failed", emptied: 1 }]);
    expect(JSON.stringify(db().prepare("SELECT * FROM f_post_check_posts").all())).not.toContain("Shadowing");
  }, 120_000);

  it("creates and writes only its own tables", () => {
    for (const m of postCheckMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
  });
});

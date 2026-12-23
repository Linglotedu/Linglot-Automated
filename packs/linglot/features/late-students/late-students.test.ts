import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, Families, NoticeStore, SessionCalendar, StudentStore, type Slot } from "../../src/index.js";
import { lateStudentsMigrations } from "./migrations.js";
import { parseAttendance, replyKind } from "./parse.js";
import { LATE_STUDENTS_DEFAULTS } from "./settings.js";
import { fileURLToPath } from "node:url";

const FEATURE = "late-students";
const STAFF = "g-gv-online";
const MAIN = "g-chinh-b2-11";
const TEACHERS = "g-gv-b2-11";
const GV = "u-gv-lan";
const GV_OTHER = "u-gv-hoa";
const LINK = "https://zoom.us/j/9988776655";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

type World = { t: TestBot; ids: Record<string, string>; group: (name: string) => string };

const NAMES_B211 = ["Phạm Gia Khôi", "Lê Đức Minh", "Vũ Văn Minh", "Nguyễn Bảo An", "Trần Gia Hân"];

/** Tuesday 22/12/2026 19:55. B2.11 (Cô Lan) and B1.7 (Cô Hoa) both teach at 20:00 for 90 minutes. */
async function start(o: { mode?: Mode; familiesOff?: string[]; link?: boolean } = {}): Promise<World> {
  tb = await createTestBot({ pack: createLinglotPack(), start: vnDate(2026, 12, 22, 19, 55), modes: { [FEATURE]: o.mode ?? "auto" }, heartbeatMs: 3_600_000 });
  const t = tb;
  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  const classes = new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} });
  const calendar = new SessionCalendar({ db, clock: t.clock, classes, emit: () => {} });
  const slots: Slot[] = [{ weekday: 2, start: "20:00", durationMin: 90 }];
  for (const [id, gv] of [["B2.11", GV], ["B1.7", GV_OTHER]] as const) {
    classes.upsert(id, { gvId: gv, startDate: "2026-09-08", ...(o.link === false ? {} : { zoomLink: LINK }) }, "test");
    classes.setSlots(id, slots, "2026-09-01", "test");
    calendar.generate(id, "2026-12-21", 14);
    d.grantRole(gv, "gv", { classId: id });
  }
  const students = new StudentStore(db, t.clock);
  const ids: Record<string, string> = {};
  for (const s of students.addMany("B2.11", NAMES_B211.map((name, i) => ({ name, row: i + 1 }))) ) ids[s.name] = s.id;
  for (const s of students.addMany("B1.7", [{ name: "Hồ Thảo Vy", row: 1 }])) ids[s.name] = s.id;
  const at = t.clock.now();
  const person = { source: "person" as const, detail: "test", at };
  const make = (id: string, kind: "private" | "main" | "teachers" | "staff", classId?: string, subjectId?: string): void => {
    d.upsertGroup({ zaloId: id, name: id, memberCount: 5 });
    d.classifyGroup(id, { kind, ...(classId ? { classId } : {}), ...(subjectId ? { subjectId } : {}), confidence: 1, evidence: person });
  };
  make(STAFF, "staff");
  make(MAIN, "main", "B2.11");
  make(TEACHERS, "teachers", "B2.11");
  const group = (name: string): string => `g-rieng-${ids[name]}`;
  for (const [name, id] of Object.entries(ids)) make(group(name), "private", name === "Hồ Thảo Vy" ? "B1.7" : "B2.11", id);
  t.familiesOn();
  for (const name of o.familiesOff ?? []) d.setVoice(group(name), false, "test");
  return { t, ids, group };
}

const textsTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
const draftsTo = (t: TestBot, thread: string): string[] =>
  (t.bot.services.db.prepare("SELECT message_json FROM outbox WHERE state = 'draft' AND thread_id = ? ORDER BY rowid").all(thread) as { message_json: string }[]).map((r) => (JSON.parse(r.message_json) as { text?: string }).text ?? "");
const watchState = (t: TestBot, student: string): string | undefined =>
  (t.bot.services.db.prepare("SELECT state FROM f_late_students_watch WHERE student_id = ?").get(student) as { state: string } | undefined)?.state;
const minutes = async (t: TestBot, n: number): Promise<void> => {
  await t.run(n * 60_000);
  await t.flush();
};

describe("late-students: before the lesson", () => {
  it("tells the teacher group once who asked to be away, and says nothing for a class where nobody did", async () => {
    const { t, ids } = await start();
    new NoticeStore({ db: t.bot.services.db, emit: () => {} }).add({ kind: "absence", threadId: "x", studentId: ids["Nguyễn Bảo An"] as string, classId: "B2.11", text: "Tối nay con nghỉ ạ", at: t.clock.now() });
    await minutes(t, 3);
    expect(textsTo(t, TEACHERS)).toEqual(["Thầy cô ơi, buổi 20:00 hôm nay lớp B2.11 có 1 bạn xin nghỉ ạ: Nguyễn Bảo An."]);
    expect(textsTo(t, GV_OTHER)).toEqual([]);
  });
});

describe("late-students: a teacher's line becomes one message to that child", () => {
  it("tells Khôi in his own group, with the class's link, after '2.11 vắng Minh Khôi ạ'", async () => {
    const { t, ids, group } = await start();
    await minutes(t, 7);
    await t.say(STAFF, GV, "B2.11 vắng Khôi ạ");
    await t.flush();
    expect(textsTo(t, group("Phạm Gia Khôi")).map((x) => x.trimEnd())).toEqual([`Khôi ơi, lớp mình đang học rồi, em vào lớp ngay nhé: ${LINK}\nNếu em bận hoặc không vào được, em hoặc gia đình nhắn lại giúp ở đây nhé.`]);
    expect(textsTo(t, group("Nguyễn Bảo An"))).toEqual([]);
    expect(watchState(t, ids["Phạm Gia Khôi"] as string)).toBe("open");
  });

  it("uses the link a teacher posted in the main group today, not the fixed one", async () => {
    const { t, group } = await start();
    await t.say(MAIN, GV, "Link học hôm nay cả lớp nhé https://zoom.us/j/1112223334?pwd=abc");
    await minutes(t, 7);
    await t.say(STAFF, GV, "B2.11 vắng An");
    await t.flush();
    expect(textsTo(t, group("Nguyễn Bảo An"))[0]).toContain("https://zoom.us/j/1112223334?pwd=abc");
    expect(textsTo(t, group("Nguyễn Bảo An"))[0]).not.toContain(LINK);
  });

  it("is told once however often the teacher repeats it, and the same message twice", async () => {
    const { t, group } = await start();
    await minutes(t, 7);
    await t.say(STAFF, GV, "B2.11 vắng An");
    await t.say(STAFF, GV, "B2.11 vắng An");
    await t.say(STAFF, GV_OTHER, "An chưa vào ạ");
    await t.flush();
    expect(textsTo(t, group("Nguyễn Bảo An"))).toHaveLength(1);
  });

  it("with no class named takes the class the writer teaches now, and says nothing for the other class's child", async () => {
    const { t, group } = await start();
    await minutes(t, 7);
    await t.say(STAFF, GV, "Hân vào muộn ạ");
    await t.say(STAFF, GV, "Vy vắng");
    await t.flush();
    expect(textsTo(t, group("Trần Gia Hân"))).toHaveLength(1);
    expect(textsTo(t, group("Hồ Thảo Vy"))).toEqual([]);
    // Cô Hoa teaches B1.7 now: her "Vy" is that class's child.
    await t.say(STAFF, GV_OTHER, "Vy vắng");
    await t.flush();
    expect(textsTo(t, group("Hồ Thảo Vy"))).toHaveLength(1);
  });

  it("lists of names: each child gets a message", async () => {
    const { t, group } = await start();
    await minutes(t, 5);
    await t.say(STAFF, GV, "B2.11: Khôi, An và Hân vào muộn");
    await t.flush();
    expect(["Phạm Gia Khôi", "Nguyễn Bảo An", "Trần Gia Hân"].map((n) => textsTo(t, group(n)).length)).toEqual([1, 1, 1]);
    expect(textsTo(t, group("Lê Đức Minh"))).toEqual([]);
  });

  it("two children called Minh (Đức Minh and Văn Minh): nobody is written to, the teacher group is asked, and its answer then tells that child", async () => {
    const { t, group } = await start();
    await minutes(t, 7);
    await t.say(STAFF, GV, "B2.11 vắng Minh ạ");
    await t.flush();
    for (const n of NAMES_B211) expect(textsTo(t, group(n))).toEqual([]);
    const asked = textsTo(t, TEACHERS);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("Vũ Văn Minh");
    expect(asked[0]).toContain("Lê Đức Minh");
    await t.say(TEACHERS, GV, "Đức Minh ạ");
    await t.flush();
    expect(textsTo(t, group("Lê Đức Minh"))).toHaveLength(1);
    expect(textsTo(t, group("Vũ Văn Minh"))).toEqual([]);
    // The answer is used once.
    await t.say(TEACHERS, GV, "Đức Minh ạ");
    await t.flush();
    expect(textsTo(t, group("Lê Đức Minh"))).toHaveLength(1);
  });

  it("a name that is nobody in the named class is asked in its teacher group", async () => {
    const { t, group } = await start();
    await minutes(t, 7);
    await t.say(STAFF, GV, "B2.11 vắng Quân");
    await t.flush();
    expect(textsTo(t, TEACHERS)[0]).toContain("Quân");
    for (const n of NAMES_B211) expect(textsTo(t, group(n))).toEqual([]);
  });

  it("an excused child, one on leave and one whose family already told Vinh get nothing", async () => {
    const { t, ids, group } = await start();
    new NoticeStore({ db: t.bot.services.db, emit: () => {} }).add({ kind: "absence", threadId: group("Trần Gia Hân"), studentId: ids["Trần Gia Hân"] as string, classId: "B2.11", text: "Con xin nghỉ buổi nay ạ", at: t.clock.now() });
    new Families({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory }).pause(ids["Nguyễn Bảo An"] as string, vnDate(2026, 12, 30, 0, 0), "u-test", "đi xa");
    await minutes(t, 7);
    await t.say(STAFF, GV, "Khôi vắng có phép");
    await t.say(STAFF, GV, "B2.11 Lê Đức Minh nghỉ vì ốm");
    await t.say(STAFF, GV, "Hân vắng");
    await t.say(STAFF, GV, "An vắng");
    await t.flush();
    for (const n of NAMES_B211) expect(textsTo(t, group(n))).toEqual([]);
    // Only the note before the lesson of who asked to be away.
    expect(textsTo(t, TEACHERS)).toEqual(["Thầy cô ơi, buổi 20:00 hôm nay lớp B2.11 có 1 bạn xin nghỉ ạ: Trần Gia Hân."]);
  });

  it("'đủ ạ', 'không ai vắng' and a sentence about something else do nothing, anywhere", async () => {
    const { t, group } = await start();
    await minutes(t, 7);
    for (const line of ["B2.11 đủ ạ", "Đủ ạ", "Lớp B2.11 hôm nay không ai vắng ạ", "Các cô nhớ gửi báo cáo buổi học lên nhóm trước 22h nhé", "Cô vào muộn 5 phút, em nào vào trước thì cho các em làm bài đọc", "B2.11 hôm nay học unit 5, nhớ mở sách trang 40"]) await t.say(STAFF, GV, line);
    await t.flush();
    for (const n of [...NAMES_B211, "Hồ Thảo Vy"]) expect(textsTo(t, group(n))).toEqual([]);
    expect(t.channel.sent).toEqual([]);
  });

  it("never writes in GV LINGLOT ONLINE, whatever happens", async () => {
    const { t } = await start();
    await minutes(t, 7);
    await t.say(STAFF, GV, "B2.11 vắng Minh");
    await t.say(STAFF, GV, "Quân vắng");
    await t.say(STAFF, GV, "vắng An");
    await minutes(t, 30);
    expect(textsTo(t, STAFF)).toEqual([]);
    expect(draftsTo(t, STAFF)).toEqual([]);
  });

  it("writes nothing to a private group that is not switched on, and nothing before the lesson or after it", async () => {
    const { t, group } = await start({ familiesOff: ["Nguyễn Bảo An"] });
    await t.say(STAFF, GV, "B2.11 vắng Hân"); // 19:55, the lesson is at 20:00: counts from 15 minutes before
    await t.flush();
    expect(textsTo(t, group("Trần Gia Hân"))).toHaveLength(1);
    await t.say(STAFF, GV, "An vắng");
    await t.flush();
    expect(textsTo(t, group("Nguyễn Bảo An"))).toEqual([]);
    await minutes(t, 100);
    await t.say(STAFF, GV, "B2.11 vắng Khôi");
    await t.flush();
    expect(textsTo(t, group("Phạm Gia Khôi"))).toEqual([]);
  });

  it("without any link asks the teacher group instead of telling the child", async () => {
    const { t, group } = await start({ link: false });
    await minutes(t, 7);
    await t.say(STAFF, GV, "B2.11 vắng An");
    await t.flush();
    expect(textsTo(t, group("Nguyễn Bảo An"))).toEqual([]);
    expect(textsTo(t, TEACHERS)[0]).toContain("link");
  });
});

describe("late-students: who is trusted", () => {
  it("a staff group nobody confirmed is not read", async () => {
    const { t, group } = await start();
    const d = t.bot.services.directory;
    d.upsertGroup({ zaloId: "g-fake", name: "GV LINGLOT ONLINE", memberCount: 5 });
    d.classifyGroup("g-fake", { kind: "staff", confidence: 0.9, evidence: { source: "rule", detail: "name", at: t.clock.now() } });
    await minutes(t, 7);
    await t.say("g-fake", GV, "B2.11 vắng An");
    await t.flush();
    expect(textsTo(t, group("Nguyễn Bảo An"))).toEqual([]);
  });

  it("a writer with no staff role gets no child written to: the teacher group is asked", async () => {
    const { t, group } = await start();
    await minutes(t, 7);
    await t.say(STAFF, "u-stranger", "B2.11 vắng An");
    await t.flush();
    expect(textsTo(t, group("Nguyễn Bảo An"))).toEqual([]);
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
    await t.say(TEACHERS, GV, "Bảo An");
    await t.flush();
    expect(textsTo(t, group("Nguyễn Bảo An"))).toHaveLength(1);
  });

  it("a teacher of another class may cover: any staff role is enough", async () => {
    const { t, group } = await start();
    await minutes(t, 7);
    await t.say(STAFF, GV_OTHER, "B2.11 vắng An");
    await t.flush();
    expect(textsTo(t, group("Nguyễn Bảo An"))).toHaveLength(1);
  });
});

describe("late-students: what follows the message", () => {
  it("'vào rồi' from a teacher stops the wait: no word to the teachers 10 minutes later", async () => {
    const { t, group } = await start();
    await minutes(t, 5);
    await t.say(STAFF, GV, "B2.11 vắng Khôi");
    await minutes(t, 3);
    await t.say(STAFF, GV, "Khôi vào rồi ạ");
    await minutes(t, 20);
    expect(textsTo(t, group("Phạm Gia Khôi"))).toHaveLength(1);
    expect(textsTo(t, TEACHERS)).toEqual([]);
  });

  it("the child saying 'em vào ngay' stops the wait too, and a bare 'dạ' does not", async () => {
    const { t, group } = await start();
    await minutes(t, 5);
    await t.say(STAFF, GV, "B2.11 vắng Khôi, Hân");
    await minutes(t, 1);
    await t.say(group("Phạm Gia Khôi"), "u-hs-khoi", "em vào ngay ạ");
    await t.say(group("Trần Gia Hân"), "u-hs-han", "dạ");
    await minutes(t, 15);
    const told = textsTo(t, TEACHERS);
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("Trần Gia Hân");
    expect(told[0]).not.toContain("Khôi");
  });

  it("10 minutes of silence goes to the teacher group, once, and never in the private group", async () => {
    const { t, group } = await start();
    await minutes(t, 5);
    await t.say(STAFF, GV, "B2.11 vắng Hân");
    await minutes(t, 9);
    expect(textsTo(t, TEACHERS)).toEqual([]);
    await minutes(t, 3);
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
    expect(textsTo(t, TEACHERS)[0]).toContain("Trần Gia Hân");
    expect(textsTo(t, TEACHERS)[0]).toContain("20:00");
    await minutes(t, 30);
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
    expect(textsTo(t, group("Trần Gia Hân"))).toHaveLength(1);
  });

  it("a reason from the family goes to the teacher group at once, in their own words, and ends the wait", async () => {
    const { t, group } = await start();
    await minutes(t, 5);
    await t.say(STAFF, GV, "B2.11 vắng Hân");
    await minutes(t, 2);
    await t.say(group("Trần Gia Hân"), "u-ph-han", "Dạ cháu bị đau bụng, xin cô cho cháu nghỉ buổi nay ạ");
    await t.flush();
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
    expect(textsTo(t, TEACHERS)[0]).toContain("Dạ cháu bị đau bụng, xin cô cho cháu nghỉ buổi nay ạ");
    await minutes(t, 20);
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
  });

  it("nothing is said after the lesson is over", async () => {
    const { t } = await start();
    await minutes(t, 100);
    await t.say(STAFF, GV, "B2.11 vắng Hân");
    await t.flush();
    await minutes(t, 10);
    await minutes(t, 30);
    expect(textsTo(t, TEACHERS)).toEqual([]);
  });

  it("a restart in the middle neither repeats the child's message nor the teachers' one", async () => {
    const { t, group } = await start();
    await minutes(t, 5);
    await t.say(STAFF, GV, "B2.11 vắng Hân");
    await t.flush();
    await t.restart();
    await minutes(t, 12);
    await minutes(t, 3);
    expect(textsTo(t, group("Trần Gia Hân"))).toHaveLength(1);
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
  });
});

describe("late-students: modes", () => {
  it("in shadow everything is a draft: no child and no teacher is written to", async () => {
    const { t, group } = await start({ mode: "shadow" });
    await minutes(t, 5);
    await t.say(STAFF, GV, "B2.11 vắng Hân");
    await t.flush();
    expect(textsTo(t, group("Trần Gia Hân"))).toEqual([]);
    expect(draftsTo(t, group("Trần Gia Hân"))).toHaveLength(1);
    await minutes(t, 12);
    expect(textsTo(t, TEACHERS)).toEqual([]);
    expect(draftsTo(t, TEACHERS).filter((x) => JSON.stringify(x).includes("Hân"))).toHaveLength(1); // the other one asks for the lesson link (teacher-watch)
  });

  it("off does nothing", async () => {
    const { t, group } = await start({ mode: "off" });
    await minutes(t, 5);
    await t.say(STAFF, GV, "B2.11 vắng Hân");
    await minutes(t, 12);
    expect(t.channel.sent).toEqual([]);
    expect(draftsTo(t, group("Trần Gia Hân"))).toEqual([]);
  });
});

describe("late-students: reading a line", () => {
  const names = (text: string): string[] => parseAttendance(text).flatMap((e) => (e.status === "notify" ? e.names : []));
  it("finds the names and the class", () => {
    expect(parseAttendance("B2.11 vắng Minh ạ")).toEqual([{ status: "notify", names: ["Minh"], classCode: "B2.11" }]);
    expect(names("Lớp b1.7: Lan, Hùng muộn")).toEqual(["Lan", "Hùng"]);
    expect(names("vang minh khoi")).toEqual(["minh khoi"]);
    expect(names("Hùng chưa vào ạ")).toEqual(["Hùng"]);
    expect(names("bạn An vào muộn nhé")).toEqual(["An"]);
    expect(parseAttendance("B2.11 Khôi vắng\nB1.7 Vy muộn").map((e) => [e.classCode, e.names.join()])).toEqual([["B2.11", "Khôi"], ["B1.7", "Vy"]]);
  });
  it("leaves out excused, full classes and talk about anything else", () => {
    for (const line of ["Khôi vắng có phép", "An nghỉ vì ốm", "đủ ạ", "không ai vắng", "Cô vào muộn 5 phút", "Nhớ gửi báo cáo nhé", "Thầy Hùng nghỉ buổi sau", ""]) expect(names(line), line).toEqual([]);
    expect(parseAttendance("Khôi vào rồi ạ")).toEqual([{ status: "joined", names: ["Khôi"] }]);
  });
  it("tells a reply from the family apart", () => {
    expect(replyKind("em vào ngay ạ")).toBe("joined");
    expect(replyKind("Dạ")).toBe("ack");
    expect(replyKind("con bị sốt ạ")).toBe("other");
    expect(replyKind("em chưa vào được")).toBe("other");
  });
});

describe("late-students: pack plumbing", () => {
  it("has additive migrations and its defaults in defaults.yaml", () => {
    for (const m of lateStudentsMigrations) {
      expect(lintAdditive(m.sql)).toEqual([]);
      expect(lintFeatureTables(m.sql, FEATURE)).toEqual([]);
    }
    const yaml = loadDefaultsYaml(fileURLToPath(new URL("../../config/defaults.yaml", import.meta.url)));
    expect(yaml.values[FEATURE]).toEqual(LATE_STUDENTS_DEFAULTS);
  });
});

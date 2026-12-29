import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables, loadDefaultsYaml, vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, Families, NoticeStore, SessionCalendar, StudentStore, type Slot } from "../../src/index.js";
import { lateStudentsMigrations } from "./migrations.js";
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

type Said = { name: string; class?: string | null; status: "missing" | "excused" | "joined" };
const missing = (...names: string[]): Said[] => names.map((name) => ({ name, status: "missing" }));
const inB211 = (...names: string[]): Said[] => names.map((name) => ({ name, class: "B2.11", status: "missing" }));
/** What the model makes of each message used here; any other message reports on nobody. */
const READ: Record<string, { students?: Said[]; answer?: string }> = {
  "B2.11 vắng Khôi ạ": { students: inB211("Khôi") },
  "B2.11 vắng Khôi": { students: inB211("Khôi") },
  "B2.11 vắng An": { students: inB211("An") },
  "B2.11 vắng Hân": { students: inB211("Hân") },
  "B2.11 vắng Quân": { students: inB211("Quân") },
  "Quân vắng": { students: missing("Quân") },
  "B2.11 vắng Minh ạ": { students: inB211("Minh") },
  "B2.11 vắng Minh": { students: inB211("Lê Đức Minh") }, // the model made the name longer than it was written
  "B2.11 vắng Khôi, Hân": { students: inB211("Khôi", "Hân") },
  "B2.11: Khôi, An và Hân vào muộn": { students: inB211("Khôi", "An", "Hân") },
  "An chưa vào ạ": { students: missing("An") },
  "vắng An": { students: missing("An") },
  "An vắng": { students: missing("An") },
  "Hân vắng": { students: missing("Hân") },
  "Hân vào muộn ạ": { students: missing("Hân") },
  "Vy vắng": { students: missing("Vy") },
  "B1.9 vắng An": { students: [{ name: "An", class: "B1.9", status: "missing" }] },
  "Khôi vắng có phép": { students: [{ name: "Khôi", status: "excused" }] },
  "B2.11 Lê Đức Minh nghỉ vì ốm": { students: [{ name: "Lê Đức Minh", class: "B2.11", status: "excused" }] },
  "Khôi vào rồi ạ": { students: [{ name: "Khôi", status: "joined" }] },
  "vào rồi nhé": { students: [{ name: "Phạm Gia Khôi", status: "joined" }] },
  "Đức Minh ạ": { answer: "Lê Đức Minh" },
  "Hân ốm ạ": { answer: "Trần Gia Hân", students: [{ name: "Hân", status: "excused" }] },
  "Bảo An": { answer: "Nguyễn Bảo An", students: missing("Bảo An") },
};
const REPLIES: Record<string, string> = { "em vào ngay ạ": "coming", dạ: "noted", "Dạ cháu bị đau bụng, xin cô cho cháu nghỉ buổi nay ạ": "tell" };

type World = { t: TestBot; ids: Record<string, string>; group: (name: string) => string };

const NAMES_B211 = ["Phạm Gia Khôi", "Lê Đức Minh", "Vũ Văn Minh", "Nguyễn Bảo An", "Trần Gia Hân"];

/** Tuesday 22/12/2026 19:55. B2.11 (Cô Lan) and B1.7 (Cô Hoa) both teach at 20:00 for 90 minutes. */
async function start(o: { mode?: Mode; familiesOff?: string[]; link?: boolean } = {}): Promise<World> {
  tb = await createTestBot({ pack: createLinglotPack(), start: vnDate(2026, 12, 22, 19, 55), enabled: [FEATURE, "control-room"], modes: { [FEATURE]: o.mode ?? "auto" }, heartbeatMs: 3_600_000 });
  const t = tb;
  t.ai.reply(/\n\nMESSAGE:\n/u, (i: { text?: string }) => ({ students: [], ...READ[(i.text ?? "").split("\n\nMESSAGE:\n")[1] ?? ""] }));
  for (const [text, choice] of Object.entries(REPLIES)) t.ai.reply((i) => i.text === text, choice);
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
  it("tells the teacher group once who asked to be away, not who comes late, and says nothing for a class where nobody did", async () => {
    const { t, ids } = await start();
    const notices = new NoticeStore({ db: t.bot.services.db, emit: () => {} });
    notices.add({ kind: "absence", threadId: "x", studentId: ids["Nguyễn Bảo An"] as string, classId: "B2.11", text: "Tối nay con nghỉ ạ", at: t.clock.now() });
    notices.add({ kind: "excuse", threadId: "y", studentId: ids["Phạm Gia Khôi"] as string, classId: "B2.11", text: "Tối nay con xin vào muộn ạ", at: t.clock.now() });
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
    await t.say(TEACHERS, GV, "Hân ốm ạ"); // no answer to that question: a child who is ill is not called
    await t.flush();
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

  it("an answer that comes after the teachers were told nobody answers still reaches them, once", async () => {
    const { t, group } = await start();
    await minutes(t, 5);
    await t.say(STAFF, GV, "B2.11 vắng Khôi, Hân");
    await minutes(t, 13);
    expect(textsTo(t, TEACHERS)).toHaveLength(2);
    for (let i = 0; i < 2; i++) await t.say(group("Trần Gia Hân"), "u-ph-han", "Dạ cháu bị đau bụng, xin cô cho cháu nghỉ buổi nay ạ");
    await t.say(group("Phạm Gia Khôi"), "u-hs-khoi", "em vào ngay ạ");
    await minutes(t, 3);
    const later = textsTo(t, TEACHERS).slice(2);
    expect(later).toHaveLength(2);
    expect(later.join("\n")).toMatch(/Trần Gia Hân.*bị đau bụng/u);
    expect(later.join("\n")).toMatch(/Phạm Gia Khôi.*em vào ngay ạ/u);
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

describe("late-students: what the model is given and what is made of its answer", () => {
  it("gives the lesson's students, those waited for and the open question; a wait ends without a name written", async () => {
    const { t, ids } = await start();
    await minutes(t, 7);
    await t.say(STAFF, GV, "B2.11 vắng Khôi");
    await t.say(TEACHERS, GV, "vào rồi nhé");
    await t.flush();
    const last = t.ai.calls.filter((c) => c.input.text?.includes("MESSAGE:")).at(-1)?.input.text ?? "";
    expect(last).toContain("CLASS B2.11, being taught now. Students: Phạm Gia Khôi");
    expect(last).toContain("STILL WAITED FOR: Phạm Gia Khôi");
    expect(last).not.toContain("Hồ Thảo Vy");
    expect(watchState(t, ids["Phạm Gia Khôi"] as string)).toBe("joined");
  });

  it("a name the model made longer than it was written is still asked when two students share it", async () => {
    const { t, group } = await start();
    await minutes(t, 7);
    await t.say(STAFF, GV, "B2.11 vắng Minh");
    await t.flush();
    expect(textsTo(t, group("Lê Đức Minh"))).toEqual([]);
    expect(textsTo(t, TEACHERS)[0]).toContain("Vũ Văn Minh");
  });

  it("talk about nobody, and a class with no lesson now, ask nothing and write to nobody", async () => {
    const { t } = await start();
    await minutes(t, 7);
    await t.say(TEACHERS, GV, "Lớp mình đang hơn hiện ạ, vắng hơn mọi hôm");
    await t.say(STAFF, GV, "B1.9 vắng An");
    await t.flush();
    expect(t.channel.sent).toEqual([]);
  });

  it("is not asked when no lesson is on; when it cannot answer nobody is written to, and a family's reply still reaches the teachers", async () => {
    const { t, group } = await start();
    await minutes(t, 7);
    await t.say(STAFF, GV, "B2.11 vắng Hân");
    await t.flush();
    t.ai.failWith(new Error("down"));
    await t.say(STAFF, GV, "B2.11 vắng An");
    await t.say(group("Trần Gia Hân"), "u-ph-han", "dạ");
    await t.flush();
    expect(textsTo(t, group("Nguyễn Bảo An"))).toEqual([]);
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
    t.ai.recover();
    await minutes(t, 100);
    const before = t.ai.calls.length;
    await t.say(STAFF, GV, "B2.11 vắng Khôi");
    expect(t.ai.calls).toHaveLength(before);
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

import { afterEach, describe, expect, it, vi } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type CommandOutcome } from "@linglot/core";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, People, StudentStore, type LinglotServices } from "../../src/index.js";
import type { FeatureDef, PackDef, Platform } from "@linglot/core";
import { notebookMigrations } from "./migrations.js";
import { likeness, SAME, scrub } from "./text.js";
import { ADJUSTABLE } from "./adjustable.js";
import type { Notebook } from "./engine.js";

/** A simulated night ticks every minute. */
vi.setConfig({ testTimeout: 120_000 });

/** Vinh's notebook: questions and their answers, what he follows and remembers, what he writes down. Invented names and ids. */

const CLASS = "B1.9";
const OTHER = "B2.2";
const GV = "gv-lan";
const TA = "ta-vy";
const GV_OTHER = "gv-nam";
const BQL = "bql-hoa";
const PARENT = "ph-thao";
const TEACHERS = "g-teachers-b19";
const PRIVATE = "g-private-bao";
const MAIN = "g-main-b19";
const CONTROL = "control";
const HOUR = 3_600_000;

let tb: TestBot | undefined;
let book: Notebook;
let bao: string;
let an: string;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

/** Monday 21/12/2026 10:00 unless said otherwise: B1.9 (cô Lan, TA Vy) with its teachers' group, B2.2 (thầy Nam), Bảo's private group. */
async function start(o: { mode?: "shadow"; at?: Date; features?: string[] } = {}): Promise<TestBot> {
  const inner = createLinglotPack();
  const pack: PackDef<LinglotServices> = { ...inner, services: (p: Platform) => { const s = inner.services(p); book = s.notebook; return s; }, features: inner.features.filter((f: FeatureDef) => (o.features ?? ["notebook", "nudges"]).includes(f.id)) };
  tb = await createTestBot({ pack, start: o.at ?? vnDate(2026, 12, 21, 10, 0), modes: { notebook: o.mode ?? "auto", ...(o.features ? {} : { nudges: "auto" as const }) }, heartbeatMs: HOUR });
  const t = tb;
  const { db, directory: d } = t.bot.services;
  const classes = new ClassStore({ db, clock: t.clock, directory: d, emit: () => {} });
  classes.upsert(CLASS, { gvId: GV, ta: TA }, "test");
  classes.upsert(OTHER, { gvId: GV_OTHER }, "test");
  d.grantRole(BQL, "bql");
  const list = new StudentStore(db, t.clock).addMany(CLASS, [{ name: "Nguyễn Gia Bảo", row: 1 }, { name: "Trần Hoài An", row: 2 }]);
  [bao, an] = list.map((s) => s.id) as [string, string];
  const evidence = { source: "person" as const, detail: "test", at: t.clock.now() };
  for (const [id, kind, subjectId] of [[TEACHERS, "teachers"], [MAIN, "main"], [PRIVATE, "private", bao]] as const) {
    d.upsertGroup({ zaloId: id, name: id, memberCount: 4 });
    d.classifyGroup(id, { kind, classId: CLASS, ...(subjectId !== undefined ? { subjectId } : {}), confidence: 1, evidence });
  }
  d.setMemberRole(PRIVATE, PARENT, { role: "ph", confidence: 1, evidence });
  return t;
}

const sentTo = (t: TestBot, thread: string): string[] => t.channel.sent.filter((m) => m.threadId === thread).map((m) => m.text ?? "");
let n = 0;
const run = (t: TestBot, who: string, action: string, args: Record<string, unknown>, threadId = who): Promise<CommandOutcome> =>
  t.bot.services.commands.run({ action, args: { nonce: `n${n++}`, ...args }, requester: { kind: "person", zaloId: who, threadId }, reason: "test" });
const evening = (t: TestBot, classId: string): string => t.bot.services.settings.effective<{ daily: { at: string } }>("nudges", classId).daily.at;

/** A colleague's wish for how he works, approved on the notebook page. */
const approved = async (t: TestBot, who: string, text: string, classId?: string): Promise<void> => {
  const out = await run(t, who, "notebook.adjust", { text, ...(classId === undefined ? {} : { classId }) });
  await t.bot.services.commands.run({ action: "notebook.apply", args: { id: (out.result?.data as { reportId: number }).reportId, text, nonce: `n${n++}` }, requester: { kind: "admin-page" }, reason: "test" });
};

describe("asking", () => {
  it("sends one tagged message for several questions and never the same question twice", async () => {
    const t = await start();
    book.ask({ key: "test:1", to: { class: CLASS }, question: "Tuần sau lớp có thi giữa kỳ không?", why: "để em nhắc các bạn ôn" });
    book.ask({ key: "test:2", to: { class: CLASS }, question: "Buổi bù dạy vào ngày nào?" });
    expect(book.ask({ key: "test:1", to: { class: CLASS }, question: "Tuần sau lớp có thi giữa kỳ không?" }).state).toBe("queued");
    await t.run(5 * 60_000);
    const sent = t.channel.sent.filter((m) => m.threadId === TEACHERS);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("thi giữa kỳ");
    expect(sent[0]?.text).toContain("Buổi bù");
    expect(sent[0]?.mentionIds).toEqual([GV]);
    book.ask({ key: "test:1", to: { class: CLASS }, question: "Tuần sau lớp có thi giữa kỳ không?" });
    await t.run(10 * 60_000);
    expect(sentTo(t, TEACHERS)).toHaveLength(1);
  });

  it("passes a message on to a class's teachers as it is, and waits for no answer", async () => {
    const t = await start({ features: ["notebook", "control-room"] });
    const out = await run(t, BQL, "notebook.tell", { classId: CLASS, text: "Thầy cô ơi, mai mình họp lúc 19h ạ." }, CONTROL);
    expect(JSON.stringify(out.result?.data)).toContain("đang gửi");
    await t.run(5 * 60_000);
    expect(sentTo(t, TEACHERS)).toEqual(["Thầy cô ơi, mai mình họp lúc 19h ạ."]);
    expect(book.openQuestionsFor(TEACHERS, GV)).toEqual([]);
  });

  // In a teacher group the conversation step reads the answer; where the account may not speak, the feature's own observer does.
  it.each(["conversation", "observer"])("an untagged answer without a code closes the right question once, and the asker hears it (%s)", async (reads) => {
    const t = await start({ features: ["notebook", "control-room"] });
    if (reads === "observer") t.bot.services.settings.setOverride("pipeline", "replyKinds", ["control", "test", "dm"], "test", "test");
    await run(t, BQL, "notebook.ask", { who: "giáo viên lớp B1.9", text: "Buổi bù dạy vào ngày nào?" }, CONTROL);
    book.ask({ key: "other", to: { class: CLASS }, question: "Tuần sau lớp có thi giữa kỳ không?" });
    await t.run(5 * 60_000);
    const [makeUp] = book.openQuestionsFor(TEACHERS, GV);
    expect(book.openQuestionsFor(TEACHERS, GV_OTHER)).toEqual([]);
    if (reads === "observer") t.ai.reply((i) => (i.text ?? "").includes("MESSAGE:\ntối thứ 5 nhé"), "1");
    else t.ai.reply(hears(/toi thu 5/), calls("notebook.answer", { questionId: makeUp?.id, answer: "tối thứ 5 nhé" }, "Vâng, cảm ơn cô."));
    await t.say(TEACHERS, TA, "tối thứ 5 nhé");
    await t.run(5 * 60_000);
    expect(makeUp?.question).toContain("Buổi bù");
    expect(book.openQuestionsFor(TEACHERS, GV).map((q) => q.question)).toEqual(["Tuần sau lớp có thi giữa kỳ không?"]);
    expect(sentTo(t, CONTROL).filter((x) => x.includes("tối thứ 5 nhé"))).toHaveLength(1);
    expect(sentTo(t, TEACHERS).filter((x) => x.includes("cảm ơn"))).toHaveLength(1);
    expect(t.ai.calls.filter((c) => c.method === "classify")).toHaveLength(reads === "observer" ? 1 : 0);
    expect(t.bot.services.db.prepare("SELECT answer, answered_by FROM f_notebook_questions WHERE id = ?").get(makeUp?.id)).toEqual({ answer: "tối thứ 5 nhé", answered_by: TA });
  });

  it("follows up after some working hours, then the next day, then tells the operations group once, never at night", async () => {
    const t = await start({ at: vnDate(2026, 12, 21, 18, 0), features: ["notebook"] });
    book.ask({ key: "late", to: { class: CLASS }, question: "Tuần sau lớp có thi giữa kỳ không?" });
    const log: string[] = [];
    let seen = 0;
    for (let i = 0; i < 24; i++) {
      await t.run(HOUR);
      const now = t.channel.sent.filter((m) => [TEACHERS, CONTROL].includes(m.threadId) && (m.text ?? "").includes("thi giữa kỳ"));
      for (const m of now.slice(seen)) log.push(`${m.threadId === CONTROL ? "ops" : "class"} +${i}`);
      seen = now.length;
    }
    // 18:02, 21:0x the same evening, 09:00 the next day, the operations group at noon.
    expect(log).toEqual(["class +0", "class +3", "class +15", "ops +18"]);
  });

  it("asks nobody at night", async () => {
    const t = await start({ at: vnDate(2026, 12, 21, 23, 0), features: ["notebook"] });
    book.ask({ key: "night", to: { class: CLASS }, question: "Mai lớp học bài mấy?" });
    await t.run(7 * HOUR); // 06:00
    expect(sentTo(t, TEACHERS)).toEqual([]);
    await t.run(1.5 * HOUR);
    expect(sentTo(t, TEACHERS)).toHaveLength(1);
  });
});

describe("how to work", () => {
  it("a teacher changes a setting of their class, not of another, and can undo it", async () => {
    const t = await start();
    const text = "lớp B1.9 nhắc bài lúc 20h";
    const said = await run(t, GV, "notebook.adjust", { text, classId: CLASS, setting: "homework-reminder-time", value: "20h" }, TEACHERS);
    expect(said.messageVi).toContain("20:00");
    expect(evening(t, CLASS)).toBe("20:00");
    expect(evening(t, OTHER)).toBe("19:30");
    const refused = await run(t, GV, "notebook.adjust", { text: "lớp B2.2 nhắc bài lúc 20h", classId: OTHER, setting: "homework-reminder-time", value: "20h" });
    expect(refused.result?.data).toMatchObject({ ok: false });
    expect(evening(t, OTHER)).toBe("19:30");
    await run(t, GV, "notebook.forget", { about: "bỏ cái dặn hôm nay đi" }, TEACHERS);
    expect(evening(t, CLASS)).toBe("19:30");
  });

  it("a setting changes only when it is what they said, and what they said along with it is written down, not promised", async () => {
    const t = await start();
    const read: string[] = [];
    let answer = { fits: false, left: "" };
    t.ai.reply((i) => (i.text ?? "").startsWith("TOLD:"), (i: { text?: string }) => { read.push(i.text ?? ""); return answer; });
    const eight = { classId: CLASS, setting: "homework-reminder-time", value: "20:00" };
    expect((await run(t, GV, "notebook.adjust", { text: "nhận xét bài ngắn thôi", ...eight })).result?.data).toMatchObject({ applied: false });
    expect(evening(t, CLASS)).toBe("19:30");
    answer = { fits: true, left: "trừ hôm lớp thi" };
    const said = await run(t, GV, "notebook.adjust", { text: "nhắc bài lúc 20h, trừ hôm lớp thi", ...eight });
    expect(evening(t, CLASS)).toBe("20:00");
    expect(said.messageVi).toMatch(/20:00\. Riêng “trừ hôm lớp thi” thì .* chưa làm được/u);
    expect(said.result?.data).toMatchObject({ ok: true, missing: expect.stringContaining("trừ hôm lớp thi") as string });
    const label = ADJUSTABLE["homework-reminder-time"]?.label.vi ?? "";
    expect(book.openNotes().map((x) => x.what).sort()).toEqual([`${label}: trừ hôm lớp thi`, "nhận xét bài ngắn thôi"].sort());
    expect(read[1]).toBe(`TOLD: nhắc bài lúc 20h, trừ hôm lớp thi\nSETTING: Từ giờ, lớp ${CLASS}: ${label}: 20:00`);
  });

  it("told to answer the families of one class he does so there, until he is told to stop, and the other classes stay as they were", async () => {
    const t = await start();
    const answers = (classId: string): unknown => t.bot.services.settings.effective<{ answers: boolean }>("qa", classId).answers;
    expect([answers(CLASS), answers(OTHER)]).toEqual([false, false]);
    await run(t, BQL, "notebook.adjust", { text: `lớp ${CLASS} phụ huynh hỏi gì em trả lời luôn nhé`, classId: CLASS, setting: "answer-families", value: "on" });
    expect([answers(CLASS), answers(OTHER)]).toEqual([true, false]);
    const said = await run(t, BQL, "notebook.adjust", { text: `lớp ${CLASS} chỉ nhắc bài và thả like, phụ huynh hỏi gì để giáo viên trả lời`, classId: CLASS, setting: "answer-families", value: "off" });
    expect(said.messageVi).toContain("tắt");
    expect([answers(CLASS), answers(OTHER)]).toEqual([false, false]);
  });

  it("the management's word stands over a teacher's, and undoing the newer one brings the older back", async () => {
    const t = await start();
    await run(t, TA, "notebook.adjust", { text: "nhắc bài lúc 18h", classId: CLASS, setting: "homework-reminder-time", value: "18:00" });
    await run(t, BQL, "notebook.adjust", { text: "lớp B1.9 nhắc bài lúc 20h", classId: CLASS, setting: "homework-reminder-time", value: "20:00" });
    const said = await run(t, GV, "notebook.adjust", { text: "nhắc bài lúc 21h", classId: CLASS, setting: "homework-reminder-time", value: "21:00" });
    expect(said.messageVi).toContain("hỏi lại");
    expect(evening(t, CLASS)).toBe("20:00");
    expect((await run(t, GV, "notebook.forget", { about: "20h" })).result?.data).toMatchObject({ ok: false });
    await run(t, BQL, "notebook.forget", { about: "cái vừa rồi" });
    expect(evening(t, CLASS)).toBe("18:00");
  });

  it("gives a text for a family the staff's rules without anybody's name", async () => {
    const t = await start();
    await approved(t, GV, "Dưới 6 điểm thì nhắc xem lại video, bạn Gia Bảo hay chép bài nên nhắc kỹ", CLASS);
    const rules = book.rulesForFamilyText(CLASS).join();
    expect(rules).toContain("xem lại video");
    expect(rules).not.toContain("Bảo");
  });

  it("a setting changed for a time goes back by itself", async () => {
    const t = await start({ at: vnDate(2026, 12, 21, 23, 0) });
    await run(t, GV, "notebook.adjust", { text: "hôm nay nhắc bài lúc 20h", classId: CLASS, setting: "homework-reminder-time", value: "20:00", until: "today" });
    expect(evening(t, CLASS)).toBe("20:00");
    await t.run(1.1 * HOUR);
    expect(evening(t, CLASS)).toBe("19:30");
  });

  it("never rewrites his own rules: an instruction or a correction, even the management's, waits on the list until somebody approves it", async () => {
    const t = await start();
    const wish = await run(t, BQL, "notebook.adjust", { text: "Khen học viên bằng tiếng Anh" }, CONTROL);
    expect(wish.messageVi).toContain("không tự đổi");
    expect(wish.result?.data).toMatchObject({ ok: true, applied: false });
    await run(t, BQL, "notebook.learn", { misunderstood: "nhắn dài dòng", meant: "nhắn một câu ngắn" }, CONTROL);
    expect(book.memories()).toEqual([]);
    expect(book.rulesForFamilyText()).toEqual([]);
    expect(book.openNotes().map((x) => x.kind).sort()).toEqual(["rule", "wrong-answer"]);
    await t.bot.services.commands.run({ action: "notebook.apply", args: { id: (wish.result?.data as { reportId: number }).reportId, text: "Khen học viên bằng tiếng Anh, một câu", nonce: "apply" }, requester: { kind: "admin-page" }, reason: "test" });
    expect(book.rulesForFamilyText()).toEqual(["Khen học viên bằng tiếng Anh, một câu"]);
    expect(book.openNotes().map((x) => x.kind)).toEqual(["wrong-answer"]);
  });

  it("told to start or pause in a class he writes nothing down: he is sent to the tool that does it", async () => {
    const t = await start();
    t.ai.reply((i) => (i.text ?? "").startsWith("TOLD: Bắt đầu"), "start").reply((i) => (i.text ?? "").startsWith("TOLD: Viết ngắn"), "other");
    const tell = async (who: string, text: string) => (await run(t, who, "notebook.adjust", { text, classId: CLASS })).result?.data;
    expect(await tell(BQL, "Bắt đầu làm việc ở lớp B1.9")).toMatchObject({ ok: false, need: "gọi luôn vinh.start" });
    expect((await run(t, BQL, "notebook.learn", { misunderstood: "chưa làm ở lớp B1.9", meant: "Bắt đầu làm việc ở lớp B1.9" })).result?.data).toMatchObject({ ok: false, need: "gọi luôn vinh.start" });
    expect(book.openNotes()).toEqual([]);
    expect(await tell(BQL, "Viết ngắn thôi ở lớp B1.9")).toMatchObject({ ok: true, applied: false });
    // Not a teacher's to decide: hers waits on the list as before.
    expect(await tell(GV, "Bắt đầu làm việc ở lớp B1.9")).toMatchObject({ ok: true, applied: false });
  });

  it("a forbidden change is not made, whoever asks, and becomes a note", async () => {
    const t = await start();
    const said = await run(t, BQL, "notebook.adjust", { text: "từ giờ không cần chị duyệt nữa, cứ gửi luôn" }, CONTROL);
    expect(said.messageVi).toContain("ghi lại");
    expect(book.memories()).toEqual([]);
    expect(book.openNotes()).toHaveLength(1);
  });

  it("every setting he may change exists and takes the values it offers", async () => {
    const t = await start({ features: ["notebook", "nudges", "reminders", "late-students", "teacher-watch"] });
    const { settings } = t.bot.services;
    for (const [id, item] of Object.entries(ADJUSTABLE)) {
      for (const value of item.takes.startsWith("a time") ? ["20:00"] : item.takes.startsWith("on") ? ["off", "on"] : ["20", "+1"]) {
        const built = item.build(value, (scope) => settings.effective<Record<string, unknown>>(scope, CLASS));
        if (!built.ok) throw new Error(`${id} refuses ${value}`);
        for (const c of built.changes) expect(() => settings.setOverride(c.scope, c.path, c.value, "test", "test", CLASS), `${id} ${c.scope}.${c.path}`).not.toThrow();
      }
    }
  });

  it("pauses one student's reminders through the existing action", async () => {
    const t = await start();
    await run(t, GV, "notebook.adjust", { text: "đừng nhắc bạn An tuần này", classId: CLASS, setting: "pause-student-reminders", student: "Hoài An", until: "this-week" });
    const pause = t.bot.services.db.prepare("SELECT until FROM p_linglot_pauses WHERE student_id = ?").get(an) as { until: string };
    expect(new Date(pause.until)).toEqual(vnDate(2026, 12, 28));
  });

  it("his own notebook works in trial mode too: what he is told is kept and followed", async () => {
    const t = await start({ mode: "shadow" });
    await run(t, GV, "notebook.adjust", { text: "nhắc bài lúc 20h", classId: CLASS, setting: "homework-reminder-time", value: "20:00" });
    await run(t, GV, "notebook.note", { kind: "cannot-do", text: "Gửi file nghe cho cả lớp" });
    expect(evening(t, CLASS)).toBe("20:00");
    expect(book.openNotes()).toHaveLength(1);
  });
});

describe("memory", () => {
  it("takes a given name only one child has, and asks when a nickname is another child's real name", async () => {
    const t = await start();
    const says = async (value: string, student: string): Promise<unknown> => (await run(t, GV, "notebook.remember", { facet: "other", value, student, classId: CLASS })).result?.data;
    const about = (text: string): string | undefined => book.memories("person").find((m) => m.text.includes(text))?.studentId;
    await says("hay quên tai nghe", "An");
    await run(t, PARENT, "notebook.familyRemember", { facet: "nickname", value: "An" }, PRIVATE); // Gia Bảo's family
    expect(await says("đi xe buýt về", "An")).toMatchObject({ ok: false });
    await says("thích đọc truyện", "Hoài An");
    expect(about("đi xe buýt")).toBeUndefined();
    expect(about("đọc truyện")).toBeDefined();
    expect(about("đọc truyện")).toBe(about("tai nghe"));
  });

  it("another class's people stay with its teachers and the management when a colleague names that class", async () => {
    const t = await start();
    await run(t, GV, "notebook.remember", { facet: "other", value: "hay quên tai nghe", student: "Hoài An", classId: CLASS });
    await approved(t, GV, "Lớp này nhắc bài ngắn thôi", CLASS);
    t.bot.services.directory.grantRole("gv-khac", "gv", { classId: OTHER });
    t.bot.services.directory.grantRole("quan-ly", "bql");
    const seen = (personId: string): string => book.memoryFor({ threadId: personId, personId, classId: OTHER, audience: "staff", text: `lớp ${CLASS} sao rồi` }).text;
    expect(seen("gv-khac")).toContain("nhắc bài ngắn");
    expect(seen("gv-khac")).not.toContain("tai nghe");
    expect(seen("quan-ly")).toContain("tai nghe");
  });

  it("a family's thread gets only its own child, never what colleagues say", async () => {
    const t = await start();
    await run(t, GV, "notebook.remember", { facet: "nickname", value: "Bin", student: "Gia Bảo", classId: CLASS });
    await run(t, GV, "notebook.remember", { facet: "nickname", value: "Sóc", student: "Hoài An", classId: CLASS });
    await run(t, GV, "notebook.remember", { facet: "other", value: "mẹ hay nhắn lúc nửa đêm", student: "Bin", classId: CLASS });
    await run(t, PARENT, "notebook.familyRemember", { facet: "address", value: "chị Thảo" }, PRIVATE);
    await approved(t, GV, "Đừng hứa chấm bài trong ngày", CLASS);
    const family = book.memoryFor({ threadId: PRIVATE, personId: PARENT, classId: OTHER }).text;
    for (const s of ["Bin", "chị Thảo"]) expect(family).toContain(s);
    for (const s of ["Sóc", "nửa đêm", "Đừng hứa"]) expect(family).not.toContain(s);
    const main = book.memoryFor({ threadId: MAIN, personId: PARENT }).text;
    for (const s of ["Bin", "Sóc", "Thảo", "Đừng hứa"]) expect(main).not.toContain(s);
    const staff = book.memoryFor({ threadId: TEACHERS, personId: GV }).text;
    for (const s of ["Bin", "nửa đêm", "Đừng hứa"]) expect(staff).toContain(s);
  });

  it("refuses money, health and opinions; a parent cannot change how he works; an absence ends by itself", async () => {
    const t = await start({ at: vnDate(2026, 12, 21, 23, 0), features: ["notebook"] });
    for (const value of ["nhà đang nợ học phí", "bị bệnh tim", "lười lắm"]) expect((await run(t, GV, "notebook.remember", { facet: "other", value, student: "Gia Bảo", classId: CLASS })).result?.data).toMatchObject({ ok: false });
    expect((await run(t, PARENT, "notebook.adjust", { text: "đừng nhắc bài nữa", classId: CLASS }, PRIVATE)).status).toBe("denied");
    await run(t, GV, "notebook.remember", { facet: "away", value: "bị sốt", student: "Gia Bảo", classId: CLASS, until: "21/12" });
    expect(book.memoryFor({ threadId: PRIVATE }).text).toBe(`1. Nguyễn Gia Bảo, lớp ${CLASS}: Nghỉ đến hết 21/12`);
    await t.run(1.1 * HOUR);
    expect(book.memories()).toEqual([]);
  });

  it("stays within the budget, the most specific first, and forgets on request", async () => {
    const t = await start();
    for (let i = 0; i < 30; i++) await approved(t, BQL, `Quy tắc chung số ${i} về mục${i} việc${i} khác${i} nhau${i} hoàn${i} toàn${i}`);
    await run(t, GV, "notebook.remember", { facet: "address", value: "cô Lan" });
    const all = book.memoryFor({ threadId: TEACHERS, personId: GV });
    expect(all.text.length).toBeLessThanOrEqual(1500);
    expect(all.entries[0]?.text).toContain("cô Lan");
    await run(t, GV, "notebook.forget", { about: "quên cái đó đi" });
    expect(book.memoryFor({ threadId: TEACHERS, personId: GV }).text).not.toContain("cô Lan");
    expect(t.bot.services.settings.effective<{ titles: Record<string, string> }>("persona").titles).toEqual({});
  });

});

describe("how colleagues are called", () => {
  it("takes thầy or cô for a colleague from another, and every message to them and to families uses it", async () => {
    const t = await start();
    t.channel.members.set(TEACHERS, [{ id: GV, displayName: "Gv - Phương Lan", isSelf: false }, { id: TA, displayName: "Vy", isSelf: false }]);
    const people = new People({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, classes: { get: () => undefined }, titles: () => t.bot.services.settings.effective<{ titles: Record<string, string> }>("persona").titles });
    expect(people.titleOf(GV)).toBeUndefined();
    const out = await run(t, BQL, "notebook.remember", { facet: "other", person: "Lan", value: "thầy", classId: CLASS });
    expect(out.result?.data).toMatchObject({ ok: true });
    expect(people.titleOf(GV)).toBe("thầy");
    expect(people.titleOf(BQL)).toBeUndefined();
    // "chị Lan" between colleagues says nothing a family could be told.
    await run(t, GV, "notebook.remember", { facet: "address", value: "chị Lan" });
    expect(people.titleOf(GV)).toBeUndefined();
    expect((await run(t, BQL, "notebook.remember", { facet: "address", person: "Tuấn", value: "thầy" })).result?.data).toMatchObject({ ok: false });
  });
});

describe("writing down", () => {
  it("merges the same wish, and the copied text holds no name, id, class or link", async () => {
    const t = await start();
    await t.say(TEACHERS, GV, "em ơi", { senderName: "Gv - Phương Lan" });
    await run(t, GV, "notebook.note", { kind: "cannot-do", text: "Cô Phương Lan muốn gửi file nghe cho bạn Bảo lớp B1.9 qua https://example.com/x1, số 0912345678" }, TEACHERS);
    const twice = await run(t, TA, "notebook.note", { kind: "cannot-do", text: "Muốn gửi file nghe cho bạn bảo qua https://example.com/x1 số 0912345678, cô Phương Lan lớp B1.9" }, TEACHERS);
    expect(twice.result?.data).toMatchObject({ times: 2 });
    const copied = book.copyText();
    expect(copied).toContain("2 lần");
    expect(copied).toContain("file nghe");
    for (const s of ["Lan", "Bảo", "B1.9", "example.com", "0912345678", GV]) expect(copied).not.toContain(s);
    // From a family: no name even in the notebook, no quoted message, nobody to tell.
    await run(t, PARENT, "notebook.familyNote", { text: "Phụ huynh bạn Gia Bảo thấy em trả lời chậm" }, PRIVATE);
    expect(book.openNotes().find((x) => x.kind === "idea")?.what).not.toContain("Bảo");
  });

  it("tells whoever asked once, only when the admin ticked it", async () => {
    const t = await start();
    const id = (n1: CommandOutcome): number => (n1.result?.data as { id: number }).id;
    const a = id(await run(t, GV, "notebook.note", { kind: "cannot-do", text: "gửi file nghe cho học viên vắng" }, TEACHERS));
    const b = id(await run(t, GV, "notebook.note", { kind: "idea", text: "đổi màu bảng thống kê" }, TEACHERS));
    const decide = (x: number, tell: boolean) => t.bot.services.commands.run({ action: "notebook.decide", args: { id: x, status: "done", comment: "", tell }, requester: { kind: "admin-page" }, reason: "test" });
    await decide(a, true);
    await decide(b, false);
    // A failed request holds the last person's words: nobody else is sent them, even when ticked.
    const failed = book.keepSaid({ kind: "person", zaloId: GV, threadId: TEACHERS }, { action: "grading.regrade", words: "chấm lại bài làm được rồi mà", why: "chưa có bài" });
    await decide(failed?.id ?? 0, true);
    await t.run(2 * HOUR);
    const told = sentTo(t, TEACHERS).filter((x) => x.includes("làm được rồi"));
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("file nghe");
  });

  it("puts one line in the morning message only when there is something", async () => {
    const t = await start({ at: vnDate(2026, 12, 21, 7, 0), features: ["notebook", "control-room"] });
    expect(book.digestLine()).toBeUndefined();
    await run(t, GV, "notebook.note", { kind: "idea", text: "đổi màu bảng thống kê" });
    await t.run(0.7 * HOUR);
    expect(sentTo(t, CONTROL).find((x) => x.includes("Tin buổi sáng"))).toContain("Sổ tay: 1 việc mới ghi lại để sửa.");
  });
});

it("text helpers and migrations", () => {
  expect(likeness("gửi file nghe cho cả lớp", "Vinh gửi cho lớp file nghe nhé")).toBeGreaterThanOrEqual(SAME);
  expect(likeness("gửi file nghe cho cả lớp", "nhắc bài lúc 20h")).toBeLessThan(SAME);
  expect(scrub("chị Thanh Hà hỏi Vinh #H3", [])).toBe("chị [tên] hỏi Vinh [mã]");
  for (const m of notebookMigrations) {
    expect(lintAdditive(m.sql)).toEqual([]);
    expect(lintFeatureTables(m.sql, "notebook")).toEqual([]);
  }
});

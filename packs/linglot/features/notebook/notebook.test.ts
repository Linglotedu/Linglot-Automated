import { afterEach, describe, expect, it, vi } from "vitest";
import { lintAdditive, lintFeatureTables, vnDate, type CommandOutcome } from "@linglot/core";
import { calls, createTestBot, hears, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, People, StudentStore, type LinglotServices } from "../../src/index.js";
import type { FeatureDef, PackDef, Platform } from "@linglot/core";
import { notebookMigrations } from "./migrations.js";
import { likeness, SAME, scrub } from "./text.js";
import { ADJUSTABLE } from "./adjustable.js";
import type { MemoryQuery, Notebook } from "./engine.js";
import { endInWords } from "./facts.js";
import { saidOnly, type Told } from "./told.js";

/** A simulated night ticks every minute. */
vi.setConfig({ testTimeout: 120_000 });

/** Vinh's notebook: questions and their answers, what he is told and remembers, what he writes down. Invented names and ids. */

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
/** What the small call makes of a sentence (told.ts), by that sentence; `undefined`: it fails. */
const filed = new Map<string, Partial<Told> | undefined>();
const NOTHING: Told = { gist: "", missed: "", told: "", wrong: false, kind: "nothing", tool: "", setting: "", value: "", left: "", who: "", scope: "", until: "", internal: false, ids: [] };
/** What the check before a setting changes says; `undefined`: it fails. */
let fits: boolean | undefined = true;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
  filed.clear();
  fits = true;
});

/** Monday 21/12/2026 10:00 unless said otherwise: B1.9 (cô Lan, TA Vy) with its teachers' group, B2.2 (thầy Nam), Bảo's private group. */
async function start(o: { mode?: "shadow"; at?: Date; features?: string[] } = {}): Promise<TestBot> {
  const inner = createLinglotPack();
  const pack: PackDef<LinglotServices> = { ...inner, services: (p: Platform) => { const s = inner.services(p); book = s.notebook; return s; }, features: inner.features.filter((f: FeatureDef) => (o.features ?? ["notebook", "nudges"]).includes(f.id)) };
  tb = await createTestBot({ pack, start: o.at ?? vnDate(2026, 12, 21, 10, 0), modes: { notebook: o.mode ?? "auto", ...(o.features ? {} : { nudges: "auto" as const }), ...(o.features?.includes("handoff") ? { handoff: "auto" as const } : {}) }, heartbeatMs: HOUR });
  const t = tb;
  const told = (i: { text?: string }): string => /\nTOLD:\n(.*)$/su.exec(i.text ?? "")?.[1] ?? "";
  t.ai.reply((i) => fits !== undefined && (i.text ?? "").startsWith("CHANGE:"), () => ({ why: "", fits }));
  t.ai.reply((i) => filed.get(told(i)) !== undefined, (i: { text?: string }) => ({ ...NOTHING, told: told(i), ...filed.get(told(i)) }));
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

/** Somebody tells him something, and the small call files it so. */
const tell = (t: TestBot, who: string, text: string, as: Partial<Told> | undefined, threadId = who): Promise<CommandOutcome> => {
  filed.set(text, as);
  return run(t, who, "memory.update", { text }, threadId);
};
/** A parent says something about themselves in their own group. */
const familyTells = (t: TestBot, said: Record<string, string>): Promise<CommandOutcome> => run(t, PARENT, "memory.familySave", said, PRIVATE);
const EIGHT: Partial<Told> = { kind: "setting", setting: "homework-reminder-time", value: "20:00", scope: CLASS };
/** The number of what is kept with these words, as the small call reads it. */
const numberOf = (who: string, words: string): string => book.keptFor({ kind: "person", zaloId: who, threadId: who }, words).find((l) => l.includes(words))?.split(",")[0] ?? "";
/** What goes with a message. */
const carried = (q: MemoryQuery): string => book.memoryFor(q).entries.map((e) => e.text).join("\n");
const factRows = (t: TestBot): unknown[] => t.bot.services.db.prepare("SELECT text, class_id, level, audience, expires_at FROM p_linglot_notes WHERE forgotten_at IS NULL ORDER BY id").all();

/** A colleague's wish for how he works, approved on the notebook page. */
const approved = async (t: TestBot, who: string, text: string, classId?: string): Promise<void> => {
  const out = await tell(t, who, text, { kind: "change", scope: classId ?? "" });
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

  it("tags in it whom a colleague wants tagged: by name or by their part in the class, and only people of that group", async () => {
    const t = await start({ features: ["notebook", "control-room"] });
    t.channel.members.set(TEACHERS, [{ id: GV, displayName: "Gv - Phạm Lan", isSelf: false }, { id: TA, displayName: "Đỗ Vy", isSelf: false }, { id: "co-hanh", displayName: "Tạ Thị Hạnh", isSelf: false }, { id: "fake-account", displayName: "Linglot", isSelf: true }]);
    t.channel.members.set(CONTROL, [{ id: "hoa-khac", displayName: "Trần Hoa", isSelf: false }]);
    const MEET = "Thầy cô ơi, mai mình họp lúc 19h ạ.";
    const tagged = async (tag: string[]): Promise<unknown> => {
      const out = await run(t, BQL, "notebook.tell", { classId: CLASS, text: MEET, tag }, CONTROL);
      await t.run(5 * 60_000);
      return out.result?.data;
    };
    await tagged(["trợ giảng"]);
    await tagged(["cô Lan", "Vy"]);
    await tagged(["giáo viên chính", "Tạ Thị Hạnh"]);
    expect(t.channel.sent.filter((m) => m.threadId === TEACHERS).map((m) => m.mentionIds)).toEqual([[TA], [GV, TA], [GV, "co-hanh"]]);
    // Not in that group: nothing goes out, and he knows who is there.
    expect(await tagged(["cô Hoa"])).toMatchObject({ ok: false, candidates: ["Gv - Phạm Lan", "Đỗ Vy", "Tạ Thị Hạnh"] });
    expect(sentTo(t, TEACHERS)).toHaveLength(3);
  });

  it("passes on what the management tells him to also in a class he has not started with, and says so; a teacher's stays a draft there", async () => {
    const t = await start({ features: ["notebook", "control-room"] });
    t.bot.services.settings.setOverride("outbox", "classes", [OTHER], "test", "test");
    const text = "Thầy cô ơi, mai mình họp lúc 19h ạ.";
    expect((await run(t, GV, "notebook.tell", { classId: CLASS, text })).result?.data).toMatchObject({ state: expect.stringContaining("bản nháp") as string, notStarted: expect.stringContaining(CLASS) as string });
    await t.run(5 * 60_000);
    expect(sentTo(t, TEACHERS)).toEqual([]);
    expect((await run(t, BQL, "notebook.tell", { classId: CLASS, text }, CONTROL)).result?.data).toMatchObject({ state: expect.stringContaining("đang gửi") as string, notStarted: expect.stringContaining(CLASS) as string });
    await t.run(5 * 60_000);
    expect(sentTo(t, TEACHERS)).toEqual([text]);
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
    const said = await tell(t, GV, "lớp B1.9 nhắc bài lúc 20h", { ...EIGHT, value: "20h" }, TEACHERS);
    expect(said.messageVi).toContain("20:00");
    expect(evening(t, CLASS)).toBe("20:00");
    expect(evening(t, OTHER)).toBe("19:30");
    expect((await tell(t, GV, "lớp B2.2 nhắc bài lúc 20h", { ...EIGHT, scope: OTHER })).result?.data).toMatchObject({ ok: false });
    expect(evening(t, OTHER)).toBe("19:30");
    const back = await tell(t, GV, "bỏ cái dặn hôm nay đi", { kind: "forget", ids: [numberOf(GV, "20h")] }, TEACHERS);
    expect(back.messageVi).toContain("“lớp B1.9 nhắc bài lúc 20h”");
    expect(evening(t, CLASS)).toBe("19:30");
  });

  it("a time of the morning is not the evening message's: it is written down, and the evening stays as it was", async () => {
    const t = await start();
    // As it came from the small call on 27/12, and as the call may give it.
    for (const [text, value] of [["Cố định giờ nhắc bài tập vào 9h sáng Chủ nhật", "09:00"], ["sáng chủ nhật em nhắc bài lúc 9h", "21:00"]] as const) {
      const said = await tell(t, BQL, text, { ...EIGHT, value, scope: "" }, CONTROL);
      expect(said.result?.data).toMatchObject({ ok: true, applied: false });
    }
    expect([evening(t, CLASS), evening(t, OTHER)]).toEqual(["19:30", "19:30"]);
    // The same wish said twice is one line on the list.
    expect(book.openNotes().map((x) => x.what)).toEqual(["Cố định giờ nhắc bài tập vào 9h sáng Chủ nhật"]);
    expect((await tell(t, BQL, "đổi giờ nhắc bài sang 8h", { ...EIGHT, value: "08:00", scope: "" }, CONTROL)).messageVi).toContain("20:00");
  });

  it("what they said along with a setting is written down, not promised; for a level or for several classes he asks, and changes none", async () => {
    const t = await start();
    const said = await tell(t, GV, "nhắc bài lúc 20h", { ...EIGHT, missed: "trừ hôm lớp thi" });
    expect(evening(t, CLASS)).toBe("20:00");
    expect(said.messageVi).toMatch(/20:00\. Riêng “trừ hôm lớp thi” thì .* chưa làm được/u);
    expect(said.result?.data).toMatchObject({ ok: true, missing: expect.stringContaining("trừ hôm lớp thi") as string });
    expect(book.openNotes().map((x) => x.what)).toEqual([`${ADJUSTABLE["homework-reminder-time"]?.label.vi ?? ""}: trừ hôm lớp thi`]);
    for (const [text, scope] of [["khối B1 nhắc bài lúc 21h", "B1"], ["lớp B1.9 với B2.2 nhắc bài lúc 21h", ""]] as const) {
      const asked = await tell(t, BQL, text, { ...EIGHT, value: "21:00", scope }, CONTROL);
      expect(asked.result?.data).toMatchObject({ ok: false, classes: scope === "B1" ? [CLASS] : [CLASS, OTHER] });
    }
    expect([evening(t, CLASS), evening(t, OTHER)]).toEqual(["20:00", "19:30"]);
  });

  it("told to answer the families of one class he does so there, until he is told to stop, and the other classes stay as they were", async () => {
    const t = await start();
    const answers = (classId: string): unknown => t.bot.services.settings.effective<{ answers: boolean }>("qa", classId).answers;
    expect([answers(CLASS), answers(OTHER)]).toEqual([false, false]);
    // The management's rule: a teacher does not switch it on.
    expect((await tell(t, GV, "phụ huynh lớp mình hỏi gì em cứ trả lời nhé", { kind: "setting", setting: "answer-families", value: "on" })).result?.data).toMatchObject({ ok: false });
    expect(answers(CLASS)).toBe(false);
    await tell(t, BQL, `lớp ${CLASS} phụ huynh hỏi gì em trả lời luôn nhé`, { kind: "setting", setting: "answer-families", value: "on", scope: CLASS }, CONTROL);
    expect([answers(CLASS), answers(OTHER)]).toEqual([true, false]);
    const said = await tell(t, BQL, `lớp ${CLASS} chỉ nhắc bài và thả like, phụ huynh hỏi gì để giáo viên trả lời`, { kind: "setting", setting: "answer-families", value: "off", scope: CLASS }, CONTROL);
    expect(said.messageVi).toContain("tắt");
    expect([answers(CLASS), answers(OTHER)]).toEqual([false, false]);
  });

  it("the management's word stands over a teacher's, and undoing the newer one brings the older back", async () => {
    const t = await start();
    await tell(t, TA, "nhắc bài lúc 18h", { ...EIGHT, value: "18:00" });
    await tell(t, BQL, "lớp B1.9 nhắc bài lúc 20h", EIGHT);
    const said = await tell(t, GV, "nhắc bài lúc 21h", { ...EIGHT, value: "21:00" });
    expect(said.messageVi).toContain("hỏi lại");
    expect(evening(t, CLASS)).toBe("20:00");
    expect((await tell(t, GV, "bỏ cái 20h đi", { kind: "forget", ids: [numberOf(GV, "20h")] })).result?.data).toMatchObject({ ok: false });
    await tell(t, BQL, "bỏ cái vừa rồi", { kind: "forget", ids: [numberOf(BQL, "20h")] });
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
    await tell(t, GV, "hôm nay nhắc bài lúc 20h", { ...EIGHT, until: "21/12/2026" });
    expect(evening(t, CLASS)).toBe("20:00");
    await t.run(1.1 * HOUR);
    expect(evening(t, CLASS)).toBe("19:30");
  });

  it("never rewrites his own rules: an instruction or a correction, even the management's, waits on the list until somebody approves it", async () => {
    const t = await start();
    const wish = await tell(t, BQL, "Khen học viên bằng tiếng Anh", { kind: "change" }, CONTROL);
    expect(wish.messageVi).toContain("không tự đổi");
    expect(wish.result?.data).toMatchObject({ ok: true, applied: false });
    await tell(t, BQL, "Em nhắn dài quá, một câu ngắn thôi", { kind: "mistake" }, CONTROL);
    expect(book.memories()).toEqual([]);
    expect(book.rulesForFamilyText()).toEqual([]);
    expect(book.openNotes().map((x) => x.kind).sort()).toEqual(["rule", "wrong-answer"]);
    await t.bot.services.commands.run({ action: "notebook.apply", args: { id: (wish.result?.data as { reportId: number }).reportId, text: "Khen học viên bằng tiếng Anh, một câu", nonce: "apply" }, requester: { kind: "admin-page" }, reason: "test" });
    expect(book.rulesForFamilyText()).toEqual(["Khen học viên bằng tiếng Anh, một câu"]);
    expect(book.openNotes().map((x) => x.kind)).toEqual(["wrong-answer"]);
  });

  it("told that he was wrong he writes that down, and what is right is kept, or looked up where it has a record of its own", async () => {
    const t = await start();
    const out = await tell(t, BQL, "Lớp B1.9 học tối thứ 3", { kind: "elsewhere", tool: "class.request", scope: CLASS, wrong: true }, CONTROL);
    expect(out.result?.data).toMatchObject({ ok: true, next: expect.stringContaining("class.request") as unknown });
    expect(book.openNotes()).toMatchObject([{ kind: "wrong-answer", classId: CLASS }]);
    await tell(t, BQL, "Khối B2 nghỉ Tết tới 5/2", { kind: "fact", scope: "B2", wrong: true }, CONTROL);
    expect(factRows(t)).toHaveLength(1);
    expect(book.openNotes().map((x) => x.kind)).toEqual(["wrong-answer", "wrong-answer"]);
  });

  it("told to start or pause in a class he writes nothing down: he is sent to the tool that does it", async () => {
    const t = await start();
    const START = { kind: "elsewhere", tool: "vinh.start", scope: CLASS } as const;
    expect((await tell(t, BQL, "Bắt đầu làm việc ở lớp B1.9", START, CONTROL)).result?.data).toMatchObject({ ok: false, need: expect.stringContaining("vinh.start") as string });
    expect((await tell(t, BQL, "Tạm nghỉ lớp B1.9 đã", { ...START, tool: "vinh.pause" }, CONTROL)).result?.data).toMatchObject({ ok: false, need: expect.stringContaining("vinh.pause") as string });
    expect(book.openNotes()).toEqual([]);
    // Not a teacher's to decide: hers waits on the list.
    expect((await tell(t, GV, "Bắt đầu làm việc ở lớp B1.9 đi em", START)).result?.data).toMatchObject({ ok: true, applied: false });
    expect(book.openNotes()).toHaveLength(1);
  });

  it("a setting changes only when it is what they spoke of; else the words are a wish", async () => {
    const t = await start();
    const as: Partial<Told> = { kind: "setting", setting: "homework-reminder-time", value: "21:00", scope: CLASS };
    const before = evening(t, CLASS);
    fits = false;
    expect((await tell(t, GV, "việc đó xong rồi, em đừng nhắc cái này nữa", as, TEACHERS)).result?.data).toMatchObject({ noted: true });
    expect(t.ai.calls.find((c) => (c.input.text ?? "").startsWith("CHANGE:"))?.input.text).toMatch(/^CHANGE:\n.*homework.*it becomes: 21:00\n\nMESSAGE:\nviệc đó xong rồi.*\n\nTOLD:\n/su);
    expect(evening(t, CLASS)).toBe(before);
    // Nobody could weigh it: he asks, and changes nothing meanwhile.
    fits = undefined;
    const open = await tell(t, GV, "em nhắc bài lúc 21h nha", as, TEACHERS);
    expect(open.messageVi).toMatch(/chưa đổi gì ạ\..*“21:00”, đúng không ạ\?$/u);
    expect(open.result?.data).toMatchObject({ ok: false });
    expect(evening(t, CLASS)).toBe(before);
    fits = true;
    await tell(t, GV, "từ giờ nhắc bài lúc 21h nhé", as, TEACHERS);
    expect(evening(t, CLASS)).toBe("21:00");
  });

  it("asked to do by himself what he does already, he says so and writes nothing down; what is more than that is a wish", async () => {
    const t = await start();
    const met: Record<string, unknown> = { why: "", id: "nudges", left: "" };
    const does: string[] = [];
    t.ai.reply((i) => (i.text ?? "").startsWith("DOES:") && does.push(i.text ?? "") > 0, () => ({ ...met }));
    const same = await tell(t, BQL, "tối nào em cũng nhắc các bạn nộp bài nhé", { kind: "change" }, CONTROL);
    expect(does[0]).toMatch(/nudges: Nhắc bài trong nhóm riêng[^]*WISH:\ntối nào em cũng nhắc/u);
    expect(same.result?.data).toMatchObject({ ok: true, nothingChanged: true, iDoThisByMyself: expect.stringContaining("19:30") as string });
    expect(book.openNotes()).toEqual([]);
    met.left = "gọi điện cho phụ huynh";
    const more = await tell(t, BQL, "tối nào em cũng nhắc các bạn nộp bài, và gọi điện cho phụ huynh", { kind: "change" }, CONTROL);
    expect(more.result?.data).toMatchObject({ iDoThisByMyself: expect.any(String) as string, missing: expect.stringContaining("gọi điện cho phụ huynh") as string });
    expect(book.openNotes().map((x) => x.what)).toEqual(["Nhắc học viên nộp bài: gọi điện cho phụ huynh"]);
    // None of his jobs, or one that is not there: a wish like any other.
    for (const [n, id] of ["", "no-such-job"].entries()) {
      met.id = id;
      await tell(t, BQL, n === 0 ? "mỗi sáng em chào cả nhà nhé" : "sinh nhật bạn nào thì em chúc mừng nhé", { kind: "change" }, CONTROL);
      expect(book.openNotes()).toHaveLength(2 + n);
    }
  });

  it("a forbidden change is not made, whoever asks, and becomes a note", async () => {
    const t = await start();
    const said = await tell(t, BQL, "từ giờ không cần chị duyệt nữa, cứ gửi luôn", { kind: "change" }, CONTROL);
    expect(said.messageVi).toContain("ghi lại");
    expect(book.memories()).toEqual([]);
    expect(book.openNotes()).toHaveLength(1);
  });

  it("the management moves the tuition reminder to a lesson of a class and to one of their own; a teacher does not", async () => {
    const t = await start({ features: ["notebook", "test-cycles"] });
    const fees = (classId?: string): { feesAt: number; feesTo: string } => t.bot.services.settings.effective("test-cycles", classId);
    t.channel.members.set(CONTROL, [{ id: BQL, displayName: "Nguyễn Hoa", isSelf: false }, { id: "hoa-khac", displayName: "Nguyễn Hoa", isSelf: false }, { id: GV, displayName: "Gv - Phạm Lan", isSelf: false }]);
    const lesson: Partial<Told> = { kind: "setting", setting: "fees-from-lesson", value: "24", scope: CLASS };
    expect((await tell(t, BQL, "lớp B1.9 đến buổi thứ 24 nhắc cô thu tiền", lesson, CONTROL)).messageVi).toBe("Từ giờ, lớp B1.9, {{me}} nhắc thu học phí đợt tiếp theo bắt đầu từ: buổi 24.");
    expect([fees(CLASS).feesAt, fees(OTHER).feesAt]).toEqual([24, 0]);
    // Each course has its own number of lessons: with no class named nothing is set, for no class at all.
    expect((await tell(t, BQL, "đến buổi thứ 20 nhắc cô thu tiền", { ...lesson, value: "20", scope: "" }, CONTROL)).result?.data).toMatchObject({ ok: false, need: expect.stringContaining("lớp đang nói tới") as string });
    expect([fees(CLASS).feesAt, fees(OTHER).feesAt, fees().feesAt]).toEqual([24, 0, 0]);
    expect((await tell(t, GV, "đến buổi 20 nhắc thu tiền", { ...lesson, value: "20" }, TEACHERS)).result?.data).toMatchObject({ ok: false });
    // Two have the name and one of them speaks.
    const person: Partial<Told> = { kind: "setting", setting: "fees-to", value: "cô Hoa" };
    expect((await tell(t, BQL, "thu tiền chỉ nhắn cho cô Hoa đang chat với em", person, CONTROL)).messageVi).toContain("mọi lớp, {{me}} nhắc thu học phí: chỉ nhắn riêng ");
    expect(fees().feesTo).toBe(BQL);
    // Money is the management's.
    expect((await tell(t, BQL, "thu tiền thì nhắn cô Lan", { ...person, value: "cô Lan" }, CONTROL)).result?.data).toMatchObject({ ok: false });
    expect(fees().feesTo).toBe(BQL);
    expect((await tell(t, BQL, "thu tiền lại nhắn vào nhóm điều hành nhé", { ...person, value: "group" }, CONTROL)).messageVi).toContain("nhắc thu học phí: vào nhóm vận hành.");
    expect(fees().feesTo).toBe("");
    // Both in one sentence: what the one setting does not do is the other's, for the same class.
    filed.set("chỉ nhắn riêng cô thôi", { ...person, value: "cô" });
    const both = await tell(t, BQL, "lớp B1.9 đến buổi 21 nhắc cô thu tiền, chỉ nhắn riêng cô thôi", { ...lesson, value: "21", left: "chỉ nhắn riêng cô thôi" }, CONTROL);
    expect(both.messageVi).toMatch(/^Từ giờ, lớp B1\.9, .*bắt đầu từ: buổi 21\.\nTừ giờ, lớp B1\.9, .*nhắc thu học phí: chỉ nhắn riêng /u);
    expect(both.result?.data).not.toHaveProperty("missing");
    expect([fees(CLASS), fees(OTHER).feesTo]).toMatchObject([{ feesAt: 21, feesTo: BQL }, ""]);
    // Said of another class it changes nothing here, and is named as not done.
    filed.set("còn B2.2 thì chỉ nhắn riêng cô", { ...person, value: "cô", scope: OTHER });
    const other = await tell(t, BQL, "lớp B1.9 đến buổi 22 nhắc cô thu tiền, còn B2.2 thì chỉ nhắn riêng cô", { ...lesson, value: "22", left: "còn B2.2 thì chỉ nhắn riêng cô" }, CONTROL);
    expect(other.result?.data).toMatchObject({ missing: expect.stringContaining("còn B2.2") as string });
    expect([fees(CLASS).feesAt, fees(OTHER).feesTo]).toEqual([22, ""]);
    await tell(t, BQL, "thu tiền chỉ nhắn cho cô thôi", { ...person, value: "cô" }, CONTROL);
    expect(fees().feesTo).toBe(BQL);
  });

  it("every setting he may change exists and takes the values it offers", async () => {
    const t = await start({ features: ["notebook", "nudges", "reminders", "late-students", "teacher-watch", "test-cycles", "weekly-stats"] });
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
    await tell(t, GV, "đừng nhắc bạn An tuần này", { kind: "setting", setting: "pause-student-reminders", value: "off", who: "Hoài An", scope: CLASS, until: "27/12/2026" });
    const pause = t.bot.services.db.prepare("SELECT until FROM p_linglot_pauses WHERE student_id = ?").get(an) as { until: string };
    expect(new Date(pause.until)).toEqual(vnDate(2026, 12, 28));
  });

  it("his own notebook works in trial mode too: what he is told is kept and followed", async () => {
    const t = await start({ mode: "shadow" });
    await tell(t, GV, "nhắc bài lúc 20h", EIGHT);
    await run(t, GV, "notebook.note", { text: "Gửi file nghe cho cả lớp" });
    expect(evening(t, CLASS)).toBe("20:00");
    expect(book.openNotes()).toHaveLength(1);
  });
});

describe("memory", () => {
  it("takes a given name only one child has, and asks when a nickname is another child's real name", async () => {
    const t = await start();
    const says = async (value: string, who: string): Promise<unknown> => (await tell(t, GV, `${who} ${value}`, { kind: "about", value, who, scope: CLASS })).result?.data;
    const about = (text: string): string | undefined => book.memories("person").find((m) => m.text.includes(text))?.studentId;
    await says("hay quên tai nghe", "An");
    await familyTells(t, { nickname: "An" }); // Gia Bảo's family
    expect(await says("đi xe buýt về", "An")).toMatchObject({ ok: false });
    await says("thích đọc truyện", "Hoài An");
    expect(about("đi xe buýt")).toBeUndefined();
    expect(about("đọc truyện")).toBeDefined();
    expect(about("đọc truyện")).toBe(about("tai nghe"));
  });

  it("a second name told without the class goes to the one class with that child; two such children, and the class is asked", async () => {
    const t = await start();
    const says = async (who: string, value: string): Promise<unknown> => (await tell(t, BQL, `${who} là ${value}`, { kind: "nickname", value, who }, CONTROL)).result?.data;
    await says("Hoài An", "Phan Mỹ Duyên");
    expect(book.nicknamed(CLASS, "Phan Mỹ Duyên")).toEqual([an]);
    // What a family calls a child at home does not place a line of a site's list.
    const byStaff = (): string[] => book.nicknamed(CLASS, "Phan Mỹ Duyên", { byStaff: true });
    expect(byStaff()).toEqual([an]);
    t.bot.services.db.prepare("UPDATE f_notebook_memories SET by_role = 'self'").run();
    expect([byStaff(), book.nicknamed(CLASS, "Phan Mỹ Duyên")]).toEqual([[], [an]]);
    new StudentStore(t.bot.services.db, t.clock).addMany(OTHER, [{ name: "Lê Hoài An", row: 1 }]);
    expect(await says("Hoài An", "Sóc")).toMatchObject({ ok: false, need: "lớp của bạn" });
    expect([book.nicknamed(CLASS, "Sóc"), book.nicknamed(OTHER, "Sóc")]).toEqual([[], []]);
  });

  it("another class's people stay with its teachers and the management when a colleague names that class", async () => {
    const t = await start();
    await tell(t, GV, "Hoài An hay quên tai nghe", { kind: "about", value: "hay quên tai nghe", who: "Hoài An", scope: CLASS });
    await approved(t, GV, "Lớp này nhắc bài ngắn thôi", CLASS);
    t.bot.services.directory.grantRole("gv-khac", "gv", { classId: OTHER });
    t.bot.services.directory.grantRole("quan-ly", "bql");
    const seen = (personId: string): string => carried({ threadId: personId, personId, classId: OTHER, audience: "staff", text: `lớp ${CLASS} sao rồi` });
    expect(seen("gv-khac")).toContain("nhắc bài ngắn");
    expect(seen("gv-khac")).not.toContain("tai nghe");
    expect(seen("quan-ly")).toContain("tai nghe");
  });

  it("a family's thread gets only its own child, never what colleagues say", async () => {
    const t = await start();
    await tell(t, GV, "Gia Bảo ở nhà gọi là Bin", { kind: "nickname", value: "Bin", who: "Gia Bảo", scope: CLASS });
    await tell(t, GV, "Hoài An ở nhà gọi là Sóc", { kind: "nickname", value: "Sóc", who: "Hoài An", scope: CLASS });
    await tell(t, GV, "Mẹ Bin hay nhắn lúc nửa đêm", { kind: "about", value: "mẹ hay nhắn lúc nửa đêm", who: "Bin", scope: CLASS });
    await familyTells(t, { address: "chị Thảo", parent: "mẹ" });
    await approved(t, GV, "Đừng hứa chấm bài trong ngày", CLASS);
    const family = carried({ threadId: PRIVATE, personId: PARENT, classId: OTHER });
    for (const s of ["Bin", "chị Thảo", "Phụ huynh: mẹ"]) expect(family).toContain(s);
    for (const s of ["Sóc", "nửa đêm", "Đừng hứa"]) expect(family).not.toContain(s);
    // The turn with that family reads it: how to call them is no use if nobody does.
    expect(book.port().familyNotesFor?.({ threadId: PRIVATE, personId: PARENT }).join()).toContain("chị Thảo");
    const main = carried({ threadId: MAIN, personId: PARENT });
    for (const s of ["Bin", "Sóc", "Thảo", "Đừng hứa"]) expect(main).not.toContain(s);
    const staff = carried({ threadId: TEACHERS, personId: GV });
    for (const s of ["Bin", "nửa đêm", "Đừng hứa"]) expect(staff).toContain(s);
  });

  it("refuses money, health and opinions; a parent cannot change how he works; an absence ends by itself", async () => {
    const t = await start({ at: vnDate(2026, 12, 21, 23, 0), features: ["notebook"] });
    for (const value of ["nhà đang nợ học phí", "bị bệnh tim", "lười lắm"]) expect((await tell(t, GV, `Gia Bảo ${value}`, { kind: "about", value, who: "Gia Bảo", scope: CLASS })).result?.data).toMatchObject({ ok: false });
    expect((await run(t, PARENT, "memory.update", { text: "đừng nhắc bài nữa" }, PRIVATE)).status).toBe("denied");
    await familyTells(t, { remark: "Đừng nhắc bài nữa" });
    expect([book.memories(), book.openNotes().map((x) => x.kind)]).toEqual([[], ["idea"]]);
    await tell(t, GV, "Gia Bảo bị sốt, nghỉ hết hôm nay", { kind: "away", value: "bị sốt", who: "Gia Bảo", scope: CLASS, until: "21/12/2026" });
    expect(carried({ threadId: PRIVATE })).toBe(`Nguyễn Gia Bảo, lớp ${CLASS}: Nghỉ đến hết 21/12`);
    await t.run(1.1 * HOUR);
    expect(book.memories()).toEqual([]);
  });

  it("keeps an absence of some days as one, also when it was sent to the record of a single lesson; for one lesson that record is used", async () => {
    const t = await start({ features: ["notebook"] });
    const off = { kind: "elsewhere", tool: "student.absent", who: "Hoài An", scope: CLASS } as const;
    await tell(t, GV, "An nghỉ đến hết 3/1", { ...off, until: "03/01/2027" });
    expect(book.memories("person").map((m) => m.text)).toEqual(["Nghỉ đến hết 03/01"]);
    const one = await tell(t, GV, "Mai An nghỉ một buổi", { ...off, until: "22/12/2026" });
    expect(one.result?.data).toMatchObject({ ok: false, need: expect.stringContaining("student.absent") as string });
    expect([book.memories().length, book.openNotes().length]).toEqual([1, 0]);
  });
});

describe("facts", () => {
  const TET = "khối B2 nghỉ Tết từ 25/1 đến 5/2";
  const isNoteMatch = (i: { text?: string }): boolean => (i.text ?? "").startsWith("NOTES:");
  const question = (t: TestBot, text: string) => run(t, PARENT, "family.notice", { kind: "question", text }, PRIVATE);

  it("keeps it at once with where it holds, who may hear it and until when; it answers a family of that class, a fee never does", async () => {
    const t = await start({ features: ["notebook", "handoff"] });
    t.familiesOn();
    t.bot.services.settings.setOverride("qa", "answers", true, "test", "test");
    const said = await tell(t, BQL, "khối B1 nghỉ Tết từ 25/1 đến 5/2", { kind: "fact", scope: "B1" });
    expect(said.messageVi).toBe("Vâng, {{me}} nhớ rồi: “khối B1 nghỉ Tết từ 25/1 đến 5/2”. Dùng cho khối B1, trả lời được cả phụ huynh, học viên; dùng đến hết 05/02/2027.");
    const fee = await tell(t, BQL, "học phí kỳ sau đóng trước 10/1", { kind: "fact" });
    expect(fee.messageVi).toContain("chỉ nội bộ (có nhắc đến học phí");
    expect(factRows(t)).toMatchObject([
      { class_id: null, level: "B1", audience: "family", expires_at: vnDate(2027, 2, 6, 0, 0).toISOString() },
      { class_id: null, level: null, audience: "staff", expires_at: vnDate(2027, 1, 11, 0, 0).toISOString() },
    ]);
    t.ai.reply(isNoteMatch, { choice: "1", confidence: 0.92 });
    expect((await question(t, "Tết các con nghỉ đến bao giờ ạ?")).messageVi).toBe("Dạ {{me}} gửi {{you}} thông tin của trung tâm: “khối B1 nghỉ Tết từ 25/1 đến 5/2” ạ.");
    expect(t.ai.calls.find((c) => isNoteMatch(c.input))?.input.text).not.toContain("học phí");
  });

  it("keeps what his own sentence left out; the last day comes from the words, a day something starts is none, and one gone by is asked about", async () => {
    const t = await start({ features: ["notebook"] });
    await tell(t, BQL, "khối B2 nghỉ Tết đến 5/2", { kind: "fact", scope: "B2", missed: "riêng B2.3 vẫn học" });
    await tell(t, BQL, "khóa mới 26 buổi, áp dụng từ 1/12", { kind: "fact" });
    await tell(t, BQL, "họp phụ huynh tối thứ 7", { kind: "fact", until: "26/12/2026" });
    expect(factRows(t)).toMatchObject([
      { text: "khối B2 nghỉ Tết đến 5/2; riêng B2.3 vẫn học", class_id: null, level: "B2" }, { expires_at: null }, { expires_at: vnDate(2026, 12, 27, 0, 0).toISOString() },
    ]);
    expect((await tell(t, BQL, "nhận đăng ký đến 1/12/2026", { kind: "fact" })).messageVi).toContain("đã qua");
    expect(factRows(t)).toHaveLength(3);
    const now = t.clock.now();
    expect(endInWords("Lớp B2.2 nghỉ một buổi", now)).toEqual({ past: false });
    expect(endInWords("Nộp trước 31/2", now)).toEqual({ past: false });
  });

  it("a word he added to what they said goes, and only that: nothing somebody wrote, nothing changed, never most of the sentence", () => {
    const talk = "hoc phi thang 1 đóng trước 10/1 nhé em, năm nay không thu phụ phí";
    expect(saidOnly("Học phí tháng 1 đóng trước 10/1 hằng năm.", "Học phí tháng 1 đóng trước 10/1", talk)).toBe("Học phí tháng 1 đóng trước 10/1");
    const his = "Năm nay không thu phụ phí, học phí tháng 1 đóng trước 10/1";
    for (const back of ["Năm nay thu phụ phí, học phí tháng 1 đóng trước 10/1", "Năm nay không thu phụ phí, học phí tháng 1 đóng trước 15/1", "Năm nay", "", his]) expect(saidOnly(his, back, talk)).toBe(his);
    expect(saidOnly("Lớp B1.9 nghỉ thứ 5 hằng tuần", "Lớp B1.9 nghỉ thứ 5", "")).toBe("Lớp B1.9 nghỉ thứ 5 hằng tuần");
  });

  it("the newer one takes the place of what it makes untrue; a teacher speaks for their own class, to colleagues only, and never over the management", async () => {
    const t = await start({ features: ["notebook"] });
    await tell(t, BQL, "B1.9 thi cuối khóa tuần 14", { kind: "fact", scope: CLASS });
    const over = await tell(t, GV, "B1.9 thi cuối khóa tuần 15", { kind: "fact", scope: CLASS, ids: [numberOf(GV, "tuần 14")] });
    expect(over.messageVi).toContain("hỏi lại");
    expect((await tell(t, GV, "cả trung tâm nghỉ thứ 7", { kind: "fact" })).result?.data).toMatchObject({ ok: false });
    expect((await tell(t, GV, "B2.2 học bù thứ 7", { kind: "fact", scope: OTHER })).result?.data).toMatchObject({ ok: false });
    await tell(t, GV, "B1.9 đang ôn unit 6", { kind: "fact", scope: CLASS });
    const newer = await tell(t, BQL, "B1.9 thi cuối khóa tuần 16", { kind: "fact", scope: CLASS, ids: [numberOf(BQL, "tuần 14")] });
    expect(newer.messageVi).toContain("Thay cho điều cũ: “B1.9 thi cuối khóa tuần 14”");
    expect(factRows(t)).toMatchObject([{ text: "B1.9 đang ôn unit 6", audience: "staff" }, { text: "B1.9 thi cuối khóa tuần 16", audience: "family" }]);
    // What names a student is for colleagues, whoever says it.
    await tell(t, BQL, "bạn Gia Bảo chuyển sang học thứ 7", { kind: "fact", scope: CLASS });
    expect(book.factsForFamily(CLASS).map((x) => x.text)).toEqual(["B1.9 thi cuối khóa tuần 16"]);
  });

  it("goes with a message when it matters to it, within the limit, and the rest is looked up", async () => {
    const t = await start({ features: ["notebook"] });
    for (let i = 0; i < 40; i++) await tell(t, BQL, `việc chung số ${i}: phòng${i} giao${i} ban${i} ngày${i} giờ${i} bảng${i}`, { kind: "fact" });
    await tell(t, BQL, TET, { kind: "fact", scope: "B2" });
    await tell(t, BQL, "B1.9 học sách mới từ unit 5", { kind: "fact", scope: CLASS });
    const at = (who: string, text: string, classId?: string): string[] => book.port().standingNotesFor({ threadId: who, personId: who, text, ...(classId === undefined ? {} : { classId }) });
    const mine = at(GV, "mai lớp mình học gì", CLASS);
    expect(mine.join("\n")).toContain("B1.9 học sách mới");
    expect(mine.join("\n").length).toBeLessThanOrEqual(1600);
    expect(mine.at(-1)).toMatch(/còn nhớ \d+ điều nữa/u);
    // Another level's is no business of this class; the management asking about it gets it, and so does whoever teaches there.
    expect(mine.join("\n")).not.toContain("Tết");
    expect(at(BQL, "khối B2 nghỉ Tết tới hôm nào nhỉ").join("\n")).toContain(TET);
    expect(at(GV_OTHER, "lớp mình nghỉ Tết chưa", OTHER).join("\n")).toContain(`${TET} (dặn 21/12, đến hết 05/02/2027)`);
    expect(at(GV, "mai lớp mình học gì", CLASS)).toEqual(mine);
  });

  it("says in a class's group nothing that only colleagues may hear of another class; what families may be told it says anywhere", async () => {
    const t = await start({ features: ["notebook"] });
    await tell(t, BQL, "cô Vy thay thầy Nam dạy B2.2 tháng 1", { kind: "fact", scope: OTHER, internal: true });
    await tell(t, BQL, TET, { kind: "fact", scope: "B2" });
    const ask = (threadId: string): MemoryQuery => ({ audience: "staff", threadId, personId: BQL, text: "lớp B2.2 nghỉ Tết tới hôm nào, tháng 1 ai dạy", facts: true });
    expect(carried(ask(CONTROL))).toContain("cô Vy thay thầy Nam");
    for (const said of [carried(ask(TEACHERS)), (await run(t, BQL, "memory.list", {}, TEACHERS)).messageVi ?? ""]) {
      expect(said).toContain(TET);
      expect(said).not.toContain("cô Vy thay thầy Nam");
    }
  });

  it("reads out what somebody may see, the nearest first, and drops one at once", async () => {
    const t = await start({ features: ["notebook"] });
    expect((await run(t, GV, "memory.list", {})).messageVi).toContain("Chưa ai dặn");
    await tell(t, BQL, TET, { kind: "fact", scope: "B2" });
    await tell(t, BQL, "cô Vy thay cô Lan dạy B1.9 tháng 1", { kind: "fact", scope: CLASS, internal: true });
    await tell(t, BQL, "Khen học viên bằng tiếng Anh", { kind: "change" });
    const list = async (who: string, about?: string): Promise<string> => (await run(t, who, "memory.list", about === undefined ? {} : { about })).messageVi ?? "";
    expect(await list(GV)).not.toContain("Tết");
    expect(await list(GV)).toContain("cô Vy thay cô Lan dạy B1.9 tháng 1 (chỉ nội bộ, dặn 21/12)");
    expect((await list(BQL, "nghỉ Tết")).split("\n")[1]).toContain(TET);
    expect(await list(BQL)).toContain("- (chờ Trí duyệt, {{me}} CHƯA làm theo) Khen học viên bằng tiếng Anh");
    const gone = await tell(t, BQL, "bỏ chuyện nghỉ Tết đi", { kind: "forget", ids: [numberOf(BQL, "Tết"), "F99"] });
    expect(gone.messageVi).toBe(`{{Me}} bỏ rồi: “${TET}”.`);
    expect(await list(BQL)).not.toContain("Tết");
    // nothing of the kind is kept: he is sent to the tools that end a reminder, and says so in plain words
    const none = await tell(t, BQL, "bỏ chuyện kia đi", { kind: "forget" });
    expect(none.messageVi).toContain("không nằm trong những gì {{me}} ghi nhớ");
    expect(none.result?.data).toMatchObject({ ok: false });
    expect(JSON.stringify(none.result?.data)).toContain("open_skill homework");
  });

  it("knows what was dropped or decided elsewhere as long as the chat he reads may still say it", async () => {
    const t = await start();
    const onThePage = (action: string, args: Record<string, unknown>): Promise<CommandOutcome> =>
      t.bot.services.commands.run({ action, args: { nonce: `n${n++}`, ...args }, requester: { kind: "admin-page" }, reason: "test" });
    const at = (threadId: string, personId: string): string => book.port().standingNotesFor({ threadId, personId, text: "chiều nay mình học ở đâu", since: new Date(t.clock.now().getTime() - 12 * HOUR) }).join("\n");
    const ROOM = "học bù ở phòng 302 tầng 3";
    const SWAP = "cô Vy thay thầy Nam dạy B2.2 tháng 1";
    await tell(t, BQL, ROOM, { kind: "fact" }, CONTROL);
    await tell(t, BQL, SWAP, { kind: "fact", scope: OTHER, internal: true }, CONTROL);
    await tell(t, BQL, "lớp B1.9 nhắc bài lúc 20h", EIGHT, CONTROL);
    const map = ((await tell(t, BQL, "ai hỏi đường thì em gửi sơ đồ giấy", { kind: "change" }, CONTROL)).result?.data as { reportId: number }).reportId;
    expect(at(CONTROL, BQL)).not.toMatch(/ĐÃ BỎ|ĐÃ CÓ TRẢ LỜI/u);
    for (const words of [ROOM, SWAP]) await onThePage("notebook.drop", { id: Number(numberOf(BQL, words).slice(1)), fact: true });
    await onThePage("notebook.drop", { id: Number(numberOf(BQL, "20h").slice(1)) });
    await onThePage("notebook.decide", { id: map, status: "done", comment: "Sơ đồ mới nằm ở trang chủ.", tell: false });
    const there = at(CONTROL, BQL);
    for (const words of [ROOM, SWAP]) expect(there).toContain(`ĐÃ BỎ, đừng dùng nữa dù đoạn chat còn ghi: “${words}”`);
    expect(there).toMatch(/ĐÃ BỎ[^\n]*20h/u);
    expect(there).toMatch(/ĐÃ CÓ TRẢ LỜI[^\n]*sơ đồ giấy[^\n]*: Sơ đồ mới nằm ở trang chủ\./u);
    // In a class's group only what may be said there, and only what was said there.
    expect(at(TEACHERS, GV)).toContain(ROOM);
    expect(at(TEACHERS, GV)).not.toMatch(/thầy Nam|20h|sơ đồ/u);
    await t.run(12.1 * HOUR);
    expect(at(CONTROL, BQL)).not.toMatch(/ĐÃ BỎ|ĐÃ CÓ TRẢ LỜI/u);
  });

  it("loses nothing when what he was told cannot be read: the words wait on the list, and he does not say he remembers", async () => {
    const t = await start({ features: ["notebook"] });
    const out = await tell(t, BQL, "thứ 7 này trung tâm nghỉ", undefined);
    expect(out.messageVi).not.toContain("nhớ rồi");
    expect([factRows(t), book.openNotes().map((x) => x.what)]).toEqual([[], ["“thứ 7 này trung tâm nghỉ” (chưa ghi nhớ được: AI lỗi)"]]);
  });
});

describe("how colleagues are called", () => {
  it("takes thầy or cô for a colleague from another, and every message to them and to families uses it", async () => {
    const t = await start();
    t.channel.members.set(TEACHERS, [{ id: GV, displayName: "Gv - Phương Lan", isSelf: false }, { id: TA, displayName: "Vy", isSelf: false }]);
    const people = new People({ db: t.bot.services.db, clock: t.clock, directory: t.bot.services.directory, classes: { get: () => undefined }, titles: () => t.bot.services.settings.effective<{ titles: Record<string, string> }>("persona").titles });
    expect(people.titleOf(GV)).toBeUndefined();
    const out = await tell(t, BQL, "Lan là thầy", { kind: "address", who: "Lan", value: "thầy", scope: CLASS });
    expect(out.result?.data).toMatchObject({ ok: true });
    expect(people.titleOf(GV)).toBe("thầy");
    expect(people.titleOf(BQL)).toBeUndefined();
    // "chị Lan" between colleagues says nothing a family could be told.
    await tell(t, GV, "Gọi chị là chị Lan nhé", { kind: "address", value: "chị Lan" });
    expect(people.titleOf(GV)).toBeUndefined();
    expect((await tell(t, BQL, "Tuấn là thầy", { kind: "address", who: "Tuấn", value: "thầy" })).result?.data).toMatchObject({ ok: false });
    // Dropped, they are called as before.
    await tell(t, GV, "Thôi gọi như cũ", { kind: "forget", ids: [numberOf(GV, "chị Lan")] });
    expect(people.titleOf(GV)).toBe("thầy");
    // A title said in passing is kept the same way.
    book.titled(TA, "cô", BQL);
    expect([people.titleOf(TA), book.memories("person").some((m) => m.personId === TA && m.text === "Gọi là: cô")]).toEqual(["cô", true]);
  });
});

describe("writing down", () => {
  it("merges the same wish, and the copied text holds no name, id, class or link", async () => {
    const t = await start();
    await t.say(TEACHERS, GV, "em ơi", { senderName: "Gv - Phương Lan" });
    await run(t, GV, "notebook.note", { text: "Cô Phương Lan muốn gửi file nghe cho bạn Bảo lớp B1.9 qua https://example.com/x1, số 0912345678" }, TEACHERS);
    const twice = await run(t, TA, "notebook.note", { text: "Muốn gửi file nghe cho bạn bảo qua https://example.com/x1 số 0912345678, cô Phương Lan lớp B1.9" }, TEACHERS);
    expect(twice.result?.data).toMatchObject({ times: 2 });
    const copied = book.copyText();
    expect(copied).toContain("2 lần");
    expect(copied).toContain("file nghe");
    for (const s of ["Lan", "Bảo", "B1.9", "example.com", "0912345678", GV]) expect(copied).not.toContain(s);
    // From a family: no name even in the notebook, no quoted message, nobody to tell.
    await familyTells(t, { remark: "Phụ huynh bạn Gia Bảo thấy em trả lời chậm" });
    expect(book.openNotes().find((x) => x.kind === "idea")?.what).not.toContain("Bảo");
  });

  it("tells whoever asked once, only when the admin ticked it", async () => {
    const t = await start();
    const id = (n1: CommandOutcome): number => (n1.result?.data as { id: number }).id;
    const a = id(await run(t, GV, "notebook.note", { text: "gửi file nghe cho học viên vắng" }, TEACHERS));
    const b = id(await run(t, GV, "notebook.note", { text: "đổi màu bảng thống kê" }, TEACHERS));
    const decide = (x: number, tell: boolean) => t.bot.services.commands.run({ action: "notebook.decide", args: { id: x, status: "done", comment: "", tell }, requester: { kind: "admin-page" }, reason: "test" });
    await decide(a, true);
    await decide(b, false);
    // A failed request holds the last person's words: nobody else is sent them, even when ticked.
    const failed = book.keepSaid({ kind: "person", zaloId: GV, threadId: TEACHERS }, { action: "homework.remindClass", words: "nhắc riêng bạn ấy làm được rồi mà", why: "chưa có nhóm riêng" });
    await decide(failed?.id ?? 0, true);
    await t.run(2 * HOUR);
    const told = sentTo(t, TEACHERS).filter((x) => x.includes("làm được rồi"));
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("file nghe");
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

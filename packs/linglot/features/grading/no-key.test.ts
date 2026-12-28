import { createCanvas } from "@napi-rs/canvas";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { ChannelSendError, lintAdditive, lintFeatureTables, type AiInput } from "@linglot/core";
import { calls, hears, isTurn, resultsOf } from "@linglot/testkit/test-bot";
import { bookPage } from "../../test/fixtures/book-page.js";
import { addKey, AN, BOOK, CLASS, GV, isRead, KEY_24, lastPicture, markingBot, MINH, pagePhoto, photo, read24, reads, sendPhoto, sentTo, TEACHERS, textsTo, until, WEEK, type Marking } from "../../test/fixtures/marking-bot.js";
import type { LibrarySheet } from "../../src/domain/library.js";
import type { Graded } from "../../src/domain/scoring.js";
import { StudentStore } from "../../src/students.js";
import { studentRecord } from "../../src/records.js";
import { imageSize, samplePdf } from "../../src/media/pages.js";
import { reopen } from "./engine.js";
import { noteReturned } from "./flow.js";
import { gradingMigrations } from "./migrations.js";

/**
 * Marking without an answer key: the teachers are asked, say there is none, and Vinh solves the page himself; and a piece a colleague
 * shows him in a chat, marked and sent back there with nothing recorded.
 */

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

const isSolve = (i: AiInput): boolean => (i.system ?? "").includes("solve the exercises on");
/** The closer look at answers about to be marked wrong; here it finds each of them wrong indeed. */
const isCheck = (i: AiInput): boolean => (i.system ?? "").includes("answers about to be marked wrong");
const stillWrong = (i: AiInput): unknown => ({ items: [...(i.system ?? "").matchAll(/item (\S+): đọc được \/ read “([^”]*)”; tưởng đúng là \/ thought right “([^”]*)”/gu)].map((m) => ({ item: m[1], student: m[2], right: m[3], verdict: "wrong" })) });
const isPick = (i: AiInput): boolean => (i.system ?? "").includes("Which piece does the colleague want");
const isHereRead = (i: AiInput): boolean => (i.system ?? "").includes("homework a colleague sent");
const countOf = (m: Marking, match: (i: AiInput) => boolean): number => m.t.ai.calls.filter((c) => match(c.input)).length;
const latest = (m: Marking) => m.ctx.pack.gradings.ofStudent(CLASS, m.minh)[0];
const pictures = (m: Marking, thread: string) => sentTo(m.t, thread).filter((x) => (x.images?.length ?? 0) > 0);
const scores = (m: Marking) => m.ctx.pack.scores.forWeek(CLASS, WEEK);
/** Until the function it returns is called nothing gets into these groups: Zalo cuts every send off (`maybeSent`: after it had begun to post). */
function cutOff(m: Marking, groups: readonly string[], maybeSent: boolean): () => void {
  const send = m.t.channel.send.bind(m.t.channel);
  m.t.channel.send = (x) => (groups.includes(x.threadId) ? Promise.reject(new ChannelSendError("the line broke", maybeSent)) : send(x));
  return () => {
    m.t.channel.send = send;
  };
}
/** The Zalo id of the picture he posted when the homework was marked. */
const lastPictureOf = (m: Marking): string =>
  (m.t.bot.services.db.prepare("SELECT o.sent_msg_id AS id FROM outbox o JOIN f_grading_page_msgs p ON p.send_key = o.idempotency_key").get() as { id: string }).id;

/** Page 24 solved: all sure but for what `over` changes. */
const solved24 = (over: Record<string, object> = {}): unknown => ({
  pages: [{ image: 1, page: 24, exercises: ["a", "b"].map((x, e) => ({ exercise: String(e + 1), items: [1, 2, 3, 4, 5].map((i) => ({ item: String(i), answers: [`${x}${i}`], sure: true, ...over[`${e + 1}/${i}`] })) })) }],
});
/** A class with no key, asked for page 24 because Minh handed it in. */
async function asked(over: Record<string, object> = {}, read: unknown = read24({ "2/4": { answer: "went" } })): Promise<Marking> {
  const m = await markingBot({ noKey: true, modes: { "answer-keys": "auto" } });
  w = m;
  m.t.ai.reply(isSolve, solved24(over)).reply(isRead, read);
  await sendPhoto(m.t, MINH.group, MINH.zaloId, 1);
  await until(m, 22, 10, 10);
  expect(textsTo(m.t, TEACHERS)).toEqual([expect.stringContaining("Workbook trang 24")]);
  expect(countOf(m, isSolve)).toBe(0);
  return m;
}

describe("the teachers say there is no key", () => {
  it("of a page that has one he writes nothing down and says so: “tự chấm đi” of marked work is marking it again", async () => {
    w = await markingBot({ modes: { "answer-keys": "auto" } });
    const said = await w.t.bot.services.commands.run({ action: "key.none", args: { page: 24, classId: CLASS }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" });
    expect(said.messageVi).toContain("có đáp án rồi");
    expect(said.result?.data).toMatchObject({ ok: false, need: expect.stringContaining("grading.regrade") as string });
  });

  it.each([["an untagged message", false], ["a reply to his question", true]])("%s: he solves the page, marks it and says so; asked and solved once", async (_, quote) => {
    const m = await asked();
    const { t } = m;
    const id = (t.bot.services.db.prepare("SELECT sent_msg_id AS id FROM outbox WHERE idempotency_key LIKE 'answer-keys:ask:%'").get() as { id: string }).id;
    t.ai.reply(hears(/khong co dap an dau em/), calls("key.none"));
    await t.say(TEACHERS, GV, "không có đáp án đâu em, em tự chấm đi", quote ? { quote: { msgId: id, senderId: "fake-account" } } : {});
    await until(m, 22, 10, 45);
    const texts = textsTo(t, TEACHERS);
    expect(texts).toHaveLength(3);
    expect(texts[1]).toContain("trang 24 em tự giải rồi chấm");
    expect(texts[2]).toContain("9 điểm. Trang 24 không có đáp án nên em tự giải rồi chấm");
    expect(pictures(m, TEACHERS)).toHaveLength(1);
    expect(scores(m)).toMatchObject([{ value: 9, source: "bot" }]);
    // His own answers are never a teacher's key, and nobody is asked again.
    expect(m.ctx.pack.keys.forPage(BOOK, 24)).toBeUndefined();
    expect(m.ctx.pack.keys.count()).toBe(0);
    expect(m.ctx.pack.teacherTasks.openTasks().filter((x) => x.key.startsWith("answer-keys:"))).toEqual([]);
    expect([countOf(m, isSolve), reads(t)]).toEqual([1, 1]);
    expect(pictures(m, MINH.group)).toEqual([]);
  }, 60_000);

  it("marks by an answer of his he is not sure of too and says which; only what the page lacks is not counted", async () => {
    const m = await asked({ "1/2": { sure: false }, "2/1": { sure: false, answers: [], lacks: "recording" }, "2/2": { sure: false, answers: ["?"] } });
    await m.t.say(TEACHERS, GV, "ko có key");
    await until(m, 22, 10, 45);
    const items = latest(m)?.pages[0]?.items ?? [];
    const those = (fits: (i: Graded) => boolean): string[] => items.filter(fits).map((i) => `${i.exercise}/${i.item}`);
    expect(those((i) => i.verdict === "unsure")).toEqual(["2/1", "2/2"]);
    expect(those((i) => i.doubt === true)).toEqual(["1/2"]);
    expect(items.find((i) => i.exercise === "1" && i.item === "2")?.verdict).toBe("right");
    const text = textsTo(m.t, TEACHERS).at(-1);
    expect(text).toContain("Ảnh không có bài nghe của bài 2 nên phần đó em chưa tính điểm.");
    expect(text).toContain("Em chưa chắc bài 1 câu 2 (tạm tính đúng), thầy cô xem giúp em.");
    expect(text).toContain("Em chưa chấm được bài 2 câu 2 nên chưa tính điểm");
    expect(text).not.toMatch(/dấu \?/u);
  }, 60_000);

  it("a real key that comes later replaces his and marks again", async () => {
    const m = await asked();
    await m.t.say(TEACHERS, GV, "em tự chấm đi");
    await until(m, 22, 10, 45);
    expect(latest(m)?.score).toBe(9);
    addKey(m, 24, KEY_24.map((k) => (k.exercise === "2" && k.item === "4" ? { ...k, answers: ["went"] } : k)));
    await until(m, 22, 11, 20);
    expect(latest(m)).toMatchObject({ state: "sent", score: 10 });
    expect(pictures(m, TEACHERS)).toHaveLength(2);
    expect(textsTo(m.t, TEACHERS).at(-1)).not.toContain("tự giải");
    expect(reads(m.t)).toBe(1);
  }, 60_000);

  it("a real key with items he did not have reads the photo again", async () => {
    const m = await asked();
    await m.t.say(TEACHERS, GV, "em tự chấm đi");
    await until(m, 22, 10, 45);
    addKey(m, 24, [...KEY_24, { exercise: "3", item: "1", answers: ["c1"] }]);
    await until(m, 22, 11, 20);
    expect(reads(m.t)).toBe(2);
    expect(latest(m)?.pages[0]?.items).toHaveLength(11);
  }, 60_000);

  it("a page a teacher corrected is not touched by the later key", async () => {
    const m = await asked();
    await m.t.say(TEACHERS, GV, "em tự chấm đi");
    await until(m, 22, 10, 45);
    await m.t.say(TEACHERS, GV, "câu 3 bài 1 sai", { quote: { msgId: lastPicture(m.t, TEACHERS), senderId: "fake-account" } });
    m.ctx.pack.gradings.correct(latest(m)?.id ?? "", { kind: "score", score: 7 }, GV);
    const before = latest(m);
    addKey(m, 24, KEY_24);
    await until(m, 22, 11, 20);
    expect(latest(m)).toMatchObject({ id: before?.id, score: 7, keyVersions: before?.keyVersions });
  }, 60_000);

  it("tells the solver to ignore the handwriting, and to stay unsure rather than follow it", () => {
    const text = readFileSync(new URL("../../prompts/exercise-solve.v1.md", import.meta.url), "utf8").replace(/\s+/gu, " ");
    expect(text).toContain("Ignore everything handwritten on the page");
    expect(text).toContain("set `sure` to false; never follow what is written");
  });

  /** Minh and An marked with his answers, of which 2/4 is wrong: both wrote “b4”. */
  async function both(): Promise<Marking> {
    const m = await asked({ "2/4": { answers: ["zz"] } }, read24());
    await sendPhoto(m.t, AN.group, AN.zaloId, 2);
    await m.t.say(TEACHERS, GV, "em tự chấm đi");
    await until(m, 22, 10, 50);
    return m;
  }
  const ofAn = (m: Marking) => m.ctx.pack.gradings.ofStudent(CLASS, m.an)[0];

  it("shows his answers the first time; a correction by reply fixes them and marks the others again", async () => {
    const m = await both();
    const texts = pictures(m, TEACHERS).map((x) => x.text ?? "");
    expect(texts).toHaveLength(2);
    expect(texts.filter((x) => x.includes("Em giải: bài 1: 1 a1, 2 a2, 3 a3, 4 a4, 5 a5; bài 2: 1 b1, 2 b2, 3 b3, 4 zz, 5 b5. Sai câu nào"))).toHaveLength(1);
    expect([latest(m)?.score, ofAn(m)?.score]).toEqual([9, 9]);
    const quote = (m.t.bot.services.db.prepare("SELECT o.sent_msg_id AS id FROM outbox o JOIN f_grading_page_msgs p ON p.send_key = o.idempotency_key WHERE p.grading_id = ?").get(latest(m)?.id) as { id: string }).id;
    m.t.ai.reply(hears(/^bai 2 cau 4 dung$/), calls("grading.correct", { changes: [{ exercise: "2", items: ["4"], is: "right" }] }));
    await m.t.say(TEACHERS, GV, "bài 2 câu 4 đúng", { quote: { msgId: quote, senderId: "fake-account" } });
    await until(m, 22, 11, 30);
    expect(textsTo(m.t, TEACHERS).some((x) => x.includes("Đáp án em tự giải cũng sửa theo rồi ạ"))).toBe(true);
    expect([latest(m)?.score, ofAn(m)?.score]).toEqual([10, 10]);
    expect(ofAn(m)?.state).toBe("sent");
    expect(m.ctx.pack.keys.count()).toBe(0);
    expect(countOf(m, isSolve)).toBe(1);
  }, 60_000);

  it("takes “bài 2 câu 4 là b4” as a correction of his answers, and leaves work a teacher corrected", async () => {
    const m = await both();
    m.ctx.pack.gradings.correct(ofAn(m)?.id ?? "", { kind: "score", score: 6 }, GV);
    m.t.ai.reply(hears(/bai 2 cau 4 la b4/), calls("key.fix", { exercise: "2", item: "4", change: "answers", answer: "b4" }));
    await m.t.say(TEACHERS, GV, "bài 2 câu 4 là b4", { mentions: ["fake-account"] });
    await until(m, 22, 11, 30);
    expect(textsTo(m.t, TEACHERS).some((x) => x.includes("zz → b4"))).toBe(true);
    expect([latest(m)?.score, ofAn(m)?.score]).toEqual([10, 6]);
  }, 60_000);

  it("keeps its tables additive and prefixed", () => {
    for (const m of gradingMigrations) expect([...lintAdditive(m.sql), ...lintFeatureTables(m.sql, "grading")]).toEqual([]);
  });
});

describe("a piece a colleague shows him in a chat", () => {
  const STAFF_GROUP = "test";
  const box = { x: 0.1, y: 0.1, w: 0.2, h: 0.04 };
  /** A text on the first page, five questions on the second; `answers` as the student wrote them. */
  const read = (answers: string[]): unknown => ({
    pages: [{ image: 1, exercises: [] }, { image: 2, exercises: [{ exercise: "1", items: answers.map((answer, i) => ({ item: String(i + 1), answer, confidence: 0.95, box: { ...box, y: 0.1 * (i + 1) } })) }] }],
  });
  const solved = { pages: [{ image: 1, exercises: [] }, { image: 2, exercises: [{ exercise: "1", items: ["B", "went", "True", "saw", "?"].map((a, i) => ({ item: String(i + 1), answers: [a], sure: i !== 4 })) }] }] };
  const pdf = async (m: Marking, thread: string, who: string, text = "", more = {}): Promise<void> => {
    m.t.channel.addMedia("bai-doc", samplePdf(2), "application/pdf");
    await m.t.say(thread, who, text, { attachments: [{ kind: "file", name: "bai-doc.pdf", refId: "bai-doc" }], ...more });
  };
  async function start(answers: string[], mode: "shadow" | "auto" = "shadow", more: Record<string, "auto"> = {}): Promise<Marking> {
    w = await markingBot({ mode, noKey: true, modes: { "control-room": "auto", ...more } });
    w.t.ai.reply(isCheck, stillWrong).reply(isSolve, solved).reply(isHereRead, read(answers));
    return w;
  }

  it("marks a two-page PDF at once, in trial mode too, sends the pages back there and records nothing", async () => {
    const m = await start(["B", "goed", "True", "saw", "x"]);
    const { t } = m;
    t.ai.reply(hears(/cham bai nay/), calls("grading.here"));
    await pdf(m, STAFF_GROUP, GV);
    await t.say(STAFF_GROUP, GV, "Vinh chấm bài này rồi trả ảnh về đây");
    await t.flush();
    const [out, ...rest] = sentTo(t, STAFF_GROUP);
    expect(rest).toEqual([]);
    expect(out?.images).toHaveLength(1);
    expect(out?.text).toContain("7,5 điểm, đúng 3/4 câu. Câu sai: bài 1 câu 2 “goed”, đúng là “went”.");
    expect(out?.text).toContain("không có đáp án nên tự giải");
    expect(out?.text).toContain("Chưa tính bài 1 câu 5 vì em chưa chấm được.");
    expect(scores(m)).toEqual([]);
    expect(t.bot.services.db.prepare("SELECT (SELECT COUNT(*) FROM p_linglot_gradings) + (SELECT COUNT(*) FROM p_linglot_submissions) + (SELECT COUNT(*) FROM p_linglot_solved_keys) AS n").get()).toEqual({ n: 0 });
    // The answer is written without paying for the pictures again; the same piece is not solved twice.
    expect(t.ai.calls.at(-1)!.input.images ?? []).toEqual([]);
    expect(t.ai.calls.at(-1)!.tier).toBe("writer");
    await t.say(STAFF_GROUP, GV, "Vinh chấm bài này lại xem");
    await t.flush();
    expect(sentTo(t, STAFF_GROUP)).toHaveLength(2);
    expect(countOf(m, isSolve)).toBe(1);
  }, 60_000);

  it("keeps two exercises with the same number on one page apart, and says once that a listening came without its recording", async () => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const ex = (exercise: string, answers: string[], x: number) => ({ exercise, items: answers.map((answer, i) => ({ item: String(i + 1), answer, confidence: 0.95, box: { x, y: 0.2 + 0.1 * i, w: 0.1, h: 0.03 } })) });
    const key = (exercise: string, answers: string[], lacks?: string) => ({ exercise, items: answers.map((a, i) => ({ item: String(i + 1), answers: lacks ? [] : [a], sure: !lacks, ...(lacks ? { lacks } : {}) })) });
    m.t.ai.reply(isCheck, stillWrong).reply(isSolve, { pages: [{ image: 1, exercises: [key("1", ["post box", "bus stop"]), key("1", ["yes", "no"]), key("3", ["", ""], "recording")] }] })
      .reply(isHereRead, { pages: [{ image: 1, exercises: [ex("1", ["post box", "bus stop"], 0.1), ex("1", ["yes", "yes"], 0.6), ex("3", ["Game", "Avatar"], 0.3)] }] })
      .reply(hears(/cham bai nay/), calls("grading.here"));
    m.t.channel.addMedia("hai-muc", samplePdf(1), "application/pdf");
    await m.t.say(STAFF_GROUP, GV, "", { attachments: [{ kind: "file", name: "hai-muc.pdf", refId: "hai-muc" }] });
    await m.t.say(STAFF_GROUP, GV, "Vinh chấm bài này nhé");
    await m.t.flush();
    const text = sentTo(m.t, STAFF_GROUP).at(-1)?.text ?? "";
    expect(text).toContain("đúng 3/4 câu");
    expect(text).toContain("câu 2 “yes”, đúng là “no”");
    expect(text).toContain("bài nghe của bài 3");
  }, 60_000);

  it("says who marks writing, instead of making excuses", async () => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    m.t.ai.reply(isHereRead, { pages: [{ image: 1, writing: true, exercises: [] }] }).reply(hears(/cham bai nay/), calls("grading.here"));
    m.t.channel.addMedia("tom-tat", samplePdf(1), "application/pdf");
    await m.t.say(STAFF_GROUP, GV, "", { attachments: [{ kind: "file", name: "tom-tat.pdf", refId: "tom-tat" }] });
    await m.t.say(STAFF_GROUP, GV, "Vinh chấm bài này nhé");
    await m.t.flush();
    expect(sentTo(m.t, STAFF_GROUP).at(-1)?.text).toContain("thầy cô chấm trên web");
    expect(countOf(m, isSolve)).toBe(0);
  }, 60_000);

  it("looks closely before he marks an answer wrong: a slip of his own never reaches the student", async () => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const row = (answers: string[]) => answers.map((answer, i) => ({ item: String(i + 1), answer, confidence: 0.95, box: { x: 0.3, y: 0.2 + i * 0.1, w: 0.1, h: 0.03 } }));
    m.t.ai.reply(isCheck, { items: [{ item: "1", student: "some", right: "some", verdict: "right" }, { item: "2", student: "a few", right: "?", verdict: "unsure" }, { item: "3", student: "much", right: "many", verdict: "wrong" }] })
      .reply(isSolve, { pages: [{ image: 1, exercises: [{ exercise: "5", items: ["a few", "a lot of", "many", "any"].map((x, i) => ({ item: String(i + 1), answers: [x], sure: true })) }] }] })
      .reply(isHereRead, { pages: [{ image: 1, exercises: [{ exercise: "5", items: row(["some", "a few", "much", "any"]) }] }] })
      .reply(hears(/cham bai nay/), calls("grading.here"));
    m.t.channel.addMedia("truot", samplePdf(1), "application/pdf");
    await m.t.say(STAFF_GROUP, GV, "", { attachments: [{ kind: "file", name: "truot.pdf", refId: "truot" }] });
    await m.t.say(STAFF_GROUP, GV, "Vinh chấm bài này nhé");
    await m.t.flush();
    // What the second look leaves open is taken as right, and named.
    const text = sentTo(m.t, STAFF_GROUP).at(-1)?.text;
    expect(text).toContain("đúng 3/4 câu. Câu sai: bài 5 câu 3 “much”, đúng là “many”.");
    expect(text).toContain("Em chưa chắc bài 5 câu 2 (tạm tính đúng), thầy cô xem giúp em nhé.");
    expect(countOf(m, isCheck)).toBe(1);
  }, 60_000);

  it.each([["has no answer to", "?"], ["is not sure of", undefined]])("half of it he %s: no score for three answers of six, a score when he has an answer to all", async (_, instead) => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const six = ["a", "b", "c", "d", "e", "f"];
    m.t.ai.reply(isSolve, { pages: [{ image: 1, exercises: [{ exercise: "1", items: six.map((x, i) => ({ item: String(i + 1), answers: [i < 3 ? x : (instead ?? x)], sure: i < 3 })) }] }] })
      .reply(isHereRead, { pages: [{ image: 1, exercises: [{ exercise: "1", items: six.map((answer, i) => ({ item: String(i + 1), answer, confidence: 0.95, box: { ...box, y: 0.1 * (i + 1) } })) }] }] })
      .reply(hears(/cham bai nay/), calls("grading.here"));
    m.t.channel.addMedia("do-dang", samplePdf(1), "application/pdf");
    await m.t.say(STAFF_GROUP, GV, "", { attachments: [{ kind: "file", name: "do-dang.pdf", refId: "do-dang" }] });
    await m.t.say(STAFF_GROUP, GV, "Vinh chấm bài này nhé");
    await m.t.flush();
    const text = sentTo(m.t, STAFF_GROUP).at(-1)?.text ?? "";
    if (instead === undefined) {
      expect(text).toContain("10 điểm, đúng 6/6 câu.");
      expect(text).toContain("Em chưa chắc bài 1 câu 4, 5, 6 (tạm tính đúng), thầy cô xem giúp em nhé.");
    } else {
      expect(text).toContain("chấm được 3 câu rồi ạ, đúng 3 câu; còn 3 câu em chưa chấm được nên chưa cho điểm.");
      expect(text).not.toContain("10 điểm");
    }
  }, 60_000);

  it("marks a page sent twice once", async () => {
    const m = await start(["B", "goed", "True", "saw", "x"]);
    m.t.ai.reply(hears(/cham bai nay/), calls("grading.here"));
    await pdf(m, STAFF_GROUP, GV);
    m.t.channel.addMedia("lan-hai", samplePdf(2), "application/pdf");
    await m.t.say(STAFF_GROUP, GV, "", { attachments: [{ kind: "file", name: "lan-hai.pdf", refId: "lan-hai" }] });
    await m.t.say(STAFF_GROUP, GV, "Vinh chấm bài này nhé");
    await m.t.flush();
    expect(m.t.ai.calls.find((c) => isHereRead(c.input))?.input.images).toHaveLength(2); // two pages, not four
    expect(sentTo(m.t, STAFF_GROUP).at(-1)?.text).toContain("đúng 3/4 câu");
  }, 60_000);

  it("asked in a family's group, takes the child's whole piece, and the result goes there; the colleague alone hears that he solved it himself", async () => {
    const m = await start(["B", "goed", "True", "saw", "x"]);
    const { t } = m;
    t.ai.reply(hears(/cham bai nay|day nhe/), calls("grading.here"));
    for (const n of [1, 2]) t.channel.addMedia(`trang-${n}`, await pagePhoto(40 + n), "image/jpeg");
    await t.say(MINH.group, MINH.zaloId, "", { attachments: [photo("trang-1")] });
    await t.say(MINH.group, MINH.zaloId, "", { attachments: [photo("trang-2")] });
    const first = (t.bot.services.db.prepare("SELECT msg_id AS id FROM messages WHERE thread_id = ? ORDER BY at LIMIT 1").get(MINH.group) as { id: string }).id;
    await t.say(MINH.group, MINH.zaloId, "Minh nộp bài tập ạ");
    await t.say(MINH.group, GV, "@Linglot chấm bài này nhé", { mentions: ["fake-account"] });
    await t.flush();
    const [out] = pictures(m, MINH.group);
    expect(m.t.ai.calls.find((c) => isHereRead(c.input))?.input.images).toHaveLength(2);
    expect(out?.images).toHaveLength(1);
    expect(out?.text).toContain("7,5 điểm, đúng 3/4 câu. Em xem chỗ thầy sửa trong ảnh nhé.");
    expect(out?.text).not.toMatch(/tự giải|goed/u);
    expect(textsTo(t, GV).at(-1)).toContain("7,5 điểm (đúng 3/4 câu), và gửi vào nhóm “B2.2. Đỗ Đức Minh” rồi ạ. Bài này không có đáp án nên em tự giải");

    // One photo of the row replied to is the whole piece too.
    await t.run(3 * 60_000);
    await t.say(MINH.group, GV, "@Linglot đây nhé", { mentions: ["fake-account"], quote: { msgId: first, senderId: MINH.zaloId } });
    await t.flush();
    expect(t.ai.calls.filter((c) => isHereRead(c.input)).at(-1)?.input.images).toHaveLength(2);
    expect(pictures(m, MINH.group)).toHaveLength(2);
  }, 60_000);

  /** Told to send work to a family, he asks first; whoever wanted it says yes there. The question. */
  async function agree(m: Marking, thread: string): Promise<string> {
    const asked = textsTo(m.t, thread).at(-1) ?? "";
    expect(asked).toMatch(/^Em gửi .* vào nhóm riêng “.*” nhé\?$/su);
    await m.t.say(thread, GV, "đồng ý", thread === GV ? { threadKind: "user" } : {});
    await m.t.flush();
    return asked;
  }

  it("sends a piece he marked to the child's family when told to, once that is agreed, and only then", async () => {
    const m = await start(["B", "goed", "True", "saw", "x"]);
    const { t } = m;
    t.ai.reply(hears(/cham bai nay/), calls("grading.here")).reply(hears(/gui vao nhom/), calls("grading.sendMarked", { student: "Minh" })).reply(hears(/bai cua an/), calls("grading.here", { student: "An" }));
    await pdf(m, STAFF_GROUP, GV);
    await t.say(STAFF_GROUP, GV, "Vinh chấm bài này nhé");
    await t.flush();
    await t.say(STAFF_GROUP, GV, "Vinh gửi vào nhóm phụ huynh bạn Minh nhé");
    await t.flush();
    expect(sentTo(t, MINH.group)).toEqual([]);
    expect(await agree(m, STAFF_GROUP)).toMatch(/^Em gửi bài em chấm lúc \d\d:\d\d \S+ của Minh vào nhóm riêng “B2\.2\. Đỗ Đức Minh” nhé\?$/u);
    expect(pictures(m, MINH.group)).toMatchObject([{ text: expect.stringContaining("7,5 điểm") as string }]);
    expect(textsTo(t, STAFF_GROUP).at(-1)).toMatch(/gửi bài chấm lúc \d\d:\d\d \S+ vào nhóm “/u);

    await t.run(11 * 60_000);
    // Whose it is was said: that is no word to send it there.
    await pdf(m, STAFF_GROUP, GV, "Vinh chấm bài của An nhé");
    await t.flush();
    expect(sentTo(t, STAFF_GROUP).at(-1)).toMatchObject({ text: expect.stringContaining("7,5 điểm") as string, images: [expect.any(String)] });
    expect(sentTo(t, AN.group)).toEqual([]);
    // What was An's is not sent to Minh's family, and his own is there already; An's gets it when that is asked.
    await t.say(STAFF_GROUP, GV, "Vinh gửi vào nhóm phụ huynh bạn Minh nhé");
    await t.flush();
    expect(pictures(m, MINH.group)).toHaveLength(1);
    t.ai.reply(hears(/gui cho nha an/), calls("grading.sendMarked", { student: "An" }));
    await t.say(STAFF_GROUP, GV, "Vinh gửi cho nhà An nhé");
    await t.flush();
    expect(sentTo(t, AN.group)).toEqual([]);
    await agree(m, STAFF_GROUP);
    expect(pictures(m, AN.group)).toMatchObject([{ text: expect.stringContaining("7,5 điểm") as string }]);

    // A child of that name in a class this teacher has nothing to do with: nothing goes there.
    const { directory: d } = t.bot.services;
    d.upsertGroup({ zaloId: "g-khoa", name: "C1.2 Khoa", memberCount: 3 });
    d.classifyGroup("g-khoa", { kind: "private", classId: "C1.2", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    t.ai.reply(hears(/nha ban khoa/), calls("grading.sendMarked", { student: "Khoa" }));
    await t.say(STAFF_GROUP, GV, "Vinh gửi bài đó cho nhà bạn Khoa nhé");
    await t.flush();
    expect(sentTo(t, "g-khoa")).toEqual([]);
    // Nor for somebody of every class, asked where they talk of this class's own Khoa, whose family group he is not in.
    d.grantRole(GV, "bql");
    new StudentStore(t.bot.services.db, t.clock).addMany(CLASS, [{ name: "Trần Khoa", row: 3 }]);
    await pdf(m, TEACHERS, GV, "@Linglot chấm bài này nhé");
    await t.flush();
    await t.say(TEACHERS, GV, "@Linglot gửi cho nhà bạn Khoa nhé", { mentions: ["fake-account"] });
    await t.flush();
    expect(textsTo(t, TEACHERS).at(-1)).toContain("chưa ở trong nhóm riêng nào của nhà Khoa");
    expect(sentTo(t, "g-khoa")).toEqual([]);
  }, 60_000);

  it("keeps the children's pages apart: in front of one family only its own are shown, told to send both each family gets its own, and nothing goes out twice", async () => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const { t } = m;
    t.ai.reply(isCheck, stillWrong).reply(isSolve, { pages: [{ image: 1, exercises: [{ exercise: "1", items: [{ item: "1", answers: ["went"], sure: true }] }] }] })
      .reply(isHereRead, { pages: [{ image: 1, exercises: [{ exercise: "1", items: [{ item: "1", answer: "goed", confidence: 0.95, box }] }] }] });
    const both = (action: string, args: object = {}) => (i: AiInput): unknown => (resultsOf(i).length > 0 ? { reply: "Dạ cả hai bạn rồi ạ." } : { tools: ["Minh", "An"].map((student) => ({ action, args: { student, ...args } })) });
    t.ai.reply(hears(/cham bai cua ca hai/), both("grading.here", { classId: CLASS, sentByFamily: true })).reply(hears(/gui cho ca hai/), both("grading.sendMarked"))
      .reply(hears(/gui lai cho ca hai/), both("grading.sendMarked", { again: true }));
    for (const [n, child] of [MINH, AN].entries()) {
      t.channel.addMedia(`bai-${n}`, await pagePhoto(70 + n), "image/jpeg");
      t.channel.wrote({ threadId: child.group, threadKind: "group", senderId: child.zaloId, msgId: `bai-${n}`, at: new Date(t.clock.now().getTime() - 3_600_000), attachments: [photo(`bai-${n}`)] });
    }
    await t.say(MINH.group, GV, "@Linglot chấm bài của cả hai bạn nhé", { mentions: ["fake-account"] });
    await t.flush();
    const [his, hers] = [MINH.group, GV].map((thread) => pictures(m, thread).map((x) => x.images));
    expect([his, hers]).toEqual([[[expect.any(String)]], [[expect.any(String)]]]);
    expect(hers).not.toEqual(his);

    // His is in his own group already, which is said, and hers is asked about; asked for a second time, neither goes out twice; told to
    // send them again, both do, with one yes.
    const got = (): unknown[] => [MINH.group, AN.group].map((thread) => pictures(m, thread).map((x) => x.images));
    const want = async (text: string): Promise<string> => {
      await t.say(STAFF_GROUP, GV, text);
      await t.flush();
      return textsTo(t, STAFF_GROUP).at(-1) ?? "";
    };
    await t.run(11 * 60_000);
    expect(await want("Vinh gửi cho cả hai nhà nhé")).toMatch(/^Bài này gửi vào nhóm “B2\.2\. Đỗ Đức Minh” từ lúc .* không gửi lại\.\nEm gửi bài [^\n]* của An vào nhóm riêng “[^\n]*An[^\n]*” nhé\?$/u);
    expect(got()).toEqual([his, []]);
    await want("đồng ý");
    expect(got()).toEqual([his, hers]);
    expect(await want("Vinh gửi cho cả hai nhà nhé đi")).toBe("Dạ cả hai bạn rồi ạ.");
    expect(got()).toEqual([his, hers]);
    expect(await want("Vinh gửi lại cho cả hai nhà nhé")).toMatch(/^Em gửi lại bài [^\n]* của Minh vào nhóm riêng “[^”]*Minh[^”]*” và An vào nhóm riêng “[^”]*An[^”]*” nhé\?$/u);
    expect(got()).toEqual([his, hers]);
    expect(await want("đồng ý")).toMatch(/^Dạ em gửi [^\n]*Minh[^\n]*An[^\n]*$/u);
    expect(got()).toEqual([[...(his ?? []), ...(his ?? [])], [...(hers ?? []), ...(hers ?? [])]]);
  }, 60_000);

  it("says once, where he was told to send them, that the pages may not have got to the two families", async () => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const { t } = m;
    t.ai.reply(isCheck, stillWrong).reply(isSolve, { pages: [{ image: 1, exercises: [{ exercise: "1", items: [{ item: "1", answers: ["went"], sure: true }] }] }] })
      .reply(isHereRead, { pages: [{ image: 1, exercises: [{ exercise: "1", items: [{ item: "1", answer: "goed", confidence: 0.95, box }] }] }] });
    const both = (action: string, args: object = {}) => (i: AiInput): unknown => (resultsOf(i).length > 0 ? { reply: "Dạ cả hai bạn rồi ạ." } : { tools: ["Minh", "An"].map((student) => ({ action, args: { student, ...args } })) });
    t.ai.reply(hears(/cham bai cua ca hai/), both("grading.here", { classId: CLASS, sentByFamily: true })).reply(hears(/gui cho ca hai/), both("grading.sendMarked"));
    for (const [n, child] of [MINH, AN].entries()) {
      t.channel.addMedia(`bai-${n}`, await pagePhoto(75 + n), "image/jpeg");
      t.channel.wrote({ threadId: child.group, threadKind: "group", senderId: child.zaloId, msgId: `bai-${n}`, at: new Date(t.clock.now().getTime() - 3_600_000), attachments: [photo(`bai-${n}`)] });
    }
    await t.say(STAFF_GROUP, GV, "Vinh chấm bài của cả hai bạn nhé");
    await t.flush();
    cutOff(m, [MINH.group, AN.group], true);
    await t.say(STAFF_GROUP, GV, "Vinh gửi cho cả hai nhà nhé");
    await t.flush();
    await agree(m, STAFF_GROUP);
    await t.run(15 * 60_000);
    expect(textsTo(t, STAFF_GROUP).slice(2)).toEqual([expect.stringMatching(/^Dạ em gửi bài [^\n]* vào nhóm “[^”]*Minh” và “[^”]*An[^”]*” rồi ạ\.$/u) as string, expect.stringMatching(/tới nhóm “B2\.2\. Đỗ Đức Minh”, nhóm “.*An.*” bị lỗi Zalo, em không chắc đã tới/u) as string]);

    // What nobody asked for in a chat is told to nobody there.
    t.bot.services.outbox.enqueue({ threadId: MINH.group, threadKind: "group", text: "Nhắc bài nè em." }, { priority: 1, idempotencyKey: "by-itself", feature: "nudges", correlationId: "a job" });
    const before = t.channel.sent.length;
    await t.run(15 * 60_000);
    expect(t.channel.sent).toHaveLength(before);
  }, 60_000);

  it("marks a piece again from the photo it came in, never from his own picture with the red marks, also after a restart; homework that came later is what is meant from then on", async () => {
    const m = await markingBot({ noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const { t } = m;
    t.ai.reply(isCheck, stillWrong).reply(isSolve, { pages: [{ image: 1, exercises: [{ exercise: "1", items: [{ item: "1", answers: ["went"], sure: true }] }] }] })
      .reply(isHereRead, { pages: [{ image: 1, exercises: [{ exercise: "1", items: [{ item: "1", answer: "goed", confidence: 0.95, box }] }] }] })
      .reply(hears(/cham bai nay/), calls("grading.here", { student: "Minh" })).reply(hears(/cham lai/), calls("grading.regrade", { student: "Minh" })).reply(hears(/xem lai anh nay/), calls("grading.here"));
    const seen = (): string[][] => t.ai.calls.filter((c) => isHereRead(c.input)).map((c) => [...(c.input.images ?? [])] as string[]);
    const says = async (text: string, more: object = {}): Promise<void> => {
      await t.say(TEACHERS, GV, `@Linglot ${text}`, { mentions: ["fake-account"], ...more });
      await t.flush();
    };
    t.channel.addMedia("bai-minh", await pagePhoto(91), "image/jpeg");
    t.channel.addMedia("quote:red", await pagePhoto(92), "image/jpeg");
    await says("chấm bài này của Minh nhé", { attachments: [photo("bai-minh")] });
    const { id: red } = t.bot.services.db.prepare("SELECT sent_msg_id AS id FROM outbox WHERE thread_id = ? AND json_extract(message_json, '$.images') IS NOT NULL").get(TEACHERS) as { id: string };
    await t.restart();
    // The photo of another child stands there last.
    t.channel.addMedia("bai-khac", await pagePhoto(93), "image/jpeg");
    await t.say(TEACHERS, GV, "bài của An", { attachments: [photo("bai-khac")] });
    await t.run(11 * 60_000);
    const quote = { msgId: red, senderId: "fake-account", at: t.clock.now(), attachments: [photo("quote:red")] };
    await says("em xem lại ảnh này đi, sai rồi", { quote });
    await says("chấm lại nhé", { quote });
    await says("chấm lại bài của Minh nhé");
    const [first] = seen();
    expect(first).toHaveLength(1);
    expect(seen()).toEqual([first, first, first, first]);
    expect(pictures(m, TEACHERS)).toHaveLength(4);
    // A clearer photo in the reply is marked instead.
    t.channel.addMedia("ro-hon", await pagePhoto(94), "image/jpeg");
    await t.say(TEACHERS, GV, "", { attachments: [photo("ro-hon")] });
    await says("chấm lại nhé", { quote });
    expect(seen()).toHaveLength(5);
    expect(seen().at(-1)).not.toEqual(first);
    // Homework of his that came in since is what "again" means.
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await t.run(2 * 60_000);
    await says("chấm lại bài của Minh nhé");
    expect(seen()).toHaveLength(5);
  }, 60_000);

  it("places what is written in an exercise book by the answers: two pages of the book on one sheet, each marked with its own key", async () => {
    const m = await markingBot({ noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const { t } = m;
    const keyed = (exercises: Record<string, string[]>) => Object.entries(exercises).flatMap(([exercise, answers]) => answers.map((a, i) => ({ exercise, item: String(i + 1), answers: [a] })));
    addKey(m, 30, keyed({ "1": ["river", "window", "garden", "market"], "2": ["walked", "jumped"], "3": ["who", "which"] }));
    addKey(m, 31, keyed({ "1": ["purple", "seven", "castle", "winter"] }));
    const ex = (exercise: string, ...answers: string[]): object => ({ exercise, items: answers.map((answer, i) => ({ item: String(i + 1), answer, confidence: 0.95, box_2d: [100 + 20 * i, 100, 115 + 20 * i, 300] })) });
    t.ai.reply(isHereRead, { pages: [{ image: 1, exercises: [ex("1", "river", "window", "gardin", "market"), ex("2", "walked", "jump"), ex("1", "purple", "seven", "castle", "summer")] }] })
      .reply(hears(/cham giup/), calls("grading.here", { student: "Minh" }));
    t.channel.addMedia("vo-minh", await pagePhoto(95), "image/jpeg");
    await t.say(TEACHERS, GV, "@Linglot chấm giúp bài của Minh, trang 30 và 31", { mentions: ["fake-account"], attachments: [photo("vo-minh")] });
    await t.flush();
    const [out] = pictures(m, TEACHERS);
    expect(out?.images).toHaveLength(1);
    expect(out?.text).toContain("7 điểm, đúng 7/10 câu");
    // Exercise 3 is nowhere on the sheet: it is not counted, and that is said.
    expect(out?.text).toMatch(/trang 30 bài 3 em không thấy làm nên không tính/iu);
    expect(out?.text).toContain("trang 30 bài 1 câu 3 “gardin”, đúng là “garden”; trang 30 bài 2 câu 2 “jump”, đúng là “jumped”; trang 31 bài 1 câu 4 “summer”, đúng là “winter”");
    expect(countOf(m, isSolve)).toBe(0);
  }, 60_000);

  it("shows the marked pages also when his answer ends in a question about something else", async () => {
    const m = await start(["B", "goed", "True", "saw", "x"], "shadow", { handoff: "auto" });
    const { t } = m;
    const relay = { action: "family.relay", args: { classId: CLASS, student: "Minh", text: "Bài con làm tốt", ask: "Em nhắn nhà Minh “Bài con làm tốt” nhé?" } };
    t.ai.reply(hears(/roi nhan nha minh/), (i: AiInput) => ({ tools: [resultsOf(i).length === 0 ? { action: "grading.here", args: {} } : relay] }));
    await pdf(m, STAFF_GROUP, GV);
    await t.say(STAFF_GROUP, GV, "Vinh chấm bài này rồi nhắn nhà Minh là bài con làm tốt nhé");
    await t.flush();
    expect(sentTo(t, STAFF_GROUP)).toMatchObject([{ text: expect.stringContaining("nhé?") as string, images: [expect.any(String)] }]);
  }, 60_000);

  it("told to mark what a child handed in, takes the last piece from the child's own group, in a class with no key, and shows it where he was asked", async () => {
    const m = await start(["B", "goed", "True", "saw", "x"]);
    const { t } = m;
    t.ai.reply(hears(/bai cua minh/), calls("grading.here", { student: "Minh", classId: CLASS, sentByFamily: true }));
    t.ai.reply(isPick, { choice: "1", confidence: 0.9 });
    // Written before Vinh was listening: only Zalo's own history has them. The older piece and the teacher's picture are not the work.
    const at = (min: number): Date => new Date(t.clock.now().getTime() - min * 60_000);
    for (const [i, [who, min]] of ([[MINH.zaloId, 3000], [MINH.zaloId, 100], [MINH.zaloId, 98], [GV, 90]] as const).entries()) {
      t.channel.addMedia(`cu-${i}`, await pagePhoto(60 + i), "image/jpeg");
      t.channel.wrote({ threadId: MINH.group, threadKind: "group", senderId: who, msgId: `cu-${i}`, at: at(min), attachments: [photo(`cu-${i}`)] });
    }
    await t.say(STAFF_GROUP, GV, "Vinh chấm bài của Minh đi, chưa có đáp án đâu");
    await t.flush();
    expect(t.ai.calls.find((c) => isHereRead(c.input))?.input.images).toHaveLength(2);
    expect(pictures(m, STAFF_GROUP)).toMatchObject([{ text: expect.stringContaining("7,5 điểm") as string }]);
    expect(sentTo(t, MINH.group)).toEqual([]);

    // Asked in another family's group: the colleague alone gets it.
    await t.run(11 * 60_000);
    await t.say(AN.group, GV, "@Linglot chấm bài của Minh nhé", { mentions: ["fake-account"] });
    await t.flush();
    expect(textsTo(t, AN.group)).toEqual(["Dạ vâng ạ, em nhắn thầy cô chi tiết nhé."]);
    expect([...pictures(m, AN.group), ...sentTo(t, MINH.group)]).toEqual([]);
    expect(pictures(m, GV)).toHaveLength(1);
    // In the child's own group it is shown there.
    await t.run(11 * 60_000);
    await t.say(MINH.group, GV, "@Linglot chấm bài của Minh nhé", { mentions: ["fake-account"] });
    await t.flush();
    expect(pictures(m, MINH.group)).toHaveLength(1);

    // Nothing there: he says so, and promises nothing.
    t.ai.reply(hears(/bai cua an/), calls("grading.here", { student: "An", classId: CLASS, sentByFamily: true }));
    await t.say(STAFF_GROUP, GV, "Vinh chấm bài của An nhé");
    await t.flush();
    expect(textsTo(t, STAFF_GROUP).at(-1)).toContain("không thấy ảnh hay tệp bài nào");
    expect(pictures(m, AN.group)).toEqual([]);
  }, 60_000);

  /** A workbook page two days ago, a notebook page of bare answers yesterday: what the family sent, newest last. */
  async function twoPieces(m: Marking): Promise<void> {
    for (const [i, days] of [2, 1].entries()) {
      m.t.channel.addMedia(`bai-${i}`, await pagePhoto(70 + i), "image/jpeg");
      m.t.channel.wrote({ threadId: MINH.group, threadKind: "group", senderId: MINH.zaloId, msgId: `bai-${i}`, at: new Date(m.t.clock.now().getTime() - days * 86_400_000), attachments: [photo(`bai-${i}`)] });
    }
  }

  it("marks the piece the colleague means, not simply the newest", async () => {
    const m = await start(["B"]);
    const { t } = m;
    await twoPieces(m);
    t.ai.reply(isPick, { choice: "2", confidence: 0.9 }).reply(hears(/workbook/), calls("grading.here", { student: "Minh", classId: CLASS, sentByFamily: true, which: "workbook" }));
    await t.say(STAFF_GROUP, GV, "Vinh chấm workbook của Minh đi");
    await t.flush();
    const pick = t.ai.calls.find((c) => isPick(c.input))!.input;
    expect(pick.images).toHaveLength(2);
    expect(pick.system).toContain("“workbook”");
    expect(t.channel.downloads.map((d) => d.refId)).toContain("bai-0");
    const older = (pick.images as string[])[1];
    expect(t.ai.calls.find((c) => isHereRead(c.input))?.input.images).toEqual([older]);
  }, 60_000);

  it("told to mark a child's work, counts what the management put into the child's own group, and says which piece he looked at", async () => {
    const m = await start(["B", "goed", "True", "saw", "x"]);
    const { t } = m;
    const MOTHER = "bql-me-minh";
    t.bot.services.directory.grantRole(MOTHER, "bql");
    t.ai.reply(isPick, { choice: "1", confidence: 0.9 });
    await twoPieces(m);
    for (const n of [1, 2]) {
      t.channel.addMedia(`me-${n}`, await pagePhoto(80 + n), "image/jpeg");
      t.channel.wrote({ threadId: MINH.group, threadKind: "group", senderId: MOTHER, msgId: `me-${n}`, at: new Date(t.clock.now().getTime() - 3_600_000), attachments: [photo(`me-${n}`)] });
    }
    t.ai.reply(hears(/bai cua minh/), calls("grading.here", { student: "Minh", classId: CLASS, sentByFamily: true }));
    await t.say(STAFF_GROUP, GV, "Vinh chấm bài của Minh đi");
    await t.flush();
    expect(t.channel.downloads.map((d) => d.refId)).toEqual(expect.arrayContaining(["me-1", "me-2"]));
    expect(pictures(m, STAFF_GROUP)).toMatchObject([{ text: expect.stringContaining("Bài gửi lúc 09:00 22/12 em chấm xong rồi ạ: 7,5 điểm") as string }]);
  }, 60_000);

  it("speaks to the student as the teacher, names the book's pages and gives them back in its order", async () => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const { t } = m;
    const items = (list: string[]) => [{ exercise: "2", items: list.map((answer, i) => ({ item: String(i + 1), answer, confidence: 0.95, box: { ...box, y: 0.1 * (i + 1) } })) }];
    const key = (list: string[]) => [{ exercise: "2", items: list.map((a, i) => ({ item: String(i + 1), answers: [a], sure: true })) }];
    // Page 37 came first, page 36 after it.
    t.ai.reply(isCheck, stillWrong).reply(isSolve, { pages: [{ image: 1, exercises: key(["cost"]) }, { image: 2, exercises: key(["D", "B", "C"]) }] })
      .reply(isHereRead, { pages: [{ image: 1, printed: 37, exercises: items(["C", "C", "C"]) }, { image: 2, printed: 36, exercises: items(["cost"]) }] })
      .reply(hears(/bai cua minh/), calls("grading.here", { student: "Minh", classId: CLASS, sentByFamily: true }));
    for (const n of [1, 2]) {
      t.channel.addMedia(`t-${n}`, await pagePhoto(90 + n), "image/jpeg");
      t.channel.wrote({ threadId: MINH.group, threadKind: "group", senderId: MINH.zaloId, msgId: `t-${n}`, at: new Date(t.clock.now().getTime() - 3_600_000), attachments: [photo(`t-${n}`)] });
    }
    await t.say(STAFF_GROUP, GV, "Vinh chấm bài của Minh đi");
    await t.flush();
    t.ai.reply(hears(/gui cho ban ay/), calls("grading.sendMarked"));
    await t.say(STAFF_GROUP, GV, "Vinh gửi cho bạn ấy đi");
    await t.flush();
    await agree(m, STAFF_GROUP);
    const [read, solve] = [isHereRead, isSolve].map((f) => t.ai.calls.find((c) => f(c.input))?.input.images as string[]);
    expect(solve).toEqual([...(read as string[])].reverse());
    const text = pictures(m, MINH.group)[0]?.text ?? "";
    expect(text).toBe("Thầy chấm xong bài của em rồi nhé: 5 điểm, đúng 2/4 câu. Em xem chỗ thầy sửa trong ảnh nhé.");
  }, 60_000);

  it("opens the centre's own book when the work has only the answers", async () => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const { t, ctx } = m;
    const lib = ctx.pack.library;
    const id = lib.idFor(BOOK, "Workbook Prepare 5");
    lib.put(id, { bookId: BOOK, title: "Workbook Prepare 5", by: GV, sheets: [{ pages: [36] }] });
    mkdirSync(lib.folderOf(id), { recursive: true });
    writeFileSync(lib.sheetPath(id, 0), await bookPage(300));
    const work = [{ exercise: "2", items: ["D", "B"].map((answer, i) => ({ item: String(i + 1), answer, confidence: 0.95, box: { ...box, y: 0.1 * (i + 1) } })) }];
    const withBook = (i: AiInput): boolean => isSolve(i) && (i.images ?? []).includes(lib.sheetPath(id, 0));
    t.ai.reply(withBook, { pages: [{ image: 2, exercises: [{ exercise: "2", items: [["1", "D"], ["2", "B"]].map(([item, a]) => ({ item, answers: [a], sure: true })) }] }] })
      .reply(isSolve, { pages: [{ image: 1, exercises: [{ exercise: "2", items: ["1", "2"].map((item) => ({ item, answers: [], sure: false, lacks: "question" })) }] }] })
      .reply((i) => (i.system ?? "").includes("Which book pages"), { matches: [{ book: 2, work: [1] }] })
      .reply(isHereRead, { pages: [{ image: 1, exercises: work }] })
      .reply(hears(/bai cua minh/), calls("grading.here", { student: "Minh", which: "workbook trang 36", sentByFamily: true }));
    t.channel.addMedia("vo-1", await pagePhoto(301), "image/jpeg");
    t.channel.wrote({ threadId: MINH.group, threadKind: "group", senderId: MINH.zaloId, msgId: "vo-1", at: new Date(t.clock.now().getTime() - 3_600_000), attachments: [photo("vo-1")] });
    await t.say(TEACHERS, GV, "@Linglot chấm bài của Minh trang 36 nhé", { mentions: ["fake-account"] });
    await t.flush();
    expect(pictures(m, TEACHERS)[0]?.text ?? "").toContain("10 điểm");
  }, 60_000);

  it("takes the page from the colleague's own words; told a page the work is not from, he says so and does not ask for the page again", async () => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const { t, ctx } = m;
    const lib = ctx.pack.library;
    const id = lib.idFor(BOOK, "Workbook Prepare 5");
    lib.put(id, { bookId: BOOK, title: "Workbook Prepare 5", by: GV, sheets: [{ pages: [36] }, { pages: [40] }] });
    mkdirSync(lib.folderOf(id), { recursive: true });
    for (const i of [0, 1]) writeFileSync(lib.sheetPath(id, i), await bookPage(440 + i));
    const work = [{ exercise: "2", items: ["D", "B"].map((answer, i) => ({ item: String(i + 1), answer, confidence: 0.95, box: { ...box, y: 0.1 * (i + 1) } })) }];
    const has = (i: AiInput, sheet: number): boolean => (i.images ?? []).includes(lib.sheetPath(id, sheet));
    t.ai.reply((i) => isSolve(i) && has(i, 0), { pages: [{ image: 2, exercises: [{ exercise: "2", items: [["1", "D"], ["2", "B"]].map(([item, a]) => ({ item, answers: [a], sure: true })) }] }] })
      .reply(isSolve, { pages: [{ image: 1, exercises: [{ exercise: "2", items: ["1", "2"].map((item) => ({ item, answers: [], sure: false, lacks: "question" })) }] }] })
      .reply((i) => (i.system ?? "").includes("Which book pages"), (i: AiInput) => ({ matches: has(i, 0) ? [{ book: 2, work: [1] }] : [] }))
      .reply(isHereRead, { pages: [{ image: 1, exercises: work }] })
      // He names the book and forgets the page he was told.
      .reply(hears(/minh|trang/), calls("grading.here", { student: "Minh", which: "workbook", sentByFamily: true }));
    t.channel.addMedia("vo-2", await pagePhoto(442), "image/jpeg");
    t.channel.wrote({ threadId: MINH.group, threadKind: "group", senderId: MINH.zaloId, msgId: "vo-2", at: new Date(t.clock.now().getTime() - 3_600_000), attachments: [photo("vo-2")] });
    const ask = async (text: string): Promise<string> => {
      await t.say(TEACHERS, GV, `@Linglot ${text}`, { mentions: ["fake-account"] });
      await t.flush();
      return sentTo(t, TEACHERS).map((x) => x.text ?? "").filter((x) => x !== "").at(-1) ?? "";
    };
    expect(await ask("chấm bài của Minh nhé")).toContain("cho em số trang");
    const wrong = await ask("bài đó trang 40 em nhé");
    expect(wrong).toContain("tìm theo trang 40 trong sách mà không thấy khớp");
    expect(wrong).not.toContain("cho em số trang");
    expect(await ask("chị nhầm, trang 36 em nhé")).toContain("10 điểm");
  }, 60_000);

  it("marks with the answers of the book the work is from, and solves only the rest", async () => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const { t, ctx } = m;
    const lib = ctx.pack.library;
    const keep = async (title: string, sheets: LibrarySheet[]): Promise<string> => {
      const id = lib.idFor(BOOK, title);
      lib.put(id, { bookId: BOOK, title, by: GV, sheets });
      mkdirSync(lib.folderOf(id), { recursive: true });
      for (const i of sheets.keys()) writeFileSync(lib.sheetPath(id, i), await bookPage(400 + i));
      return id;
    };
    const tasks = "Read the article about shoes. Are these sentences true or false?";
    const wb = await keep("Workbook Prepare 5", [{ pages: [9], tasks }]);
    const sb = await keep("Student's Book Prepare 5", [{ pages: [8] }, { pages: [9], tasks: "Talk about your clothes.", key: ["reading 2", "reading 3"].flatMap((exercise) => ["1", "2"].map((item) => ({ exercise, item, answers: ["T", "True"] }))) }]);
    // A teacher's book from before: its pages are no homework.
    await keep("Teacher's Book Prepare 5", [{ pages: [9], tasks }]);

    const isMatch = (i: AiInput): boolean => (i.system ?? "").includes("Which book pages");
    const read = (exercise: string, answers: string[]) => ({ exercise, items: answers.map((answer, i) => ({ item: String(i + 1), answer, confidence: 0.95, box: { ...box, y: 0.1 * (i + 1) } })) });
    const work = [read("2", ["T", "F", "shoes"]), read("3", ["", ""])]; // exercise 3 was not begun
    t.ai.reply(isMatch, { matches: [{ book: 3, work: [1] }] })
      .reply(isCheck, () => { throw new Error("the book is not questioned"); })
      .reply(isSolve, { pages: [{ image: 1, exercises: [{ exercise: "reading 2", items: [{ item: "1", answers: ["F"], sure: true }, { item: "3", answers: ["shoes"], sure: true }] }] }] })
      .reply(isHereRead, { pages: [{ image: 1, printed: null, tasks: ["Read the article about shoes. Are these sentences true"], exercises: work }] })
      .reply(isRead, { page: 9, exercises: [read("reading 2", ["T", "F"]), read("reading 3", ["", ""])] })
      .reply(hears(/cham bai nay/), calls("grading.here", { classId: CLASS, which: "trang 9" }));
    t.channel.addMedia("wb-9", await pagePhoto(410), "image/jpeg");
    await t.say(STAFF_GROUP, GV, "", { attachments: [photo("wb-9")] });
    await t.say(STAFF_GROUP, GV, "Vinh chấm bài này nhé");
    await t.flush();

    const input = (f: (i: AiInput) => boolean) => t.ai.calls.find((c) => f(c.input))?.input;
    // Where the number and the instructions agree comes first.
    expect(input(isMatch)?.images?.slice(1)).toEqual([lib.sheetPath(wb, 0), lib.sheetPath(sb, 1), lib.sheetPath(sb, 0)]);
    expect(input(isMatch)?.system).toContain("3: Student's Book Prepare 5, trang / page 9");
    expect(input(isSolve)?.system).toContain("bài / exercise reading 2: 3.");
    const text = sentTo(t, STAFF_GROUP).at(-1)?.text ?? "";
    expect(text).toContain("đúng 2/3 câu");
    expect(text).toContain("bài Reading 3 em không thấy làm nên không tính");
    expect(text).toContain("theo đáp án in trong sách Student's Book Prepare 5");
    expect(text).toContain("Câu nào sách không có đáp án thì em tự giải");
    expect(ctx.pack.keys.forPage(BOOK, 9)).toBeUndefined(); // the workbook's page 9 is another page
  }, 60_000);

  it("reads a page again with the book's questions beside it once it is found, and says which one it could not read", async () => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const { t, ctx } = m;
    const lib = ctx.pack.library;
    const id = lib.idFor(BOOK, "Student's Book Prepare 5");
    const right = [["1a", "has injured"], ["1b", "fell over"], ["1c", "was running"], ["2", "I've cut"]] as const;
    lib.put(id, { bookId: BOOK, title: "Student's Book Prepare 5", by: GV, sheets: [{ pages: [44], key: right.map(([item, a]) => ({ exercise: "1", item, answers: [a] })) }] });
    mkdirSync(lib.folderOf(id), { recursive: true });
    writeFileSync(lib.sheetPath(id, 0), await bookPage(420));
    const read = (said: Record<string, string>) => [{ exercise: "1", items: Object.entries(said).map(([item, answer], i) => ({ item, answer, confidence: 0.95, box: { ...box, y: 0.1 * (i + 1) } })) }];
    // At first the underlined choice was missed, and the next ones took its place.
    t.ai.reply((i) => (i.system ?? "").includes("Which book pages"), { matches: [{ book: 2, work: [1] }] })
      .reply(isHereRead, { pages: [{ image: 1, printed: 44, exercises: read({ "1a": "fell over", "1b": "ran" }) }] })
      .reply(isRead, { exercises: read({ "1a": "has injured", "1b": "fell over", "1c": "ran" }) })
      .reply(hears(/cham bai nay/), calls("grading.here", { classId: CLASS }));
    t.channel.addMedia("sb-44", await pagePhoto(421), "image/jpeg");
    await t.say(STAFF_GROUP, GV, "Vinh chấm bài này nhé", { attachments: [photo("sb-44")] });
    await t.flush();
    expect(t.ai.calls.find((c) => isRead(c.input))?.input.system).toContain("page 44: bài / exercise 1: câu / items 1a, 1b, 1c, 2");
    const text = sentTo(t, STAFF_GROUP).at(-1)?.text ?? "";
    expect(text).toContain("đúng 2/4 câu. Câu sai: bài 1 câu 1c “ran”, đúng là “was running”; câu 2 bỏ trống, đúng là “");
    expect(text).toContain("Em chưa chắc bài 1 câu 2 (tạm tính sai), thầy cô xem giúp em nhé.");
  }, 60_000);

  it("reads a page that came as two photos as closely as one, and counts each question once", async () => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const { t, ctx } = m;
    const lib = ctx.pack.library;
    const id = lib.idFor(BOOK, "Workbook Prepare 5");
    const right = [["1", "1", "sung"], ["1", "2", "made"], ["3", "1", "bought"], ["3", "2", "taken"], ["3", "5a", "has never asked"], ["3", "5b", "has given"]] as const;
    lib.put(id, { bookId: BOOK, title: "Workbook Prepare 5", by: GV, sheets: [{ pages: [38], key: right.map(([exercise, item, a]) => ({ exercise, item, answers: [a] })) }] });
    mkdirSync(lib.folderOf(id), { recursive: true });
    writeFileSync(lib.sheetPath(id, 0), await bookPage(430));
    const read = (said: Record<string, Record<string, string>>) => Object.entries(said).map(([exercise, items]) => ({ exercise, items: Object.entries(items).map(([item, answer], i) => ({ item, answer, confidence: 0.95, box: { ...box, y: 0.1 * (i + 1) } })) }));
    const photos = [await pagePhoto(431), await pagePhoto(432)];
    const first = createHash("sha256").update(photos[0] as Buffer).digest("hex");
    // Exercise 3 goes on on the second photo: its question 2 is on both, and the two gaps of question 5 were first taken for one.
    const top = { 1: { 1: "sung", 2: "maked" }, 3: { 1: "bought", 2: "" } };
    t.ai.reply((i) => (i.system ?? "").includes("Which book pages"), { matches: [{ book: 3, work: [1] }, { book: 3, work: [2] }] })
      .reply(isSolve, () => { throw new Error("the book has every answer"); })
      .reply(isHereRead, { pages: [{ image: 1, printed: null, exercises: read(top) }, { image: 2, printed: 38, exercises: read({ 3: { 2: "taken", 5: "has never asked, gives" } }) }] })
      // Both photos are read at the same time: which one is asked about is seen by its file.
      .reply(isRead, (i: AiInput) => ({ exercises: read(i.images?.some((p) => p.includes(first)) === true ? top : { 3: { 2: "taken", "5a": "has never asked", "5b": "gives" } }) }))
      .reply(hears(/cham bai nay/), calls("grading.here", { classId: CLASS }));
    for (const [i, name] of ["wb-38a", "wb-38b"].entries()) t.channel.addMedia(name, photos[i] as Buffer, "image/jpeg");
    await t.say(STAFF_GROUP, GV, "Vinh chấm bài này nhé", { attachments: [photo("wb-38a"), photo("wb-38b")] });
    await t.flush();
    expect(countOf(m, isRead)).toBe(2);
    const out = sentTo(t, STAFF_GROUP).at(-1);
    expect(out?.text).toContain("đúng 4/6 câu. Câu sai: trang 38 bài 1 câu 2 “maked”, đúng là “made”; trang 38 bài 3 câu 5b “gives”, đúng là “has given”.");
    expect(out?.text).not.toMatch(/dấu \?|tự giải|không thấy làm/u);
    expect(out?.images).toHaveLength(2);
  }, 60_000);

  it("takes the request from anybody in the teacher group, who need not say the class", async () => {
    const m = await start(["B", "goed", "True", "saw", "x"]);
    const { t } = m;
    // A teacher nobody gave a role, new in the class's teacher group. Another class has a Minh too.
    const { directory: d } = t.bot.services;
    d.upsertGroup({ zaloId: "g-minh-khac", name: "C1.2. Trần Minh", memberCount: 3 });
    d.classifyGroup("g-minh-khac", { kind: "private", classId: "C1.2", confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    t.ai.reply(hears(/bai cua minh/), calls("grading.here", { student: "Minh", sentByFamily: true }));
    for (const n of [1, 2]) {
      t.channel.addMedia(`gv-${n}`, await pagePhoto(100 + n), "image/jpeg");
      t.channel.wrote({ threadId: MINH.group, threadKind: "group", senderId: MINH.zaloId, msgId: `gv-${n}`, at: new Date(t.clock.now().getTime() - 3_600_000), attachments: [photo(`gv-${n}`)] });
    }
    await t.say(TEACHERS, "gv-moi", "@Linglot chấm bài của Minh giúp chị nhé", { mentions: ["fake-account"] });
    await t.flush();
    expect(pictures(m, TEACHERS)).toMatchObject([{ text: expect.stringContaining("7,5 điểm") as string }]);
    expect(sentTo(t, MINH.group)).toEqual([]);
  }, 60_000);

  it("says what he needs when the work has only answers, and marks it once he has the book page", async () => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    const { t } = m;
    const items = (list: object[]) => [{ exercise: "1", items: list }];
    const bare = { pages: [{ image: 1, exercises: items([{ item: "1", sure: false, lacks: "question" }, { item: "2", sure: false, lacks: "question" }]) }] };
    // With the book page beside it, the answers are given under the page the questions are on.
    const withBook = { pages: [{ image: 1, exercises: [] }, { image: 2, exercises: items([{ item: "1", answers: ["charge"], sure: true }, { item: "2", answers: ["cost"], sure: true }]) }] };
    t.ai.reply(isCheck, stillWrong).reply((i) => isSolve(i) && i.images?.length === 2, withBook).reply(isSolve, bare)
      .reply(isHereRead, { pages: [{ image: 1, exercises: items([{ item: "1", answer: "charge", confidence: 0.95, box }, { item: "2", answer: "paid", confidence: 0.95, box: { ...box, y: 0.3 } }]) }] })
      .reply(hears(/bai cua minh/), calls("grading.here", { student: "Minh", classId: CLASS, sentByFamily: true }));
    t.channel.addMedia("vo", await pagePhoto(80), "image/jpeg");
    t.channel.wrote({ threadId: MINH.group, threadKind: "group", senderId: MINH.zaloId, msgId: "vo", at: new Date(t.clock.now().getTime() - 3_600_000), attachments: [photo("vo")] });
    await t.say(STAFF_GROUP, GV, "Vinh chấm bài của Minh đi");
    await t.flush();
    expect(sentTo(t, MINH.group)).toEqual([]);
    expect(textsTo(t, STAFF_GROUP).at(-1)).toMatch(/còn thiếu ảnh trang sách có đề.*hỏi thầy cô trong nhóm “GV/u);
    expect(textsTo(t, TEACHERS)).toEqual([expect.stringMatching(/bài của Minh lớp .* gửi lúc .*ảnh trang sách có đề/u)]);

    await t.run(11 * 60_000);
    t.channel.addMedia("sach", await pagePhoto(81), "image/jpeg");
    await t.say(TEACHERS, GV, "đề đây, Vinh chấm bài của Minh nhé", { attachments: [photo("sach")] });
    await t.flush();
    expect(pictures(m, TEACHERS)).toMatchObject([{ text: expect.stringContaining("đúng 1/2 câu") as string }]);
    expect(pictures(m, TEACHERS)[0]?.images).toHaveLength(1);
    expect(sentTo(t, MINH.group)).toEqual([]);
  }, 60_000);

  /** Minh's homework, handed in at 10:00 in the group and in Zalo's own history of it. */
  async function homework(): Promise<Marking> {
    const m = await markingBot({ modes: { "control-room": "auto", "family-qa": "auto" } });
    w = m;
    m.t.ai.reply(isHereRead, () => { throw new Error("marked already: nobody reads it again"); }).reply(isRead, read24({ "2/4": { answer: "went" } }))
      .reply(hears(/cham.*(minh|bai nay)/), (i: AiInput) => (resultsOf(i).length > 0 ? { reply: "Dạ bài đây ạ." } : { tools: [{ action: "grading.here", args: { student: "Minh" } }] }))
      .reply(hears(/gui cho ban ay/), calls("grading.sendMarked", { student: "Minh" }));
    const id = await sendPhoto(m.t, MINH.group, MINH.zaloId, 1);
    m.t.channel.wrote({ threadId: MINH.group, threadKind: "group", senderId: MINH.zaloId, msgId: id, at: m.t.clock.now(), attachments: [photo(id.slice(2))] });
    return m;
  }

  it("counts homework as given back only while it is on its way: when it could not be sent, it waits to be passed on again and may be sent again", async () => {
    const m = await homework();
    const { t } = m;
    await until(m, 22, 10, 32);
    const sentAt = latest(m)?.sentAt;
    const mend = cutOff(m, [MINH.group], false);
    await t.say(TEACHERS, GV, "@Linglot gửi cho bạn ấy nhé", { mentions: ["fake-account"] });
    await t.flush();
    expect(latest(m)?.state).toBe("sent");
    expect(await agree(m, TEACHERS)).toBe("Em gửi bài Workbook của Đỗ Đức Minh (9 điểm) vào nhóm riêng “B2.2. Đỗ Đức Minh” nhé?");
    expect(latest(m)?.state).toBe("returned");
    await t.run(30 * 60_000);
    expect(latest(m)).toMatchObject({ state: "sent", sentAt });
    expect(latest(m)?.returnedAt).toBeUndefined();
    expect(scores(m)[0]?.returnedAt).toBeUndefined();
    const told = (thread: string): number => textsTo(t, thread).filter((x) => x.includes("chưa tới được nhóm “B2.2. Đỗ Đức Minh”")).length;
    expect([TEACHERS, GV, MINH.group].map(told)).toEqual([1, 0, 0]);
    // Asked for in front of the family (the management may), it is said to them alone.
    t.bot.services.directory.grantRole(GV, "bql");
    await t.say(MINH.group, GV, "@Linglot gửi cho bạn ấy nhé", { mentions: ["fake-account"] });
    await t.run(10_000);
    await agree(m, GV);
    await t.run(30 * 60_000);
    expect([TEACHERS, GV, MINH.group].map(told)).toEqual([1, 1, 0]);

    mend();
    await t.say(TEACHERS, GV, "@Linglot gửi cho bạn ấy đi nhé", { mentions: ["fake-account"] });
    await t.flush();
    await agree(m, TEACHERS);
    await t.run(15 * 60_000);
    expect(pictures(m, MINH.group)).toHaveLength(1);
    expect(latest(m)?.state).toBe("returned");
  }, 60_000);

  it("shows homework he marked as it was marked, whoever asks again, and counts it as passed on once he was told to send it", async () => {
    const m = await homework();
    const { t } = m;
    await until(m, 22, 10, 32);
    expect(textsTo(t, TEACHERS)).toEqual([expect.stringContaining("9 điểm") as string]);
    // By the name, then by a reply to the marked picture.
    await t.say(TEACHERS, GV, "@Linglot chấm lại bài của Minh xem", { mentions: ["fake-account"] });
    await t.flush();
    await t.say(TEACHERS, GV, "chấm bài này lại xem", { quote: { msgId: lastPictureOf(m), senderId: "fake-account" } });
    await t.flush();
    expect(pictures(m, TEACHERS)).toHaveLength(3);
    expect(pictures(m, TEACHERS).slice(1).map((x) => x.images)).toEqual([pictures(m, TEACHERS)[0]?.images, pictures(m, TEACHERS)[0]?.images]);
    expect(latest(m)).toMatchObject({ state: "sent", score: 9 });
    expect([reads(t), sentTo(t, MINH.group).length]).toEqual([1, 0]);
    // Zalo shows nothing of the group any more: what he marked is on file.
    const history = t.channel.oldMessages.bind(t.channel);
    t.channel.oldMessages = () => Promise.resolve({ messages: [] });
    await t.say(TEACHERS, GV, "@Linglot chấm lại bài của Minh xem", { mentions: ["fake-account"] });
    await t.flush();
    t.channel.oldMessages = history;
    expect(pictures(m, TEACHERS)).toHaveLength(4);
    expect(pictures(m, TEACHERS)[3]?.images).toEqual(pictures(m, TEACHERS)[0]?.images);
    expect(reads(t)).toBe(1);
    // The page replied to is Minh's, the child named is another: Minh's is not shown for hers.
    t.ai.reply(hears(/bai cua an nua/), calls("grading.here", { student: "An" }));
    await t.say(TEACHERS, GV, "chấm bài của An nữa nhé", { quote: { msgId: lastPictureOf(m), senderId: "fake-account" } });
    await t.flush();
    expect(pictures(m, TEACHERS)).toHaveLength(4);

    // His record says where the work is, and his family's what it may hear.
    const record = (forFamily: boolean): string => JSON.stringify(studentRecord(m.ctx, CLASS, m.minh, { forFamily }));
    expect(record(false)).toMatch(/chấm rồi, 9 điểm, mới chấm một lần, chưa chấm lại hay kiểm tra lại, em đã gửi vào nhóm giáo viên lúc 10:3\d [^"]*, chưa trả cho bạn ấy/u);
    expect(record(false)).toContain("sai: trang 24 bài 2 câu 4 “went”, đúng là “");
    expect(record(true)).toContain("chấm rồi, đang chờ thầy cô xem");
    expect(record(true)).not.toContain("sai:");

    // Asked whether it went there, he sends nothing: that is no order.
    t.ai.onlyAsked = () => true;
    await t.say(TEACHERS, GV, "@Linglot gửi cho bạn ấy chưa", { mentions: ["fake-account"] });
    await t.flush();
    expect([sentTo(t, MINH.group), latest(m)?.state]).toEqual([[], "sent"]);
    t.ai.onlyAsked = () => false;

    // The management switched this family off: nothing goes there, he says so, and the work still waits to be passed on.
    t.bot.services.directory.setVoice(MINH.group, false, "test");
    await t.say(TEACHERS, GV, "@Linglot gửi cho bạn ấy đi", { mentions: ["fake-account"] });
    await t.flush();
    await agree(m, TEACHERS);
    expect(textsTo(t, TEACHERS).at(-1)).toContain("chưa gửi được vào nhóm");
    expect([sentTo(t, MINH.group), latest(m)?.state]).toEqual([[], "sent"]);
    t.bot.services.directory.setVoice(MINH.group, true, "test");

    await t.say(TEACHERS, GV, "@Linglot gửi cho bạn ấy đi", { mentions: ["fake-account"] });
    await t.flush();
    await agree(m, TEACHERS);
    expect(pictures(m, MINH.group)).toMatchObject([{ text: expect.stringMatching(/9 điểm, đúng 9\/10 câu\. Em xem chỗ thầy sửa trong ảnh nhé\.$/u) as string }]);
    expect(latest(m)?.state).toBe("returned");
    expect(record(false)).toMatch(/đã trả, 9 điểm, lúc 10:3/u);
    const before = textsTo(t, TEACHERS).length;
    await until(m, 22, 13, 0);
    expect(textsTo(t, TEACHERS)).toHaveLength(before); // nobody is reminded of it
  }, 60_000);

  it("sends homework to the family as it stands now: not while it is marked again or kept back by the teacher, and with what was corrected since", async () => {
    const m = await homework();
    const { t } = m;
    const { gradings } = m.ctx.pack;
    await until(m, 22, 10, 32);
    const tell = async (text: string): Promise<string> => {
      await t.say(TEACHERS, GV, `@Linglot ${text}`, { mentions: ["fake-account"] });
      await t.flush();
      return textsTo(t, TEACHERS).at(-1) ?? "";
    };
    const become = t.bot.services.db.prepare("UPDATE p_linglot_gradings SET state = ?");
    await tell("chấm lại bài của Minh xem"); // shown here with 9 điểm, and remembered
    become.run("held");
    expect(await tell("gửi cho bạn ấy đi")).toContain("để chấm tay");
    become.run("sent");
    reopen(m.ctx, latest(m)?.submissionId ?? "", { byTeacher: true });
    expect(await tell("gửi cho bạn ấy đi")).toContain("chưa chấm lại xong");
    expect(sentTo(t, MINH.group)).toEqual([]);

    await until(m, 22, 11, 10);
    expect(latest(m)).toMatchObject({ state: "sent", score: 9 });
    await tell("chấm lại bài của Minh xem");
    await tell("gửi cho bạn ấy đi");
    // Corrected between his question and the yes: it goes as it stands then.
    gradings.correct(latest(m)?.id ?? "", { kind: "item", exercise: "2", item: "4", verdict: "right" }, GV);
    expect(await agree(m, TEACHERS)).toContain("(9 điểm)");
    expect(pictures(m, MINH.group)).toMatchObject([{ text: expect.stringContaining("10 điểm") as string }]);
  }, 60_000);

  it("told to mark homework again, does so: its old pages are out of date and not shown, another child's are, and until it is done he says so", async () => {
    const m = await homework();
    const { t } = m;
    await sendPhoto(t, AN.group, AN.zaloId, 2);
    await until(m, 22, 10, 32);
    const [old, ofAn] = [MINH, AN].map((x) => pictures(m, TEACHERS).find((p) => p.text?.includes(x.name) === true));
    expect(pictures(m, TEACHERS)).toHaveLength(2);
    t.ai.reply(hears(/lam lai tu dau/), (i: AiInput) => {
      const done = resultsOf(i);
      if (done.length === 0) return { tools: ["Minh", "An"].map((student) => ({ action: "grading.here", args: { student } })) };
      return done.length === 2 ? { tools: [{ action: "grading.regrade", args: { student: "Minh" } }] } : { reply: done.at(-1)?.text };
    });
    await t.say(TEACHERS, GV, "@Linglot cho cô xem lại bài của An, còn bài của Minh em làm lại từ đầu nhé", { mentions: ["fake-account"] });
    await t.flush();
    expect(textsTo(t, TEACHERS).at(-1)).toContain("chấm lại bài của Đỗ Đức Minh");
    expect(pictures(m, TEACHERS).slice(2).map((p) => p.images)).toEqual([ofAn?.images]);

    expect(JSON.stringify(studentRecord(m.ctx, CLASS, m.minh, { forFamily: false }))).toContain("em ĐANG đọc và chấm lại, chưa xong, xong em gửi vào nhóm giáo viên (lần trước 9 điểm)");

    // Asked about it meanwhile, by name or in reply to the old page: neither shown, nor given to the family, nor marked a second time.
    const page = (t.bot.services.db.prepare("SELECT sent_msg_id AS id FROM outbox WHERE message_json LIKE ? AND thread_id = ? ORDER BY seq LIMIT 1").get(`%${MINH.name}%`, TEACHERS) as { id: string }).id;
    t.ai.reply(hears(/xong chua/), calls("grading.here", { student: "Minh", sentByFamily: true }));
    t.ai.reply(hears(/bai nay sao/), calls("grading.here"));
    t.ai.reply(hears(/cham lai nua/), calls("grading.regrade", { student: "Minh" }));
    t.ai.reply(hears(/tra bai nay/), calls("grading.sendMarked"));
    for (const [words, reply, answer] of [["@Linglot xong chưa em", false, "đang đọc và chấm lại, chưa xong"], ["bài này sao rồi em", true, "đang đọc và chấm lại, chưa xong"], ["@Linglot chấm lại nữa đi", false, "đang đọc và chấm lại, chưa xong"], ["trả bài này cho bạn ấy nhé", true, "chưa chấm lại xong nên chưa gửi được"]] as const) {
      await t.say(TEACHERS, GV, words, reply ? { quote: { msgId: page, senderId: "fake-account" } } : { mentions: ["fake-account"] });
      await t.flush();
      expect(textsTo(t, TEACHERS).at(-1)).toContain(answer);
    }
    expect([pictures(m, TEACHERS), pictures(m, MINH.group)].map((x) => x.length)).toEqual([3, 0]);
    await until(m, 22, 10, 40);
    expect(pictures(m, TEACHERS)).toHaveLength(4);
    expect(pictures(m, TEACHERS).at(-1)?.text).toContain(MINH.name);
    expect(old?.text).toContain("9 điểm");
    expect(latest(m)).toMatchObject({ state: "sent", score: 9 });
    // Done: asked how it stands, he marks nothing again, whatever tool he reached for.
    const done = latest(m)?.id;
    t.ai.onlyAsked = () => true;
    await t.say(TEACHERS, GV, "@Linglot chấm lại nữa chưa em", { mentions: ["fake-account"] });
    await until(m, 22, 10, 50);
    expect([latest(m)?.id, pictures(m, TEACHERS).length]).toEqual([done, 4]);
  }, 60_000);

  it("asked for homework before its time to go to the teachers, sends it there at once, and once", async () => {
    const m = await homework();
    await until(m, 22, 10, 10);
    expect(textsTo(m.t, TEACHERS)).toEqual([]);
    await m.t.say(TEACHERS, GV, "@Linglot chấm bài của Minh đi", { mentions: ["fake-account"] });
    await m.t.flush();
    expect(pictures(m, TEACHERS)).toMatchObject([{ text: expect.stringContaining("Bài Workbook của Đỗ Đức Minh em chấm xong rồi ạ, 9 điểm.") as string }]);
    await until(m, 22, 11, 0);
    expect(pictures(m, TEACHERS)).toHaveLength(1);
    expect(latest(m)?.state).toBe("sent");
    // Asked in the child's own group, it is shown there: the child has it.
    await m.t.say(MINH.group, GV, "@Linglot chấm bài của Minh đi", { mentions: ["fake-account"] });
    await m.t.flush();
    expect(pictures(m, MINH.group)).toMatchObject([{ text: expect.stringContaining("9 điểm") as string }]);
    expect(latest(m)?.state).toBe("returned");
  }, 60_000);

  it("told to mark again what was just handed in, sends the new work at once when he has marked it, and leaves the older with them as it is", async () => {
    const m = await homework();
    const { t } = m;
    await until(m, 22, 10, 32);
    const old = latest(m);
    expect(old?.state).toBe("sent");
    // The older work belongs to no homework any more, so what comes now is a piece of its own.
    t.bot.services.db.prepare("UPDATE p_linglot_submissions SET assignment_id = NULL WHERE id = ?").run(old?.submissionId);
    await sendPhoto(t, MINH.group, MINH.zaloId, 2);
    await until(m, 22, 10, 42);
    const fresh = latest(m);
    expect([fresh?.state, fresh?.submissionId === old?.submissionId, pictures(m, TEACHERS).length]).toEqual(["draft", false, 1]);
    t.ai.reply(hears(/em cham lai nhe/), calls("grading.regrade", { student: "Minh" }));
    await t.say(TEACHERS, GV, "@Linglot Minh vừa gửi bài mới, em chấm lại nhé", { mentions: ["fake-account"] });
    await t.flush();
    const of = (id: string | undefined) => m.ctx.pack.gradings.get(id ?? "")?.state;
    expect([of(fresh?.id), of(old?.id), pictures(m, TEACHERS).length]).toEqual(["sent", "sent", 2]);
    await until(m, 22, 11, 30);
    expect(pictures(m, TEACHERS)).toHaveLength(2);
    // The same homework after all: once the child has the newer one, nobody is asked to pass the older one on.
    t.bot.services.db.prepare("UPDATE p_linglot_submissions SET assignment_id = (SELECT assignment_id FROM p_linglot_submissions WHERE id = ?) WHERE id = ?").run(fresh?.submissionId, old?.submissionId);
    noteReturned(m.ctx, fresh?.id ?? "", t.clock.now());
    await until(m, 22, 18, 0);
    expect([of(fresh?.id), of(old?.id)]).toEqual(["returned", "sent"]);
    expect(sentTo(t, TEACHERS).filter((x) => (x.text ?? "").includes("chưa thấy chuyển"))).toEqual([]);
  }, 60_000);

  it("turns a page lying on its side before he reads it, so that the marks stand upright on it", async () => {
    const m = await markingBot({ mode: "shadow", noKey: true, modes: { "control-room": "auto" } });
    w = m;
    // Lines of words running up and down: 1600 wide, 1200 high.
    const c = createCanvas(1600, 1200);
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, 1600, 1200);
    g.fillStyle = "#000000";
    for (let x = 100; x < 1500; x += 44) for (let y = 80; y < 1100; y += 60 + ((x * 7) % 50)) g.fillRect(x, y, 14, 40 + ((x + y) % 30));
    m.t.ai.reply((i) => (i.system ?? "").includes("Which picture is the right way up"), { choice: "2", confidence: 0.9 })
      .reply(isSolve, { pages: [{ image: 1, exercises: [{ exercise: "1", items: [{ item: "1", answers: ["went"], sure: true }] }] }] })
      .reply(isHereRead, { pages: [{ image: 1, exercises: [{ exercise: "1", items: [{ item: "1", answer: "goed", confidence: 0.95, box }] }] }] })
      .reply(hears(/cham bai nay/), calls("grading.here"));
    m.t.channel.addMedia("nam-ngang", await c.encode("jpeg"), "image/jpg");
    await m.t.say(STAFF_GROUP, GV, "", { attachments: [{ kind: "photo", refId: "nam-ngang" }] });
    await m.t.say(STAFF_GROUP, GV, "Vinh chấm bài này nhé");
    await m.t.flush();
    expect(countOf(m, isHereRead)).toBe(1); // turned first, so read once
    expect(imageSize(readFileSync(sentTo(m.t, STAFF_GROUP).at(-1)?.images?.[0] ?? ""))).toMatchObject({ width: 1200, height: 1600 });
  }, 60_000);

  it("uses the teachers' key when the page is one of the class's book", async () => {
    const m = await start([]);
    const { t } = m;
    addKey(m, 24, KEY_24);
    const p = read24({ "1/1": { answer: "sai" } }) as { exercises: unknown };
    t.ai.reply((i) => (i.system ?? "").includes("sent, 1 picture"), { pages: [{ image: 1, printed: 24, exercises: p.exercises }] });
    // `start` scripted the two-page reading first, so this piece is read by its own rule.
    (t.ai as unknown as { rules: { match: unknown }[] }).rules.reverse();
    t.ai.reply(hears(/cham/), calls("grading.here"));
    t.channel.addMedia("trang-24", await pagePhoto(3), "image/jpeg");
    await t.say(TEACHERS, GV, "Vinh chấm giúp cô bài này", { attachments: [photo("trang-24")] });
    await t.flush();
    const out = sentTo(t, TEACHERS).at(-1);
    expect(out?.text).toContain("9 điểm");
    expect(out?.text).toContain("theo đáp án trang 24");
    expect(countOf(m, isSolve)).toBe(0);
  }, 60_000);

  it("says a blank exercise is blank, and solves it when asked", async () => {
    const m = await start(["", "", "", "", ""]);
    const { t } = m;
    t.ai.reply(hears(/giai/), calls("grading.here", { solve: true })).reply(hears(/cham/), calls("grading.here"));
    await pdf(m, GV, GV, "chấm giúp cô", { threadKind: "user" });
    await t.flush();
    expect(textsTo(t, GV)).toEqual([expect.stringContaining("còn trống")]);
    expect(pictures(m, GV)).toEqual([]);
    await t.say(GV, GV, "ừ giải luôn đi em", { threadKind: "user" });
    await t.flush();
    expect(textsTo(t, GV).at(-1)).toContain("Bài 1: 1. B; 2. went; 3. True; 4. saw; 5. (chưa giải được)");
  }, 60_000);

  it("says he is on it only when it takes more than 15 seconds", async () => {
    const m = await start(["B", "went", "True", "saw", "x"]);
    const { t } = m;
    t.ai.reply(hears(/cham/), calls("grading.here"));
    const extract = t.ai.extract.bind(t.ai);
    let go: () => void = () => undefined;
    const gate = new Promise<void>((r) => (go = r));
    let reading: () => void = () => undefined;
    const started = new Promise<void>((r) => (reading = r));
    t.ai.extract = async (s, i, o) => {
      if (isHereRead(i)) {
        reading();
        await gate;
      }
      return extract(s, i, o);
    };
    t.channel.addMedia("bai-doc", samplePdf(2), "application/pdf");
    t.channel.deliver({ threadId: STAFF_GROUP, senderId: GV, text: "Vinh chấm bài này", attachments: [{ kind: "file", name: "bai-doc.pdf", refId: "bai-doc" }] });
    await started;
    await t.clock.advance(14_000);
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM outbox").get()).toEqual({ n: 0 });
    await t.clock.advance(2_000);
    go();
    await t.flush();
    expect(textsTo(t, STAFF_GROUP)).toEqual(["Em chấm liền, chờ em một chút nhé.", expect.stringContaining("10 điểm")]);
  }, 60_000);

  it("is never a parent's or a student's tool", async () => {
    const m = await start(["B"], "auto");
    const { t } = m;
    t.ai.reply(isTurn, (i: AiInput) => (resultsOf(i).length === 0 ? { tools: [{ action: "grading.here", args: {} }] } : { reply: "Bài này thầy cô xem cho em nhé." }));
    await pdf(m, MINH.group, MINH.zaloId, "Vinh ơi chấm bài này giúp em?");
    await t.flush();
    expect(pictures(m, MINH.group)).toEqual([]);
    expect(countOf(m, isHereRead) + countOf(m, isSolve)).toBe(0);
    const out = await t.bot.services.commands.run({ action: "grading.here", args: {}, requester: { kind: "person", zaloId: MINH.zaloId, threadId: MINH.group }, reason: "test" });
    expect(out.status).toBe("denied");
  }, 60_000);
});

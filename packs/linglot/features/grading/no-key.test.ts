import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables } from "@linglot/core";
import { calls, hears } from "@linglot/testkit/test-bot";
import { addKey, AN, BOOK, CLASS, GV, isRead, KEY_24, lastPicture, markingBot, MINH, read24, reads, sendPhoto, TEACHERS, textsTo, until, type Marking } from "../../test/fixtures/marking-bot.js";
import type { Graded } from "../../src/domain/scoring.js";
import { gradingMigrations } from "./migrations.js";
import { isSolve, countOf, latest, pictures, scores, solved24 } from "../../test/fixtures/marking-no-key.js";

/** Marking without an answer key: the teachers are asked, say there is none, and Vinh solves the page himself. */

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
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

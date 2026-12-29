import { afterEach, describe, expect, it } from "vitest";
import type { AiInput } from "@linglot/core";
import { calls, hears, resultsOf } from "@linglot/testkit/test-bot";
import { addKey, AN, CLASS, GV, markingBot, MINH, pagePhoto, photo, sendPhoto, sentTo, TEACHERS, textsTo, type Marking } from "../../test/fixtures/marking-bot.js";
import { StudentStore } from "../../src/students.js";
import { samplePdf } from "../../src/media/pages.js";
import { isSolve, isCheck, stillWrong, isPick, isHereRead, countOf, pictures, scores, cutOff, STAFF_GROUP, box, pdf, shownBot, agree } from "../../test/fixtures/marking-no-key.js";

/** A piece a colleague shows him in a chat: marked and sent back there with nothing recorded, and to the family only when told. */

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

const start = async (...args: Parameters<typeof shownBot>): Promise<Marking> => (w = await shownBot(...args));

describe("a piece a colleague shows him in a chat", () => {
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
});

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { vnDate } from "@linglot/core";
import type { AiInput } from "@linglot/core";
import { calls, hears, resultsOf } from "@linglot/testkit/test-bot";

import { missingFor } from "../../src/domain/submissions.js";
import { AN, addKey, CLASS, GV, idle, isRead, KEY_24, lastPicture, markingBot, MINH, photo, read24, reads, sendPhoto, sentTo, TEACHERS, textsTo, until, WEEK, type Marking } from "../../test/fixtures/marking-bot.js";
import { sweepPages } from "./engine.js";
import { want } from "./unmarked.js";

/**
 * A marked page goes to the teacher group 30 minutes after the last photo, answer or key, never to a private group; a family hears
 * the mark only after a teacher passed the page on; two hours without that bring one reminder; before the start it is a draft.
 */

/** Asks for the tool and then only nods: these tools answer in the teachers' group themselves. */
const NOD = "Dạ ạ.";
const does = (action: string, args: Record<string, unknown>) => (i: AiInput): unknown => (resultsOf(i).some((r) => r.action === action) ? { reply: NOD } : { tools: [{ action, args }] });

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

const gradings = (m: Marking) => m.ctx.pack.gradings;
const latest = (m: Marking, studentId: string) => gradings(m).ofStudent(CLASS, studentId)[0];
const scores = (m: Marking) => m.ctx.pack.scores.forWeek(CLASS, WEEK).filter((s) => s.kind === "workbook");
const pictures = (m: Marking, thread: string) => sentTo(m.t, thread).filter((x) => (x.images?.length ?? 0) > 0);
async function ask(m: Marking, thread: string, who: string, question: string): Promise<string> {
  const out = await m.t.bot.services.commands.run({ action: "grading.mine", args: { question }, requester: { kind: "person", zaloId: who, threadId: thread }, reason: "test" });
  return out.messageVi ?? "";
}

/** A teacher sends a picture to the student's group; it is looked at in real time. */
async function passOn(m: Marking, to: typeof MINH, seed: number, text = ""): Promise<void> {
  await sendPhoto(m.t, to.group, GV, seed, text);
  const id = to === MINH ? m.minh : m.an;
  await vi.waitFor(() => expect(gradings(m).waiting(CLASS).filter((g) => g.studentId === id)).toEqual([]), { timeout: 15_000 });
}

describe("marked pages go to the teacher group", () => {
  it("30 minutes after the last photo, with one line and no approval; the mark is recorded, the family hears nothing until a teacher passes the page on", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, read24({ "2/4": { answer: "went" } }));
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 29);
    expect(pictures(w, TEACHERS)).toEqual([]);
    expect(scores(w)).toEqual([]);
    await until(w, 22, 10, 32);
    const [m] = pictures(w, TEACHERS);
    expect(m?.images).toHaveLength(1);
    expect(m?.text).toBe("Bài Workbook của Đỗ Đức Minh em chấm xong rồi ạ, 9 điểm. Thầy cô xem lại rồi chuyển vào nhóm riêng của Minh giúp em nhé.");
    expect(t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM asks").get()).toEqual({ n: 0 });
    expect(scores(w)).toMatchObject([{ studentId: w.minh, value: 9, source: "bot" }]);
    expect(scores(w)[0]?.returnedAt).toBeUndefined();
    // The family: no page, and no mark when they ask.
    expect(await ask(w, MINH.group, MINH.zaloId, "Workbook tuần này em được mấy điểm ạ?")).not.toMatch(/9/u);
    expect(gradings(w).isReturned(latest(w, w.minh)?.id ?? "")).toBe(false);

    await until(w, 22, 11, 0);
    await passOn(w, MINH, 50, "Cô gửi bài nhé");
    expect(gradings(w).isReturned(latest(w, w.minh)?.id ?? "")).toBe(true);
    expect(scores(w)[0]?.returnedAt).toEqual(vnDate(2026, 12, 22, 11, 0));
    expect(await ask(w, MINH.group, MINH.zaloId, "Workbook tuần này em được mấy điểm ạ?")).toContain("9/10");
    // Passed on in time: nobody is reminded, and no picture ever went to a private group.
    await until(w, 22, 14, 0);
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
    expect(pictures(w, MINH.group)).toEqual([]);
  }, 60_000);

  it("answers typed on a sheet without the pages of the book are marked by what they say; the sheet goes out once with all its marks, and a corrected key counts for it too", async () => {
    w = await markingBot({ title: "Workbook" });
    const { t } = w;
    const key = (exercise: string, ...answers: string[]) => answers.map((a, i) => ({ exercise, item: String(i + 1), answers: [a] }));
    const typed = (exercise: string, y: number, ...answers: string[]) => ({ exercise, items: answers.map((answer, i) => ({ item: String(i + 1), answer, confidence: 0.95, box: { x: 0.1, y: y + 0.05 * i, w: 0.2, h: 0.03 } })) });
    addKey(w, 30, key("1", "river", "window", "garden", "market"));
    addKey(w, 31, key("vocabulary 1", "b", "a", "c"));
    t.ai.reply(isRead, { page: null, exercises: [typed("1", 0.1, "river", "window", "garden", "market"), typed("Vocabulary", 0.5, "b", "a", "d")] });
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 32);
    expect(latest(w, w.minh)?.pages.map((p) => [p.page, ...p.items.map((i) => i.verdict)])).toEqual([[30, "right", "right", "right", "right"], [31, "right", "right", "wrong"]]);
    const [m] = pictures(w, TEACHERS);
    expect(m?.images).toHaveLength(1);
    expect(m?.text).toBe("Bài Workbook của Đỗ Đức Minh em chấm xong rồi ạ, 8,6 điểm. Thầy cô xem lại rồi chuyển vào nhóm riêng của Minh giúp em nhé.");
    addKey(w, 31, key("vocabulary 1", "b", "a", "d"));
    await until(w, 22, 10, 40);
    expect(latest(w, w.minh)?.score).toBe(10);
    expect(reads(t)).toBe(1);
  }, 60_000);

  it("a teacher's picture passes on the piece it shows and leaves the rest; something else passes on nothing; the family hears where each piece is", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 33);
    const first = latest(w, w.minh);
    // A second piece, marked and with the teachers as well.
    const pack = w.ctx.pack;
    const extra = pack.weeks.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "supplementary", title: "Bài bổ trợ 3", dueAt: vnDate(2026, 12, 26, 23, 59) });
    const sub = pack.submissions.record({ studentId: w.minh, classId: CLASS, isoWeek: WEEK, assignmentId: extra, mediaIds: [], receivedAt: t.clock.now(), sourceMsgId: "x1", classifiedBy: "rule", confidence: 1 });
    const second = pack.gradings.markSent(pack.gradings.draft({ submissionId: sub.id, studentId: w.minh, classId: CLASS, isoWeek: WEEK, pages: first?.pages ?? [], score: first?.score, comment: { vi: "", en: "" }, keyVersions: ["k"] }).id);
    const looks = () => t.ai.calls.filter((c) => (c.input.system ?? "").includes("Giáo viên gửi"));
    let shows: string[] = [];
    t.ai.reply((i) => (i.system ?? "").includes("Giáo viên gửi"), () => ({ works: shows }));

    await until(w, 22, 11, 0);
    await sendPhoto(t, MINH.group, GV, 50, "Lịch nghỉ Tết nhé em");
    await vi.waitFor(() => expect(looks()).toHaveLength(1));
    await idle(w);
    expect(gradings(w).waiting(CLASS)).toHaveLength(2);

    shows = ["w1"];
    await sendPhoto(t, MINH.group, GV, 51);
    await vi.waitFor(() => expect(gradings(w as Marking).isReturned(first?.id ?? "")).toBe(true));
    expect(looks()[1]?.input.images).toHaveLength(3);
    expect(gradings(w).waiting(CLASS).map((g) => g.id)).toEqual([second.id]);
    // The newer piece still waits: the mark of the other one is told all the same.
    const said = await ask(w, MINH.group, MINH.zaloId, "Em được mấy điểm ạ?");
    expect(said).toContain("Workbook tuần này của Minh được 10/10");
    expect(said).toContain("bổ trợ tuần này của Minh thầy cô đang xem");
  }, 60_000);

  it("a page the management puts into a child's own group is that child's work, unless it is marked work passed on; a class teacher's never is", async () => {
    w = await markingBot();
    const { t } = w;
    const MOTHER = "bql-me-minh";
    t.bot.services.directory.grantRole(MOTHER, "bql");
    t.ai.reply(isRead, read24()).reply((i) => (i.system ?? "").includes("Giáo viên gửi"), (i: { system?: string }) => ({ works: (i.system ?? "").includes("“mặt trước”") ? ["w1"] : [] }));
    const handedIn = (): string[] => (w as Marking).ctx.pack.submissions.forWeek(CLASS, WEEK).filter((s) => s.studentId === w?.minh).map((s) => s.sourceMsgId);
    await sendPhoto(t, MINH.group, GV, 1, "Workbook trang 24");
    const work = await sendPhoto(t, MINH.group, MOTHER, 2, "Workbook trang 24 ạ");
    await vi.waitFor(() => expect(handedIn()).toEqual([work]));
    await until(w, 22, 10, 33);
    expect(t.channel.reactions.map((r) => r.ref.msgId)).toEqual([work]);
    expect(pictures(w, TEACHERS)).toMatchObject([{ text: expect.stringContaining("Bài Workbook của Đỗ Đức Minh em chấm xong rồi ạ, 10 điểm.") as string }]);

    // The marked work, passed on in two pictures at once, the first one slower to load; then, while nothing waits any more, the next piece.
    const load = t.channel.downloadMedia.bind(t.channel);
    vi.spyOn(t.channel, "downloadMedia").mockImplementationOnce(async (a) => {
      await new Promise((r) => setTimeout(r, 500));
      return load(a);
    });
    await sendPhoto(t, MINH.group, MOTHER, 50, "mặt trước");
    await sendPhoto(t, MINH.group, MOTHER, 51, "mặt sau");
    await vi.waitFor(() => expect(gradings(w as Marking).waiting(CLASS)).toEqual([]), { timeout: 15_000 });
    await until(w, 22, 11, 0);
    expect(handedIn()).toEqual([work]);
    const next = await sendPhoto(t, MINH.group, MOTHER, 3, "Workbook trang 25 ạ");
    await vi.waitFor(() => expect(handedIn()).toEqual([work, next]));

    // The marked page once more, much later: a repeat of what he has marked, so it is not marked again.
    await until(w, 22, 12, 0);
    const [before, asked] = [pictures(w, TEACHERS).length, reads(t)];
    t.channel.addMedia("tra-lai", readFileSync(pictures(w, TEACHERS)[0]?.images?.[0] as string), "image/jpeg");
    await t.say(MINH.group, MOTHER, "Workbook của con ạ", { msgId: "tra-lai", attachments: [photo("tra-lai")] });
    await vi.waitFor(() => expect(handedIn()).toEqual([work, next, "tra-lai"]));
    await until(w, 22, 12, 45);
    expect([pictures(w, TEACHERS).length, reads(t)]).toEqual([before, asked]);
  }, 60_000);

  it("says what the teachers have to do with the first of several pieces, and asks about an exercise nobody did once", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, read24(Object.fromEntries([1, 2, 3, 4, 5].map((i) => [`2/${i}`, { answer: "" }]))));
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 5);
    await sendPhoto(t, AN.group, AN.zaloId, 2);
    await until(w, 22, 10, 45);
    expect(textsTo(t, TEACHERS)).toEqual([
      "Bài Workbook của Đỗ Đức Minh em chấm xong rồi ạ, 10 điểm. Bài 2 em không thấy bạn làm trong ảnh nên chưa tính; có giao thì thầy cô trả lời vào ảnh này “bài 2 có giao” nhé. Thầy cô xem lại rồi chuyển vào nhóm riêng của Minh giúp em nhé.",
      "Bài Workbook của Lê An em chấm xong rồi ạ, 10 điểm.",
    ]);
  }, 60_000);

  it("names each child who left out an exercise that others did, and asks nothing", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, () => read24(reads(t) > 1 ? Object.fromEntries([1, 2, 3, 4, 5].map((i) => [`2/${i}`, { answer: "" }])) : {}));
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 5);
    await sendPhoto(t, AN.group, AN.zaloId, 2);
    await until(w, 22, 10, 45);
    expect(textsTo(t, TEACHERS)[1]).toBe("Bài Workbook của Lê An em chấm xong rồi ạ, 10 điểm. Bài 2 em không thấy bạn làm trong ảnh nên chưa tính.");
  }, 60_000);

  it("starts the 30 minutes again on a new photo, and sends the work once, whole", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 20);
    await sendPhoto(t, MINH.group, MINH.zaloId, 2);
    await until(w, 22, 10, 48);
    expect(pictures(w, TEACHERS)).toEqual([]);
    await until(w, 22, 10, 53);
    expect(pictures(w, TEACHERS)).toHaveLength(1);
    expect(scores(w)).toHaveLength(1);
  }, 60_000);

  it("starts them when the key comes late", async () => {
    w = await markingBot({ noKey: true });
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 13, 0);
    expect(pictures(w, TEACHERS)).toEqual([]);
    addKey(w, 24, KEY_24);
    await until(w, 22, 13, 2);
    await until(w, 22, 13, 28);
    expect(pictures(w, TEACHERS)).toEqual([]);
    await until(w, 22, 13, 33);
    expect(pictures(w, TEACHERS)).toHaveLength(1);
  }, 60_000);

  it("after a key is fixed sends work not passed on again when its mark changes, and leaves what was passed on", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, read24({ "2/4": { answer: "went" } }));
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await sendPhoto(t, AN.group, AN.zaloId, 2);
    await until(w, 22, 10, 35);
    expect(pictures(w, TEACHERS)).toHaveLength(2);
    await passOn(w, AN, 50);
    const key = w.ctx.pack.keys.forPage("Prepare 5", 24);
    w.ctx.pack.keys.fix(key?.id ?? "", { kind: "variant", exercise: "2", item: "4", answer: "went" }, GV);
    await until(w, 22, 11, 8);
    const again = pictures(w, TEACHERS).slice(2);
    expect(again.map((m) => m.text)).toEqual([expect.stringContaining("Đỗ Đức Minh em chấm xong rồi ạ, 10 điểm")]);
    expect(latest(w, w.an)).toMatchObject({ state: "returned", score: 9 });
  }, 60_000);
});

describe("an answer that cannot be read", () => {
  it("is asked of the student, that one answer; their answer is marked in code and starts the 30 minutes again", async () => {
    w = await markingBot({ answers: true });
    const { t } = w;
    t.ai.reply(isRead, read24({ "2/3": { answer: "b8", other: "b3", confidence: 0.5 } }));
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 6);
    expect(textsTo(t, MINH.group)).toEqual(["Minh ơi, bài Workbook em gửi có chỗ thầy đọc chưa rõ. Cho thầy hỏi bài 2 câu 3 em viết “b3” hay “b8”?"]);
    // No page goes out while the question is open.
    await until(w, 22, 10, 40);
    expect(pictures(w, TEACHERS)).toEqual([]);
    await t.say(MINH.group, MINH.zaloId, "Dạ b3 ạ");
    await until(w, 22, 11, 8);
    expect(pictures(w, TEACHERS)).toEqual([]);
    await until(w, 22, 11, 13);
    expect(pictures(w, TEACHERS)[0]?.text).toBe("Bài Workbook của Đỗ Đức Minh em chấm xong rồi ạ, 10 điểm. Em có hỏi lại, Minh nói bài 2 câu 3 là “b3”. Thầy cô xem lại rồi chuyển vào nhóm riêng của Minh giúp em nhé.");
    expect(reads(t)).toBe(1);
  }, 60_000);

  it("goes out after 12 hours without an answer, counted as he reads it, and the teachers hear which one it is", async () => {
    w = await markingBot({ answers: true });
    const { t } = w;
    t.ai.reply(isRead, read24({ "2/3": { answer: "b8", other: "b3", confidence: 0.5 } }));
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 6);
    await until(w, 22, 22, 0);
    expect(pictures(w, TEACHERS)).toEqual([]);
    await until(w, 22, 22, 10);
    expect(pictures(w, TEACHERS)[0]?.text).toContain("10 điểm. Em chưa chắc bài 2 câu 3 (tạm tính đúng), thầy cô xem giúp em.");
    expect(textsTo(t, MINH.group)).toHaveLength(1);
  }, 60_000);

  it("is not asked about where he answers no family: the page goes to the teachers half an hour after the photo, and they hear which one it is", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, read24({ "2/3": { answer: "b8", other: "b3", confidence: 0.5 } }));
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 35);
    expect(pictures(w, TEACHERS)[0]?.text).toContain("10 điểm. Em chưa chắc bài 2 câu 3 (tạm tính đúng), thầy cô xem giúp em.");
    expect(textsTo(t, MINH.group)).toEqual([]);
  }, 60_000);

  it("where he answers no family, tells the teachers of work he cannot read at all", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, { page: null, exercises: [], unreadable: true });
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 10);
    expect(textsTo(t, MINH.group)).toEqual([]);
    expect(textsTo(t, TEACHERS)).toEqual([expect.stringContaining("em không đọc được chữ trong ảnh. Thầy cô xem giúp em, hoặc nhờ em chụp lại nhé.")]);
  }, 60_000);

  it("asks for a new photo of a page it cannot read, and marks both together when it comes", async () => {
    w = await markingBot({ answers: true });
    const { t } = w;
    let k = 0;
    // Looked at twice before it counts as unreadable.
    t.ai.reply((i) => isRead(i) && ++k <= 2, { page: null, exercises: [], unreadable: true });
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 6);
    expect(textsTo(t, MINH.group)[0]).toContain("có chỗ trong bài em gửi thầy chưa xem được");
    await until(w, 22, 11, 0);
    await sendPhoto(t, MINH.group, MINH.zaloId, 2);
    await until(w, 22, 11, 28);
    expect(pictures(w, TEACHERS)).toEqual([]);
    await until(w, 22, 11, 33);
    expect(pictures(w, TEACHERS)).toHaveLength(1);
  }, 60_000);
});

describe("what the teacher set in the main group", () => {
  it("decides which exercises count when the plan only says Workbook, also when the archive keeps no text", async () => {
    w = await markingBot({ title: "Workbook" });
    const { t } = w;
    const d = t.bot.services.directory;
    d.upsertGroup({ zaloId: "g-chinh", name: `${CLASS} NHÓM CHÍNH`, memberCount: 9 });
    d.classifyGroup("g-chinh", { kind: "main", classId: CLASS, confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
    await t.say("g-chinh", GV, "Các em làm Workbook trang 24 bài 1 nhé");
    t.ai.reply(isRead, read24({ "2/1": { answer: "sai" }, "1/2": { answer: "sai" } }));
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 33);
    expect(latest(w, w.minh)).toMatchObject({ state: "sent", score: 8 });
  }, 60_000);
});

describe("what a student sends after the marking is the teachers'", () => {
  const unclear = { "2/3": { answer: "b8", other: "b3", confidence: 0.5 } };

  it("an answer after the page was sent changes nothing: the teachers are told the words, once", async () => {
    w = await markingBot({ answers: true });
    const { t } = w;
    t.ai.reply(isRead, read24(unclear));
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 6);
    await until(w, 22, 22, 10);
    const sent = latest(w, w.minh);
    expect(sent).toMatchObject({ state: "sent", score: 10, unsure: 0 });
    await t.say(MINH.group, MINH.zaloId, "Dạ b3 ạ");
    await t.say(MINH.group, MINH.zaloId, "b3 thầy nhé");
    await until(w, 22, 23, 0);
    expect(latest(w, w.minh)).toEqual(sent);
    expect(textsTo(t, TEACHERS).slice(1)).toEqual(["Đỗ Đức Minh vừa trả lời chỗ em hỏi trong bài Workbook (bài 2 câu 3): “Dạ b3 ạ”. Bài này chấm xong rồi nên em giữ nguyên, cần sửa thì thầy cô trả lời tin này giúp em nhé."]);
    expect(pictures(w, TEACHERS)).toHaveLength(1);
  }, 60_000);

  it("an answer after a teacher's correction keeps the correction, and the page still goes out", async () => {
    w = await markingBot({ answers: true });
    const { t } = w;
    t.ai.reply(isRead, read24(unclear));
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 6);
    // The question is still open when the teacher changes the marking.
    const before = latest(w, w.minh);
    gradings(w).correct(before?.id ?? "", { kind: "score", score: 8 }, GV);
    await t.say(MINH.group, MINH.zaloId, "Dạ b3 ạ");
    await until(w, 22, 10, 35);
    expect(latest(w, w.minh)).toMatchObject({ id: before?.id, state: "sent", score: 8, scoreOverride: 8 });
    expect(textsTo(t, TEACHERS).filter((x) => x.includes("“Dạ b3 ạ”"))).toHaveLength(1);
    expect(scores(w)).toMatchObject([{ value: 8 }]);
  }, 60_000);

  it("a photo after the page was sent is the teachers' to decide; “chấm lại” takes it in", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 33);
    const sent = latest(w, w.minh);
    await sendPhoto(t, MINH.group, MINH.zaloId, 2, "Workbook em bổ sung ạ");
    await until(w, 22, 11, 15);
    expect(latest(w, w.minh)).toEqual(sent);
    expect(pictures(w, TEACHERS)).toHaveLength(1);
    expect(textsTo(t, TEACHERS)[1]).toContain("vừa gửi thêm ảnh bài Workbook, nhắn “Workbook em bổ sung ạ”. Bài này chấm xong rồi nên em giữ nguyên");
    const line = (t.bot.services.db.prepare("SELECT sent_msg_id AS id FROM outbox WHERE idempotency_key LIKE 'grading:late-photo:%'").get() as { id: string }).id;
    t.ai.reply(hears(/cham lai bai nay/), does("grading.regrade", { student: "Minh" }));
    await t.say(TEACHERS, GV, "chấm lại bài này", { quote: { msgId: line, senderId: "fake-account" } });
    await until(w, 22, 11, 25);
    expect(gradings(w).get(sent?.id ?? "")?.state).toBe("superseded");
    expect(pictures(w, TEACHERS)).toHaveLength(2);
    expect(gradings(w).waiting(CLASS)).toHaveLength(1);
  }, 60_000);

  it("a second copy a teacher wants marked is marked, though the first is with the student already", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 33);
    const first = latest(w, w.minh);
    gradings(w).markReturned(first?.id ?? "", t.clock.now());
    await sendPhoto(t, MINH.group, MINH.zaloId, 2);
    await until(w, 22, 11, 15);
    expect(pictures(w, TEACHERS)).toHaveLength(1);
    const second = t.bot.services.db.prepare("SELECT submission_id AS id FROM f_grading_queue WHERE reason = 'after-marked'").get() as { id: string };
    want(w.ctx, { id: second.id, studentId: w.minh, classId: CLASS });
    await until(w, 22, 11, 25);
    expect(gradings(w).forSubmission(second.id)?.state).toBe("sent");
    expect(gradings(w).get(first?.id ?? "")?.state).toBe("returned");
    expect(pictures(w, TEACHERS)).toHaveLength(2);
  }, 60_000);
});

describe("work whose photos were deleted after 30 days", () => {
  it("is neither marked again nor shown: he says why, and the mark stays", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 33);
    const sent = latest(w, w.minh);
    t.bot.services.db.prepare("UPDATE f_grading_pages SET created_at = '2026-11-20T00:00:00.000Z'").run();
    await sweepPages(w.ctx);
    const run = async (action: string): Promise<string | undefined> =>
      (await t.bot.services.commands.run({ action, args: { student: "Minh" }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" })).messageVi;
    expect(await run("grading.regrade")).toBe("Bài này của Đỗ Đức Minh quá 30 ngày rồi nên {{me}} không còn giữ ảnh ạ, điểm vẫn như cũ. Muốn chấm lại thì {{you}} gửi lại ảnh giúp {{me}} nhé.");
    expect(await run("grading.show")).toBe("Bài này của Đỗ Đức Minh quá 30 ngày rồi nên {{me}} không còn giữ ảnh ạ, điểm vẫn như cũ.");
    await until(w, 22, 10, 50);
    expect(latest(w, w.minh)).toEqual(sent);
    expect(sentTo(t, TEACHERS)).toHaveLength(1);
  }, 60_000);
});

describe("a small photo", () => {
  it("is marked like any other; one refused in its time is opened again when a teacher has the work marked again", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, read24({ "2/1": { answer: "sai" } }));
    await sendPhoto(t, MINH.group, MINH.zaloId, 1, "", 330);
    await until(w, 22, 10, 33);
    expect(pictures(w, TEACHERS)).toHaveLength(1);
    expect(textsTo(t, TEACHERS)[0]).toContain("9 điểm");
    expect(textsTo(t, TEACHERS)[0]).not.toMatch(/ảnh/u);
    t.bot.services.db.prepare("UPDATE f_grading_pages SET path = NULL, width = NULL, height = NULL, hash = NULL, error_json = ?").run(JSON.stringify({ code: "too-small", index: 1, vi: "ảnh nhỏ quá", en: "too small", file: false }));
    t.ai.reply(hears(/cham lai bai nay/), does("grading.regrade", { student: "Minh" }));
    await t.say(TEACHERS, GV, "chấm lại bài này", { quote: { msgId: lastPicture(t, TEACHERS), senderId: "fake-account" } });
    await until(w, 22, 10, 45);
    expect(reads(t)).toBe(2);
    expect(pictures(w, TEACHERS)).toHaveLength(2);
    expect(textsTo(t, TEACHERS).at(-1)).toContain("9 điểm");
  }, 60_000);
});

describe("photos nobody can read, from a family not told about Vinh", () => {
  it("are the teachers' to look at: the student is not written to", async () => {
    w = await markingBot();
    const { t } = w;
    t.bot.services.directory.setVoice(MINH.group, false, "test");
    t.ai.reply(isRead, { page: null, exercises: [], unreadable: true });
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 10);
    expect(textsTo(t, MINH.group)).toEqual([]);
    expect(textsTo(t, TEACHERS)).toEqual([expect.stringContaining("Bài Workbook Đỗ Đức Minh lớp B2.2 gửi ngày 22/12 em không đọc được chữ trong ảnh.")]);
  }, 60_000);
});

describe("marked pages nobody passed on", () => {
  it("brings one reminder after 2 hours, naming only who still waits; the follow-up stops when the last one is passed on", async () => {
    w = await markingBot({ modes: { "teacher-watch": "auto" } });
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await sendPhoto(t, AN.group, AN.zaloId, 2);
    await until(w, 22, 10, 35);
    expect(pictures(w, TEACHERS)).toHaveLength(2);
    // An got theirs meanwhile.
    await passOn(w, AN, 50);
    await until(w, 22, 12, 25);
    expect(textsTo(t, TEACHERS)).toHaveLength(2);
    await until(w, 22, 12, 40);
    const [reminder] = sentTo(t, TEACHERS).slice(2);
    expect(reminder?.text).toContain(`lớp ${CLASS} còn bài đã chấm mà em chưa thấy chuyển cho Đỗ Đức Minh.`);
    expect(reminder?.text).not.toContain("Lê An");
    expect(reminder?.mentionIds).toEqual([GV]);
    expect(w.ctx.pack.teacherTasks.openTasks(CLASS).map((x) => x.text.vi)).toEqual([`chuyển bài Workbook đã chấm cho Đỗ Đức Minh lớp ${CLASS}`]);
    await until(w, 22, 13, 30);
    await t.say(TEACHERS, GV, "chiều cô gửi nhé");
    await passOn(w, MINH, 51);
    expect(w.ctx.pack.teacherTasks.openTasks(CLASS)).toEqual([]);
    await until(w, 22, 22, 0);
    expect(textsTo(t, TEACHERS)).toHaveLength(3);
  }, 90_000);

  it("two students who wait are one line, and stay one line in every follow-up", async () => {
    w = await markingBot({ modes: { "teacher-watch": "auto" } });
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await sendPhoto(t, AN.group, AN.zaloId, 2);
    await until(w, 22, 10, 35);
    expect(pictures(w, TEACHERS)).toHaveLength(2);
    await until(w, 22, 21, 30);
    const [first, seen, again, ...more] = textsTo(t, TEACHERS).slice(2);
    for (const name of ["Đỗ Đức Minh", "Lê An"]) expect([first, again].map((x) => x?.includes(name))).toEqual([true, true]);
    expect(seen).toContain("đã nhận được tin nhắn chưa ạ?");
    expect(more).toEqual([]);
  }, 90_000);

  it("does not count the teachers' night: work marked late in the evening is asked about at nine", async () => {
    w = await markingBot({ at: vnDate(2026, 12, 22, 20, 40) });
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 23, 8, 58);
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
    await until(w, 23, 9, 3);
    expect(textsTo(t, TEACHERS)).toHaveLength(2);
  }, 90_000);
});

describe("“tự chấm đi” under his own post", () => {
  /** Page 25 too, so that what he sends is a text and two pictures: three messages in Zalo. */
  async function twoPages(): Promise<Marking> {
    const m = await markingBot({ title: "Workbook trang 24-25", modes: { "class-insight": "auto", "control-room": "auto", "teacher-watch": "auto" } });
    w = m;
    addKey(m, 25, [{ exercise: "1", item: "1", answers: ["x"] }, { exercise: "1", item: "2", answers: ["y"] }]);
    let n = 0;
    m.t.ai.reply(isRead, () => (++n % 2 === 1 ? read24({ "2/3": { answer: "b8", other: "b3", confidence: 0.5 } }) : { page: 25, exercises: [{ exercise: "1", items: ["x", "y"].map((answer, i) => ({ item: String(i + 1), answer, confidence: 0.95 })) }] }));
    await sendPhoto(m.t, MINH.group, MINH.zaloId, 1);
    await sendPhoto(m.t, MINH.group, MINH.zaloId, 2);
    await until(m, 22, 10, 35);
    return m;
  }
  const told = async (m: Marking, text: string, quote?: string): Promise<string> => {
    await m.t.say(TEACHERS, GV, `@Linglot ${text}`, { mentions: ["fake-account"], ...(quote === undefined ? {} : { quote: { msgId: quote, senderId: "fake-account" } }) });
    await m.t.flush();
    return textsTo(m.t, TEACHERS).at(-1) ?? "";
  };
  const newest = (m: Marking, thread: string): { id: string; at: string; outbox: string } =>
    m.t.bot.services.db.prepare("SELECT sent_msg_id AS id, sent_at AS at, id AS outbox FROM outbox WHERE thread_id = ? AND state = 'sent' ORDER BY seq DESC LIMIT 1").get(thread) as { id: string; at: string; outbox: string };

  it("sends the family nothing without a yes, takes back all of it with his own report of it, and marks again as often as he is told", async () => {
    const m = await twoPages();
    const { t } = m;
    const post = pictures(m, TEACHERS)[0]?.text;
    expect(post).toContain("10 điểm. Em chưa chắc trang 24 bài 2 câu 3 (tạm tính đúng), thầy cô xem giúp em.");
    expect(post).not.toMatch(/dấu \?/u);

    // He takes it for an order to pass it on: he asks, and a no is a no.
    t.ai.reply(hears(/cho do tu cham di/), does("grading.sendMarked", { student: "Minh" })).reply(hears(/khong, cham lai/), does("grading.regrade", { student: "Minh" }));
    // Whoever judges whether it was told sees his own post apart from their words.
    let heard = "";
    t.ai.onlyAsked = (x) => ((heard = x), false);
    expect(await told(m, "chỗ đó tự chấm đi", newest(m, TEACHERS).id)).toBe("Em gửi bài Workbook của Đỗ Đức Minh (10 điểm) vào nhóm riêng “B2.2. Đỗ Đức Minh” nhé?");
    expect(heard).toMatch(/\n\nMESSAGE:\n[^«]*chỗ đó tự chấm đi\n\nREPLIES TO:\n\(của chính em, lúc [^)]*\) «[^»]*chuyển[^»]*»\n\nSTEPS:\n1\. /u);
    const first = latest(m, m.minh)?.id;
    await told(m, "không, chấm lại rồi gửi vào đây");
    await until(m, 22, 10, 42);
    expect(sentTo(t, MINH.group)).toEqual([]);
    expect(pictures(m, TEACHERS)).toHaveLength(2);
    expect(latest(m, m.minh)).toMatchObject({ state: "sent", score: 10 });
    expect(latest(m, m.minh)?.id).not.toBe(first);

    // Now it is wanted there. He asked about it already: told again is the yes, and what goes is the new marking.
    t.ai.reply(hears(/gui cho ban ay/), does("grading.sendMarked", { student: "Minh" }));
    await told(m, "gửi cho bạn ấy đi");
    const [family, report] = [newest(m, MINH.group), newest(m, TEACHERS)];
    expect(pictures(m, MINH.group)[0]?.images).toHaveLength(2);
    expect(textsTo(t, TEACHERS).at(-1)).toMatch(/^Dạ em gửi bài chấm lúc .* vào nhóm “B2\.2\. Đỗ Đức Minh” rồi ạ\.$/u);
    expect(latest(m, m.minh)?.state).toBe("returned");

    // His report taken back means what it reports. Zalo knows each picture as a message of its own.
    const ids = (t.bot.services.db.prepare("SELECT msg_id AS id FROM messages WHERE outbox_id = ?").all(family.outbox) as { id: string }[]).map((r) => r.id);
    expect(ids).toHaveLength(3);
    for (const id of ids) t.channel.wrote({ threadId: MINH.group, threadKind: "group", senderId: "fake-account", fromSelf: true, msgId: id, at: new Date(family.at), ref: { msgId: id, cliMsgId: `c-${id}`, threadId: MINH.group, threadKind: "group" } });
    // What a teacher typed there by hand right after it is not his to take back.
    t.channel.wrote({ threadId: MINH.group, threadKind: "group", senderId: "fake-account", fromSelf: true, msgId: "go-tay", at: new Date(Date.parse(family.at) + 20_000), text: "Em xem rồi sửa vào vở nhé", ref: { msgId: "go-tay", cliMsgId: "c-go-tay", threadId: MINH.group, threadKind: "group" } });
    const time = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(report.at));
    t.ai.reply(hears(/thu hoi di/), does("zalo.unsend", { time }));
    await told(m, "thu hồi đi", report.id);
    expect(t.channel.unsent.map((x) => x.msgId).sort()).toEqual([report.id, ...ids].sort());
    await t.run(60_000);
    expect(latest(m, m.minh)).toMatchObject({ state: "sent" });
    expect(latest(m, m.minh)?.returnedAt).toBeUndefined();
    expect(scores(m)[0]?.returnedAt).toBeUndefined();

    // Marked again, for the teachers; and it waits to be passed on like any other.
    t.ai.reply(hears(/tu cham gui day di/), does("grading.regrade", { student: "Minh" }));
    await told(m, "tự chấm gửi đây đi");
    await until(m, 22, 10, 55);
    expect(pictures(m, TEACHERS)).toHaveLength(3);
    expect(pictures(m, MINH.group)).toHaveLength(1);
    await until(m, 22, 13, 10);
    expect(textsTo(t, TEACHERS).at(-1)).toContain("còn bài đã chấm mà em chưa thấy chuyển cho Đỗ Đức Minh.");
  }, 90_000);

  it("given and taken back twice, days apart: the first time says nothing of the second; told to send the pictures alone he says so and does", async () => {
    const m = await twoPages();
    const { t } = m;
    const { db } = t.bot.services;
    t.ai.reply(hears(/chi gui anh/), does("grading.sendMarked", { student: "Minh", photosOnly: true })).reply(hears(/gui cho ban ay/), does("grading.sendMarked", { student: "Minh" }));
    for (const day of [22, 24]) {
      if (day > 22) await t.clock.leap(vnDate(2026, 12, day, 10, 0).getTime() - t.clock.now().getTime());
      const question = await told(m, day === 22 ? "gửi cho bạn ấy đi" : "chỉ gửi ảnh cho bạn ấy thôi nhé, không nói gì");
      expect(question?.includes("”, chỉ ảnh, không kèm lời nhé?")).toBe(day === 24);
      await t.say(TEACHERS, GV, "đồng ý");
      await t.flush();
      expect(latest(m, m.minh)?.state).toBe("returned");
      db.prepare('INSERT INTO f_class_insight_taken_back (msg_id, "by", at) SELECT msg_id, ?, ? FROM messages WHERE outbox_id = ?').run(GV, t.clock.now().toISOString(), newest(m, MINH.group).outbox);
      await t.run(60_000);
      expect(latest(m, m.minh)?.state).toBe("sent");
    }
    expect(pictures(m, MINH.group).map((p) => [p.images?.length, p.text !== undefined])).toEqual([[2, true], [2, false]]);
  }, 90_000);

  it("marks again what the student has already, saying so; taken back only in part, it stays given back", async () => {
    const m = await twoPages();
    const { t } = m;
    const { db } = t.bot.services;
    t.ai.reply(hears(/gui cho ban ay/), does("grading.sendMarked", { student: "Minh" })).reply(hears(/cham lai di/), calls("grading.regrade", { student: "Minh" }));
    await told(m, "gửi cho bạn ấy đi");
    await t.say(TEACHERS, GV, "đồng ý");
    await t.flush();
    const [one, ...others] = db.prepare("SELECT msg_id AS id FROM messages WHERE outbox_id = ?").all(newest(m, MINH.group).outbox) as { id: string }[];
    const gone = db.prepare('INSERT INTO f_class_insight_taken_back (msg_id, "by", at) VALUES (?, ?, ?)');
    gone.run(one?.id, GV, t.clock.now().toISOString());
    await t.run(60_000);
    expect(latest(m, m.minh)?.state).toBe("returned");

    const before = latest(m, m.minh)?.id;
    expect(await told(m, "chấm lại đi")).toContain("Bản cũ bạn ấy đã nhận rồi, bản mới thầy cô xem rồi chuyển lại giúp em nhé.");
    await until(m, 22, 10, 45);
    expect(latest(m, m.minh)).toMatchObject({ state: "sent", score: 10 });
    expect(gradings(m).get(before ?? "")?.state).toBe("superseded");
    expect(pictures(m, TEACHERS)).toHaveLength(2);
    // What was given of the old pages says nothing of the new ones.
    for (const x of others) gone.run(x.id, GV, t.clock.now().toISOString());
    await t.run(60_000);
    expect(latest(m, m.minh)?.state).toBe("sent");
    expect(scores(m)).toMatchObject([{ value: 10 }]);
    expect(scores(m)[0]?.returnedAt).toBeUndefined();
  }, 90_000);
});

describe("where nothing goes out", () => {
  it("sends what is marked to the teachers, and to them alone", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 32);
    expect(pictures(w, TEACHERS)).toHaveLength(1);
    expect(pictures(w, MINH.group)).toEqual([]);
    expect(textsTo(t, MINH.group).join("\n")).not.toMatch(/điểm|\b10\b/u);
  }, 60_000);

  it("in trial mode the message to the teachers is a draft, made once, and no mark is recorded; once he works there for real they get it", async () => {
    w = await markingBot({ mode: "shadow" });
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 11, 0);
    expect(t.channel.sent).toEqual([]);
    const drafts = t.bot.services.db.prepare("SELECT thread_id FROM outbox WHERE state = 'draft' AND feature = 'grading'").all();
    expect(drafts).toEqual([{ thread_id: TEACHERS }]);
    expect(scores(w)).toEqual([]);
    t.bot.services.modes.set("grading", "auto", { kind: "admin-page" }, "test");
    await until(w, 22, 13, 30);
    expect(pictures(w, TEACHERS)).toHaveLength(1);
    expect(textsTo(t, MINH.group)).toEqual([]);
    expect(scores(w)).toMatchObject([{ value: 10 }]);
  }, 60_000);

  it("what he marked on trial longer ago than last week stays a draft", async () => {
    w = await markingBot({ mode: "shadow" });
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 11, 0);
    await t.clock.leap(14 * 86_400_000);
    t.bot.services.modes.set("grading", "auto", { kind: "admin-page" }, "test");
    await t.run(3 * 60_000);
    expect(pictures(w, TEACHERS)).toEqual([]);
    expect(scores(w)).toEqual([]);
  }, 60_000);

  it("a restart sends nothing twice", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 32);
    await t.restart();
    w = { ...w, ctx: t.bot.services.plugins.ctxOf("grading") as unknown as Marking["ctx"] };
    await until(w, 22, 11, 0);
    expect(pictures(w, TEACHERS)).toHaveLength(1);
  }, 60_000);
});

describe("a teacher corrects", () => {
  const start = async (over = {}): Promise<Marking> => {
    const m = await markingBot();
    m.t.ai.reply(isRead, read24(over));
    await sendPhoto(m.t, MINH.group, MINH.zaloId, 1);
    await until(m, 22, 10, 32);
    return m;
  };
  /** A teacher's word on the picture; the scripted AI hands over what is meant. */
  const reply = (m: Marking, text: string, ...changes: Record<string, unknown>[]): Promise<void> => {
    m.t.ai.reply(hears(new RegExp(`^${text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d").toLowerCase()}$`, "u")), does("grading.correct", { changes }));
    return m.t.say(TEACHERS, GV, text, { quote: { msgId: lastPicture(m.t, TEACHERS), senderId: "fake-account" } });
  };

  it("by replying to the picture: changed at once, drawn again in the group, the mark recorded, and it waits to be passed on again", async () => {
    w = await start({ "2/4": { answer: "went" } });
    const { t } = w;
    await passOn(w, MINH, 50);
    expect(latest(w, w.minh)?.state).toBe("returned");
    // He names the student beside the picture too: the picture says which work.
    await reply(w, "bài 2 câu 4 đúng", { student: "Minh", exercise: "2", items: ["4"], is: "right" });
    await until(w, 22, 10, 35);
    const said = textsTo(t, TEACHERS).filter((x) => x !== NOD);
    expect(said).toHaveLength(2);
    expect(said[1]).toContain("Dạ em sửa bài của Đỗ Đức Minh rồi ạ: bài 2 câu 4 đúng, điểm 9 thành 10.");
    expect(said[1]).toContain("“trang 24 sách Prepare 5 bài 2 câu 4 chấp nhận cả went”");
    expect(pictures(w, TEACHERS)).toHaveLength(2);
    expect(latest(w, w.minh)).toMatchObject({ state: "sent", score: 10 });
    expect(scores(w)).toMatchObject([{ value: 10 }]);
    // The family keeps hearing nothing new until the new picture is passed on.
    expect(await ask(w, MINH.group, MINH.zaloId, "Em được mấy điểm ạ?")).not.toContain("10");
    expect(w.ctx.pack.gradings.disagreements({ since: new Date(0) })).toHaveLength(1);
  }, 60_000);

  it("by replying to one picture of several, each of which is a message of its own in Zalo", async () => {
    w = await markingBot();
    const { t } = w;
    // Minh's page came as two photos, one exercise on each.
    const page = read24({ "2/4": { answer: "went" } }) as { exercises: unknown[] };
    t.ai.reply(isRead, () => (reads(t) > 2 ? page : { ...page, exercises: [page.exercises[reads(t) - 1]] }))
      .reply(hears(/^bai 2 cau 4 dung$/u), does("grading.correct", { changes: [{ exercise: "2", items: ["4"], is: "right" }] }));
    for (const seed of [1, 2]) await sendPhoto(t, MINH.group, MINH.zaloId, seed);
    await until(w, 22, 10, 5);
    await sendPhoto(t, AN.group, AN.zaloId, 3);
    await until(w, 22, 10, 40);
    const post = t.bot.services.db.prepare("SELECT sent_msg_id AS id FROM outbox WHERE thread_id = ? AND message_json LIKE '%\"images\":[%,%]%' AND sent_msg_id IS NOT NULL").all(TEACHERS) as { id: string }[];
    expect(post).toHaveLength(1);
    await t.say(TEACHERS, GV, "bài 2 câu 4 đúng", { quote: { msgId: `${post[0]?.id ?? ""}-p2`, senderId: "fake-account" } });
    await until(w, 22, 10, 45);
    expect(latest(w, w.minh)?.score).toBe(10);
    expect(latest(w, w.an)?.score).toBe(9);
  }, 60_000);

  it("by name in the group; talk between teachers changes nothing and gets no answer", async () => {
    w = await start();
    const { t } = w;
    await t.say(TEACHERS, GV, "câu 3 sai");
    await t.say(TEACHERS, GV, "chị Hoa bảo câu 3 sai");
    await until(w, 22, 10, 34);
    expect(textsTo(t, TEACHERS)).toHaveLength(1);
    expect(latest(w, w.minh)?.score).toBe(10);
    t.ai.reply(hears(/minh bai 1 cau 3 sai/), does("grading.correct", { changes: [{ student: "Minh", exercise: "1", items: ["3"], is: "wrong", key: "ate" }] }));
    await t.say(TEACHERS, GV, "Minh bài 1 câu 3 sai, đáp án là ate", { mentions: ["fake-account"] });
    await until(w, 22, 10, 36);
    expect(textsTo(t, TEACHERS)[1]).toContain("bài 1 câu 3 sai (đáp án ate), điểm 10 thành 9.");
  }, 60_000);

  it("says whether a blank exercise was set: left out, or counted as wrong", async () => {
    // At one gap there might be something: with nothing else in the exercise that is no doubt, and nobody is asked.
    const blank = Object.fromEntries([1, 2, 3, 4, 5].map((i) => [`2/${i}`, { answer: "", confidence: i === 3 ? 0.7 : 0.99 }]));
    w = await start(blank);
    const { t } = w;
    expect(textsTo(t, TEACHERS)[0]).toContain("10 điểm. Bài 2 em không thấy bạn làm trong ảnh nên chưa tính");
    expect(textsTo(t, MINH.group)).toEqual([]);
    await reply(w, "bài 2 có giao nhé", { exercise: "2", is: "set" });
    await until(w, 22, 10, 34);
    expect(latest(w, w.minh)).toMatchObject({ score: 5, unsure: 0 });
    await reply(w, "bài 2 không giao", { exercise: "2", is: "not_set" });
    await until(w, 22, 10, 36);
    expect(latest(w, w.minh)).toMatchObject({ score: 10, unsure: 0 });
  }, 60_000);

  it("takes work to mark by hand: nobody is reminded of it", async () => {
    w = await start();
    const { t } = w;
    t.ai.reply(hears(/bai minh de chi cham tay/), does("grading.hold", { student: "Minh", why: "by-hand" }));
    await t.say(TEACHERS, GV, "Bài Minh để chị chấm tay", { mentions: ["fake-account"] });
    await until(w, 22, 14, 0);
    expect(latest(w, w.minh)?.state).toBe("held");
    expect(textsTo(t, TEACHERS).filter((x) => x.includes("chưa thấy chuyển"))).toEqual([]);
  }, 60_000);

  it("believes a teacher who has passed the work on: it is with the student, and nobody is asked again", async () => {
    w = await start();
    const { t } = w;
    await until(w, 22, 13, 0);
    const reminded = () => textsTo(t, TEACHERS).filter((x) => x.includes("chưa thấy chuyển") || x.includes("chuyển bài"));
    expect(reminded()).toHaveLength(1);
    const run = (args: Record<string, unknown>) => t.bot.services.commands.run({ action: "grading.hold", args: { why: "passed-on", ...args }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" });
    // Nobody named: what he asked them to pass on.
    expect((await run({})).messageVi).toBe("Dạ, {{me}} ghi là bài của Đỗ Đức Minh đã chuyển rồi ạ, {{me}} không nhắc nữa.");
    expect(latest(w, w.minh)?.state).toBe("returned");
    await until(w, 23, 12, 0);
    expect(reminded()).toHaveLength(1);
    expect((await run({})).messageVi).toContain("không chờ thầy cô chuyển bài nào");
    expect(textsTo(t, MINH.group)).toEqual([]);
  }, 60_000);

  it("takes only work the teachers have for passed on: a newer piece they have not seen yet still comes to them", async () => {
    w = await start();
    const { t, ctx, minh } = w;
    const { pack } = ctx;
    const first = latest(w, minh);
    const extra = pack.weeks.addAssignment({ classId: CLASS, isoWeek: WEEK, kind: "supplementary", title: "Bài bổ trợ 3", dueAt: vnDate(2026, 12, 26, 23, 59) });
    const sub = pack.submissions.record({ studentId: minh, classId: CLASS, isoWeek: WEEK, assignmentId: extra, mediaIds: [], receivedAt: t.clock.now(), sourceMsgId: "x1", classifiedBy: "rule", confidence: 1 });
    const newer = pack.gradings.draft({ submissionId: sub.id, studentId: minh, classId: CLASS, isoWeek: WEEK, pages: first?.pages ?? [], score: first?.score, comment: { vi: "", en: "" }, keyVersions: [], late: false });
    const passed = () => t.bot.services.commands.run({ action: "grading.hold", args: { why: "passed-on", student: "Minh" }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" });
    const states = () => [first, newer].map((g) => pack.gradings.get(g?.id ?? "")?.state);
    expect((await passed()).messageVi).toBe("Dạ, {{me}} ghi là bài của Đỗ Đức Minh đã chuyển rồi ạ, {{me}} không nhắc nữa.");
    expect(states()).toEqual(["returned", "draft"]);
    // With nothing else of this student's: what they have not seen is not passed on either.
    t.bot.services.db.prepare("DELETE FROM p_linglot_gradings WHERE id = ?").run(first?.id);
    const again = await passed();
    expect([again.messageVi, (again.result?.data as { ok?: boolean } | undefined)?.ok]).toEqual(["Bài của Đỗ Đức Minh {{me}} chấm xong mà chưa gửi thầy cô xem, nên {{me}} chưa ghi là đã chuyển ạ. Lát nữa {{me}} gửi vào nhóm giáo viên.", false]);
    expect(states()).toEqual([undefined, "draft"]);
  }, 60_000);

  it("drops what the teacher says is none of this homework: no mark, no reminder, still to be handed in", async () => {
    w = await start();
    const { t, ctx } = w;
    expect(scores(w)).toHaveLength(1);
    const out = await t.bot.services.commands.run({ action: "grading.hold", args: { student: "Minh", why: "not-this-work" }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" });
    expect(out.messageVi).toBe("Dạ, bài này {{me}} không tính là Workbook tuần này của Đỗ Đức Minh nữa, cũng không nhắc chuyển ạ. Trong thống kê {{me}} ghi là chưa nộp.");
    await until(w, 22, 14, 0);
    expect([latest(w, w.minh)?.state, scores(w)]).toEqual(["held", []]);
    expect(missingFor(ctx.pack, CLASS, WEEK, t.clock.now(), { upcoming: true }).find((m) => m.studentId === w?.minh)?.items.map((i) => i.assignment.kind)).toEqual(["workbook"]);
    expect(textsTo(t, TEACHERS).filter((x) => x.includes("chưa thấy chuyển"))).toEqual([]);
  }, 60_000);
});

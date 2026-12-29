import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { vnDate } from "@linglot/core";
import { hears } from "@linglot/testkit/test-bot";
import { AN, addKey, CLASS, GV, idle, isRead, KEY_24, lastPicture, markingBot, MINH, photo, read24, reads, sendPhoto, TEACHERS, textsTo, until, WEEK, type Marking } from "../../test/fixtures/marking-bot.js";
import { does, gradings, latest, scores, pictures, ask, passOn } from "../../test/fixtures/marking-flow.js";

/**
 * A marked page goes to the teacher group 30 minutes after the last photo, answer or key, never to a private group; a family hears
 * the mark only after a teacher passed the page on; two hours without that bring one reminder; before the start it is a draft.
 */

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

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

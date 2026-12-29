import { afterEach, describe, expect, it } from "vitest";
import { vnDate } from "@linglot/core";
import { hears } from "@linglot/testkit/test-bot";
import { AN, CLASS, GV, isRead, markingBot, MINH, read24, reads, sendPhoto, sentTo, TEACHERS, textsTo, until, type Marking } from "../../test/fixtures/marking-bot.js";
import { sweepPages } from "./engine.js";
import { want } from "./unmarked.js";
import { does, gradings, latest, scores, pictures, passOn } from "../../test/fixtures/marking-flow.js";

/**
 * What stands between a marked page and its family: an answer that cannot be read, something sent after the marking, photos
 * deleted or unreadable, and pages nobody passed on.
 */

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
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

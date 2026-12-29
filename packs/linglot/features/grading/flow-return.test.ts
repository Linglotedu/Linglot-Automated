import { afterEach, describe, expect, it } from "vitest";
import { vnDate } from "@linglot/core";
import { calls, hears } from "@linglot/testkit/test-bot";
import { missingFor } from "../../src/domain/submissions.js";
import { AN, addKey, CLASS, GV, isRead, lastPicture, markingBot, MINH, read24, reads, sendPhoto, sentTo, TEACHERS, textsTo, until, WEEK, type Marking } from "../../test/fixtures/marking-bot.js";
import { NOD, does, gradings, latest, scores, pictures, ask, passOn } from "../../test/fixtures/marking-flow.js";

/** What a teacher does with what he marked: told to give it back himself, or a correction. */

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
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

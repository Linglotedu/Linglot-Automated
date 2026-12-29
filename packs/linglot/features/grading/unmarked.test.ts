import { afterEach, describe, expect, it } from "vitest";
import { AN, CLASS, GV, isRead, markingBot, MINH, photo, read24, reads, sendPhoto, sentTo, TEACHERS, textsTo, until, WEEK, type Marking } from "../../test/fixtures/marking-bot.js";
import { want } from "./unmarked.js";

/** Workbooks whose photos he has and nobody marked: he marks them when a teacher asks, or when Monday's table waits for them. */

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});

const ask = async (m: Marking, student: string, action = "grading.regrade", more: object = {}): Promise<string | undefined> =>
  (await m.t.bot.services.commands.run({ action, args: { student, ...more }, requester: { kind: "person", zaloId: GV, threadId: TEACHERS }, reason: "test" })).messageVi;
/** From now on he marks what is handed in; what came before is recorded and left to the teachers, as after reading a group back. */
const begin = (m: Marking): void => void m.t.bot.services.modes.set("grading", "auto", { kind: "admin-page" }, "test");
const marked = (m: Marking, id: string): unknown[] => m.ctx.pack.gradings.ofStudent(CLASS, id).map((g) => [g.state, g.score]);

describe("a Workbook nobody marked", () => {
  it("is marked when a teacher asks, and comes at once; asked again, it is marked again", async () => {
    w = await markingBot({ mode: "off" });
    w.t.ai.reply(isRead, read24({ "2/1": { answer: "sai" } }));
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 10);
    begin(w);
    await until(w, 22, 11, 0);
    expect([reads(w.t), sentTo(w.t, TEACHERS)]).toEqual([0, []]);
    expect(await ask(w, "Minh")).toMatch(/^Dạ, \{\{me\}\} đọc và chấm bài của Đỗ Đức Minh ngay ạ, vài phút nữa xong \{\{me\}\} gửi vào nhóm giáo viên\.$/u);
    await until(w, 22, 11, 4);
    expect(marked(w, w.minh)).toEqual([["sent", 9]]);
    expect(textsTo(w.t, TEACHERS)).toEqual([expect.stringContaining("9 điểm")]);
    expect(await ask(w, "Minh")).toContain("đọc và chấm lại bài của Đỗ Đức Minh");
    expect(await ask(w, "An")).toContain("chưa có bài nào");
  }, 60_000);

  it("is marked for everybody named in one sentence, and he says of whom he has nothing", async () => {
    w = await markingBot({ mode: "off" });
    w.t.ai.reply(isRead, read24());
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 1);
    await sendPhoto(w.t, AN.group, AN.zaloId, 2);
    await until(w, 22, 10, 10);
    begin(w);
    const said = await ask(w, "Đức Minh, An và Bảo Hoa");
    expect(said?.split("\n")).toEqual([expect.stringContaining("chấm bài của Đỗ Đức Minh"), expect.stringContaining("chấm bài của Lê An"), expect.stringContaining("“Bảo Hoa”")]);
    await until(w, 22, 10, 14);
    expect([marked(w, w.minh), marked(w, w.an)]).toEqual([[["sent", 10]], [["sent", 10]]]);
  }, 60_000);

  it("gets its mark as homework also when it is taken from the student's own group", async () => {
    w = await markingBot({ mode: "off" });
    w.t.ai.reply(isRead, read24());
    const id = await sendPhoto(w.t, MINH.group, MINH.zaloId, 1);
    w.t.channel.wrote({ threadId: MINH.group, threadKind: "group", senderId: MINH.zaloId, msgId: id, at: w.t.clock.now(), attachments: [photo(id.slice(2))] });
    await until(w, 22, 10, 10);
    begin(w);
    expect(await ask(w, "Minh", "grading.here", { classId: CLASS, sentByFamily: true, which: "workbook" })).toContain("đọc và chấm bài của Đỗ Đức Minh ngay ạ");
    await until(w, 22, 10, 14);
    expect(marked(w, w.minh)).toEqual([["sent", 10]]);
    expect(textsTo(w.t, TEACHERS)).toEqual([expect.stringContaining("10 điểm")]);
  }, 60_000);

  it("after the week closed is marked when asked for, and he says that the table does not count it", async () => {
    w = await markingBot({ at: new Date("2026-12-27T20:30:00+07:00") });
    w.t.ai.reply(isRead, read24());
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 1);
    await until(w, 27, 21, 30);
    expect(marked(w, w.minh)).toEqual([]);
    expect(await ask(w, "Minh")).toContain("nộp sau khi chốt tuần nên bảng thống kê vẫn tính là chưa làm");
    await until(w, 27, 21, 35);
    expect(marked(w, w.minh)).toEqual([["sent", 10]]);
    expect(w.ctx.pack.submissions.forWeek(CLASS, WEEK)).toEqual([]);
  }, 60_000);

  it("is marked for Monday's table", async () => {
    w = await markingBot({ mode: "off", at: new Date("2026-12-27T19:45:00+07:00") });
    w.t.ai.reply(isRead, read24());
    await sendPhoto(w.t, MINH.group, MINH.zaloId, 1);
    await until(w, 27, 19, 55);
    begin(w);
    await until(w, 27, 20, 30);
    await sendPhoto(w.t, AN.group, AN.zaloId, 2);
    await until(w, 28, 9, 0);
    const left = w.ctx.pack.gradings.unmarked(CLASS, { isoWeek: WEEK });
    expect(left.map((id) => w?.ctx.pack.submissions.get(id)?.closed)).toEqual([true, false]);
    w.ctx.pack.emit("work.unmarked", { classId: CLASS, submissionIds: left.slice(1) });
    await until(w, 28, 9, 4);
    expect([marked(w, w.minh), marked(w, w.an)]).toEqual([[["sent", 10]], []]);
    expect(w.ctx.pack.gradings.unmarked(CLASS, { isoWeek: WEEK })).toEqual(left.slice(0, 1));
  }, 60_000);

  it("goes to the teachers before the next one is read, and what is asked for meanwhile comes next", async () => {
    w = await markingBot({ mode: "off" });
    const m = w;
    for (const [i, who] of [MINH, AN].entries()) await sendPhoto(m.t, who.group, who.zaloId, i + 1);
    await until(m, 22, 10, 10);
    begin(m);
    const work = [m.minh, m.an].map((id) => ({ classId: CLASS, studentId: id, id: m.ctx.pack.gradings.unmarked(CLASS, { studentId: id })[0] ?? "" }));
    const sent = (): unknown[] => m.t.bot.services.db.prepare("SELECT idempotency_key AS k FROM outbox WHERE feature = 'grading' ORDER BY seq").all().map((r) => work.findIndex((x) => m.ctx.pack.gradings.forSubmission(x.id)?.id === (r as { k: string }).k.split(":")[3]?.split("#")[0]));
    const before: unknown[] = [];
    m.t.ai.reply(isRead, () => {
      before.push(sent());
      if (before.length === 1) want(m.ctx, work[1] as (typeof work)[number]);
      return read24();
    });
    want(m.ctx, work[0] as (typeof work)[number]);
    await until(m, 22, 10, 13);
    expect(before).toEqual([[], [0]]);
    expect(sent()).toEqual([0, 1]);
  }, 60_000);
});

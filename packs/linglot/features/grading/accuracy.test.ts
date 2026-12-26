import { afterEach, describe, expect, it } from "vitest";
import { vnDate } from "@linglot/core";
import type { TestBot } from "@linglot/testkit/test-bot";
import { CLASS, GV, isRead, markingBot, MINH, AN, recordEval, read24, sendPhoto, textsTo, until, WEEK, type Marking } from "../../test/fixtures/marking-bot.js";
import { readAnswers, type Asked } from "./questions.js";

/**
 * What staff ask about the marking (how far it is, how often the teachers keep the marks), what a teacher's correction changes, and how a
 * student's answer is read. The flow itself: `flow.test.ts`.
 */

const BQL = "bql-co-ha";
const CM_B1 = "cm-co-hoa";

let w: Marking | undefined;
afterEach(async () => {
  await w?.t.close();
  w = undefined;
});
async function command(t: TestBot, action: string, args: Record<string, unknown>, who: string): Promise<string> {
  return (await t.bot.services.commands.run({ action, args, requester: { kind: "person", zaloId: who, threadId: who }, reason: "test" })).messageVi ?? "";
}

describe("what staff can ask", () => {
  it("says how far each class is", async () => {
    w = await markingBot();
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 35);
    await sendPhoto(t, AN.group, AN.zaloId, 2);
    await until(w, 22, 11, 8);
    const open = await command(t, "grading.status", { classId: CLASS }, GV);
    expect(open).not.toContain("chấm thử");
    expect(open).toMatch(/thầy cô chưa chuyển cho: .*Lê An/u);
  }, 60_000);

  it("reports how many item verdicts the teachers kept, per level, to who may know", async () => {
    w = await markingBot({ modes: { "control-room": "auto" }, at: vnDate(2026, 12, 20, 10, 0) });
    const { t } = w;
    t.bot.services.directory.grantRole(BQL, "bql");
    t.bot.services.directory.grantRole(CM_B1, "chuyen_mon", { classId: "B1" });
    const { gradings } = w.ctx.pack;
    recordEval(w);
    const items = [1, 2, 3, 4].map((n) => ({ exercise: "1", item: String(n), answer: "x", verdict: "right" as const, confidence: 0.95 }));
    const g = gradings.draft({ submissionId: "sub-1", studentId: w.minh, classId: CLASS, isoWeek: "2026-W51", pages: [{ page: 24, hash: "h", path: "p", items }], score: 10, comment: { vi: "", en: "" }, keyVersions: ["k"] });
    gradings.markSent(g.id);
    gradings.correct(g.id, { kind: "item", exercise: "1", item: "2", verdict: "wrong" }, GV);
    const bql = await command(t, "grading.accuracy", {}, BQL);
    expect(bql).toContain("B2: 4 tuần qua thầy cô giữ nguyên 75,0 % số câu đã chấm (4 câu); bộ chấm thử khớp 99,0 % số câu (30 trang");
    expect(await command(t, "grading.accuracy", { level: "B2" }, CM_B1)).toContain("chỉ báo độ chính xác");
    expect(await command(t, "grading.accuracy", {}, CM_B1)).not.toContain("B2:");
    // Monday's morning message carries the line.
    await until(w, 21, 7, 35);
    expect(textsTo(t, "control").find((x) => x.includes("Tin buổi sáng")) ?? "").toContain("B2: 4 tuần qua thầy cô giữ nguyên 75,0 %");
  }, 60_000);
});

describe("a teacher's corrections", () => {
  const graded = (exercise: string, wrong: number[]) => [1, 2, 3, 4, 5].map((n) => ({ exercise, item: String(n), answer: `short ${n}`, verdict: wrong.includes(n) ? ("wrong" as const) : ("right" as const), confidence: 0.95 }));
  /** Minh's work of two pages: 7 of 15 right; he handed in an older piece too, marked after it. */
  const start = async () => {
    w = await markingBot();
    const { gradings, submissions } = w.ctx.pack;
    const piece = (id: string, day: number, pages: { page: number; items: ReturnType<typeof graded> }[], score: number) => {
      const sub = submissions.record({ studentId: w!.minh, classId: CLASS, isoWeek: WEEK, mediaIds: [], receivedAt: vnDate(2026, 12, day, 9, 0), sourceMsgId: id, classifiedBy: "rule", confidence: 1 });
      const g = gradings.draft({ submissionId: sub.id, studentId: w!.minh, classId: CLASS, isoWeek: WEEK, pages: pages.map((x) => ({ ...x, hash: `${id}${x.page}`, path: `${id}${x.page}` })), score, comment: { vi: "", en: "" }, keyVersions: ["k"] });
      gradings.markSent(g.id);
      return g.id;
    };
    const last = piece("new", 22, [{ page: 24, items: [...graded("1", [1, 2]), ...graded("4", [1, 4, 5])] }, { page: 25, items: graded("listening 1", [1, 2, 3]) }], 4.7);
    const older = piece("old", 21, [{ page: 24, items: graded("4", [1, 4, 5]) }], 4);
    const wrong = (id = last): string => gradings.get(id)?.pages.flatMap((x) => x.items.filter((i) => i.verdict !== "right").map((i) => `${x.page}: ${i.exercise}/${i.item}${i.verdict === "excluded" ? " not counted" : ""}`)).join(", ") ?? "";
    return { last, older, wrong, say: (...changes: Record<string, unknown>[]) => command(w!.t, "grading.correct", { changes }, GV) };
  };

  it("takes several questions at once, the page, an exercise by a word of its heading, a whole exercise, and means what was handed in last", async () => {
    const { older, wrong, say } = await start();
    expect(await say({ student: "Đức Minh", page: 24, exercise: "4", items: ["1", "4", "5"], is: "right" })).toContain("bài 4 câu 1, 4, 5 đúng, điểm 4,7 thành 6,7");
    expect(wrong()).toBe("24: 1/1, 24: 1/2, 25: listening 1/1, 25: listening 1/2, 25: listening 1/3");
    expect(wrong(older)).toBe("24: 4/1, 24: 4/4, 24: 4/5");
    await say({ student: "Minh", exercise: "Listening", items: ["2"], is: "right" }, { exercise: "bài 1", is: "right" }, { exercise: "4", items: ["2"], is: "wrong", key: "a lamp" });
    expect(wrong()).toBe("24: 4/2, 25: listening 1/1, 25: listening 1/3");
    // "bài 1" is an exercise of page 24, but they say page 25.
    await say({ student: "Minh", page: 25, exercise: "1", items: ["3"], is: "right" });
    expect(wrong()).toBe("24: 4/2, 25: listening 1/1");
    await say({ student: "Minh", exercise: "listening 1", is: "not_set" });
    expect(wrong()).toMatch(/^24: 4\/2, 25: listening 1\/1 not counted, .*1\/5 not counted$/u);
    expect(await say({ student: "Minh", score: 8.5 })).toContain("điểm 9 thành 8,5");
  }, 60_000);

  it("asks about what is unclear and changes nothing of that message", async () => {
    const { wrong, say, ...ids } = await start();
    const [before, at] = [wrong(), w!.t.clock.now().toISOString()];
    const right = { student: "Minh", exercise: "4", items: ["1"], is: "right" };
    expect(await say(right, { student: "Minh", items: ["2"], is: "right" })).toBe("Đỗ Đức Minh: trang 24 bài 1 câu 2 hay trang 24 bài 4 câu 2 hay trang 25 bài Listening 1 câu 2?");
    expect(await say(right, { student: "Minh", exercise: "4", items: ["7", "8"], is: "right" })).toBe("bài của Đỗ Đức Minh không có bài 4 câu 7, 8 (đã chấm: trang 24 bài 1, 4; trang 25 bài Listening 1).");
    expect(await say(right, { student: "Minh", exercise: "4", items: ["5"] })).toBe("Đỗ Đức Minh: bài 4 câu 5 đúng hay sai?");
    expect(await say(right, { student: "Hoa", exercise: "4", items: ["5"], is: "right" })).toBe(`không thấy bạn “Hoa” trong lớp ${CLASS}.`);
    expect(await say({ exercise: "4", items: ["5"], is: "right" })).toBe("Bài của bạn nào ạ?");
    expect(wrong()).toBe(before);
    // Being marked again: the older piece is not taken for it.
    const { db } = w!.t.bot.services;
    const last = w!.ctx.pack.gradings.get(ids.last)!;
    db.prepare("INSERT INTO f_grading_queue (submission_id, student_id, class_id, state, grading_id, clock_at, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)").run(last.submissionId, w!.minh, CLASS, last.id, at, at, at);
    db.prepare("UPDATE p_linglot_gradings SET state = 'superseded' WHERE id = ?").run(last.id);
    expect(await say(right)).toContain("đang đọc và chấm lại, chưa xong");
    expect(wrong(ids.older)).toBe("24: 4/1, 24: 4/4, 24: 4/5");
  }, 60_000);
});

describe("a student's answer about unclear writing", () => {
  const one: Asked[] = [{ page: 24, exercise: "1", item: "2", answer: "1999", other: "1995" }];
  const said = (text: string, asked = one, quoted = false): string[] => readAnswers(text, asked, quoted).map((s) => `${s.exercise}/${s.item}=${s.answer}`);

  it("takes the reading they name, and nothing when they do not say it plainly", () => {
    expect(said("1995 ạ")).toEqual(["1/2=1995"]);
    expect(said("Dạ em viết là 1999 thầy ơi")).toEqual(["1/2=1999"]);
    expect(said("câu 2 là 1995")).toEqual(["1/2=1995"]);
    expect(said("1999 hay 1995 nhỉ")).toEqual([]);
    expect(said("không phải 1999 ạ")).toEqual([]);
    expect(said("dạ vâng ạ")).toEqual([]);
    expect(said("mai em nộp bài tiếp nhé")).toEqual([]);
    expect(said("câu 5 là 1995")).toEqual([]);
  });

  it("takes a third answer only when they say they wrote it, and a blank", () => {
    expect(said("Em viết 1996 ạ")).toEqual(["1/2=1996"]);
    expect(said("Câu 2 em bỏ trống ạ")).toEqual(["1/2="]);
    expect(said("1996")).toEqual([]);
  });

  it("takes a yes to the one reading asked about, and several answers by their numbers", () => {
    const guess: Asked[] = [{ page: 24, exercise: "1", item: "4", answer: "Went" }];
    expect(said("dạ đúng rồi ạ", guess)).toEqual(["1/4=Went"]);
    const two: Asked[] = [...one, { page: 24, exercise: "2", item: "1", answer: "has gone", other: "had gone" }];
    expect(said("câu 2 là 1995, bài 2 câu 1 là had gone ạ", two)).toEqual(["1/2=1995", "2/1=had gone"]);
    expect(said("1995 và had gone ạ", two)).toEqual(["1/2=1995", "2/1=had gone"]);
    expect(said("1995", two)).toEqual(["1/2=1995"]);
  });
});

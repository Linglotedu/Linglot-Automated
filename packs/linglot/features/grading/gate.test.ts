import { afterEach, describe, expect, it } from "vitest";
import { vnDate } from "@linglot/core";
import type { TestBot } from "@linglot/testkit/test-bot";
import { CLASS, GV, isRead, markingBot, MINH, AN, passLevel, read24, sendPhoto, textsTo, until, type Marking } from "../../test/fixtures/marking-bot.js";
import { gradingIntents } from "./intents.js";
import { parseCorrections } from "./parse.js";
import { readAnswers, type Asked } from "./questions.js";

/**
 * What staff ask about the marking (how far it is, why a level drafts, how often the teachers keep the marks) and how typed words
 * are read: a teacher's corrections, a student's answer. The flow itself: `flow.test.ts`.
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
  it("says why a level drafts, and how far each class is", async () => {
    w = await markingBot({ passed: false });
    const { t } = w;
    t.ai.reply(isRead, read24());
    await sendPhoto(t, MINH.group, MINH.zaloId, 1);
    await until(w, 22, 10, 35);
    const closed = await command(t, "grading.status", { classId: CLASS }, GV);
    expect(closed).toContain("Trình độ B2 đang chấm thử: chưa chạy bộ chấm thử (cần khớp ít nhất 98,0 % số câu trên ít nhất 30 trang)");
    expect(closed).toContain("1 bài chỉ chấm thử");
    passLevel(w);
    await sendPhoto(t, AN.group, AN.zaloId, 2);
    await until(w, 22, 11, 8);
    const open = await command(t, "grading.status", { classId: CLASS }, GV);
    expect(open).not.toContain("đang chấm thử");
    expect(open).toContain("thầy cô chưa chuyển cho: Lê An");
  }, 60_000);

  it("reports how many item verdicts the teachers kept, per level, to who may know", async () => {
    w = await markingBot({ modes: { "control-room": "auto" }, at: vnDate(2026, 12, 20, 10, 0) });
    const { t } = w;
    t.bot.services.directory.grantRole(BQL, "bql");
    t.bot.services.directory.grantRole(CM_B1, "chuyen_mon", { classId: "B1" });
    const { gradings } = w.ctx.pack;
    const items = [1, 2, 3, 4].map((n) => ({ exercise: "1", item: String(n), answer: "x", verdict: "right" as const, confidence: 0.95 }));
    const g = gradings.draft({ submissionId: "sub-1", studentId: w.minh, classId: CLASS, isoWeek: "2026-W51", pages: [{ page: 24, hash: "h", path: "p", items }], score: 10, comment: { vi: "", en: "" }, keyVersions: ["k"] });
    gradings.markSent(g.id);
    gradings.correct(g.id, { kind: "item", exercise: "1", item: "2", verdict: "wrong" }, GV);
    const bql = await command(t, "grading.accuracy", {}, BQL);
    expect(bql).toContain("B2: 4 tuần qua thầy cô giữ nguyên 75,0 % số câu đã chấm (4 câu); bộ chấm thử đạt (30 trang, khớp 99,0 % số câu");
    expect(await command(t, "grading.accuracy", { level: "B2" }, CM_B1)).toContain("chỉ báo độ chính xác");
    expect(await command(t, "grading.accuracy", {}, CM_B1)).not.toContain("B2:");
    // Monday's morning message carries the line.
    await until(w, 21, 7, 35);
    expect(textsTo(t, "control").find((x) => x.includes("Tin buổi sáng")) ?? "").toContain("B2: 4 tuần qua thầy cô giữ nguyên 75,0 %");
  }, 60_000);
});

describe("a teacher's typed corrections", () => {
  it("reads several in one message, a reply to a page, the class first, and refuses anything unclear as a whole", () => {
    expect(parseCorrections("Minh câu 3 đúng, câu 5 sai; An 8,5")).toEqual({
      ok: true,
      entries: [
        { name: "Minh", changes: [{ kind: "item", item: "3", verdict: "right" }, { kind: "item", item: "5", verdict: "wrong" }] },
        { name: "An", changes: [{ kind: "score", score: 8.5 }] },
      ],
    });
    expect(parseCorrections("An câu 5 sai, đáp án là went")).toMatchObject({ ok: true, entries: [{ name: "An", changes: [{ item: "5", verdict: "wrong", key: "went" }] }] });
    expect(parseCorrections("B2.2: Đức Minh bài 2 câu 3 đúng")).toMatchObject({ ok: true, classId: "B2.2", entries: [{ name: "Đức Minh", changes: [{ exercise: "2", item: "3" }] }] });
    expect(parseCorrections("Minh item 3 right; give An 8.5")).toMatchObject({ ok: true, entries: [{ name: "Minh" }, { name: "An", changes: [{ score: 8.5 }] }] });
    expect(parseCorrections("bài 3 có giao nhé, câu 1 đúng")).toMatchObject({ ok: true, entries: [{ changes: [{ kind: "exercise", exercise: "3", set: true }, { item: "1" }] }] });
    expect(parseCorrections("Minh bài 3 không giao")).toMatchObject({ ok: true, entries: [{ name: "Minh", changes: [{ kind: "exercise", set: false }] }] });
    expect(parseCorrections("Minh câu 3 đúng, câu năm sai")).toEqual({ ok: false, bad: ["câu năm sai"] });
    expect(parseCorrections("cho An 12")).toMatchObject({ ok: false });
    expect(parseCorrections(`Minh câu 3 đúng ${"x".repeat(10_000)}`)).toMatchObject({ ok: false });
  });

  it("matches the commands, and every pattern answers a 10,000-character line quickly", () => {
    const match = (text: string): string | undefined => gradingIntents.find((i) => i.patterns.some((p) => new RegExp(p.source, `${p.flags}d`).test(text)))?.action;
    const said: [string, string | undefined][] = [
      ["minh cau 3 dung, cau 5 sai; an 8,5", "grading.correct"], ["cho an 8,5", "grading.correct"], ["bai 3 co giao nhe", "grading.correct"], ["minh bai 3 khong giao", "grading.correct"],
      ["nhan xet cua minh: chu dep hon roi, co len", "grading.comment"], ["cho chi xem bai cua ha", "grading.show"], ["cham lai bai cua ha", "grading.regrade"],
      ["bai minh de chi cham tay", "grading.hold"], ["b2.2 cham xong chua?", "grading.status"], ["tuan nay cham bai den dau roi?", "grading.status"],
      ["cham bai co chinh xac khong?", "grading.accuracy"], ["grading accuracy", "grading.accuracy"], ["hom nay cac em lam bai tot lam", undefined], ["ok het", undefined],
    ];
    for (const [text, action] of said) expect([text, match(text)]).toEqual([text, action]);
    for (const long of [`minh cau 3 dung ${"a ".repeat(5_000)}`, `bai 3 co giao${" nhe".repeat(2_500)}x`]) {
      const t0 = Date.now();
      for (const i of gradingIntents) for (const p of i.patterns) p.test(long);
      expect(Date.now() - t0).toBeLessThan(50);
    }
  });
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

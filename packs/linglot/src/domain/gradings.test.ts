import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { GradingStore, type GradedPage, type NewGrading } from "./gradings.js";
import { AnswerKeyStore, type KeyItem } from "./keys.js";
import { scoreItems, type AnswerKey, type ExtractedAnswer } from "./scoring.js";

const ITEMS: KeyItem[] = [
  { exercise: "1", item: "1", answers: ["went"] },
  { exercise: "1", item: "2", answers: ["saw"] },
  { exercise: "1", item: "3", answers: ["has gone"] },
  { exercise: "1", item: "4", answers: ["ate"] },
];
const COMMENT = { vi: "Em xem lại câu 2 nhé.", en: "Look at item 2 again." };

describe("GradingStore", () => {
  let t: DomainDb;
  let keys: AnswerKeyStore;
  let gradings: GradingStore;
  let key: AnswerKey;
  beforeEach(() => {
    t = domainDb();
    keys = new AnswerKeyStore({ db: t.db, clock: t.clock, emit: t.emit });
    gradings = new GradingStore({ db: t.db, clock: t.clock, emit: t.emit });
    key = keys.approve(keys.draft({ bookId: "book-b2-wb", page: 24, items: ITEMS, by: "gv-lan" }).id, "gv-lan");
    t.emitted.length = 0;
  });
  afterEach(() => t.close());

  const grade = (k: AnswerKey, answers: ExtractedAnswer[], o: Partial<NewGrading> = {}): NewGrading => {
    const r = scoreItems(k, answers, { strictSpelling: true });
    const pages: GradedPage[] = [{ page: k.page, hash: "page-hash-1", path: "media/p1.png", items: r.items }];
    return { submissionId: "sub-minh-1", studentId: "st-minh", classId: "B2.2", isoWeek: "2026-W52", pages, score: r.score, comment: COMMENT, keyVersions: [k.id], ...o };
  };
  const read = (item: string, answer: string, confidence = 0.95): ExtractedAnswer => ({ exercise: "1", item, answer, confidence });
  // 2 right, 1 wrong, and 1 right that was hard to read.
  const MINH = [read("1", "went"), read("2", "seen"), read("3", "Has gone."), read("4", "ate", 0.4)];

  it("stores the draft once per submission and key versions", () => {
    const g = gradings.draft(grade(key, MINH));
    expect(g).toMatchObject({ state: "draft", level: "B2", score: 7.5, botScore: 7.5, unsure: 0, keyVersions: [key.id] });
    expect(gradings.draft(grade(key, MINH)).id).toBe(g.id);
    expect(t.emitted.filter((e) => e.name === "grading.drafted")).toHaveLength(1);
    expect(gradings.forSubmission("sub-minh-1")?.id).toBe(g.id);
  });

  it("refuses a score that is not the items' score", () => {
    expect(() => gradings.draft({ ...grade(key, MINH), score: 9 })).toThrow(/not the items' score/);
  });

  it("a key fix supersedes what was not returned yet, and keeps what was", () => {
    const back = gradings.draft(grade(key, MINH));
    gradings.markSent(back.id);
    gradings.markReturned(back.id, new Date("2026-12-24T05:00:00Z"));
    const sent = gradings.draft(grade(key, MINH, { submissionId: "sub-an-1", studentId: "st-an" }));
    gradings.markSent(sent.id);
    const v2 = keys.fix(key.id, { kind: "answers", exercise: "1", item: "2", answers: ["saw", "seen"] }, "gv-lan");
    const again = gradings.draft(grade(v2, MINH, { submissionId: "sub-an-1", studentId: "st-an" }));
    expect(again.score).toBe(10);
    expect(gradings.get(sent.id)?.state).toBe("superseded");
    expect(gradings.forSubmission("sub-an-1")?.id).toBe(again.id);
    expect(gradings.get(back.id)).toMatchObject({ state: "returned", keyVersions: [key.id] });
  });

  it("goes to the teachers, waits there, and is returned once when a teacher passed it on", () => {
    const g = gradings.draft(grade(key, MINH));
    const at = new Date("2026-12-24T05:00:00Z");
    expect(() => gradings.markReturned(g.id, at)).toThrow(/not sent/);
    expect(gradings.isReturned(g.id)).toBe(false);
    expect(gradings.markSent(g.id)).toMatchObject({ state: "sent", sentAt: t.clock.now() });
    expect(gradings.waiting("B2.2").map((x) => x.id)).toEqual([g.id]);
    expect(gradings.isReturned(g.id)).toBe(false);
    expect(gradings.markReturned(g.id, at)).toMatchObject({ state: "returned", returnedAt: at });
    gradings.markReturned(g.id, at);
    expect(gradings.isReturned(g.id)).toBe(true);
    expect(gradings.waiting()).toEqual([]);
    expect(t.emitted.filter((e) => e.name === "grading.sent" || e.name === "grading.returned").map((e) => e.name)).toEqual(["grading.sent", "grading.returned"]);
    // Corrected afterwards: the new pages wait for the teacher again, and the family hears no new mark before.
    gradings.correct(g.id, { kind: "score", score: 9 }, "gv-lan");
    gradings.markSent(g.id);
    expect(gradings.isReturned(g.id)).toBe(false);
  });

  it("reads work approved before the pages went straight to the teachers as sent", () => {
    const g = gradings.draft(grade(key, MINH));
    t.db.prepare("UPDATE p_linglot_gradings SET state = 'approved', approved_at = ? WHERE id = ?").run("2026-12-20T01:00:00.000Z", g.id);
    expect(gradings.get(g.id)?.state).toBe("sent");
    expect(gradings.waiting("B2.2")).toHaveLength(1);
  });

  it("gives no score, never 0, to a page nobody could read", () => {
    const unread = gradings.draft(grade(key, []));
    expect(unread.score).toBeUndefined();
    expect(unread.unsure).toBe(4);
    gradings.correct(unread.id, { kind: "item", exercise: "1", item: "1", verdict: "right" }, "gv-lan");
    expect(gradings.get(unread.id)?.score).toBe(10);
  });

  it("records each GV correction as a disagreement and removes it when set back", () => {
    const g = gradings.draft(grade(key, MINH));
    t.clock.set(new Date("2026-12-27T02:00:00Z"));
    const c1 = gradings.correct(g.id, { kind: "item", exercise: "Bài 1", item: "câu 2", verdict: "right", key: "seen" }, "gv-lan");
    expect(c1.score).toBe(10);
    expect(c1.pages[0]?.items[1]).toMatchObject({ verdict: "right", bot: "wrong", by: "gv-lan", key: "seen" });
    const c2 = gradings.correct(g.id, { kind: "item", exercise: "1", item: "4", verdict: "wrong" }, "gv-lan");
    expect(c2).toMatchObject({ score: 7.5, unsure: 0 });
    expect(gradings.disagreements({ since: new Date("2026-12-27T00:00:00Z") })).toEqual([
      { gradingId: g.id, classId: "B2.2", level: "B2", kind: "item", pageIndex: 0, exercise: "1", item: "2", botVerdict: "wrong", gvVerdict: "right", scoreDelta: expect.closeTo(2.5, 5) as number, by: "gv-lan", at: new Date("2026-12-27T02:00:00Z") },
      { gradingId: g.id, classId: "B2.2", level: "B2", kind: "item", pageIndex: 0, exercise: "1", item: "4", botVerdict: "right", gvVerdict: "wrong", scoreDelta: expect.closeTo(0, 5) as number, by: "gv-lan", at: new Date("2026-12-27T02:00:00Z") },
    ]);
    // The same correction twice changes nothing.
    gradings.correct(g.id, { kind: "item", exercise: "1", item: "4", verdict: "wrong" }, "gv-lan");
    expect(t.emitted.filter((e) => e.name === "grading.corrected")).toHaveLength(2);
    // Back to the bot's verdict: no longer a disagreement.
    gradings.correct(g.id, { kind: "item", exercise: "1", item: "2", verdict: "wrong" }, "gv-lan");
    expect(gradings.disagreements({ since: new Date(0) }).map((d) => d.item)).toEqual(["4"]);
    expect(gradings.disagreements({ since: new Date(0), level: "C1" })).toEqual([]);
    expect(() => gradings.correct(g.id, { kind: "item", exercise: "3", item: "1", verdict: "right" }, "gv-lan")).toThrow(/no item/);
  });

  it("is settled where he was not sure by what the teacher says, also when that is what he counted", () => {
    const g = gradings.draft(grade(key, MINH));
    expect(g.pages[0]?.items[3]).toMatchObject({ verdict: "right", doubt: true, unclear: true });
    const said = { kind: "item", exercise: "1", item: "4", verdict: "right" } as const;
    const item = gradings.correct(g.id, said, "gv-lan").pages[0]?.items[3];
    expect(item).toMatchObject({ verdict: "right", by: "gv-lan" });
    expect([item?.doubt, item?.unclear]).toEqual([undefined, undefined]);
    gradings.correct(g.id, said, "gv-lan");
    expect(t.emitted.filter((e) => e.name === "grading.corrected")).toHaveLength(1);
    expect(gradings.disagreements({ since: new Date(0) })).toEqual([]);
  });

  it("is marked again whenever that is wanted, also after the student has it", () => {
    const g = gradings.draft(grade(key, MINH));
    gradings.markSent(g.id);
    gradings.markReturned(g.id, new Date("2026-12-24T05:00:00Z"));
    expect(gradings.discard(g.id).state).toBe("superseded");
    const again = gradings.draft(grade(key, MINH));
    expect(again.id).not.toBe(g.id);
    expect(again).toMatchObject({ state: "draft" });
    expect(gradings.forSubmission("sub-minh-1")?.id).toBe(again.id);
  });

  it("takes the GV's own score and comment; the score stays the GV's after item changes", () => {
    const g = gradings.draft(grade(key, MINH));
    const s = gradings.correct(g.id, { kind: "score", score: 8.5 }, "gv-lan");
    expect(s).toMatchObject({ score: 8.5, scoreOverride: 8.5, botScore: 7.5 });
    expect(gradings.correct(g.id, { kind: "item", exercise: "1", item: "2", verdict: "right" }, "gv-lan").score).toBe(8.5);
    expect(gradings.disagreements({ since: new Date(0) }).find((d) => d.kind === "score")).toMatchObject({ scoreDelta: expect.closeTo(1, 5) as number, item: "" });
    expect(() => gradings.correct(g.id, { kind: "score", score: 11 }, "gv-lan")).toThrow(RangeError);
    const c = gradings.correct(g.id, { kind: "comment", comment: { vi: "Chữ đẹp hơn rồi, cố lên", en: "Chữ đẹp hơn rồi, cố lên" } }, "gv-lan");
    expect(c).toMatchObject({ comment: { vi: "Chữ đẹp hơn rồi, cố lên" }, commentBy: "gv-lan" });
  });
});

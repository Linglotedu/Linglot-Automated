import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { GradingStore, GvRotation, type GradedPage, type NewGrading } from "./gradings.js";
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
  // 2 right, 1 wrong, 1 unsure.
  const MINH = [read("1", "went"), read("2", "seen"), read("3", "Has gone."), read("4", "ate", 0.4)];

  it("stores the draft in the class's open batch, once per submission and key versions", () => {
    const g = gradings.draft(grade(key, MINH));
    expect(g).toMatchObject({ state: "draft", level: "B2", score: 6.75, botScore: 6.75, unsure: 1, keyVersions: [key.id] });
    expect(gradings.draft(grade(key, MINH)).id).toBe(g.id);
    expect(t.emitted.filter((e) => e.name === "grading.drafted")).toHaveLength(1);
    const b = gradings.batchOf("B2.2", "2026-W52");
    expect(b.id).toBe(g.batchId);
    expect(b.gradings.map((x) => x.id)).toEqual([g.id]);
    expect(b.unsure).toBe(1);
    expect(gradings.forSubmission("sub-minh-1")?.id).toBe(g.id);
  });

  it("refuses a score that is not the items' score", () => {
    expect(() => gradings.draft({ ...grade(key, MINH), score: 9 })).toThrow(/not the items' score/);
  });

  it("a key fix makes a new version; the approved grading keeps its version and a draft is superseded", () => {
    const first = gradings.draft(grade(key, MINH));
    const other = gradings.draft(grade(key, [read("1", "went"), read("2", "saw"), read("3", "x"), read("4", "ate")], { submissionId: "sub-an-1", studentId: "st-an" }));
    expect(gradings.approve(first.batchId, "gv-lan", { acceptUnsure: true }).ok).toBe(true);
    const v2 = keys.fix(key.id, { kind: "answers", exercise: "1", item: "2", answers: ["saw", "seen"] }, "gv-lan");
    expect(v2.version).toBe(2);
    // The approved gradings keep version 1.
    expect(gradings.get(first.id)).toMatchObject({ state: "approved", keyVersions: [key.id] });
    // A new late submission's draft supersedes its earlier draft made with the old key.
    const lateOld = gradings.draft(grade(key, MINH, { submissionId: "sub-hoa-1", studentId: "st-hoa" }));
    const lateNew = gradings.draft(grade(v2, MINH, { submissionId: "sub-hoa-1", studentId: "st-hoa" }));
    expect(lateNew.id).not.toBe(lateOld.id);
    expect(lateNew.score).toBe(10);
    expect(gradings.get(lateOld.id)?.state).toBe("superseded");
    expect(gradings.forSubmission("sub-hoa-1")?.id).toBe(lateNew.id);
    expect(other.batchId).toBe(first.batchId);
    // The week's work after approval goes to a new open batch.
    expect(lateNew.batchId).not.toBe(first.batchId);
  });

  it("refuses to approve a batch with an unsure item unless told 'ok hết', which takes the bot's best reading", () => {
    const g = gradings.draft(grade(key, MINH));
    const blank = gradings.draft(grade(key, [read("1", "went"), read("2", "saw"), read("3", "has gone")], { submissionId: "sub-an-1", studentId: "st-an" }));
    expect(gradings.approve(g.batchId, "gv-lan")).toEqual({ ok: false, reason: "unsure", unsure: 2 });
    expect(gradings.get(g.id)?.state).toBe("draft");
    const r = gradings.approve(g.batchId, "gv-lan", { acceptUnsure: true });
    expect(r.ok).toBe(true);
    // Minh's unsure "ate" read as right: 3 of 4.
    expect(gradings.get(g.id)).toMatchObject({ state: "approved", score: 7.5, botScore: 6.75, unsure: 0, approvedBy: "gv-lan" });
    expect(gradings.get(g.id)?.pages[0]?.items[3]).toMatchObject({ verdict: "right", bot: "unsure", by: "gv-lan" });
    // An's item 4 was never read: left out, never wrong.
    expect(gradings.get(blank.id)).toMatchObject({ score: 10, unsure: 0 });
    expect(gradings.get(blank.id)?.pages[0]?.items[3]?.verdict).toBe("excluded");
    expect(t.emitted.filter((e) => e.name === "batch.approved")).toEqual([{ name: "batch.approved", payload: { batchId: g.batchId, classId: "B2.2", isoWeek: "2026-W52", by: "gv-lan" } }]);
    // Twice is harmless; accepting the unsure items is no disagreement.
    expect(gradings.approve(g.batchId, "gv-lan").ok).toBe(true);
    expect(t.emitted.filter((e) => e.name === "batch.approved")).toHaveLength(1);
    expect(gradings.disagreements({ since: new Date(0) })).toEqual([]);
  });

  it("never approves or returns a page nobody could read with an invented 0, even under 'ok hết'", () => {
    const g = gradings.draft(grade(key, MINH));
    // Nothing on this page was read: no score, not 0.
    const unread = gradings.draft(grade(key, [], { submissionId: "sub-an-1", studentId: "st-an" }));
    expect(unread.score).toBeUndefined();
    expect(unread.botScore).toBeUndefined();
    expect(gradings.approve(g.batchId, "gv-lan", { acceptUnsure: true })).toEqual({ ok: false, reason: "ungraded", gradingIds: [unread.id] });
    expect(gradings.get(g.id)?.state).toBe("draft");
    expect(gradings.get(unread.id)).toMatchObject({ state: "draft", unsure: 4 });
    expect(t.emitted.filter((e) => e.name === "batch.approved")).toEqual([]);
    // The GV marks one item: the batch goes through, scored on what was graded.
    gradings.correct(unread.id, { kind: "item", exercise: "1", item: "1", verdict: "right" }, "gv-lan");
    expect(gradings.disagreements({ since: new Date(0) })[0]).not.toHaveProperty("scoreDelta");
    expect(gradings.approve(g.batchId, "gv-lan", { acceptUnsure: true }).ok).toBe(true);
    expect(gradings.get(unread.id)).toMatchObject({ state: "approved", score: 10 });
  });

  it("holds an approved grading with no score instead of returning it", () => {
    const g = gradings.draft(grade(key, [read("1", "went"), read("2", "saw"), read("3", "has gone"), read("4", "ate")]));
    gradings.approve(g.batchId, "gv-lan");
    // A stored grading without a score (as an older row or a direct write could leave it).
    t.db.prepare("UPDATE p_linglot_gradings SET score = NULL WHERE id = ?").run(g.id);
    expect(() => gradings.markReturned(g.id, new Date("2026-12-27T05:00:00Z"))).toThrow(/no score/);
    expect(gradings.get(g.id)?.state).toBe("approved");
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
      { gradingId: g.id, classId: "B2.2", level: "B2", kind: "item", pageIndex: 0, exercise: "1", item: "2", botVerdict: "wrong", gvVerdict: "right", scoreDelta: 3.25, by: "gv-lan", at: new Date("2026-12-27T02:00:00Z") },
      { gradingId: g.id, classId: "B2.2", level: "B2", kind: "item", pageIndex: 0, exercise: "1", item: "4", botVerdict: "unsure", gvVerdict: "wrong", scoreDelta: 0.75, by: "gv-lan", at: new Date("2026-12-27T02:00:00Z") },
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

  it("takes the GV's own score and comment; the score stays the GV's after item changes", () => {
    const g = gradings.draft(grade(key, MINH));
    const s = gradings.correct(g.id, { kind: "score", score: 8.5 }, "gv-lan");
    expect(s).toMatchObject({ score: 8.5, scoreOverride: 8.5, botScore: 6.75 });
    expect(gradings.correct(g.id, { kind: "item", exercise: "1", item: "2", verdict: "right" }, "gv-lan").score).toBe(8.5);
    expect(gradings.disagreements({ since: new Date(0) }).find((d) => d.kind === "score")).toMatchObject({ scoreDelta: 1.75, item: "" });
    expect(() => gradings.correct(g.id, { kind: "score", score: 11 }, "gv-lan")).toThrow(RangeError);
    const c = gradings.correct(g.id, { kind: "comment", comment: { vi: "Chữ đẹp hơn rồi, cố lên", en: "Chữ đẹp hơn rồi, cố lên" } }, "gv-lan");
    expect(c).toMatchObject({ comment: { vi: "Chữ đẹp hơn rồi, cố lên" }, commentBy: "gv-lan" });
  });

  it("returns only an approved grading, and once", () => {
    const g = gradings.draft(grade(key, [read("1", "went"), read("2", "saw"), read("3", "has gone"), read("4", "ate")]));
    const at = new Date("2026-12-27T05:00:00Z");
    expect(() => gradings.markReturned(g.id, at)).toThrow(/not approved/);
    gradings.approve(g.batchId, "gv-lan");
    expect(gradings.markReturned(g.id, at)).toMatchObject({ state: "returned", returnedAt: at });
    gradings.markReturned(g.id, at);
    expect(t.emitted.filter((e) => e.name === "grading.returned")).toEqual([{ name: "grading.returned", payload: { gradingId: g.id, classId: "B2.2", isoWeek: "2026-W52", studentId: "st-minh", at } }]);
  });
});

describe("GvRotation", () => {
  it("reads the week's rotation student, filled by another feature", () => {
    const t = domainDb();
    try {
      const rotation = new GvRotation(t.db);
      expect(rotation.studentOf("B2.2", "2026-W52")).toBeUndefined();
      t.db.prepare("INSERT INTO p_linglot_rotation (class_id, iso_week, student_id, set_by, set_at) VALUES ('B2.2', '2026-W52', 'st-an', 'bot', '2026-12-21T01:00:00Z')").run();
      expect(rotation.studentOf("B2.2", "2026-W52")).toBe("st-an");
    } finally {
      t.close();
    }
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { formatScore, K12_DONE, k12Level, ScoreStore, type Score } from "./scores.js";
import { WeekStore } from "./weeks.js";

describe("k12Level (BS-1 §10)", () => {
  it("every boundary of a paper of 20 questions", () => {
    const of20 = (n: number): string => k12Level(n, 20);
    expect([20, 18].map(of20)).toEqual(["Rất tốt", "Rất tốt"]);
    expect([17, 15].map(of20)).toEqual(["Tốt", "Tốt"]);
    expect([14, 10].map(of20)).toEqual(["Khá", "Khá"]);
    expect([9, 7].map(of20)).toEqual(["Đạt", "Đạt"]);
    expect([6, 0].map(of20)).toEqual(["Không đạt", "Không đạt"]);
  });

  it("judges another length by the same shares, exactly", () => {
    expect(k12Level(27, 36)).toBe("Tốt");
    expect(k12Level(26, 36)).toBe("Khá");
    expect(k12Level(7, 20)).toBe(k12Level(14, 40));
  });

  it("caps extra questions at the number assigned", () => {
    expect(k12Level(25, 20)).toBe("Rất tốt");
  });

  it("refuses a result that cannot be", () => {
    expect(() => k12Level(5, 0)).toThrow(RangeError);
    expect(() => k12Level(-1, 20)).toThrow(RangeError);
    expect(() => k12Level(1.5, 20)).toThrow(RangeError);
  });
});

describe("formatScore", () => {
  it("to a tenth, halves up, with a comma in Vietnamese and a point in English", () => {
    expect([8.64, 8.25, 8.05, 7.8, 9].map((x) => formatScore(x, "vi"))).toEqual(["8,6", "8,3", "8,1", "7,8", "9"]);
    expect([8.5, 10].map((x) => formatScore(x, "en"))).toEqual(["8.5", "10"]);
  });
});

describe("ScoreStore", () => {
  let t: DomainDb;
  let scores: ScoreStore;
  beforeEach(() => {
    t = domainDb();
    scores = new ScoreStore({ db: t.db, clock: t.clock, emit: t.emit });
  });
  afterEach(() => t.close());

  const k12 = (o: Partial<Score> = {}): Score => ({ classId: "B2.2", isoWeek: "2026-W52", studentId: "st-minh", kind: "k12", correct: 22, assigned: 20, source: "screenshot", ...o });

  it("gives a K12 score its level and keeps the real numbers", () => {
    scores.record(k12());
    expect(scores.forWeek("B2.2", "2026-W52")).toEqual([{ classId: "B2.2", isoWeek: "2026-W52", studentId: "st-minh", kind: "k12", correct: 22, assigned: 20, level: "Rất tốt", source: "screenshot" }]);
    expect(t.emitted).toEqual([{ name: "score.recorded", payload: { classId: "B2.2", isoWeek: "2026-W52", studentId: "st-minh", kind: "k12", source: "screenshot", level: "Rất tốt" } }]);
  });

  it("lets a person's score without an assignment replace the screenshot's reading of the same week and kind", () => {
    scores.record(k12({ assignmentId: "as-k12-a" }));
    scores.record(k12({ correct: 15, source: "gv", reviewedBy: "gv-lan" }));
    expect(scores.forWeek("B2.2", "2026-W52")).toMatchObject([{ correct: 15, source: "gv" }]);
    expect(scores.forWeek("B2.2", "2026-W52")).toHaveLength(1);
    // A later reading of either row's work leaves the person's score alone.
    scores.record(k12({ assignmentId: "as-k12-a", correct: 2 }));
    scores.record(k12({ correct: 2 }));
    expect(scores.forWeek("B2.2", "2026-W52")).toMatchObject([{ correct: 15, source: "gv" }]);
    expect(scores.forWeek("B2.2", "2026-W52")).toHaveLength(1);
  });

  it("K12's count of exercises gives way to any result, whichever row it sits in", () => {
    const count = (assignmentId?: string): void => scores.record({ classId: "B2.2", isoWeek: "2026-W52", studentId: "st-minh", kind: "k12", ...(assignmentId === undefined ? {} : { assignmentId }), level: K12_DONE, source: "import" });
    count();
    count("as-k12-a");
    expect(scores.forWeek("B2.2", "2026-W52")).toEqual([expect.objectContaining({ level: K12_DONE, assignmentId: "as-k12-a" })]);
    const stands = (mark: object): void => {
      expect(scores.forWeek("B2.2", "2026-W52")).toEqual([expect.objectContaining(mark)]);
      // Counting again changes nothing about it.
      count();
      count("as-k12-a");
      expect(scores.forWeek("B2.2", "2026-W52")).toEqual([expect.objectContaining(mark)]);
    };
    scores.record(k12({ assignmentId: "as-k12-a", correct: 17 }));
    stands({ correct: 17, level: "Tốt", source: "screenshot", assignmentId: "as-k12-a" });
    // A list with real figures is a person's word, as before.
    scores.record(k12({ correct: 12, source: "import" }));
    scores.record(k12({ correct: 20 }));
    stands({ correct: 12, source: "import" });
    scores.record(k12({ correct: 15, source: "gv" }));
    stands({ correct: 15, source: "gv" });
  });

  it("keeps a person's score and a reading apart when they are for two different assignments", () => {
    scores.record(k12({ assignmentId: "as-k12-a", source: "gv" }));
    scores.record(k12({ assignmentId: "as-k12-b", correct: 12 }));
    expect(scores.forWeek("B2.2", "2026-W52").map((x) => [x.assignmentId, x.source])).toEqual([["as-k12-a", "gv"], ["as-k12-b", "screenshot"]]);
  });

  it("replaces the bot's score with a newer one, never a person's with the bot's, and ignores a repeat", () => {
    scores.record(k12());
    scores.record(k12());
    expect(t.emitted).toHaveLength(1);
    scores.record(k12({ correct: 12 }));
    expect(scores.forWeek("B2.2", "2026-W52")[0]?.level).toBe("Khá");
    scores.record(k12({ level: "Hoàn thành", source: "gv", reviewedBy: "gv-lan" }));
    scores.record(k12({ correct: 20, source: "screenshot" }));
    expect(scores.forWeek("B2.2", "2026-W52")[0]).toMatchObject({ level: "Hoàn thành", source: "gv", reviewedBy: "gv-lan" });
    expect(t.emitted).toHaveLength(3);
  });

  it("a result of homework that is no longer on the plan counts only while there is none for homework of that kind that is", () => {
    const weeks = new WeekStore({ db: t.db, clock: t.clock, emit: () => {} });
    const due = { classId: "B2.2", isoWeek: "2026-W52", kind: "workbook" as const, dueAt: new Date("2026-12-24T16:59:00Z") };
    const mark = (assignmentId: string, value: number): void => scores.record({ classId: "B2.2", isoWeek: "2026-W52", studentId: "st-minh", kind: "workbook", assignmentId, value, source: "gv" });
    const old = weeks.addAssignment({ ...due, title: "Workbook 12" });
    mark(old, 8);
    weeks.replaceAssignments("B2.2", "2026-W52", [], "test");
    expect(scores.forWeek("B2.2", "2026-W52").map((s) => s.value)).toEqual([8]);
    mark(weeks.addAssignment({ ...due, title: "Workbook 12" }), 9);
    expect(scores.forWeek("B2.2", "2026-W52").map((s) => s.value)).toEqual([9]);
  });

  it("keeps numbers as numbers and one row per kind", () => {
    scores.record({ classId: "B2.2", isoWeek: "2026-W52", studentId: "st-minh", kind: "workbook", value: 9.5, source: "gv", assignmentId: "a-wb" });
    scores.record(k12());
    const all = scores.forWeek("B2.2", "2026-W52");
    expect(all.map((s) => s.kind)).toEqual(["k12", "workbook"]);
    expect(all[1]).toMatchObject({ value: 9.5, assignmentId: "a-wb" });
    expect(typeof all[1]?.value).toBe("number");
    expect(scores.forWeek("B2.2", "2026-W53")).toEqual([]);
  });
});

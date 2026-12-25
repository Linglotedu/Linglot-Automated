import { vnDate } from "@linglot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { SubmissionStore } from "./submissions.js";
import { mondayOfIsoWeek, WeekStore, workName } from "./weeks.js";

describe("mondayOfIsoWeek", () => {
  it("gives the Monday of an ISO week, across a year end", () => {
    expect(mondayOfIsoWeek("2026-W52")).toBe("2026-12-21");
    expect(mondayOfIsoWeek("2026-W53")).toBe("2026-12-28");
    expect(mondayOfIsoWeek("2027-W01")).toBe("2027-01-04");
    expect(() => mondayOfIsoWeek("2026-52")).toThrow(/ISO week/);
  });
});

describe("workName", () => {
  it("calls written work as the class's plan does, and any other work by its kind", () => {
    expect(workName({ kind: "summary", title: "Bài tóm tắt" }, "bài viết")).toBe("bài tóm tắt");
    expect(workName({ kind: "summary", title: "Letter" }, "Bài viết")).toBe("Letter");
    expect(workName({ kind: "notebook", title: "" }, "vở ghi")).toBe("vở ghi");
    expect(workName({ kind: "workbook", title: "Workbook 12" }, "Workbook")).toBe("Workbook");
  });
});

describe("WeekStore", () => {
  let t: DomainDb;
  let weeks: WeekStore;
  beforeEach(() => {
    t = domainDb();
    weeks = new WeekStore({ db: t.db, clock: t.clock, emit: t.emit });
  });
  afterEach(() => t.close());

  it("creates a week drafting from its Monday, then changes only the fields given", () => {
    expect(weeks.get("B2.2", "2026-W52")).toBeUndefined();
    const w = weeks.upsert("B2.2", "2026-W52", { planText: "Tuần 12" }, "weekly-plan");
    expect(w).toEqual({ classId: "B2.2", isoWeek: "2026-W52", startDate: "2026-12-21", planText: "Tuần 12", supplementary: [], status: "drafting" });
    const item = { kind: "text" as const, text: "Đọc bài 5", at: "2026-12-24T10:00:00.000Z" };
    weeks.upsert("B2.2", "2026-W52", { supplementary: [item], status: "approved", planApprovedBy: "gv-lan" }, "weekly-plan");
    weeks.upsert("B2.2", "2026-W52", { postedByPerson: { by: "ta-minh", at: "2026-12-27T02:30:00.000Z" }, planPostedAt: "2026-12-27T02:30:00.000Z", status: "posted" }, "weekly-plan");
    expect(weeks.get("B2.2", "2026-W52")).toEqual({
      classId: "B2.2",
      isoWeek: "2026-W52",
      startDate: "2026-12-21",
      planText: "Tuần 12",
      supplementary: [item],
      planApprovedBy: "gv-lan",
      planPostedAt: "2026-12-27T02:30:00.000Z",
      postedByPerson: { by: "ta-minh", at: "2026-12-27T02:30:00.000Z" },
      status: "posted",
    });
    expect(weeks.get("B1.7", "2026-W52")).toBeUndefined();
  });

  it("refuses an unknown status", () => {
    expect(() => weeks.upsert("B2.2", "2026-W52", { status: "done" as never }, "x")).toThrow(/status/);
  });

  it("adds an assignment once per class, week, kind and session (or title), and emits it once", () => {
    const dueAt = vnDate(2026, 12, 25, 23, 59);
    const a = weeks.addAssignment({ classId: "B2.2", isoWeek: "2026-W52", kind: "workbook", title: "Workbook 12", dueAt, sessionId: "B2.2-2026-12-21-2000" });
    const again = weeks.addAssignment({ classId: "B2.2", isoWeek: "2026-W52", kind: "workbook", title: "Workbook 12 (sửa)", dueAt, sessionId: "B2.2-2026-12-21-2000" });
    expect(again).toBe(a);
    const s1 = weeks.addAssignment({ classId: "B2.2", isoWeek: "2026-W52", kind: "supplementary", title: "Đọc bài 5", dueAt });
    const s2 = weeks.addAssignment({ classId: "B2.2", isoWeek: "2026-W52", kind: "supplementary", title: "Nghe bài 6", dueAt });
    expect(s2).not.toBe(s1);
    expect(weeks.addAssignment({ classId: "B2.2", isoWeek: "2026-W52", kind: "supplementary", title: "Đọc bài 5", dueAt })).toBe(s1);
    const list = weeks.assignments("B2.2", "2026-W52");
    expect(list.map((x) => [x.kind, x.title])).toEqual([
      ["workbook", "Workbook 12"],
      ["supplementary", "Đọc bài 5"],
      ["supplementary", "Nghe bài 6"],
    ]);
    expect(list[0]).toMatchObject({ id: a, classId: "B2.2", isoWeek: "2026-W52", dueAt, sessionId: "B2.2-2026-12-21-2000" });
    expect(list[1]?.sessionId).toBeUndefined();
    expect(t.emitted.filter((e) => e.name === "assignment.created").map((e) => (e.payload as { id: string }).id)).toEqual([a, s1, s2]);
    expect(weeks.assignments("B2.2", "2026-W53")).toEqual([]);
  });

  it("refuses an unknown assignment kind", () => {
    expect(() => weeks.addAssignment({ classId: "B2.2", isoWeek: "2026-W52", kind: "essay" as never, title: "x", dueAt: new Date(0) })).toThrow(/kind/);
  });
});

describe("WeekStore.replaceAssignments", () => {
  it("keeps the ids of what stays, also when its day or title changed, and drops the rest; what was handed in for that has no place again", () => {
    const t = domainDb();
    try {
      const weeks = new WeekStore({ db: t.db, clock: t.clock, emit: t.emit });
      const due = (d: number) => vnDate(2026, 12, d, 23, 59);
      const ids = () => new Map(weeks.assignments("B1.9", "2026-W52").map((a) => [a.title, a.id]));
      expect(weeks.replaceAssignments("B1.9", "2026-W52", [{ kind: "workbook", title: "Workbook 12", dueAt: due(24) }, { kind: "k12", title: "TAK12", dueAt: due(25) }, { kind: "workbook_fix", title: "Vở chữa Workbook", dueAt: due(21) }], "weekly-plan")).toBe(true);
      const before = ids();
      const subs = new SubmissionStore({ db: t.db, clock: t.clock, emit: t.emit });
      const hand = (title: string): void => void subs.record({ studentId: "hien", classId: "B1.9", isoWeek: "2026-W52", assignmentId: before.get(title) as string, mediaIds: [title], receivedAt: due(21), sourceMsgId: title, classifiedBy: "ai", confidence: 0.95 });
      hand("Vở chữa Workbook");
      hand("TAK12");
      const same = [{ kind: "workbook" as const, title: "Workbook 13", dueAt: due(23) }, { kind: "k12" as const, title: "TAK12", dueAt: due(25) }, { kind: "k12" as const, title: "TAK12", dueAt: due(26) }];
      expect(weeks.replaceAssignments("B1.9", "2026-W52", same, "weekly-plan")).toBe(true);
      const list = weeks.assignments("B1.9", "2026-W52");
      expect(list.map((a) => [a.kind, a.title, a.dueAt])).toEqual([["workbook", "Workbook 13", due(23)], ["k12", "TAK12", due(25)], ["k12", "TAK12", due(26)]]);
      expect(list[0]?.id).toBe(before.get("Workbook 12"));
      expect(list[1]?.id).toBe(before.get("TAK12"));
      expect(["Vở chữa Workbook", "TAK12"].map((x) => subs.bySource(x)?.assignmentId)).toEqual([undefined, before.get("TAK12")]);
      expect(weeks.replaceAssignments("B1.9", "2026-W52", same, "weekly-plan")).toBe(false);
      expect(t.emitted.filter((e) => e.name === "assignment.created")).toHaveLength(4);
    } finally {
      t.close();
    }
  });
});

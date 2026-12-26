import { describe, expect, it } from "vitest";
import { DEFAULT_THRESHOLDS } from "../src/matching.js";
import { diffRoster, type StudentRecord } from "../src/students.js";

const stu = (id: string, name: string, row = 2): StudentRecord => ({ id, classId: "B2.2", name, row, active: true });
const row = (name: string, n = 2) => ({ name, row: n });

describe("diffRoster", () => {
  it("shows a different family name as a leaver and a newcomer, never as a rename", () => {
    const d = diffRoster([stu("a", "Lê Bảo An")], [row("Trần Bảo An")], DEFAULT_THRESHOLDS);
    expect(d.renamed).toEqual([]);
    expect(d.added.map((r) => r.name)).toEqual(["Trần Bảo An"]);
    expect(d.removed).toEqual([{ id: "a", name: "Lê Bảo An" }]);
  });

  it("treats a near-certain respelling with the same given name as a rename that keeps the id", () => {
    const d = diffRoster([stu("a", "Phạm Minh Hiền"), stu("b", "Nguyễn Na Uy")], [row("phạm minh Hiền"), row("Nguyễn NaUy", 3)], DEFAULT_THRESHOLDS);
    expect(d.renamed.map((r) => [r.id, r.to])).toContainEqual(["a", "phạm minh Hiền"]);
    expect(d.removed.map((r) => r.id)).not.toContain("a");
  });

  it("keeps the child whose name is now written in full, unless two now have it", () => {
    const one = diffRoster([stu("a", "Nhật Hào")], [row("Trần Nhật Hào")], DEFAULT_THRESHOLDS);
    expect([one.renamed.map((r) => r.id), one.added]).toEqual([["a"], []]);
    const two = diffRoster([stu("a", "Thanh Mai")], [row("Trần Thanh Mai"), row("Lê Thanh Mai", 3)], DEFAULT_THRESHOLDS);
    expect([two.renamed, two.added.length, two.removed.length]).toEqual([[], 2, 1]);
  });

  it("knows a child whose family name is cut short in the file: the full name stays, and nobody is asked", () => {
    const d = diffRoster([stu("a", "Nguyễn Thu Trang", 2), stu("b", "Trần Thu Trang", 3)], [row("Trần Thu Trang", 2), row("Ng Thu Trang", 3)], DEFAULT_THRESHOLDS);
    expect(d).toEqual({ unchanged: 2, moved: [{ id: "b", row: 2 }, { id: "a", row: 3 }], added: [], renamed: [], removed: [], duplicates: [] });
    // Written in full there one day, the full name is taken over like any spelling.
    const full = diffRoster([stu("a", "Ng Thu Trang")], [row("Nguyễn Thu Trang")], DEFAULT_THRESHOLDS);
    expect([full.renamed.map((r) => r.to), full.added, full.removed]).toEqual([["Nguyễn Thu Trang"], [], []]);
    // Both on the list are two children.
    const both = diffRoster([stu("a", "Nguyễn Thu Trang")], [row("Nguyễn Thu Trang"), row("Ng Thu Trang", 3)], DEFAULT_THRESHOLDS);
    expect([both.unchanged, both.added.map((r) => r.name)]).toEqual([1, ["Ng Thu Trang"]]);
  });

  it("does not rename when the given name differs only by a mark", () => {
    const d = diffRoster([stu("a", "Phạm Minh Hiền")], [row("Phạm Minh Hiển")], DEFAULT_THRESHOLDS);
    expect(d.renamed).toEqual([]);
    expect(d.added).toHaveLength(1);
    expect(d.removed).toHaveLength(1);
  });

  it("counts marks added to a fully unmarked name as a rename, keeping the id", () => {
    const d = diffRoster([stu("a", "Nguyen Van An")], [row("Nguyễn Văn An")], DEFAULT_THRESHOLDS);
    expect(d.renamed).toEqual([{ id: "a", from: "Nguyen Van An", to: "Nguyễn Văn An", row: 2, score: 1 }]);
    expect(d.added).toEqual([]);
    expect(d.removed).toEqual([]);
    // but not a change between two marked spellings, nor to a different name
    expect(diffRoster([stu("a", "Nguyễn Văn An")], [row("Nguyên Văn An")], DEFAULT_THRESHOLDS).renamed).toEqual([]);
  });

  it("pairs exact names first and notes a moved row and duplicate names", () => {
    const d = diffRoster([stu("a", "Lê Bảo An", 2)], [row("Lê Bảo An", 5), row("lê bảo an", 6)], DEFAULT_THRESHOLDS);
    expect(d.unchanged).toBe(1);
    expect(d.moved).toEqual([{ id: "a", row: 5 }]);
    expect(d.duplicates).toEqual(["Lê Bảo An"]);
  });
});

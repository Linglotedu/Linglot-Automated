import { describe, expect, it } from "vitest";
import { givenIn, matchStudent, namedIn, resolveName, speaksOf } from "../src/matching.js";

const mk = (names: string[]) => names.map((name, i) => ({ id: `s${i}`, name }));

describe("matchStudent", () => {
  const roster = mk(["Nguyễn Na Uy", "Phạm Minh Hiền", "Lê Bảo An"]);

  it("matches a name written without spaces (compact match)", () => {
    const m = matchStudent("NaUy", roster);
    expect(m.id).toBe("s0");
    expect(m.score).toBeGreaterThanOrEqual(0.9);
  });

  it("ignores case and word order, and finds the student even when marks are missing (but asks)", () => {
    expect(matchStudent("hiền minh phạm", roster)).toMatchObject({ id: "s1", score: 1 });
    const lazy = matchStudent("hien minh pham", roster);
    expect(lazy.id).toBe("s1");
    expect(lazy.score).toBeLessThan(0.9);
    expect(matchStudent("PHẠM MINH HIỀN".normalize("NFD"), roster).score).toBe(1);
  });

  it("applies the end of a full name when no one else's name ends the same way", () => {
    const m = matchStudent("Minh Hiền", roster);
    expect(m.id).toBe("s1");
    expect(m.score).toBeGreaterThanOrEqual(0.9);
  });

  it("applies a full name to the short one the list has, the longest where two fit, and asks when the marks or the family name differ", () => {
    const short = mk(["Nhật Hào", "Thanh Mai", "Hải Yến", "Tú Anh", "Minh Anh", "Ngọc Tú Anh", "Lê Thanh An"]);
    for (const [full, id] of [["Trần Nhật Hào", "s0"], ["Nguyễn Hải Yến", "s2"], ["Phạm Tú Anh", "s3"], ["Nguyễn Ngọc Tú Anh", "s5"], ["TRẦN THANH MAI", "s1"]] as const) {
      const m = matchStudent(full, short);
      expect([full, m.id, m.score >= 0.9]).toEqual([full, id, true]);
    }
    for (const other of ["Trần Nhật Hảo", "Trần Thanh An", "Nguyễn Anh", "Hào"]) expect([other, matchStudent(other, short).score < 0.9]).toEqual([other, true]);
  });

  it("applies a name with its first words cut to their first consonants, never one family name for another", () => {
    const cls = mk(["Trần Thu Trang", "Nguyễn Thu Trang", "Hoàng Bảo An", "Phan Thị Hoa"]);
    for (const [short, id] of [["Ng Thu Trang", "s1"], ["ng. thu trang", "s1"], ["Tr Thu Trang", "s0"], ["Ph. T. Hoa", "s3"], ["Phan T Hoa", "s3"]] as const) {
      const m = matchStudent(short, cls);
      expect([short, m.id, m.score >= 0.9]).toEqual([short, id, true]);
    }
    for (const other of ["Hồ Bảo An", "Ng Thu Trâng", "Ng Bảo An", "Ng Trang"]) expect([other, matchStudent(other, cls).score < 0.9]).toEqual([other, true]);
    expect(matchStudent("Nguyễn Thu Trang", mk(["Ng Thu Trang", "Lê Bảo An"]))).toMatchObject({ id: "s0", score: 0.92 });
    // Two it could be: a person decides.
    expect(matchStudent("Ng Thu Trang", mk(["Ngô Thu Trang", "Nguyễn Thu Trang"])).score).toBeLessThan(0.9);
  });

  it("asks about a given name alone", () => {
    const m = matchStudent("An", roster);
    expect(m.id).toBe("s2");
    expect(m.score).toBeLessThan(0.9);
    expect(m.score).toBeGreaterThanOrEqual(0.6);
  });

  it("keeps two students who end alike below the apply threshold", () => {
    const two = mk(["Lê Minh Trí", "Vũ Minh Trí", "Phạm Bảo An"]);
    const m = matchStudent("Minh Trí", two);
    expect(m.score).toBeLessThan(0.9);
    expect(m.alternatives.length).toBeGreaterThanOrEqual(1);
  });

  it("asks about a given name that reads like somebody's family name too, where another has it as well", () => {
    const two = mk(["Nguyễn Nguyên", "Đỗ Bình Nguyên", "Phạm Bảo An"]);
    for (const typed of ["Nguyên", "nguyen"]) expect([typed, matchStudent(typed, two).score < 0.9]).toEqual([typed, true]);
    expect(matchStudent("Nguyễn Nguyên", two)).toMatchObject({ id: "s0", score: 1 });
    expect(matchStudent("Bình Nguyên", two).id).toBe("s1");
  });

  it("holds identical names back from automatic matching", () => {
    const same = mk(["Minh Trí", "Minh Trí"]);
    expect(matchStudent("Minh Trí", same).score).toBeLessThan(0.9);
  });

  it("finds nothing for an unrelated name, and nothing in an empty class", () => {
    expect(matchStudent("Tuấn Kiệt", roster)).toEqual({ score: 0, alternatives: [] });
    expect(matchStudent("Na Uy", [])).toEqual({ score: 0, alternatives: [] });
  });

  it("never applies names that differ only by a mark", () => {
    const r = mk(["Phạm Minh Thư", "Hoàng Ánh"]);
    expect(matchStudent("Minh Thu", r).score).toBeLessThan(0.9);
    expect(matchStudent("Minh Thư", r).score).toBeGreaterThanOrEqual(0.9);
    expect(matchStudent("Anh", r).score).toBeLessThan(0.9);
    expect(matchStudent("Ánh", r).score).toBeGreaterThanOrEqual(0.6);
  });

  it("keeps a marks-only pair strictly below apply even when confirm equals apply", () => {
    const r = mk(["Phạm Minh Thư"]);
    for (const th of [{ apply: 0.9, confirm: 0.9 }, { apply: 0.6, confirm: 0.6 }, { apply: 0.9, confirm: 0.6 }]) {
      expect(matchStudent("Minh Thu", r, th).score).toBeLessThan(th.apply);
    }
  });

  it("takes the thresholds as given", () => {
    const m = matchStudent("An", roster, { apply: 0.7, confirm: 0.5 });
    expect(m.score).toBe(0.75);
  });
});

describe("a name in the other spelling", () => {
  const roster = mk(["Hồ Thảo Vy", "Lý Minh Thy", "Đặng Quý An", "Trần My"]);
  const found = (typed: string, among = roster): string | undefined => {
    const r = resolveName(typed, among);
    return r.ok ? r.student.name : undefined;
  };

  it("“Vi” is “Vy” when more of the name is said and it is one student's", () => {
    expect(["Thảo Vi", "hồ thảo vi", "Minh Thi", "Quí An"].map((n) => found(n))).toEqual(["Hồ Thảo Vy", "Hồ Thảo Vy", "Lý Minh Thy", "Đặng Quý An"]);
    // One word alone may be somebody else, and so may a name two of them have.
    expect([found("Vi"), found("Thảo Vi", [...roster, { id: "x", name: "Lê Thảo Vy" }])]).toEqual([undefined, undefined]);
    expect(found("Thảo Vi", [...roster, { id: "x", name: "Bùi Thảo Vi" }])).toBe("Bùi Thảo Vi");
    // A site has the full name where the class list has the short one.
    expect([found("Hồ Thảo Vi", mk(["Thảo Vy", "Minh Thy"])), found("Hồ Vi", mk(["Thảo Vy", "Vy"]))]).toEqual(["Thảo Vy", undefined]);
  });
});

describe("the students a message names", () => {
  const roster = mk(["Phạm Minh Hiền", "Lê An", "Bùi Thu Trang", "Đỗ Thu Trang", "Vũ Quốc Nam"]);
  const names = (of: typeof namedIn, text: string): string[] => of(text, roster).map((s) => s.name);

  it("are found by the whole name or the end of it, however it is typed; two children it could be are both given", () => {
    expect(names(namedIn, "bài của bạn quoc nam em chấm chưa")).toEqual(["Vũ Quốc Nam"]);
    expect(names(namedIn, "Bùi Thu Trang nộp chưa")).toEqual(["Bùi Thu Trang"]);
    expect(names(namedIn, "Thu Trang nộp chưa, Lê An nữa")).toEqual(["Lê An", "Bùi Thu Trang", "Đỗ Thu Trang"]);
    expect(names(namedIn, "Nam với Hiền thì sao")).toEqual([]);
  });

  it("are found by the given name alone only where it stands as a name, and one student has it", () => {
    expect(names(givenIn, "bạn nam với Hiền thì sao")).toEqual(["Phạm Minh Hiền", "Vũ Quốc Nam"]);
    expect(names(givenIn, "cứ an tâm nhé, Trang nộp rồi")).toEqual([]);
  });

  it("are spoken of also when two have the given name, never by a word that only looks like one", () => {
    expect(["em Trang nghỉ hẳn rồi", "Lê An chuyển lớp"].map((t) => speaksOf(t, roster))).toEqual([true, true]);
    expect(speaksOf("Các lớp Tiếng Anh ở phía Nam nghỉ thứ 7", [...roster, ...mk(["Trần Anh"])])).toBe(false);
  });
});

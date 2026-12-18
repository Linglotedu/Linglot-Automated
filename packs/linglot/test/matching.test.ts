import { describe, expect, it } from "vitest";
import { matchStudent } from "../src/matching.js";

const mk = (names: string[]) => names.map((name, i) => ({ id: `s${i}`, name }));

describe("matchStudent", () => {
  const roster = mk(["Nguyễn Na Uy", "Phạm Minh Hiền", "Lê Bảo An"]);

  it("matches a name written without spaces (compact match)", () => {
    const m = matchStudent("NaUy", roster);
    expect(m.id).toBe("s0");
    expect(m.score).toBeGreaterThanOrEqual(0.9);
  });

  it("ignores diacritics, case and word order", () => {
    expect(matchStudent("hien minh pham", roster)).toMatchObject({ id: "s1" });
    expect(matchStudent("PHẠM MINH HIỀN".normalize("NFD"), roster).score).toBe(1);
  });

  it("applies the end of a full name when no one else's name ends the same way", () => {
    const m = matchStudent("Minh Hiền", roster);
    expect(m.id).toBe("s1");
    expect(m.score).toBeGreaterThanOrEqual(0.9);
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

  it("holds identical names back from automatic matching", () => {
    const same = mk(["Minh Trí", "Minh Trí"]);
    expect(matchStudent("Minh Trí", same).score).toBeLessThan(0.9);
  });

  it("finds nothing for an unrelated name, and nothing in an empty class", () => {
    expect(matchStudent("Tuấn Kiệt", roster)).toEqual({ score: 0, alternatives: [] });
    expect(matchStudent("Na Uy", [])).toEqual({ score: 0, alternatives: [] });
  });

  it("takes the thresholds as given", () => {
    const m = matchStudent("An", roster, { apply: 0.7, confirm: 0.5 });
    expect(m.score).toBe(0.75);
  });
});

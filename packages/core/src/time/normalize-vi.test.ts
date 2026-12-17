import { describe, expect, it } from "vitest";
import { compactVi, foldVi, normalizeVi } from "./normalize-vi.js";

describe("normalizeVi", () => {
  it("converts NFD to NFC, trims and collapses whitespace", () => {
    const nfd = "  Nguyễn \t Đức\n Anh ".normalize("NFD");
    expect(normalizeVi(nfd)).toBe("Nguyễn Đức Anh");
    expect(normalizeVi(nfd)).toBe(normalizeVi(nfd).normalize("NFC"));
  });
});

describe("foldVi", () => {
  it("strips diacritics from NFD and NFC input alike", () => {
    expect(foldVi("Nguyễn Đức Anh".normalize("NFD"))).toBe("nguyen duc anh");
    expect(foldVi("Nguyễn Đức Anh".normalize("NFC"))).toBe("nguyen duc anh");
  });
  it("folds upper case and đ", () => {
    expect(foldVi("XÂY ZALO LÀM VIÊC")).toBe("xay zalo lam viec");
    expect(foldVi("ĐỖ đình")).toBe("do dinh");
  });
});

describe("compactVi", () => {
  it("ignores spaces and punctuation", () => {
    expect(compactVi("Na  Uy")).toBe(compactVi("NaUy"));
    expect(compactVi("Lớp B1.2 - Sáng (T2)")).toBe("lopb12sangt2");
  });
});

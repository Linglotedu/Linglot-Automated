import { describe, expect, it } from "vitest";
import { renderNotes } from "../../scripts/release-notes.js";

describe("renderNotes", () => {
  it("puts core changes first under 'Thay đổi lõi' and groups the rest by kind", () => {
    const text = renderNotes([
      { kind: "fix", body: "Sửa lỗi A." },
      { kind: "feature", body: "Tính năng B." },
      { kind: "core", body: "Lõi C." },
      { kind: "core", body: "Lõi D." },
    ]);
    expect(text.indexOf("## Thay đổi lõi")).toBe(0);
    expect(text).toContain("Lõi C.\n\nLõi D.");
    expect(text.indexOf("Tính năng B.")).toBeLessThan(text.indexOf("Sửa lỗi A."));
    expect(text).not.toContain("Nội bộ");
  });

  it("says so when there are no notes", () => {
    expect(renderNotes([])).toContain("Không có ghi chú");
  });
});

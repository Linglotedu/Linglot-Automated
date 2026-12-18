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

describe("renderNotes in two languages", () => {
  const notes = [
    { kind: "core" as const, body: "Lệnh dễ gõ hơn.\nLý do: gõ nhanh.\n\nĐoạn hai tiếng Việt.\n<!-- en -->\nCommands are more forgiving.\nWhy: typing fast.\n\nSecond English paragraph." },
    { kind: "fix" as const, body: "Sửa lỗi A.\n<!-- en -->\nFixed A." },
    { kind: "internal" as const, body: "Chỉ tiếng Việt." },
  ];

  it("writes the Vietnamese part and the English part under explicit markers, each with its own headings", () => {
    const text = renderNotes(notes);
    const [beforeVi, rest = ""] = text.split("<!-- vi -->\n");
    const [vi = "", en = ""] = rest.split("<!-- en -->\n");
    expect(beforeVi).toBe("");
    expect(vi).toBe("## Thay đổi lõi\n\nLệnh dễ gõ hơn.\nLý do: gõ nhanh.\n\nĐoạn hai tiếng Việt.\n\n## Sửa lỗi\n\nSửa lỗi A.\n\n## Nội bộ\n\nChỉ tiếng Việt.\n");
    expect(en).toBe("## Core changes\n\nCommands are more forgiving.\nWhy: typing fast.\n\nSecond English paragraph.\n\n## Fixes\n\nFixed A.\n");
  });

  it("writes no markers when no note has English", () => {
    expect(renderNotes([{ kind: "fix", body: "Sửa lỗi A." }])).toBe("## Sửa lỗi\n\nSửa lỗi A.\n");
  });
});

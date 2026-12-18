import { describe, expect, it } from "vitest";
import { sayWith, VALUE } from "./i18n.js";
import { noteText } from "./pages/maintenance.js";

describe("an update note on the dashboard", () => {
  // A release body as scripts/release-notes.ts writes it, with "Bản <v>:" added by the launcher (github.ts noteOf) on the line after <!-- vi -->.
  const body =
    "<!-- vi -->\n## Thay đổi lõi\n\nLệnh dễ gõ hơn.\n\nĐoạn hai.\n\n## Sửa lỗi\n\nSửa lỗi A.\n<!-- en -->\n## Core changes\n\nCommands are more forgiving.\n\nSecond paragraph.\n\n## Fixes\n\nFixed A.\n";

  it("reads the two languages from the markers of a multi-paragraph release body", () => {
    const t = noteText(`<!-- vi -->\nBản 2026.12.20-7:\n${body.slice("<!-- vi -->\n".length)}`);
    expect(t.vi).toBe("Bản 2026.12.20-7:\n## Thay đổi lõi\n\nLệnh dễ gõ hơn.\n\nĐoạn hai.\n\n## Sửa lỗi\n\nSửa lỗi A.");
    expect(t.en).toBe("Version 2026.12.20-7:\n## Core changes\n\nCommands are more forgiving.\n\nSecond paragraph.\n\n## Fixes\n\nFixed A.");
  });

  it("shows a note without markers once, as it is, in every language", () => {
    const old = "Bản 2026.12.19-6: ## Thay đổi lõi\n\nMột ghi chú cũ.\n\nOld note in English.";
    expect(noteText(old)).toEqual({ vi: old, en: old });
  });
});

describe("a bold value in a catalogue sentence", () => {
  const line = { vi: `Tình trạng: ${VALUE} (14:05).`, en: `State: ${VALUE} (14:05).` };
  it("puts the data in <strong> as plain escaped text: a * or a line break in it is just text", () => {
    const v = { vi: "Cập nhật thất bại: glob *.zip <x>\nhai dòng", en: "Update failed: glob *.zip <x>" };
    expect(sayWith("vi", line, v).value).toBe("Tình trạng: <strong>Cập nhật thất bại: glob *.zip &lt;x&gt;\nhai dòng</strong> (14:05).");
    expect(sayWith("en", line, v).value).toBe("State: <strong>Update failed: glob *.zip &lt;x&gt;</strong> (14:05).");
    expect(sayWith("both", line, v).value).toContain('<span class="en" lang="en">State: <strong>Update failed');
  });
});

describe("markers count only as whole lines", () => {
  it("does not split at a marker quoted inside a Vietnamese sentence", () => {
    const body = "<!-- vi -->\n## Thay đổi lõi\n\nGhi chú có dòng `<!-- en -->` riêng.\n<!-- en -->\n## Core changes\n\nNotes have their own `<!-- en -->` line.\n";
    expect(noteText(`<!-- vi -->\nBản 2:\n${body.slice("<!-- vi -->\n".length)}`)).toEqual({
      vi: "Bản 2:\n## Thay đổi lõi\n\nGhi chú có dòng `<!-- en -->` riêng.",
      en: "Version 2:\n## Core changes\n\nNotes have their own `<!-- en -->` line.",
    });
  });
});

describe("a marker that is not a whole line", () => {
  it("is no marker: the note shows once, as it is", () => {
    const old = "Bản 1: <!-- vi -->\nA\n<!-- en -->\nB";
    expect(noteText(old)).toEqual({ vi: old, en: old });
  });
});

describe("text before the vi marker", () => {
  it("shows above both languages, as the launcher keeps it", () => {
    const note = "Cần khởi động lại máy sau bản này.\n<!-- vi -->\nBản 7:\nSửa lỗi.\n<!-- en -->\nFix.";
    expect(noteText(note)).toEqual({
      vi: "Cần khởi động lại máy sau bản này.\nBản 7:\nSửa lỗi.",
      en: "Cần khởi động lại máy sau bản này.\nVersion 7:\nFix.",
    });
  });
});

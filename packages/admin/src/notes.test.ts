import { describe, expect, it } from "vitest";
import { noteText } from "./pages/maintenance.js";

describe("an update note on the dashboard", () => {
  // A release body as scripts/release-notes.ts writes it, prefixed by the launcher (github.ts) with "Bản <v>: ".
  const body =
    "<!-- vi -->\n## Thay đổi lõi\n\nLệnh dễ gõ hơn.\n\nĐoạn hai.\n\n## Sửa lỗi\n\nSửa lỗi A.\n<!-- en -->\n## Core changes\n\nCommands are more forgiving.\n\nSecond paragraph.\n\n## Fixes\n\nFixed A.\n";

  it("reads the two languages from the markers of a multi-paragraph release body", () => {
    const t = noteText(`Bản 2026.12.20-7: ${body}`);
    expect(t.vi).toBe("Bản 2026.12.20-7: ## Thay đổi lõi\n\nLệnh dễ gõ hơn.\n\nĐoạn hai.\n\n## Sửa lỗi\n\nSửa lỗi A.");
    expect(t.en).toBe("Version 2026.12.20-7: ## Core changes\n\nCommands are more forgiving.\n\nSecond paragraph.\n\n## Fixes\n\nFixed A.");
  });

  it("shows a note without markers once, as it is, in every language", () => {
    const old = "Bản 2026.12.19-6: ## Thay đổi lõi\n\nMột ghi chú cũ.\n\nOld note in English.";
    expect(noteText(old)).toEqual({ vi: old, en: old });
  });
});

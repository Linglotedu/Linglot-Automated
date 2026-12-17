import { describe, expect, it } from "vitest";
import { missingChangeNote, parseNote } from "../../scripts/repo-checks/changes.js";

describe("missingChangeNote", () => {
  it("asks for a note when a pack file changed", () => {
    expect(missingChangeNote(["packs/linglot/features/x/a.ts"], [])).toBe(true);
  });

  it("accepts an added note", () => {
    expect(missingChangeNote(["packs/linglot/features/x/a.ts"], ["changes/2026-12-20-x.md"])).toBe(false);
  });

  it.each(["packages/core/src/a.ts", "apps/bot/src/a.ts", "installer/windows/a.ts"])("%s needs a note", (path) => {
    expect(missingChangeNote([path], [])).toBe(true);
  });

  it("does not ask for docs-only changes", () => {
    expect(missingChangeNote(["docs/huong-dan/su-dung.md"], [])).toBe(false);
  });

  it("ignores the changes README and badly named files", () => {
    expect(missingChangeNote(["apps/bot/a.ts"], ["changes/README.md"])).toBe(true);
    expect(missingChangeNote(["apps/bot/a.ts"], ["changes/notes.md"])).toBe(true);
  });
});

describe("parseNote", () => {
  it("reads kind and body", () => {
    const note = parseNote("---\nkind: core\n---\nĐổi cách gửi tin.\n");
    expect(note.kind).toBe("core");
    expect(note.body).toBe("Đổi cách gửi tin.");
  });

  it("reads CRLF files", () => {
    expect(parseNote("---\r\nkind: fix\r\n---\r\nSửa lỗi.\r\n").kind).toBe("fix");
  });

  it("rejects an unknown kind", () => {
    expect(() => parseNote("---\nkind: misc\n---\nĐổi")).toThrow(/kind/);
  });

  it("rejects missing front matter and an empty body", () => {
    expect(() => parseNote("Đổi")).toThrow(/front matter/);
    expect(() => parseNote("---\nkind: fix\n---\n  \n")).toThrow(/body/);
  });
});

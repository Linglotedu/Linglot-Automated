import { describe, expect, it } from "vitest";
import { checkNewNote, missingChangeNote, parseNote } from "../../scripts/repo-checks/changes.js";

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

describe("checkNewNote (a note added since the last release)", () => {
  it("accepts Vietnamese, a <!-- en --> line, then English (each part may have paragraphs)", () => {
    const note = checkNewNote("---\nkind: fix\n---\nSửa lỗi A.\n\nĐoạn hai.\n<!-- en -->\nFixed A.\n\nSecond paragraph.\n");
    expect(note.kind).toBe("fix");
  });

  it("accepts CRLF files", () => {
    expect(checkNewNote("---\r\nkind: fix\r\n---\r\nSửa lỗi.\r\n<!-- en -->\r\nFixed.\r\n").kind).toBe("fix");
  });

  it("refuses a note without the <!-- en --> marker, even when it has an English paragraph", () => {
    expect(() => checkNewNote("---\nkind: fix\n---\nSửa lỗi.\n\nFixed.\n")).toThrow(/<!-- en -->/);
  });

  it("refuses an empty English or Vietnamese part", () => {
    expect(() => checkNewNote("---\nkind: fix\n---\nSửa lỗi.\n<!-- en -->\n   \n")).toThrow(/English/);
    expect(() => checkNewNote("---\nkind: fix\n---\n<!-- en -->\nFixed.\n")).toThrow(/Vietnamese/);
  });
});

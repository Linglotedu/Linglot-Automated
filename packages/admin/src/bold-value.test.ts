import { describe, expect, it } from "vitest";
import { sayWith, VALUE } from "./i18n.js";

describe("a bold value in a catalogue sentence", () => {
  const line = { vi: `Tình trạng: ${VALUE} (14:05).`, en: `State: ${VALUE} (14:05).` };
  it("puts the data in <strong> as plain escaped text: a * or a line break in it is just text", () => {
    const v = { vi: "Cập nhật thất bại: glob *.zip <x>\nhai dòng", en: "Update failed: glob *.zip <x>" };
    expect(sayWith("vi", line, v).value).toBe("Tình trạng: <strong>Cập nhật thất bại: glob *.zip &lt;x&gt;\nhai dòng</strong> (14:05).");
    expect(sayWith("en", line, v).value).toBe("State: <strong>Update failed: glob *.zip &lt;x&gt;</strong> (14:05).");
    expect(sayWith("both", line, v).value).toContain('<span class="en" lang="en">State: <strong>Update failed');
  });
});

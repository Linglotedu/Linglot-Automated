import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { BOLD_FONT, fontMeasure, fontPath, fontsSelfTest, TEXT_FONT, wrapText } from "./fonts.js";

/** True when the font's cmap (format 4, Windows Unicode) maps `cp` to a glyph. */
function cmapHas(font: Buffer, cp: number): boolean {
  const tables = font.readUInt16BE(4);
  let cmap = -1;
  for (let i = 0; i < tables; i++) if (font.toString("latin1", 12 + i * 16, 16 + i * 16) === "cmap") cmap = font.readUInt32BE(12 + i * 16 + 8);
  if (cmap < 0) return false;
  const subtables = font.readUInt16BE(cmap + 2);
  for (let i = 0; i < subtables; i++) {
    const rec = cmap + 4 + i * 8;
    const sub = cmap + font.readUInt32BE(rec + 4);
    if (font.readUInt16BE(rec) !== 3 || font.readUInt16BE(rec + 2) !== 1 || font.readUInt16BE(sub) !== 4) continue;
    const segX2 = font.readUInt16BE(sub + 6);
    const ends = sub + 14;
    const starts = ends + segX2 + 2;
    const deltas = starts + segX2;
    const ranges = deltas + segX2;
    for (let s = 0; s < segX2 / 2; s++) {
      const end = font.readUInt16BE(ends + s * 2);
      if (cp > end) continue;
      const start = font.readUInt16BE(starts + s * 2);
      if (cp < start) return false;
      const ro = font.readUInt16BE(ranges + s * 2);
      if (ro === 0) return ((cp + font.readInt16BE(deltas + s * 2)) & 0xffff) !== 0;
      const gi = font.readUInt16BE(ranges + s * 2 + ro + (cp - start) * 2);
      return gi !== 0;
    }
  }
  return false;
}

/** The rows with ink when `text` is drawn alone in the tables' font. */
function inkRows(text: string): { top: number; bottom: number } {
  const c = createCanvas(120, 140);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 120, 140);
  g.fillStyle = "#000";
  g.font = `70px ${BOLD_FONT}`;
  g.fillText(text, 20, 100);
  const d = g.getImageData(0, 0, 120, 140).data;
  let top = 140;
  let bottom = -1;
  for (let y = 0; y < 140; y++) {
    for (let x = 0; x < 120; x++) {
      if ((d[(y * 120 + x) * 4] ?? 255) < 128) {
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  return { top, bottom };
}

describe("the embedded fonts", () => {
  it("carry every Vietnamese letter, with their licence", () => {
    const letters = "ạảãầấậẩẫằắặẳẵẹẻẽềếệểễịỉĩọỏõồốộổỗờớợởỡụủũừứựửữỳỵỷỹđĐăâêôơưĂÂÊÔƠƯẠỆỰỲ";
    for (const family of [BOLD_FONT, TEXT_FONT] as const) {
      const font = readFileSync(fontPath(family));
      expect([...letters].filter((ch) => !cmapHas(font, ch.codePointAt(0) ?? 0)), family).toEqual([]);
    }
    expect(readFileSync(join(dirname(fontPath(BOLD_FONT)), "LICENSE-DejaVu.txt"), "utf8")).toContain("Bitstream");
  });

  it("draw the marks above and below a letter (ệ has a circumflex and a dot under it)", async () => {
    await fontsSelfTest(); // registers the fonts
    expect([GlobalFonts.has(BOLD_FONT), GlobalFonts.has(TEXT_FONT)]).toEqual([true, true]);
    const e = inkRows("e");
    const dotted = inkRows("ệ");
    expect(dotted.top).toBeLessThan(e.top - 5);
    expect(dotted.bottom).toBeGreaterThan(e.bottom + 5);
  });

  it("long text is wrapped to the width", async () => {
    const measure = await fontMeasure();
    const lines = wrapText("Thống kê bài tập lớp B1.9, các bạn xem lại những bài còn thiếu và làm xong trước tối thứ 7 nhé.", 30, 300, measure);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(measure(l, 30)).toBeLessThanOrEqual(300);
  });
});

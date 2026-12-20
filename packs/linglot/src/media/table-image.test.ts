import { loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { layoutTable, renderTable } from "./table-image.js";

const measure = (text: string, px: number): number => text.length * px * 0.6;

describe("the table as a picture", () => {
  it("long words go over several lines instead of making the picture too wide for a phone", () => {
    const l = layoutTable({ head: ["Họ và tên", "Vở chữa bài viết", "TAK12"], rows: [["Nguyễn Trần Hoàng Bảo Ngọc Anh Thư", "Đã nộp", "Không đạt, thiếu 2 bài"]] }, measure);
    expect(Math.max(...l.widths)).toBeLessThanOrEqual(380);
    expect(l.rows[0]?.[0]?.length).toBeGreaterThan(1);
    expect(l.head[1]?.length).toBeGreaterThan(1);
  });

  it("draws a PNG that grows with the class", async () => {
    const row = ["Lê An", "8,6", "Rất tốt"];
    const sizes = [];
    for (const n of [1, 12]) {
      const png = await renderTable({ title: "Thống kê bài tập lớp B1.9", subtitle: "Tuần 14/12 - 20/12", head: ["Họ và tên", "Workbook", "TAK12"], rows: Array.from({ length: n }, () => row) });
      const img = await loadImage(png);
      sizes.push([img.width, img.height]);
    }
    expect(sizes[1]?.[0]).toBe(sizes[0]?.[0]);
    expect(sizes[1]?.[1]).toBeGreaterThan((sizes[0]?.[1] ?? 0) * 3);
  });
});

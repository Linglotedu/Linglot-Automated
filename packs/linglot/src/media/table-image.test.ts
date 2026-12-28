import { createCanvas, loadImage } from "@napi-rs/canvas";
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

  it("fills a cell in yellow and gives notes a wide column", async () => {
    const rows = [["1", "A2.4", { text: "Chưa", fill: "strong" as const }, { text: "Chưa có kế hoạch tuần này trên nhóm chính của lớp", ink: "red" as const }], ["2", "A2.5", { text: "Chậm", fill: "light" as const }, ""]];
    const columns = ["narrow", undefined, undefined, "wide"] as const;
    const head = ["TT", "Lớp", "Kế hoạch", "Ghi chú"];
    const l = layoutTable({ head, columns: [...columns], rows }, measure);
    expect(l.widths[0]).toBeLessThan(110);
    expect(l.widths[3]).toBe(520);
    const img = await loadImage(await renderTable({ title: "Kế hoạch tuần", head, columns: [...columns], rows }));
    const c = createCanvas(img.width, img.height);
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, img.width, img.height).data;
    const seen = new Set<string>();
    for (let i = 0; i < px.length; i += 4) seen.add(`${px[i]},${px[i + 1]},${px[i + 2]}`);
    for (const colour of ["255,194,26", "255,243,176", "208,22,22"]) expect(seen).toContain(colour);
  });
});

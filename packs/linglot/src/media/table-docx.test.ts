import { createRequire } from "node:module";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { tableDocx } from "./table-docx.js";

type Extractor = new () => { extract(b: Buffer): Promise<{ getBody(): string }> };
const Words = createRequire(import.meta.url)("word-extractor") as unknown as Extractor;

describe("tableDocx", () => {
  const file = tableDocx([
    {
      title: "Bảng A", subtitle: "Tuần 21/12 - 27/12", head: ["TT", "Lớp", "Kế hoạch", "Ghi chú"], columns: ["narrow", undefined, undefined, "wide"],
      rows: [["1", "A & B < C", { text: "Chưa", fill: "strong" }, { text: "thiếu\u0007 bài", ink: "red" }], ["2", "B1.5", { text: "Muộn", fill: "light" }, { text: "xem lại", ink: "orange" }]],
    },
    { title: "Bảng B", head: ["Họ và tên", "Workbook"], rows: [["Lê An", "9,5"]] },
  ]);
  const parts = unzipSync(file);
  const xml = strFromU8(parts["word/document.xml"] as Uint8Array);

  it("is a Word file with coloured cells, a repeated head and a page for each table", () => {
    expect(Object.keys(parts)).toEqual(["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "word/_rels/document.xml.rels"]);
    expect(xml).toContain("A &amp; B &lt; C");
    expect(xml).toContain('w:fill="FFC21A"');
    expect(xml).toContain('w:fill="FFF3B0"');
    expect(xml).toContain('<w:color w:val="D01616"/>');
    expect(xml).toContain('<w:color w:val="C96A00"/>');
    expect(xml.match(/<w:tblHeader\/>/gu)).toHaveLength(2);
    expect(xml.match(/<w:pageBreakBefore\/>/gu)).toHaveLength(1);
    expect(xml.indexOf("<w:pageBreakBefore/>")).toBeLessThan(xml.indexOf("Bảng B"));
    expect(xml).not.toContain("\u0007");
    const grids = [...xml.matchAll(/<w:tblGrid>(.*?)<\/w:tblGrid>/gu)].map((g) => [...(g[1] as string).matchAll(/w:w="(\d+)"/gu)].reduce((sum, w) => sum + Number(w[1]), 0));
    expect(grids).toEqual([15398, 15398]);
  });

  it("reads back as text", async () => {
    const body = (await new Words().extract(file)).getBody();
    for (const said of ["Bảng A", "A & B < C", "thiếu bài", "Bảng B", "Lê An", "9,5"]) expect(body).toContain(said);
  });
});

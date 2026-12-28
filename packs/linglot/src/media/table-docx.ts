/** The tables of `table-image.ts` as a Word file (A4 landscape, a page each), for somebody who wants to keep or print them. */
import { strToU8, zipSync } from "fflate";
import { COLOR, type Cell, type TableModel } from "./table-image.js";

const PAGE = { width: 16838, height: 11906, margin: 720 };
const TEXT_WIDTH = PAGE.width - 2 * PAGE.margin;
const NARROW = 700;

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const MAIN = "application/vnd.openxmlformats-officedocument.wordprocessingml";

const relations = (type: string, target: string): string =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/${type}" Target="${target}"/></Relationships>`;

const ESCAPED: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
/** Without what XML 1.0 forbids, which would make Word call the file damaged. */
const esc = (s: string): string => s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]|\p{Surrogate}/gu, "").replace(/[&<>"']/gu, (c) => ESCAPED[c] as string);

const hex = (color: string): string => color.slice(1);

/** One paragraph. `size` in points. */
function paragraph(text: string, o: { bold?: boolean; size?: number; color?: string; centre?: boolean; before?: boolean; after?: number; keep?: boolean } = {}): string {
  const p = `${o.keep ? "<w:keepNext/>" : ""}${o.before ? "<w:pageBreakBefore/>" : ""}${o.after === undefined ? "" : `<w:spacing w:after="${o.after}"/>`}${o.centre ? '<w:jc w:val="center"/>' : ""}`;
  const r = `${o.bold ? "<w:b/><w:bCs/>" : ""}${o.color === undefined ? "" : `<w:color w:val="${hex(o.color)}"/>`}${o.size === undefined ? "" : `<w:sz w:val="${o.size * 2}"/><w:szCs w:val="${o.size * 2}"/>`}`;
  return `<w:p>${p === "" ? "" : `<w:pPr>${p}</w:pPr>`}<w:r>${r === "" ? "" : `<w:rPr>${r}</w:rPr>`}<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
}

/** The first column that is not narrow holds the names. */
const nameColumn = (m: TableModel): number => m.head.findIndex((_, i) => m.columns?.[i] !== "narrow");

/** In twips; together exactly the width of the text. */
function widthsOf(m: TableModel): number[] {
  const names = nameColumn(m);
  const shares = m.head.map((_, i): number => (m.columns?.[i] === "narrow" ? 0 : m.columns?.[i] === "wide" ? 2 : i === names ? 1.5 : 1));
  const rest = TEXT_WIDTH - NARROW * shares.filter((s) => s === 0).length;
  const all = shares.reduce((a, b) => a + b, 0);
  const widths = shares.map((s) => (s === 0 ? NARROW : Math.floor((rest * s) / all)));
  const last = shares.findLastIndex((s) => s > 0);
  if (last >= 0) widths[last] = (widths[last] as number) + TEXT_WIDTH - widths.reduce((a, b) => a + b, 0);
  return widths;
}

function table(m: TableModel): string {
  const widths = widthsOf(m);
  const names = nameColumn(m);
  const cell = (c: Cell, i: number, head: boolean): string => {
    const { text, fill, ink } = typeof c === "string" ? { text: c, fill: undefined, ink: undefined } : c;
    const ground = head ? COLOR.head : fill === undefined ? undefined : COLOR[fill];
    const color = head ? COLOR.headText : ink === undefined ? undefined : COLOR[ink];
    const centre = head || !(i === names || m.columns?.[i] === "wide");
    return `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/>${ground === undefined ? "" : `<w:shd w:val="clear" w:color="auto" w:fill="${hex(ground)}"/>`}<w:vAlign w:val="center"/></w:tcPr>${paragraph(text, { bold: head, centre, ...(color === undefined ? {} : { color }) })}</w:tc>`;
  };
  const row = (cells: Cell[], head: boolean): string =>
    `<w:tr><w:trPr><w:cantSplit/>${head ? "<w:tblHeader/>" : ""}</w:trPr>${m.head.map((_, i) => cell(cells[i] ?? "", i, head)).join("")}</w:tr>`;
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"].map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${hex(COLOR.line)}"/>`).join("");
  const margins = '<w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar>';
  return `<w:tbl><w:tblPr><w:tblW w:w="${TEXT_WIDTH}" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/>${margins}</w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${row(m.head, true)}${m.rows.map((r) => row(r, false)).join("")}</w:tbl>`;
}

export function tableDocx(tables: readonly TableModel[]): Buffer {
  const body = tables
    .map((m, n) => {
      const sub = m.subtitle ?? "";
      return [
        paragraph(m.title, { bold: true, size: 16, color: COLOR.title, keep: true, before: n > 0, after: sub === "" ? 160 : 40 }),
        sub === "" ? "" : paragraph(sub, { size: 10, color: COLOR.soft, keep: true, after: 160 }),
        table(m),
      ].join("");
    })
    .join("");
  const section = `<w:sectPr><w:pgSz w:w="${PAGE.width}" w:h="${PAGE.height}" w:orient="landscape"/><w:pgMar w:top="${PAGE.margin}" w:right="${PAGE.margin}" w:bottom="${PAGE.margin}" w:left="${PAGE.margin}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
  // Word wants a paragraph after the last table; a tiny one cannot start a page of its own.
  const end = '<w:p><w:pPr><w:spacing w:line="20" w:lineRule="exact"/></w:pPr></w:p>';
  const styles = `<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="vi-VN"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;
  const types = `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${MAIN}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${MAIN}.styles+xml"/></Types>`;
  // No docProps: the file names no author.
  return Buffer.from(
    zipSync({
      "[Content_Types].xml": strToU8(XML + types),
      "_rels/.rels": strToU8(relations("officeDocument", "word/document.xml")),
      "word/document.xml": strToU8(`${XML}<w:document ${W}><w:body>${body}${end}${section}</w:body></w:document>`),
      "word/styles.xml": strToU8(XML + styles),
      "word/_rels/document.xml.rels": strToU8(relations("styles", "styles.xml")),
    }),
  );
}

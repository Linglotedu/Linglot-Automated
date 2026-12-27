import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { strToU8, zipSync } from "fflate";
import { afterAll, describe, expect, it } from "vitest";
import { openDocumentFile, spreadsheet, type Block } from "./documents.js";
import { isPage, isTyped, linesOf, pagesOf, samplePdf, type Page, type PageError } from "./pages.js";
import { openable, SAMPLE_JXL } from "./photos.js";

/** Whatever people send becomes pages, told by what it is and never by its name; what cannot be opened says why. */

const dir = mkdtempSync(join(tmpdir(), "files-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const fixture = (name: string): Buffer => readFileSync(new URL(`../../test/fixtures/files/${name}`, import.meta.url));
let n = 0;
/** The pages of a file whose name and label say nothing. */
const open = async (bytes: Uint8Array, maxPdfPages = 10) => {
  const path = join(dir, `f${++n}.bin`);
  writeFileSync(path, bytes);
  return pagesOf([{ path, mime: "application/octet-stream" }], { outDir: join(dir, "out"), maxPdfPages });
};
const why = async (bytes: Uint8Array): Promise<string | undefined> => ((await open(bytes))[0] as PageError | undefined)?.error?.code;
const words = (blocks: readonly Block[]): string => blocks.map((b) => (b.kind === "text" ? b.runs.map((r) => r.text).join("") : b.kind === "table" ? b.rows.map((r) => r.map((c) => c.map((x) => x.text).join("")).join("|")).join("\n") : `[${b.kind}]`)).join("\n");
const read = async (bytes: Uint8Array): Promise<string> => {
  const o = await openDocumentFile(bytes);
  return o.kind === "blocks" ? words(o.blocks) : o.kind === "refused" ? `refused: ${o.why}` : o.files.map((f) => f.name).join(",");
};
const zip = (files: Record<string, string | Uint8Array>): Uint8Array => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === "string" ? strToU8(v) : v])));
const docx = (body: string, more: Record<string, string> = {}): Uint8Array => zip({ "word/document.xml": `<w:document><w:body>${body}</w:body></w:document>`, ...more });
const p = (inner: string): string => `<w:p>${inner}</w:p>`;
const r = (text: string, props = ""): string => `<w:r><w:rPr>${props}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;

describe("photos in every format", () => {
  it.each([["HEIC (iPhone)", () => fixture("photo.heic")], ["AVIF", () => fixture("photo.avif")], ["GIF", () => fixture("photo.gif")], ["TIFF (scanner)", () => fixture("scan.tiff")], ["JPEG XL (Zalo)", () => Buffer.from(SAMPLE_JXL, "base64")]])("%s becomes a JPEG of the same picture", async (_, bytes) => {
    const got = await openable({ bytes: bytes(), mime: "application/octet-stream" });
    expect(got?.mime).toBe("image/jpeg");
    const img = await loadImage(Buffer.from(got?.bytes ?? []));
    expect([img.width, img.height]).toEqual([600, 500]);
    const g = createCanvas(600, 500).getContext("2d");
    g.drawImage(img, 0, 0);
    expect(g.getImageData(50, 50, 1, 1).data[0]).toBeLessThan(60);
    expect(g.getImageData(400, 300, 1, 1).data[0]).toBeGreaterThan(200);
    expect((await open(bytes())).map((x) => isPage(x) && [x.width, x.height])).toEqual([[1200, 1000]]); // small, so enlarged
  });

  it("gives every page of a scan, and leaves what everything opens alone", async () => {
    expect(await openable({ bytes: fixture("scan-2-pages.tiff"), mime: "image/tiff" })).toBeUndefined();
    expect((await open(fixture("scan-2-pages.tiff"))).filter(isPage)).toHaveLength(2);
    expect(await openable({ bytes: await createCanvas(9, 9).encode("jpeg"), mime: "image/jpeg" })).toBeUndefined();
    await expect(openable({ bytes: Buffer.concat([fixture("photo.heic").subarray(0, 200)]), mime: "image/heic" })).rejects.toBeDefined();
  });
});

describe("documents", () => {
  it("a Word file from Word's own kind of program: list numbers, the marked choice, phonetics, a table", async () => {
    const o = await openDocumentFile(fixture("homework.docx"));
    const blocks = o.kind === "blocks" ? o.blocks : [];
    expect(words(blocks)).toBe("Unit 5\n1. She __ to school. A. go B. goes\n2. Phiên âm: /ʃɪp/\nđèn|lamp");
    expect(blocks.flatMap((b) => (b.kind === "text" ? b.runs.filter((x) => x.mark !== undefined).map((x) => x.text) : []))).toEqual(["B. goes"]);
    const [page, ...rest] = await open(fixture("homework.docx"));
    expect(rest).toEqual([]);
    expect(page && isPage(page) && [page.width, page.height]).toEqual([1240, 1754]);
  });

  it("keeps beside a page he drew what its lines say, and where; a photo has none", async () => {
    const pagesWith = async (bytes: Uint8Array, keepLines: boolean): Promise<Page[]> => {
      const path = join(dir, `lines${++n}.bin`);
      writeFileSync(path, bytes);
      return (await pagesOf([{ path, mime: "application/octet-stream" }], { outDir: join(dir, "lines"), keepLines })).filter(isPage);
    };
    const [page] = await pagesWith(docx(p(r("1. She ")) + p(r("goes", "<w:b/>") + r(" to school"))), true);
    const lines = await linesOf(page as Page);
    expect(lines?.map((l) => l.parts.map(([s]) => s).join(""))).toEqual(["1. She ", "goes to school"]);
    // The letters are where it says, and nothing is above them.
    const img = await loadImage(readFileSync((page as Page).path));
    const g = createCanvas(img.width, img.height).getContext("2d");
    g.drawImage(img, 0, 0);
    const dark = (y0: number, y1: number): number => g.getImageData(0, y0, img.width, y1 - y0).data.filter((v, i) => i % 4 === 0 && v < 128).length;
    for (const l of lines ?? []) {
      expect(dark(l.y, l.y + l.h)).toBeGreaterThan(100);
      expect(dark(l.y - 6, l.y)).toBe(0);
    }
    const [plain] = await pagesWith(docx(p(r("1. She"))), false);
    const [photo] = await pagesWith(fixture("photo.heic"), true);
    expect([plain, photo].map((x) => isTyped(x as Page))).toEqual([false, false]);
  });

  it("keeps how a choice is marked, a, b, c lists that start again, and leaves out deleted text", async () => {
    const lvl = (i: number, fmt: string, text: string): string => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/></w:lvl>`;
    const item = (i: number, text: string): string => p(`<w:pPr><w:numPr><w:ilvl w:val="${i}"/><w:numId w:val="7"/></w:numPr></w:pPr>${r(text)}`);
    const o = await openDocumentFile(docx([item(0, "one"), item(1, "x"), item(1, "y"), item(0, "two"), item(1, "z"), p(`${r("bold", "<w:b/>")}${r("plain", '<w:b w:val="0"/>')}${r("line", '<w:u w:val="single"/>')}<w:del><w:r><w:delText>gone</w:delText></w:r></w:del>${r("a &amp; b &#7885;")}`)].join(""), {
      "word/numbering.xml": `<w:numbering><w:abstractNum w:abstractNumId="3">${lvl(0, "decimal", "%1.")}${lvl(1, "lowerLetter", "%1%2)")}</w:abstractNum><w:num w:numId="7"><w:abstractNumId w:val="3"/></w:num></w:numbering>`,
    }));
    const blocks = o.kind === "blocks" ? o.blocks : [];
    expect(words(blocks)).toBe("1. one\n1a) x\n1b) y\n2. two\n2a) z\nboldplainlinea & b ọ");
    const last = blocks.at(-1);
    expect(last?.kind === "text" && last.runs.map((x) => [x.bold === true, x.underline === true])).toEqual([[true, false], [false, false], [false, true], [false, false]]);
  });

  it("Excel: the visible sheets with days as people write them", async () => {
    const book = zip({
      "xl/workbook.xml": '<workbook><sheets><sheet name="B1.9" r:id="r1"/><sheet name="cũ" state="hidden" r:id="r2"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>',
      "xl/sharedStrings.xml": "<sst><si><t>Họ tên</t></si><si><r><t>Bảo </t></r><r><t>An</t></r></si></sst>",
      "xl/styles.xml": '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
      "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1"><v>8.5</v></c></row><row/><row><c r="A3" t="s"><v>1</v></c><c r="B3" s="1"><v>46376</v></c><c r="C3"><f>1+1</f><v>2</v></c></row></sheetData></worksheet>',
      "xl/worksheets/sheet2.xml": '<worksheet><sheetData><row><c r="A1"><v>1</v></c></row></sheetData></worksheet>',
    });
    expect(spreadsheet(book)).toEqual([{ name: "B1.9", rows: [["Họ tên", "", "8.5"], ["Bảo An", "20/12/2026", "2"]] }]);
    expect((await open(book)).every(isPage)).toBe(true);
    expect(spreadsheet(fixture("homework.docx"))).toBeUndefined();
  });

  it("PowerPoint: a page a slide, in order", async () => {
    const slide = (t: string): string => `<p:sld><a:p><a:r><a:rPr b="1"/><a:t>${t}</a:t></a:r></a:p></p:sld>`;
    const show = zip({ "ppt/presentation.xml": "<p/>", "ppt/slides/slide10.xml": slide("ten"), "ppt/slides/slide2.xml": slide("two"), "ppt/slides/slide1.xml": slide("one") });
    expect(await read(show)).toBe("one\n[page]\ntwo\n[page]\nten");
    expect(await open(show)).toHaveLength(3);
    expect(((await open(show, 2)).at(-1) as PageError).error).toMatchObject({ code: "pdf-too-long", pages: 3, limit: 2 });
  });

  it("OpenDocument, RTF, CSV, web pages and plain text in Vietnamese", async () => {
    expect(await read(zip({ mimetype: "x", "content.xml": '<office:text><text:h>Bài</text:h><text:p>a<text:s text:c="2"/>b</text:p><table:table><table:table-row><table:table-cell><text:p>x</text:p></table:table-cell><table:table-cell><text:p>y</text:p></table:table-cell></table:table-row></table:table></office:text>' }))).toBe("Bài\na  b\nx|y");
    expect(await read(Buffer.from(String.raw`{\rtf1\ansi{\fonttbl{\f0 Arial;}}\f0 1. goes\par H\u7885?c b\u224?i\par}`))).toBe("1. goes\nHọc bài\n");
    expect(await read(Buffer.from('ten;diem\n"An; B";9\n'))).toBe("ten|diem\nAn; B|9");
    expect(await read(Buffer.from("<html><style>p{}</style><p>một</p><p>hai</p></html>"))).toBe("một\nhai\n");
    expect(await read(Buffer.from("\ufeffTiếng Việt", "utf16le"))).toContain("Tiếng Việt");
  });

  it("a zip gives the pages of everything in it; a zip in a zip is not opened", async () => {
    const both = zip({ "bai/2.heic": fixture("photo.heic"), "bai/1.docx": fixture("homework.docx"), "__MACOSX/._x": "x", "bai/3.pdf": samplePdf(2) });
    expect((await open(both)).filter(isPage).map((x) => x.width)).toEqual([1240, 1200, expect.any(Number), expect.any(Number)]);
    expect(await why(zip({ "a.zip": both }))).toBe("empty");
  });

  it("says why it cannot open the rest", async () => {
    expect(await why(Buffer.from("ID3\0\0\0"))).toBe("sound");
    expect(await why(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypmp42\0\0\0\0")]))).toBe("video");
    expect(await why(Buffer.from("Rar!\x1a\x07\0"))).toBe("archive");
    expect(await why(Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.from("EncryptedPackage", "utf16le")]))).toBe("password");
    expect(await why(Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.from("Workbook", "utf16le")]))).toBe("old-office");
    expect(await why(docx(p("")))).toBe("empty");
    expect(await why(Buffer.from([1, 2, 3, 0, 5]))).toBe("unsupported");
  });

  it("a list that starts at a mad number does not hang him", async () => {
    const numbering = (fmt: string): string => `<w:numbering><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="2000000000"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;
    for (const fmt of ["lowerRoman", "lowerLetter"]) expect(await read(docx(p(`<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>${r("a")}`), { "word/numbering.xml": numbering(fmt) }))).toBe("2000000000. a");
  });

  it("a small file that unpacks to too much is refused", async () => {
    expect(await why(zip({ "word/document.xml": new Uint8Array(90 * 1024 * 1024) }))).toBe("too-large");
  }, 30_000);
});

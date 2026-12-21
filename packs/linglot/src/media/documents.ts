/**
 * Office files as pages. A Word, PowerPoint, Excel, OpenDocument, RTF or plain text file somebody sends is read into blocks (text
 * with its bold, underlined, coloured and struck-out parts, since that is how a pupil marks a choice in Word; numbered lists with
 * their numbers; tables; pictures) and drawn on A4 pages, so that everything that works on a photo of a page works on it too:
 * reading, marking in red, answer keys. It is a plain picture of what the file says, not of its exact layout.
 *
 * What people send is untrusted. The kind is told by the content, never by the name; an archive is opened within limits on how
 * many files and how much it unpacks to; XML is only scanned for text (no entities beyond the five of XML and characters by
 * number, nothing external is ever fetched, no macro is run).
 */
import { createRequire } from "node:module";
import { strFromU8, unzipSync } from "fflate";

export type Run = { text: string; bold?: boolean; underline?: boolean; strike?: boolean; color?: string; mark?: string };
export type Block = { kind: "text"; runs: Run[]; indent?: number; heading?: boolean } | { kind: "table"; rows: Run[][][] } | { kind: "picture"; bytes: Uint8Array } | { kind: "page" };
/** What a file turned out to be. `files`: an archive of other files, each to be opened by itself. */
export type Opened = { kind: "blocks"; blocks: Block[] } | { kind: "files"; files: { name: string; bytes: Uint8Array }[] } | { kind: "refused"; why: Refused };
export type Refused = "password" | "old-office" | "archive" | "sound" | "video" | "unknown" | "too-large" | "empty";

const MAX_UNPACKED = 80 * 1024 * 1024;
const MAX_ENTRIES = 3000;
const MAX_TEXT = 200_000;
const MAX_ROWS = 400;

// --- XML ---------------------------------------------------------------------------------------------------------------------

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unescape = (s: string): string =>
  s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w{2,6}));/giu, (all, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    if (name !== undefined) return NAMED[name.toLowerCase()] ?? all;
    const code = hex !== undefined ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "";
  });

type Token = { open?: string; close?: string; text?: string; attrs: string; empty: boolean };
function* tokens(xml: string): Generator<Token> {
  for (const m of xml.matchAll(/<(\/?)([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|<[!?][^>]*>|([^<]+)/gu)) {
    if (m[5] !== undefined) yield { text: m[5], attrs: "", empty: false };
    else if (m[2] !== undefined) yield m[1] === "/" ? { close: m[2], attrs: "", empty: false } : { open: m[2], attrs: m[3] ?? "", empty: m[4] === "/" };
  }
}
const attr = (attrs: string, name: string): string | undefined => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "u").exec(attrs);
  return m ? unescape(m[1] ?? m[2] ?? "") : undefined;
};
/** The `rId` → target table beside a part. */
function relations(xml: string | undefined, folder: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of tokens(xml ?? "")) {
    if (t.open !== "Relationship" || attr(t.attrs, "TargetMode") === "External") continue;
    const [id, target] = [attr(t.attrs, "Id"), attr(t.attrs, "Target")];
    if (id === undefined || target === undefined) continue;
    const parts = target.startsWith("/") ? [] : folder.split("/").filter((p) => p !== "");
    for (const p of target.split("/")) if (p === "..") parts.pop(); else if (p !== "" && p !== ".") parts.push(p);
    out.set(id, parts.join("/"));
  }
  return out;
}

type Zip = Record<string, Uint8Array>;
const textOf = (z: Zip, name: string): string | undefined => (z[name] === undefined ? undefined : strFromU8(z[name]));
const picture = (z: Zip, name: string | undefined): Block[] => (name !== undefined && z[name] !== undefined && /\.(?:png|jpe?g|gif|bmp|tiff?|webp)$/iu.test(name) ? [{ kind: "picture", bytes: z[name] }] : []);
const hasText = (runs: readonly Run[]): boolean => runs.some((r) => r.text.trim() !== "");

// --- Word --------------------------------------------------------------------------------------------------------------------

const roman = (n: number): string => {
  let out = "";
  for (const [v, s] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as const) while (n >= v) [out, n] = [out + s, n - v];
  return out;
};
const letter = (n: number): string => String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1);
function counted(n: number, format: string): string {
  // A damaged file can say a list starts at a billion.
  if (!(n >= 1 && n <= 5000)) return String(n);
  if (format === "lowerLetter") return letter(n);
  if (format === "upperLetter") return letter(n).toUpperCase();
  if (format === "lowerRoman") return roman(n);
  if (format === "upperRoman") return roman(n).toUpperCase();
  return format === "decimalZero" ? String(n).padStart(2, "0") : String(n);
}

type Level = { format: string; text: string; start: number };
/** Word keeps the numbers of a list apart from its text: "1.", "a)" are counted here. */
function numbering(xml: string | undefined): (numId: string, level: number) => string {
  const shapes = new Map<string, Map<number, Level>>();
  const lists = new Map<string, { shape: string; starts: Map<number, number> }>();
  let shape: string | undefined;
  let list: string | undefined;
  let level = 0;
  for (const t of tokens(xml ?? "")) {
    if (t.open === undefined) {
      if (t.close === "w:abstractNum") shape = undefined;
      if (t.close === "w:num") list = undefined;
      continue;
    }
    const val = attr(t.attrs, "w:val") ?? "";
    if (t.open === "w:abstractNum") shapes.set((shape = attr(t.attrs, "w:abstractNumId") ?? ""), new Map());
    else if (t.open === "w:num") lists.set((list = attr(t.attrs, "w:numId") ?? ""), { shape: "", starts: new Map() });
    else if (t.open === "w:lvl" || t.open === "w:lvlOverride") {
      level = Number(attr(t.attrs, "w:ilvl") ?? 0);
      if (shape !== undefined) shapes.get(shape)?.set(level, { format: "decimal", text: "", start: 1 });
    } else if (t.open === "w:abstractNumId" && list !== undefined) (lists.get(list) as { shape: string }).shape = val;
    else if (t.open === "w:startOverride" && list !== undefined) lists.get(list)?.starts.set(level, Number(val));
    else if (shape !== undefined) {
      const l = shapes.get(shape)?.get(level);
      if (l && t.open === "w:numFmt") l.format = val;
      if (l && t.open === "w:lvlText") l.text = val;
      if (l && t.open === "w:start") l.start = Number(val);
    }
  }
  // Lists of one shape go on counting together, unless one starts anew.
  const at = new Map<string, number[]>();
  return (numId, lvl) => {
    const l = lists.get(numId);
    const levels = l && shapes.get(l.shape);
    const own = levels?.get(lvl);
    if (l === undefined || own === undefined) return "";
    const key = l.starts.size > 0 ? `n${numId}` : `s${l.shape}`;
    const counts = at.get(key) ?? [];
    counts[lvl] = counts[lvl] === undefined ? (l.starts.get(lvl) ?? own.start) : counts[lvl] + 1;
    counts.length = lvl + 1;
    at.set(key, counts);
    if (own.format === "none") return "";
    if (own.format === "bullet") return "•";
    return own.text.replace(/%(\d)/gu, (_, d: string) => counted(counts[Number(d) - 1] ?? levels?.get(Number(d) - 1)?.start ?? 1, levels?.get(Number(d) - 1)?.format ?? "decimal"));
  };
}

/** Lists set by a paragraph's style ("List Number"), with the styles it is based on. */
function styleLists(xml: string | undefined): (style: string) => { list: string; level: number } | undefined {
  const styles = new Map<string, { base?: string; list?: string; level?: number }>();
  let now: { base?: string; list?: string; level?: number } | undefined;
  for (const t of tokens(xml ?? "")) {
    if (t.open === "w:style") styles.set(attr(t.attrs, "w:styleId") ?? "", (now = {}));
    if (t.close === "w:style") now = undefined;
    const val = attr(t.attrs, "w:val");
    if (now === undefined || val === undefined) continue;
    if (t.open === "w:basedOn") now.base = val;
    if (t.open === "w:numId") now.list = val;
    if (t.open === "w:ilvl") now.level = Number(val);
  }
  return (style) => {
    let at = styles.get(style);
    for (let i = 0; at !== undefined && i < 10; i++) {
      if (at.list !== undefined) return { list: at.list, level: at.level ?? 0 };
      at = at.base === undefined ? undefined : styles.get(at.base);
    }
    return undefined;
  };
}

const HIGHLIGHT: Record<string, string> = { yellow: "#FFF176", green: "#A5F2A5", cyan: "#A5F0F2", magenta: "#F7B5F2", red: "#FFB0B0", blue: "#B5C9FF", lightGray: "#DDDDDD", darkYellow: "#E6D27A" };
const isOff = (v: string | undefined): boolean => v === "0" || v === "false" || v === "none";

function word(z: Zip): Block[] {
  const number = numbering(textOf(z, "word/numbering.xml"));
  const styled = styleLists(textOf(z, "word/styles.xml"));
  const rel = relations(textOf(z, "word/_rels/document.xml.rels"), "word");
  const root: Block[] = [];
  /** Open tables, innermost last: a table inside a cell is written into that cell. */
  const tables: { rows: Run[][][]; cell: Run[] }[] = [];
  let runs: Run[] = [];
  let after: Block[] = [];
  let style: Omit<Run, "text"> = {};
  let [inRun, skip, inText, list, lvl, heading]: [boolean, number, boolean, string | undefined, number, boolean] = [false, 0, false, undefined, 0, false];
  const add = (text: string): void => {
    if (text !== "") runs.push({ text, ...style });
  };
  for (const t of tokens(textOf(z, "word/document.xml") ?? "")) {
    // The same drawing is kept twice for old programs, and what was deleted with tracked changes is no longer said.
    if (t.open === "mc:Fallback" && !t.empty) skip++;
    if (t.close === "mc:Fallback") skip--;
    if (skip > 0) continue;
    if (t.text !== undefined) {
      if (inText) add(unescape(t.text));
      continue;
    }
    switch (t.open) {
      case "w:p":
        if (!t.empty) [runs, after, list, lvl, heading] = [[], [], undefined, 0, false];
        break;
      case "w:pStyle":
        heading = /^(?:heading|title|tiu)/iu.test(attr(t.attrs, "w:val") ?? "");
        // The paragraph's own list, when it has one, comes after this and replaces it.
        ({ list, level: lvl } = styled(attr(t.attrs, "w:val") ?? "") ?? { list, level: lvl });
        break;
      case "w:numId":
        list = attr(t.attrs, "w:val");
        break;
      case "w:ilvl":
        lvl = Number(attr(t.attrs, "w:val") ?? 0);
        break;
      case "w:r":
        [inRun, style] = [!t.empty, {}];
        break;
      case "w:t":
        inText = !t.empty;
        break;
      case "w:tab":
        if (inRun) add("    ");
        break;
      case "w:br":
      case "w:cr":
        if (attr(t.attrs, "w:type") === "page") after.push({ kind: "page" });
        else add("\n");
        break;
      case "w:noBreakHyphen":
        add("-");
        break;
      case "w:sym":
        // A box or a tick from a symbol font.
        add(/^F0(?:FE|FC|52|50)$/iu.test(attr(t.attrs, "w:char") ?? "") ? "☑" : "☐");
        break;
      case "a:blip":
        after.push(...picture(z, rel.get(attr(t.attrs, "r:embed") ?? "")));
        break;
      case "v:imagedata":
        after.push(...picture(z, rel.get(attr(t.attrs, "r:id") ?? "")));
        break;
      case "w:tbl":
        tables.push({ rows: [], cell: [] });
        break;
      case "w:tr":
        tables.at(-1)?.rows.push([]);
        break;
      case "w:tc": {
        const top = tables.at(-1);
        if (top) top.rows.at(-1)?.push((top.cell = []));
        break;
      }
      default:
        if (!inRun || t.open === undefined || isOff(attr(t.attrs, "w:val"))) break;
        if (t.open === "w:b") style = { ...style, bold: true };
        else if (t.open === "w:u") style = { ...style, underline: true };
        else if (t.open === "w:strike" || t.open === "w:dstrike") style = { ...style, strike: true };
        else if (t.open === "w:highlight") style = { ...style, mark: HIGHLIGHT[attr(t.attrs, "w:val") ?? ""] ?? "#FFF176" };
        else if (t.open === "w:color" && /^[0-9a-f]{6}$/iu.test(attr(t.attrs, "w:val") ?? "")) style = { ...style, color: `#${attr(t.attrs, "w:val")}` };
    }
    if (t.close === "w:t") inText = false;
    if (t.close === "w:r") [inRun, style] = [false, {}];
    if (t.close === "w:p") {
      const label = list !== undefined && list !== "0" ? number(list, lvl) : "";
      const line: Run[] = label === "" ? runs : [{ text: `${label} ` }, ...runs];
      const cell = tables.at(-1)?.cell;
      if (cell) {
        if (hasText(line)) cell.push(...(cell.length > 0 ? [{ text: "\n" }] : []), ...line);
        root.push(...after.filter((b) => b.kind === "picture"));
      } else root.push({ kind: "text", runs: line, ...(label !== "" ? { indent: lvl + 1 } : {}), ...(heading ? { heading } : {}) }, ...after);
      [runs, after] = [[], []];
    }
    if (t.close === "w:tbl") {
      const done = tables.pop();
      const outer = tables.at(-1);
      if (done && outer) outer.cell.push(...done.rows.flatMap((r) => [{ text: "\n" }, ...r.flatMap((c) => [...c, { text: "   " }])]));
      else if (done) root.push({ kind: "table", rows: done.rows });
    }
  }
  return root;
}

// --- PowerPoint ----------------------------------------------------------------------------------------------------------------

const byNumber = (a: string, b: string): number => Number(/(\d+)\.xml$/u.exec(a)?.[1]) - Number(/(\d+)\.xml$/u.exec(b)?.[1]);

function slides(z: Zip): Block[] {
  return Object.keys(z).filter((n) => /^ppt\/slides\/slide\d+\.xml$/u.test(n)).sort(byNumber).flatMap((name, i): Block[] => {
    const rel = relations(textOf(z, name.replace("slides/", "slides/_rels/") + ".rels"), "ppt/slides");
    const out: Block[] = i === 0 ? [] : [{ kind: "page" }];
    let [runs, style, inText]: [Run[], Omit<Run, "text">, boolean] = [[], {}, false];
    for (const t of tokens(textOf(z, name) ?? "")) {
      if (t.text !== undefined && inText) runs.push({ text: unescape(t.text), ...style });
      if (t.open === "a:p") runs = [];
      if (t.open === "a:r") style = {};
      if (t.open === "a:rPr") style = { ...(attr(t.attrs, "b") === "1" ? { bold: true } : {}), ...(!isOff(attr(t.attrs, "u") ?? "none") ? { underline: true } : {}) };
      if (t.open === "a:br") runs.push({ text: "\n" });
      if (t.open === "a:t") inText = !t.empty;
      if (t.close === "a:t") inText = false;
      if (t.open === "a:blip") out.push(...picture(z, rel.get(attr(t.attrs, "r:embed") ?? "")));
      if (t.close === "a:p" && hasText(runs)) out.push({ kind: "text", runs });
    }
    return out;
  });
}

// --- Excel ---------------------------------------------------------------------------------------------------------------------

const column = (ref: string): number => [...(/^[A-Z]+/u.exec(ref)?.[0] ?? "A")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
/** An Excel day number as people write it. */
const day = (serial: number): string => {
  const d = new Date(Math.round((serial - 25_569) * 86_400_000));
  const p = (n: number): string => String(n).padStart(2, "0");
  const time = `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  if (serial < 1) return time;
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}${serial % 1 > 1e-6 ? ` ${time}` : ""}`;
};

function sheets(z: Zip): { name: string; rows: string[][] }[] {
  const shared: string[] = [];
  let [inText, phonetic, one]: [boolean, boolean, string] = [false, false, ""];
  for (const t of tokens(textOf(z, "xl/sharedStrings.xml") ?? "")) {
    if (t.open === "si") one = "";
    if (t.open === "rPh") phonetic = true;
    if (t.close === "rPh") phonetic = false;
    if (t.open === "t") inText = !t.empty;
    if (t.close === "t") inText = false;
    if (t.text !== undefined && inText && !phonetic) one += unescape(t.text);
    if (t.close === "si" || (t.open === "si" && t.empty)) shared.push(one);
  }
  // Which cell styles show a day or a time.
  const formats = new Map<number, string>();
  const dated: boolean[] = [];
  let inCells = false;
  for (const t of tokens(textOf(z, "xl/styles.xml") ?? "")) {
    if (t.open === "numFmt") formats.set(Number(attr(t.attrs, "numFmtId")), attr(t.attrs, "formatCode") ?? "");
    if (t.open === "cellXfs") inCells = true;
    if (t.close === "cellXfs") inCells = false;
    if (t.open === "xf" && inCells) {
      const id = Number(attr(t.attrs, "numFmtId") ?? 0);
      dated.push((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[dyh]/iu.test((formats.get(id) ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./gu, "")));
    }
  }
  const rel = relations(textOf(z, "xl/_rels/workbook.xml.rels"), "xl");
  const out: { name: string; rows: string[][] }[] = [];
  for (const s of tokens(textOf(z, "xl/workbook.xml") ?? "")) {
    if (s.open !== "sheet" || (attr(s.attrs, "state") ?? "visible") !== "visible") continue;
    const rows: string[][] = [];
    let [cell, value, taking]: [{ col: number; type: string; style: number } | undefined, string, boolean] = [undefined, "", false];
    let col = 0;
    for (const t of tokens(textOf(z, rel.get(attr(s.attrs, "r:id") ?? "") ?? "") ?? "")) {
      if (t.open === "row") {
        if (rows.length >= MAX_ROWS) break;
        rows.push([]);
        col = 0;
      }
      if (t.open === "c") {
        col = attr(t.attrs, "r") === undefined ? col : column(attr(t.attrs, "r") as string);
        [cell, value] = [{ col, type: attr(t.attrs, "t") ?? "n", style: Number(attr(t.attrs, "s") ?? 0) }, ""];
        col++;
      }
      if (t.open === "v" || t.open === "t") taking = !t.empty;
      if (t.close === "v" || t.close === "t") taking = false;
      if (t.text !== undefined && taking) value += unescape(t.text);
      if (t.close === "c" && cell && cell.col < 200) {
        const n = Number(value);
        const shown = cell.type === "s" ? (shared[n] ?? "") : cell.type === "b" ? (value === "1" ? "TRUE" : "FALSE") : cell.type !== "n" || value === "" || !Number.isFinite(n) ? value : dated[cell.style] === true ? day(n) : String(Math.round(n * 1e10) / 1e10);
        const row = rows.at(-1);
        if (row) {
          while (row.length < cell.col) row.push("");
          row[cell.col] = shown;
        }
        cell = undefined;
      }
    }
    const kept = rows.filter((r) => r.some((c) => c.trim() !== ""));
    if (kept.length > 0) out.push({ name: attr(s.attrs, "name") ?? "", rows: kept });
  }
  return out;
}

/** The tables of an Excel or OpenDocument spreadsheet; undefined when the file is none. */
export function spreadsheet(bytes: Uint8Array): { name: string; rows: string[][] }[] | undefined {
  const z = unpack(bytes);
  return z !== undefined && typeof z !== "string" && z["xl/workbook.xml"] !== undefined ? sheets(z) : undefined;
}

// --- OpenDocument --------------------------------------------------------------------------------------------------------------

function openDocument(z: Zip): Block[] {
  const out: Block[] = [];
  let runs: Run[] = [];
  let depth = 0;
  let table: { rows: Run[][][] } | undefined;
  for (const t of tokens(textOf(z, "content.xml") ?? "")) {
    if (t.text !== undefined && depth > 0) runs.push({ text: unescape(t.text) });
    if ((t.open === "text:p" || t.open === "text:h") && !t.empty && depth++ === 0) runs = [];
    if (t.open === "text:s") runs.push({ text: " ".repeat(Math.min(200, Number(attr(t.attrs, "text:c") ?? 1))) });
    if (t.open === "text:tab") runs.push({ text: "    " });
    if (t.open === "text:line-break") runs.push({ text: "\n" });
    if (t.open === "draw:image") out.push(...picture(z, attr(t.attrs, "xlink:href")));
    if (t.open === "draw:page" && out.length > 0) out.push({ kind: "page" });
    if (t.open === "table:table") table = { rows: [] };
    if (t.open === "table:table-row" && (table?.rows.length ?? 0) < MAX_ROWS) table?.rows.push([]);
    if (t.open === "table:table-cell") {
      const times = Math.min(t.empty ? 30 : 1, Number(attr(t.attrs, "table:number-columns-repeated") ?? 1));
      for (let i = 0; i < times; i++) table?.rows.at(-1)?.push([]);
    }
    if ((t.close === "text:p" || t.close === "text:h") && --depth === 0) {
      const cell = table?.rows.at(-1)?.at(-1);
      if (cell) cell.push(...(cell.length > 0 ? [{ text: "\n" }] : []), ...runs);
      else out.push({ kind: "text", runs, ...(t.close === "text:h" ? { heading: true } : {}) });
    }
    if (t.close === "table:table" && table) {
      const rows = table.rows.filter((r) => r.some(hasText));
      if (rows.length > 0) out.push({ kind: "table", rows });
      table = undefined;
    }
  }
  return out;
}

// --- text ------------------------------------------------------------------------------------------------------------------------

/** The text of a plain file, or undefined when it is not text. */
function plain(b: Uint8Array): string | undefined {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
  const head = b.subarray(0, 4096);
  if (head.some((c) => c === 0 || (c < 32 && c !== 9 && c !== 10 && c !== 13 && c !== 12 && c !== 27))) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return new TextDecoder("windows-1258").decode(b).normalize("NFC");
  }
}

/** The words of an RTF file: control words dropped, Vietnamese letters (`\uN`, `\'hh`) kept. */
function rtf(s: string): string {
  let out = "";
  let hidden = 0;
  const depth: number[] = [];
  let level = 0;
  let after = 1;
  let drop = 0;
  for (const m of s.matchAll(/\\(?:([a-z]+)(-?\d+)? ?|'([0-9a-f]{2})|([^a-z']))|([{}])|([^\\{}\r\n]+)/giu)) {
    const [, name, num, hex, sign, brace, text] = m;
    if (brace === "{") level++;
    else if (brace === "}") {
      if (depth.at(-1) === level) depth.pop();
      hidden = depth.length;
      level--;
    } else if (sign === "*" || (name !== undefined && /^(?:fonttbl|colortbl|stylesheet|info|pict|object|header|footer|listtable|listoverridetable|themedata|datastore)$/u.test(name))) {
      depth.push(level);
      hidden = depth.length;
    } else if (hidden > 0) continue;
    else if (name === "uc") after = Number(num ?? 1);
    else if (name === "u") [out, drop] = [out + String.fromCharCode((Number(num) + 65_536) % 65_536), after];
    else if (name === "par" || name === "line" || name === "row" || name === "page") out += "\n";
    else if (name === "tab" || name === "cell") out += "    ";
    else if (hex !== undefined) {
      if (drop > 0) drop--;
      else out += new TextDecoder("windows-1258").decode(new Uint8Array([parseInt(hex, 16)]));
    }
    else if (sign !== undefined && "\\{}~-_".includes(sign)) out += sign === "~" ? " " : sign;
    else if (text !== undefined) {
      out += text.slice(drop);
      drop = 0;
    }
  }
  return out.normalize("NFC");
}

const lines = (s: string): Block[] => s.slice(0, MAX_TEXT).split(/\r\n|\r|\n|\f/u).map((text): Block => ({ kind: "text", runs: [{ text: text.replace(/\t/gu, "    ") }] }));

/** A comma, semicolon or tab separated list, when every line has as many cells. */
function separated(s: string): Block[] | undefined {
  const rows = s.split(/\r?\n/u).filter((l) => l.trim() !== "").slice(0, MAX_ROWS);
  for (const sep of ["\t", ";", ","]) {
    const cells = rows.map((r) => [...r.matchAll(new RegExp(`(?:^|${sep === "\t" ? "\\t" : sep})(?:"((?:[^"]|"")*)"|([^${sep === "\t" ? "\\t" : sep}]*))`, "gu"))].map((m) => (m[1]?.replace(/""/gu, '"') ?? m[2] ?? "").trim()));
    const width = cells[0]?.length ?? 0;
    if (rows.length > 1 && width > 1 && cells.every((r) => r.length === width)) return [{ kind: "table", rows: cells.map((r) => r.map((text) => [{ text }])) }];
  }
  return undefined;
}

// --- what a file is ------------------------------------------------------------------------------------------------------------

const starts = (b: Uint8Array, ...sig: number[]): boolean => sig.every((v, i) => b[i] === v);
const latin = (b: Uint8Array, from: number, to: number): string => String.fromCharCode(...b.subarray(from, to));

/** The files of a zip within the limits, or why it is not opened; undefined when it is no zip. */
function unpack(b: Uint8Array): Zip | "too-large" | "password" | undefined {
  if (!starts(b, 0x50, 0x4b, 3, 4)) return undefined;
  if (((b[6] ?? 0) & 1) === 1) return "password";
  let [total, count, over]: [number, number, boolean] = [0, 0, false];
  try {
    const z = unzipSync(b, {
      filter: (f) => {
        total += f.originalSize;
        if (++count > MAX_ENTRIES || total > MAX_UNPACKED) over = true;
        return !over && !f.name.endsWith("/");
      },
    });
    return over ? "too-large" : z;
  } catch {
    return over ? "too-large" : undefined;
  }
}

/** Reads a file that is neither a photo nor a PDF. */
export async function openDocumentFile(bytes: Uint8Array): Promise<Opened> {
  const refused = (why: Refused): Opened => ({ kind: "refused", why });
  const said = (blocks: Block[]): Opened => (blocks.some((b) => b.kind === "picture" || (b.kind === "text" && hasText(b.runs)) || (b.kind === "table" && b.rows.some((r) => r.some(hasText)))) ? { kind: "blocks", blocks } : refused("empty"));
  const z = unpack(bytes);
  if (z === "too-large" || z === "password") return refused(z);
  if (z !== undefined) {
    if (z["word/document.xml"]) return said(word(z));
    if (z["ppt/presentation.xml"]) return said(slides(z));
    if (z["xl/workbook.xml"]) return said(sheets(z).flatMap((s, i, all): Block[] => [...(i > 0 ? [{ kind: "page" } satisfies Block] : []), ...(all.length > 1 ? [{ kind: "text", runs: [{ text: s.name }], heading: true } satisfies Block] : []), { kind: "table", rows: s.rows.map((r) => r.map((text) => [{ text }])) }]));
    if (z["content.xml"]) return said(openDocument(z));
    const files = Object.entries(z).filter(([n]) => !/(?:^|\/)(?:__MACOSX|\.)/u.test(n)).sort(([a], [b]) => a.localeCompare(b, "vi", { numeric: true })).map(([name, data]) => ({ name, bytes: data }));
    // An Apple Pages, Numbers or Keynote file carries a picture of itself.
    const preview = files.find((f) => /^(?:QuickLook\/)?preview\.(?:pdf|jpe?g)$/iu.test(f.name));
    return files.length === 0 ? refused("empty") : { kind: "files", files: preview ? [preview] : files };
  }
  if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) {
    // The old Word format, and an Office file behind a password, share one container.
    const whole = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (whole.includes(Buffer.from("EncryptedPackage", "utf16le"))) return refused("password");
    if (!whole.includes(Buffer.from("WordDocument", "utf16le"))) return refused("old-office");
    try {
      type Extractor = new () => { extract(b: Buffer): Promise<{ getBody(): string }> };
      const lib = (createRequire(import.meta.url)("word-extractor") as unknown) as Extractor;
      return said(lines((await new lib().extract(whole)).getBody()));
    } catch {
      return refused("old-office");
    }
  }
  if (latin(bytes, 0, 5) === "{\\rtf") return said(lines(rtf(latin1(bytes))));
  if (latin(bytes, 0, 4) === "Rar!" || starts(bytes, 0x37, 0x7a, 0xbc, 0xaf) || starts(bytes, 0x1f, 0x8b)) return refused("archive");
  if (latin(bytes, 0, 3) === "ID3" || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0 && (bytes[1] ?? 0) < 0xfe) || latin(bytes, 0, 4) === "OggS" || latin(bytes, 0, 6) === "#!AMR\n" || latin(bytes, 0, 4) === "fLaC" || (latin(bytes, 0, 4) === "RIFF" && latin(bytes, 8, 12) === "WAVE") || latin(bytes, 4, 11) === "ftypM4A") return refused("sound");
  if (latin(bytes, 4, 8) === "ftyp" || starts(bytes, 0x1a, 0x45, 0xdf, 0xa3) || (latin(bytes, 0, 4) === "RIFF" && latin(bytes, 8, 11) === "AVI")) return refused("video");
  const text = plain(bytes);
  if (text === undefined) return refused("unknown");
  if (/^\s*<(?:!doctype html|html)/iu.test(text)) return said(lines(unescape(text.replace(/<(script|style)\b[\s\S]*?<\/\1>/giu, "").replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h\d)[^>]*>/giu, "\n").replace(/<[^>]+>/gu, ""))));
  return said(separated(text) ?? lines(text));
}
const latin1 = (b: Uint8Array): string => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("latin1");

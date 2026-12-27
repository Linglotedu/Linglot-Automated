import { refusedWith } from "./errors.js";

/** One cell to write, by its A1 address in a tab ("B11"). `like`: the cell whose look it takes over (colours, number format, dropdown). */
export type SheetCell = { a1: string; value: string | number; like?: string };

/** The look of one cell given to a whole area ("C3:C15"); `merge` makes the area one cell. */
export type SheetLook = { from: string; to: string; merge?: true };

/** One step in rearranging a tab; rows are 1-based and as they stand once the steps before it are done. */
export type SheetStep =
  | { op: "move"; row: number; /** The row it stands in afterwards. */ to: number }
  | { op: "insert"; /** The first new row. */ row: number; count: number; /** With the look and the tick boxes of the row above, for one more line of a list. */ like?: boolean }
  | { op: "set"; a1: string; value: string | number };

/** Cells of a tab joined into one over several rows: its text stands in the first (`row`, `col`, from 0) and goes for `rows` of them. */
export type JoinedCells = { row: number; col: number; rows: number };

/** The address people open a spreadsheet with; `gid`: at this tab. */
export const linkOf = (sheetId: string, gid?: number): string => `https://docs.google.com/spreadsheets/d/${sheetId}/edit${gid === undefined ? "" : `#gid=${gid}`}`;

/** What the pack needs from a spreadsheet store. `GoogleSheetsClient` is the real one; tests use `FakeSheets`. */
export interface SheetsPort {
  /** The titles of the spreadsheet's tabs, in order. */
  tabs(sheetId: string): Promise<string[]>;
  /** The same titles, each with its cells joined over several rows: `read` gives their text in the first row only. */
  joined(sheetId: string): Promise<Map<string, JoinedCells[]>>;
  /** The number of a tab in the spreadsheet's address (`linkOf`). */
  tabId(sheetId: string, tab: string): Promise<number>;
  /** The cells of a tab (or of an A1 range in it) as text; numbers come unformatted ("9.5", "46151"). */
  read(sheetId: string, tab: string, range?: string): Promise<string[][]>;
  /** Overwrites the given cells, everything together or nothing: text as typed (never parsed), numbers as numbers, with the format "0.0#" unless `like` gives one. `looks` come first. */
  write(sheetId: string, tab: string, cells: SheetCell[], looks?: SheetLook[]): Promise<void>;
  /** The same as a person typing: a number is a number and TRUE a tick, each shown the way the cell shows them; the rest is text. */
  type(sheetId: string, tab: string, cells: SheetCell[]): Promise<void>;
  /** Moves whole rows with all they hold, adds empty rows and sets cells: everything together, or nothing. */
  arrange(sheetId: string, tab: string, steps: SheetStep[]): Promise<void>;
  /** The addresses of the cells that work their value out by a formula. */
  formulas(sheetId: string, tab: string): Promise<Set<string>>;
  /** Adds rows below the last used row of the tab; returns the 1-based row of the first one. */
  append(sheetId: string, tab: string, rows: (string | number)[][]): Promise<{ firstRow: number }>;
  /** Adds an empty tab at the end of the spreadsheet. */
  addTab(sheetId: string, title: string): Promise<void>;
}

/** The number format of every number the bot writes, so Sheets never shows a score as a date (feature design §2.3). */
export const NUMBER_FORMAT = { type: "NUMBER", pattern: "0.0#" } as const;

/** Column number (1-based) → letters: 1 → A, 27 → AA. */
export function columnLetters(col: number): string {
  let s = "";
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Row and column (both 1-based) → "B11". */
export const a1Of = (row: number, col: number): string => `${columnLetters(col)}${row}`;

/** "B11" → { row: 11, col: 2 }. */
export function parseA1(a1: string): { row: number; col: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(a1);
  if (!m) throw new Error(`Not a cell address: ${a1}`);
  let col = 0;
  for (const ch of m[1] as string) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]), col };
}

/** The area "C3:D15" (or one cell) as Google counts it: from 0, the end not included. */
function areaOf(range: string): { startRowIndex: number; endRowIndex: number; startColumnIndex: number; endColumnIndex: number } {
  const [from, to] = range.split(":") as [string, string | undefined];
  const [a, b] = [parseA1(from), parseA1(to ?? from)];
  return { startRowIndex: a.row - 1, endRowIndex: b.row, startColumnIndex: a.col - 1, endColumnIndex: b.col };
}
type Area = ReturnType<typeof areaOf>;
const meet = (a: Area, b: Area): boolean => a.startRowIndex < b.endRowIndex && b.startRowIndex < a.endRowIndex && a.startColumnIndex < b.endColumnIndex && b.startColumnIndex < a.endColumnIndex;

/** The 1-based number of the last row with a non-empty cell (0 for an empty tab). */
export function lastUsedRow(rows: string[][]): number {
  for (let i = rows.length - 1; i >= 0; i--) if ((rows[i] ?? []).some((c) => c !== "")) return i + 1;
  return 0;
}

/**
 * The first row of an append, from the `updatedRange` of the response ("'TAB'!A7:B8" or "TAB!A7"). Throws when the
 * range is missing, unreadable or does not span exactly `count` rows: the caller must not write by a guessed row.
 */
function appendedFirstRow(updatedRange: string | undefined, count: number): number {
  const m = /^\$?[A-Z]+\$?(\d+)(?::\$?[A-Z]+\$?(\d+))?$/.exec(updatedRange?.slice(updatedRange.lastIndexOf("!") + 1) ?? "");
  const first = Number(m?.[1]);
  const last = m?.[2] === undefined ? first : Number(m[2]);
  if (!m || last - first + 1 !== count) {
    throw new Error(`Google Sheets không báo đúng chỗ đã thêm dòng (${updatedRange ?? "không có"}) / Google Sheets did not report where the append put the rows (${updatedRange ?? "none"})`);
  }
  return first;
}

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

/** A tab name quoted for an A1 range: 'KẾ HOẠCH', with a quote doubled. */
const quoted = (tab: string): string => `'${tab.replace(/'/g, "''")}'`;

/** "9.5" and "8,3" are numbers, "TRUE" is a tick; a phone number ("0912…") and everything else is text. */
function typed(v: string | number): string | number | boolean {
  if (typeof v === "number") return v;
  if (/^-?(?:0|[1-9]\d{0,14})(?:[.,]\d{1,6})?$/u.test(v)) return Number(v.replace(",", "."));
  return /^(?:true|false)$/iu.test(v) ? v.toLowerCase() === "true" : v;
}

const cellText = (c: unknown): string => (typeof c === "string" ? c : typeof c === "number" || typeof c === "boolean" ? String(c) : "");

/** How long one request to Google may take. */
const REQUEST_MS = 20_000;

/**
 * Google Sheets REST API v4 through plain `fetch`. Cells are set through `spreadsheets.batchUpdate` with their typed value
 * (so "9.5" as text stays text, never a date), all in one request. `append` writes below the last used row, never between rows.
 */
export class GoogleSheetsClient implements SheetsPort {
  private readonly gids = new Map<string, Map<string, number>>();

  constructor(private readonly o: { token: () => Promise<string>; fetch: typeof fetch }) {}

  private async call<T>(url: string, body?: unknown): Promise<T> {
    const token = await this.o.token();
    const init: RequestInit =
      body === undefined
        ? { headers: { authorization: `Bearer ${token}` } }
        : { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) };
    // A connection that hangs would leave the person without an answer and hold up every later write to the file. A read is tried once more.
    const send = (): Promise<Response> => this.o.fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_MS) });
    const res = await (body === undefined ? send().catch(send) : send());
    if (!res.ok) throw refusedWith(res.status, `Google Sheets từ chối yêu cầu (mã ${res.status}) / Google Sheets refused the request (code ${res.status})`);
    return (await res.json()) as T;
  }

  /** The spreadsheet's tabs, in order; their numbers are kept for `tabId`. `merges` only when `fields` asks for them. */
  private async meta(sheetId: string, fields = "sheets.properties(title,sheetId)"): Promise<{ title: string; merges: Partial<Area>[] }[]> {
    const m = await this.call<{ sheets?: { properties?: { title?: string; sheetId?: number }; merges?: Partial<Area>[] }[] }>(`${SHEETS}/${encodeURIComponent(sheetId)}?fields=${fields}`);
    const tabs = (m.sheets ?? []).flatMap((s) => (typeof s.properties?.title === "string" ? [{ title: s.properties.title, gid: s.properties.sheetId ?? 0, merges: s.merges ?? [] }] : []));
    this.gids.set(sheetId, new Map(tabs.map((t) => [t.title, t.gid])));
    return tabs;
  }

  async tabId(sheetId: string, tab: string): Promise<number> {
    if (!this.gids.has(sheetId)) await this.meta(sheetId);
    const gid = this.gids.get(sheetId)?.get(tab);
    if (gid === undefined) throw new Error(`Bảng tính không có tab "${tab}" / The spreadsheet has no tab "${tab}"`);
    return gid;
  }

  async tabs(sheetId: string): Promise<string[]> {
    return (await this.meta(sheetId)).map((t) => t.title);
  }

  async joined(sheetId: string): Promise<Map<string, JoinedCells[]>> {
    const cells = (x: Partial<Area>): JoinedCells => ({ row: x.startRowIndex ?? 0, col: x.startColumnIndex ?? 0, rows: (x.endRowIndex ?? 0) - (x.startRowIndex ?? 0) });
    return new Map((await this.meta(sheetId, "sheets(properties(title,sheetId),merges)")).map((t) => [t.title, t.merges.map(cells).filter((x) => x.rows > 1)]));
  }

  async read(sheetId: string, tab: string, range?: string): Promise<string[][]> {
    const r = encodeURIComponent(range === undefined ? quoted(tab) : `${quoted(tab)}!${range}`);
    const data = await this.call<{ values?: unknown[][] }>(`${SHEETS}/${encodeURIComponent(sheetId)}/values/${r}?majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE`);
    return (data.values ?? []).map((row) => row.map(cellText));
  }

  async write(sheetId: string, tab: string, cells: SheetCell[], looks: SheetLook[] = []): Promise<void> {
    if (cells.length + looks.length === 0) return;
    const gid = await this.tabId(sheetId, tab);
    const at = (range: string): object => ({ sheetId: gid, ...areaOf(range) });
    const paste = (from: string, to: string): object[] =>
      ["PASTE_FORMAT", "PASTE_DATA_VALIDATION"].map((pasteType) => ({ copyPaste: { source: at(from), destination: at(to), pasteType } }));
    await this.call(`${SHEETS}/${encodeURIComponent(sheetId)}:batchUpdate`, {
      requests: [
        ...(looks.length > 0 ? await this.room(sheetId, gid, looks) : []),
        ...looks.flatMap((l) => [...paste(l.from, l.to), ...(l.merge ? [{ mergeCells: { range: at(l.to), mergeType: "MERGE_ALL" } }] : [])]),
        ...cells.flatMap((c) => [
          ...(c.like === undefined ? [] : paste(c.like, c.a1)),
          {
            updateCells: {
              range: at(c.a1),
              rows: [{
                values: [{
                  userEnteredValue: typeof c.value === "number" ? { numberValue: c.value } : { stringValue: c.value },
                  ...(typeof c.value === "number" && c.like === undefined ? { userEnteredFormat: { numberFormat: NUMBER_FORMAT } } : {}),
                }],
              }],
              fields: typeof c.value === "number" && c.like === undefined ? "userEnteredValue,userEnteredFormat.numberFormat" : "userEnteredValue",
            },
          },
        ]),
      ],
    });
  }

  /**
   * What has to go first so that `looks` fit: columns the tab does not have yet, and empty cells joined there before. Joined cells
   * that begin outside (the header of the week before) stay as they are, even if Google then refuses the write.
   */
  private async room(sheetId: string, gid: number, looks: SheetLook[]): Promise<object[]> {
    const m = await this.call<{ sheets?: { properties?: { sheetId?: number; gridProperties?: { columnCount?: number } }; merges?: (Area & { sheetId?: number })[] }[] }>(
      `${SHEETS}/${encodeURIComponent(sheetId)}?fields=sheets(properties(sheetId,gridProperties.columnCount),merges)`,
    );
    const sheet = m.sheets?.find((s) => (s.properties?.sheetId ?? 0) === gid);
    const areas = looks.map((l) => areaOf(l.to));
    const more = Math.max(...areas.map((a) => a.endColumnIndex)) - (sheet?.properties?.gridProperties?.columnCount ?? 0);
    return [
      ...(sheet && more > 0 ? [{ appendDimension: { sheetId: gid, dimension: "COLUMNS", length: more } }] : []),
      ...(sheet?.merges ?? []).filter((x) => areas.some((a) => meet(a, { ...x, endRowIndex: x.startRowIndex + 1, endColumnIndex: x.startColumnIndex + 1 }))).map((range) => ({ unmergeCells: { range: { ...range, sheetId: gid } } })),
    ];
  }

  async type(sheetId: string, tab: string, cells: SheetCell[]): Promise<void> {
    await this.call(`${SHEETS}/${encodeURIComponent(sheetId)}/values:batchUpdate`, {
      valueInputOption: "RAW",
      data: cells.map((c) => ({ range: `${quoted(tab)}!${c.a1}`, values: [[typed(c.value)]] })),
    });
  }

  async arrange(sheetId: string, tab: string, steps: SheetStep[]): Promise<void> {
    const gid = await this.tabId(sheetId, tab);
    const rows = (from: number, count: number): object => ({ sheetId: gid, dimension: "ROWS", startIndex: from - 1, endIndex: from - 1 + count });
    await this.call(`${SHEETS}/${encodeURIComponent(sheetId)}:batchUpdate`, {
      requests: steps.flatMap((s): object[] => {
        // Google counts the place to move to before the row is taken out.
        if (s.op === "move") return s.row === s.to ? [] : [{ moveDimension: { source: rows(s.row, 1), destinationIndex: s.to > s.row ? s.to : s.to - 1 } }];
        if (s.op === "insert" && s.like === true) {
          const area = (start: number, count: number): object => ({ sheetId: gid, startRowIndex: start - 1, endRowIndex: start - 1 + count });
          return [
            { insertDimension: { range: rows(s.row, s.count), inheritFromBefore: true } },
            ...["PASTE_FORMAT", "PASTE_DATA_VALIDATION"].map((pasteType) => ({ copyPaste: { source: area(s.row - 1, 1), destination: area(s.row, s.count), pasteType } })),
          ];
        }
        // New rows may take over the look and the tick boxes of the row above: these are to be empty.
        if (s.op === "insert") {
          return [
            { insertDimension: { range: rows(s.row, s.count), inheritFromBefore: true } },
            { updateCells: { range: { sheetId: gid, startRowIndex: s.row - 1, endRowIndex: s.row - 1 + s.count }, fields: "userEnteredValue,userEnteredFormat,dataValidation" } },
          ];
        }
        const { row, col } = parseA1(s.a1);
        const value = typeof s.value === "number" ? { numberValue: s.value } : { stringValue: s.value };
        return [{
          updateCells: {
            range: { sheetId: gid, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: col - 1, endColumnIndex: col },
            rows: [{ values: [s.value === "" ? {} : { userEnteredValue: value }] }],
            fields: "userEnteredValue",
          },
        }];
      }),
    });
  }

  async formulas(sheetId: string, tab: string): Promise<Set<string>> {
    const data = await this.call<{ values?: unknown[][] }>(`${SHEETS}/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(quoted(tab))}?majorDimension=ROWS&valueRenderOption=FORMULA`);
    return new Set((data.values ?? []).flatMap((row, r) => row.flatMap((c, i) => (typeof c === "string" && c.startsWith("=") ? [a1Of(r + 1, i + 1)] : []))));
  }

  async addTab(sheetId: string, title: string): Promise<void> {
    await this.call(`${SHEETS}/${encodeURIComponent(sheetId)}:batchUpdate`, { requests: [{ addSheet: { properties: { title } } }] });
    this.gids.delete(sheetId);
  }

  async append(sheetId: string, tab: string, rows: (string | number)[][]): Promise<{ firstRow: number }> {
    // The range starts below every used row, so the rows Sheets inserts can never land between existing rows.
    const start = lastUsedRow(await this.read(sheetId, tab)) + 1;
    const res = await this.call<{ updates?: { updatedRange?: string } }>(
      `${SHEETS}/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`${quoted(tab)}!A${start}`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      { majorDimension: "ROWS", values: rows.map((r) => r.map((v) => (typeof v === "number" ? "" : v))) },
    );
    // Where Sheets actually put the rows: lower than `start` if the tab changed since the read. Never guess.
    const firstRow = appendedFirstRow(res.updates?.updatedRange, rows.length);
    // Numbers go in afterwards with their format: an inserted row takes the format of the row above it.
    const numbers: SheetCell[] = [];
    rows.forEach((r, i) => r.forEach((v, j) => typeof v === "number" && numbers.push({ a1: a1Of(firstRow + i, j + 1), value: v })));
    if (numbers.length > 0) await this.write(sheetId, tab, numbers);
    return { firstRow };
  }
}

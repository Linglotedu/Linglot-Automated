import { refusedWith } from "./errors.js";

/** One cell to write, by its A1 address in a tab ("B11"). */
export type SheetCell = { a1: string; value: string | number };

/** One step in rearranging a tab; rows are 1-based and as they stand once the steps before it are done. */
export type SheetStep =
  | { op: "move"; row: number; /** The row it stands in afterwards. */ to: number }
  | { op: "insert"; /** The first new row. */ row: number; count: number; /** With the look and the tick boxes of the row above, for one more line of a list. */ like?: boolean }
  | { op: "set"; a1: string; value: string | number };

/** What the pack needs from a spreadsheet store. `GoogleSheetsClient` is the real one; tests use `FakeSheets`. */
export interface SheetsPort {
  /** The titles of the spreadsheet's tabs, in order. */
  tabs(sheetId: string): Promise<string[]>;
  /** The cells of a tab (or of an A1 range in it) as text; numbers come unformatted ("9.5", "46151"). */
  read(sheetId: string, tab: string, range?: string): Promise<string[][]>;
  /** Overwrites the given cells: text as typed (never parsed), numbers as numbers with the format "0.0#". */
  write(sheetId: string, tab: string, cells: SheetCell[]): Promise<void>;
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
 * Google Sheets REST API v4 through plain `fetch`. Text goes through `values.batchUpdate` with `valueInputOption: RAW`
 * (so "9.5" stays text, never a date); numbers through `spreadsheets.batchUpdate` with their value and the "0.0#"
 * number format in one request. `append` writes below the last used row, never between rows.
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

  private async meta(sheetId: string): Promise<Map<string, number>> {
    const m = await this.call<{ sheets?: { properties?: { title?: string; sheetId?: number } }[] }>(`${SHEETS}/${encodeURIComponent(sheetId)}?fields=sheets.properties(title,sheetId)`);
    const map = new Map<string, number>();
    for (const s of m.sheets ?? []) if (typeof s.properties?.title === "string") map.set(s.properties.title, s.properties.sheetId ?? 0);
    this.gids.set(sheetId, map);
    return map;
  }

  private async gid(sheetId: string, tab: string): Promise<number> {
    const gid = (this.gids.get(sheetId) ?? (await this.meta(sheetId))).get(tab);
    if (gid === undefined) throw new Error(`Bảng tính không có tab "${tab}" / The spreadsheet has no tab "${tab}"`);
    return gid;
  }

  async tabs(sheetId: string): Promise<string[]> {
    return [...(await this.meta(sheetId)).keys()];
  }

  async read(sheetId: string, tab: string, range?: string): Promise<string[][]> {
    const r = encodeURIComponent(range === undefined ? quoted(tab) : `${quoted(tab)}!${range}`);
    const data = await this.call<{ values?: unknown[][] }>(`${SHEETS}/${encodeURIComponent(sheetId)}/values/${r}?majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE`);
    return (data.values ?? []).map((row) => row.map(cellText));
  }

  async write(sheetId: string, tab: string, cells: SheetCell[]): Promise<void> {
    const text = cells.filter((c): c is { a1: string; value: string } => typeof c.value === "string");
    const numbers = cells.filter((c): c is { a1: string; value: number } => typeof c.value === "number");
    if (text.length > 0) {
      await this.call(`${SHEETS}/${encodeURIComponent(sheetId)}/values:batchUpdate`, {
        valueInputOption: "RAW",
        data: text.map((c) => ({ range: `${quoted(tab)}!${c.a1}`, values: [[c.value]] })),
      });
    }
    if (numbers.length > 0) {
      const gid = await this.gid(sheetId, tab);
      await this.call(`${SHEETS}/${encodeURIComponent(sheetId)}:batchUpdate`, {
        requests: numbers.map((c) => {
          const { row, col } = parseA1(c.a1);
          return {
            updateCells: {
              range: { sheetId: gid, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: col - 1, endColumnIndex: col },
              rows: [{ values: [{ userEnteredValue: { numberValue: c.value }, userEnteredFormat: { numberFormat: NUMBER_FORMAT } }] }],
              fields: "userEnteredValue,userEnteredFormat.numberFormat",
            },
          };
        }),
      });
    }
  }

  async type(sheetId: string, tab: string, cells: SheetCell[]): Promise<void> {
    await this.call(`${SHEETS}/${encodeURIComponent(sheetId)}/values:batchUpdate`, {
      valueInputOption: "RAW",
      data: cells.map((c) => ({ range: `${quoted(tab)}!${c.a1}`, values: [[typed(c.value)]] })),
    });
  }

  async arrange(sheetId: string, tab: string, steps: SheetStep[]): Promise<void> {
    const gid = await this.gid(sheetId, tab);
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

import { a1Of, lastUsedRow, parseA1, type JoinedCells, type SheetCell, type SheetLook, type SheetsPort, type SheetStep } from "../../src/sheets/client.js";
import { refusedWith, SheetError } from "../../src/sheets/errors.js";

/** One cell the fake was asked to change. `format` is set for numbers, as the real client formats them. */
export type FakeWrite = { op: "write" | "append"; sheetId: string; tab: string; a1: string; value: string | number; format?: string };

type Tabs = Record<string /* tab title */, string[][]>;

/**
 * An in-memory spreadsheet store behind the SheetsPort contract. Cells are stored as text (as a read returns them);
 * the `writes` log keeps the raw value and the number format the real client would apply. Set `failing` to make every
 * call throw, as an unreachable Google would.
 */
export class FakeSheets implements SheetsPort {
  /** Spreadsheet id → tab title → rows of cells. */
  readonly sheets: Record<string, Tabs>;
  readonly writes: FakeWrite[] = [];
  /** The looks given to empty areas, and to single cells with their value. */
  readonly looks: (SheetLook & { tab: string })[] = [];
  readonly calls: { op: "tabs" | "read" | "write" | "append"; sheetId: string; tab?: string }[] = [];
  /** The cells joined over several rows, by tab title. */
  readonly joins: Record<string, JoinedCells[]> = {};
  failing: Error | undefined;
  /** Not shared with him as Editor: he reads, and every change is refused. */
  readOnly = false;

  constructor(sheets: Record<string, Tabs> = {}) {
    this.sheets = sheets;
  }

  /** A deep copy of every tab of a spreadsheet, for before/after comparisons. */
  snapshot(sheetId: string): Tabs {
    return structuredClone(this.sheets[sheetId] ?? {});
  }

  private check(change = false): void {
    if (this.failing) throw this.failing;
    if (change && this.readOnly) throw refusedWith(403, "The caller does not have permission");
  }

  private tab(sheetId: string, tab: string): string[][] {
    const rows = this.sheets[sheetId]?.[tab];
    if (rows === undefined) throw new Error(`Unable to parse range: ${tab}`);
    return rows;
  }

  private set(rows: string[][], a1: string, value: string | number): void {
    const { row, col } = parseA1(a1);
    while (rows.length < row) rows.push([]);
    const r = rows[row - 1] as string[];
    while (r.length < col) r.push("");
    r[col - 1] = String(value);
  }

  tabs(sheetId: string): Promise<string[]> {
    this.calls.push({ op: "tabs", sheetId });
    this.check();
    const s = this.sheets[sheetId];
    if (s === undefined) return Promise.reject(new SheetError("not-found", "Requested entity was not found."));
    return Promise.resolve(Object.keys(s));
  }

  async joined(sheetId: string): Promise<Map<string, JoinedCells[]>> {
    return new Map((await this.tabs(sheetId)).map((t) => [t, this.joins[t] ?? []]));
  }

  /** The tabs are numbered 101, 102… in their order. */
  tabId(sheetId: string, tab: string): Promise<number> {
    this.check();
    return Promise.resolve(101 + Object.keys(this.sheets[sheetId] ?? {}).indexOf(tab));
  }

  read(sheetId: string, tab: string, range?: string): Promise<string[][]> {
    this.calls.push({ op: "read", sheetId, tab });
    this.check();
    if (range !== undefined) throw new Error("The fake reads whole tabs only");
    return Promise.resolve(structuredClone(this.tab(sheetId, tab)));
  }

  addTab(sheetId: string, title: string): Promise<void> {
    this.check(true);
    (this.sheets[sheetId] ??= {})[title] = [];
    return Promise.resolve();
  }

  write(sheetId: string, tab: string, cells: SheetCell[], looks: SheetLook[] = []): Promise<void> {
    this.calls.push({ op: "write", sheetId, tab });
    this.check(true);
    const rows = this.tab(sheetId, tab);
    this.looks.push(...[...looks, ...cells.flatMap((c) => (c.like === undefined ? [] : [{ from: c.like, to: c.a1 }]))].map((l) => ({ ...l, tab })));
    for (const c of cells) {
      this.set(rows, c.a1, c.value);
      this.writes.push({ op: "write", sheetId, tab, a1: c.a1, value: c.value, ...(typeof c.value === "number" ? { format: "0.0#" } : {}) });
    }
    return Promise.resolve();
  }

  type(sheetId: string, tab: string, cells: SheetCell[]): Promise<void> {
    return this.write(sheetId, tab, cells);
  }

  arrange(sheetId: string, tab: string, steps: SheetStep[]): Promise<void> {
    this.calls.push({ op: "write", sheetId, tab });
    this.check(true);
    const rows = this.tab(sheetId, tab);
    for (const s of steps) {
      while (s.op !== "set" && rows.length < s.row - 1) rows.push([]);
      if (s.op === "move") rows.splice(s.to - 1, 0, rows.splice(s.row - 1, 1)[0] ?? []);
      else if (s.op === "insert") rows.splice(s.row - 1, 0, ...Array.from({ length: s.count }, (): string[] => []));
      else this.set(rows, s.a1, s.value);
    }
    return Promise.resolve();
  }

  /** A cell is a formula here when its text starts with "=". */
  formulas(sheetId: string, tab: string): Promise<Set<string>> {
    return Promise.resolve(new Set(this.tab(sheetId, tab).flatMap((r, i) => r.flatMap((c, j) => (c.startsWith("=") ? [a1Of(i + 1, j + 1)] : [])))));
  }

  append(sheetId: string, tab: string, rows: (string | number)[][]): Promise<{ firstRow: number }> {
    this.calls.push({ op: "append", sheetId, tab });
    this.check(true);
    const t = this.tab(sheetId, tab);
    const firstRow = lastUsedRow(t) + 1;
    t.length = firstRow - 1;
    rows.forEach((r, i) =>
      r.forEach((value, j) => {
        const a1 = a1Of(firstRow + i, j + 1);
        this.set(t, a1, value);
        this.writes.push({ op: "append", sheetId, tab, a1, value, ...(typeof value === "number" ? { format: "0.0#" } : {}) });
      }),
    );
    // An empty row appended still takes its place.
    while (t.length < firstRow - 1 + rows.length) t.push([]);
    return Promise.resolve({ firstRow });
  }
}

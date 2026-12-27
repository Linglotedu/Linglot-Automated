import { randomUUID } from "node:crypto";
import { foldVi, vnDate, vnParts, type AlertEvent, type Clock, type Db, type Mode } from "@linglot/core";
import type { ClassStore } from "../domain/classes.js";
import { a1Of, lastUsedRow, linkOf, parseA1, type JoinedCells, type SheetCell, type SheetLook, type SheetsPort, type SheetStep } from "./client.js";

/** A block the bot owns in a class sheet, recognised by its header cell (its first column, A unless `col` says otherwise). */
export type SheetBlock = {
  /** The tab, by the folded start of its title: "ke hoach" finds "KẾ HOẠCH". */
  tab: string;
  /** The header cell, e.g. "KẾ HOẠCH TUẦN 12 LỚP B2.2 (21/12–27/12)". */
  header: string;
  /** The rows under the header, from the block's first column. */
  rows: (string | number)[][];
  /** 0-based first column of the block (default 0: column A). */
  col?: number;
};

/** What Vinh may write in a class's file (settings `classes-timetable.ownTab`, `classes-timetable.writePeopleTabs`). */
export type SheetPolicy = {
  /** The title of Vinh's own tab. */
  ownTab: string;
  /** True (from the start): he also writes in the people's tabs (statistics, KẾ HOẠCH…). Off: in his own tab only. */
  writePeopleTabs: boolean;
};

/** The tab the staff made for him in every class's file. */
export const DEFAULT_SHEET_POLICY: SheetPolicy = { ownTab: "THỬ NGHIỆM TRỢ GIẢNG", writePeopleTabs: true };

/** A cell the bot wanted to change but kept, because a person wrote it (or the bot never did). */
export type PersonChange = { cell: string; bot: string; person: string };

export type WriteOutcome = {
  state: "done" | "draft" | "queued" | "skipped";
  reasonVi?: string;
  reasonEn?: string;
  personChanged?: PersonChange[];
  /** `fillColumn`: the row labels that were not found in the tab (nothing was written for them). */
  missingRows?: string[];
};

export type SheetWriteRow = {
  id: string;
  classId: string;
  sheetId: string;
  tab: string;
  header: string;
  feature: string;
  kind: "block" | "column" | "cells";
  state: "draft" | "queued" | "done" | "skipped";
  attempts: number;
  lastError?: string;
  /** When the write now waiting was first asked for (the 24-hour alert counts from here). */
  createdAt: Date;
  updatedAt: Date;
};

/** In a `fillColumn` label, separates the name from the 1-based sheet row it belongs on ("Nguyễn An\u001f7"). */
const ROW_MARK = "\u001f";

type Payload = { kind: "block"; block: SheetBlock } | { kind: "column"; tab: string; columnHeader: string; values: Record<string, string> } | {
      kind: "cells"; tab: string; cells: SheetCell[];
      /** Looks given to empty areas together with the cells. */
      looks?: SheetLook[];
      /** The cells of a lesson somebody just told him to change, with what each said then: written over while it still says so. */
      told?: Record<string, string>;
      /** What the cells of an edit somebody asked for said before it (`edit`), to put them back. */
      was?: SheetCell[];
    };

/** What an edit somebody asked for did. `formulas`: the cells left alone because they work their value out themselves. */
export type EditOutcome = { state: "done"; tab: string; changed: { cell: string; was: string; now: string }[]; formulas: string[] } | { state: "no-tab" } | { state: "not-allowed" };

/** A tab as it stands in the file, with its real title. */
export type ReadTab = { title: string; rows: string[][]; joined: JoinedCells[] };
/** Names the edits people asked for among the kept writes. */
const EDIT = "edit";

type Row = {
  id: string;
  class_id: string;
  sheet_id: string;
  tab: string;
  header: string;
  feature: string;
  kind: string;
  payload_json: string;
  state: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

const DAY_MS = 86_400_000;

function toRow(r: Row): SheetWriteRow {
  const w: SheetWriteRow = {
    id: r.id,
    classId: r.class_id,
    sheetId: r.sheet_id,
    tab: r.tab,
    header: r.header,
    feature: r.feature,
    kind: r.kind as SheetWriteRow["kind"],
    state: r.state as SheetWriteRow["state"],
    attempts: r.attempts,
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
  };
  if (r.last_error !== null) w.lastError = r.last_error;
  return w;
}

const skipped = (reasonVi: string, reasonEn: string): WriteOutcome => ({ state: "skipped", reasonVi, reasonEn });

/** What the cells of an area say: "C3:D15", or one cell. */
function cellsIn(rows: string[][], range: string): { a1: string; text: string }[] {
  const [from, to] = range.split(":").map(parseA1) as [ReturnType<typeof parseA1>, ReturnType<typeof parseA1> | undefined];
  const end = to ?? from;
  return rows.slice(from.row - 1, end.row).flatMap((r, i) => r.slice(from.col - 1, end.col).map((text, j) => ({ a1: a1Of(from.row + i, from.col + j), text })));
}

/** The rows of the block whose header is at index `i`: the header row and every row down to the first empty one. */
function blockAt(rows: string[][], i: number): string[][] {
  const out: string[][] = [];
  for (let r = i; r < rows.length; r++) {
    const row = rows[r] ?? [];
    if (r > i && !row.some((c) => c !== "")) break;
    out.push([...row]);
  }
  return out;
}

const starts = (title: string, prefix: string): boolean => foldVi(title).startsWith(foldVi(prefix));

/** The tab whose folded title is `prefix`, else the first that starts with it; Vinh's `own` tab only when no other does, so it is never taken for a teachers' tab. */
function findTab(titles: string[], prefix: string, own: string): string | undefined {
  const hits = titles.filter((t) => starts(t, prefix));
  return hits.find((t) => foldVi(t) === foldVi(prefix)) ?? hits.find((t) => !starts(t, own)) ?? hits[0];
}

/**
 * The class sheets, written with the discipline of feature design §3.7: the bot writes only blocks it recognises by
 * their header, and inside them only cells it wrote itself whose value is still its own (a person's edit is kept and
 * reported; the one exception is a lesson's cell somebody just told him to change, `writeCells` with `told`); a new block goes below the last used row; nothing is deleted, reordered or inserted between rows.
 * `fillColumn` writes into an existing column only. Which tabs it may write at all is the class's `policy`. In shadow the write is stored as a draft and the sheet is not
 * touched; a failed write is queued and `retry()` tries it again, with one alert per class after a day (base §6.8).
 */
export class ClassSheets {
  private readonly alerted = new Set<string>();
  private retrying = false;
  /** Per spreadsheet, the tail of the writes running on it: read, decide and write never interleave on one sheet. */
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly o: {
      port: SheetsPort;
      db: Db;
      clock: Pick<Clock, "now">;
      classes: Pick<ClassStore, "get">;
      alert: (e: AlertEvent) => void;
      /** The feature's mode now; a queued write is retried only while its feature is still confirm or auto. */
      modeOf: (feature: string, classId?: string) => Mode;
      /** What Vinh may write in this class's file. Default: his own tab only. */
      policy?: (classId: string) => SheetPolicy;
    },
  ) {}

  private policyOf(classId: string): SheetPolicy {
    return this.o.policy?.(classId) ?? DEFAULT_SHEET_POLICY;
  }

  /** True when Vinh may write in this tab of the class's file: his own always, the people's only while the class allows it. */
  mayWrite(classId: string, tab: string): boolean {
    const p = this.policyOf(classId);
    return p.writePeopleTabs || starts(tab, p.ownTab);
  }

  /** Whether a feature writes into this class's file now: its mode there. */
  mode(feature: string, classId: string): Mode {
    return this.o.modeOf(feature, classId);
  }

  /** The title of Vinh's own tab of the class's file, created when it is not there; undefined without a spreadsheet. A failure to reach Google is thrown. */
  async ensureOwnTab(classId: string): Promise<string | undefined> {
    const sheetId = this.o.classes.get(classId)?.sheetId;
    if (sheetId === undefined || sheetId === "") return undefined;
    const want = this.policyOf(classId).ownTab;
    const found = findTab(await this.o.port.tabs(sheetId), want, want);
    if (found !== undefined) return found;
    await this.o.port.addTab(sheetId, want);
    return want;
  }

  /** The block whose header starts with `headerPrefix` (folded), with its 1-based row; undefined when there is none. */
  async findBlock(classId: string, tab: string, headerPrefix: string): Promise<{ row: number; rows: string[][] } | undefined> {
    const sheetId = this.o.classes.get(classId)?.sheetId;
    if (sheetId === undefined) return undefined;
    const title = await this.tabTitle(classId, sheetId, tab);
    if (title === undefined) return undefined;
    const rows = await this.o.port.read(sheetId, title);
    const prefix = foldVi(headerPrefix);
    const i = rows.findIndex((r) => foldVi(r[0] ?? "").startsWith(prefix));
    return i < 0 ? undefined : { row: i + 1, rows: blockAt(rows, i) };
  }

  /**
   * Every row of the class's tab found by its folded title prefix (read only), with the tab's real title; undefined when the
   * class has no spreadsheet or the sheet has no such tab. A failure to reach Google (no key, no access) is thrown.
   */
  async readTab(classId: string, tab: string): Promise<{ title: string; rows: string[][] } | undefined> {
    const sheetId = this.o.classes.get(classId)?.sheetId;
    if (sheetId === undefined || sheetId === "") return undefined;
    const title = await this.tabTitle(classId, sheetId, tab);
    if (title === undefined) return undefined;
    return { title, rows: await this.o.port.read(sheetId, title) };
  }

  /** The names of the tabs people may be told about; undefined without a spreadsheet. A failure to reach Google is thrown. */
  async tabTitles(classId: string): Promise<string[] | undefined> {
    const sheetId = this.o.classes.get(classId)?.sheetId;
    if (sheetId === undefined || sheetId === "") return undefined;
    return this.o.port.tabs(sheetId);
  }

  /** The address that opens the class's file at this tab; the file's own when Google does not say where the tab is. */
  async linkTo(classId: string, tab: string): Promise<string | undefined> {
    const sheetId = this.o.classes.get(classId)?.sheetId;
    if (sheetId === undefined || sheetId === "") return undefined;
    const title = await this.tabTitle(classId, sheetId, tab).catch(() => undefined);
    return linkOf(sheetId, title === undefined ? undefined : await this.o.port.tabId(sheetId, title).catch(() => undefined));
  }

  /** The title of Vinh's own tab in the class's file (setting `classes-timetable.ownTab`). */
  ownTab(classId: string): string {
    return this.policyOf(classId).ownTab;
  }

  /**
   * Several tabs of the class's file in one go, each found by its folded title prefix (an exact title first); undefined when the
   * class has no spreadsheet. A tab that is not there is left out. A failure to reach Google is thrown.
   */
  async readTabs(classId: string, tabs: string[]): Promise<Map<string, ReadTab> | undefined> {
    const sheetId = this.o.classes.get(classId)?.sheetId;
    if (sheetId === undefined || sheetId === "") return undefined;
    const joined = await this.o.port.joined(sheetId);
    const out = new Map<string, ReadTab>();
    for (const tab of tabs) {
      const title = findTab([...joined.keys()], tab, this.ownTab(classId));
      if (title !== undefined) out.set(tab, { title, rows: await this.o.port.read(sheetId, title), joined: joined.get(title) ?? [] });
    }
    return out;
  }

  /**
   * Writes single cells of a tab, each by its A1 address. Only an empty cell, or one that still holds what the bot wrote, is
   * changed; a person's cell is kept and reported in `personChanged`. `label` names the write in the retry queue: a later write
   * with the same label replaces one still waiting (default: the first address). `told`: the cells of a lesson the management or the
   * class's teacher just told him to change, with their present text: these are written over, whoever typed them, unless they say
   * something else by then. `looks`: empty areas that take over the look of a cell; looks are only given in his own tab. It needs no
   * approval; the feature's mode holds as for any write.
   */
  writeCells(classId: string, tab: string, cells: SheetCell[], o: { feature: string; mode: Mode; label?: string; told?: Record<string, string>; looks?: SheetLook[] }): Promise<WriteOutcome> {
    return this.submit(classId, tab, o.label ?? cells[0]?.a1 ?? "", { kind: "cells", tab, cells, ...(o.told ? { told: o.told } : {}), ...(o.looks?.length ? { looks: o.looks } : {}) }, o);
  }

  /**
   * Changes the cells a colleague told him to change, whoever typed them, now: also for a class he has not started with, for the
   * order is theirs. A formula is never typed over. What the cells said before is kept (`undoEdit`). A failure to reach Google is thrown.
   */
  edit(classId: string, tab: string, cells: SheetCell[], feature: string): Promise<EditOutcome> {
    const sheetId = this.o.classes.get(classId)?.sheetId;
    if (sheetId === undefined || sheetId === "") return Promise.resolve({ state: "no-tab" });
    return this.alone(sheetId, async (): Promise<EditOutcome> => {
      const title = await this.tabTitle(classId, sheetId, tab);
      if (title === undefined) return { state: "no-tab" };
      if (!this.mayWrite(classId, title)) return { state: "not-allowed" };
      const [rows, fixed] = [await this.o.port.read(sheetId, title), await this.o.port.formulas(sheetId, title)];
      const now = cells.map((c) => {
        const { row, col } = parseA1(c.a1);
        return { ...c, was: rows[row - 1]?.[col - 1] ?? "" };
      });
      const todo = now.filter((c) => !fixed.has(c.a1) && c.was !== String(c.value));
      if (todo.length > 0) {
        const put = todo.map(({ a1, value }) => ({ a1, value }));
        await this.o.port.type(sheetId, title, put);
        this.store(classId, sheetId, title, EDIT, { kind: "cells", tab: title, cells: put, was: todo.map((c) => ({ a1: c.a1, value: c.was })) }, feature, "done", { attempted: true });
      }
      return { state: "done", tab: title, changed: todo.map((c) => ({ cell: c.a1, was: c.was, now: String(c.value) })), formulas: now.filter((c) => fixed.has(c.a1)).map((c) => c.a1) };
    });
  }

  /**
   * Rearranges a tab as a colleague told him to: `plan` gets the tab as it is now and gives the steps. Rows stand elsewhere afterwards,
   * so an earlier edit can no longer be put back by its address. A failure to reach Google is thrown.
   */
  arrange(classId: string, tab: string, plan: (rows: string[][], formulas: Set<string>) => SheetStep[], feature: string): Promise<"done" | "no-tab" | "not-allowed"> {
    const sheetId = this.o.classes.get(classId)?.sheetId;
    if (sheetId === undefined || sheetId === "") return Promise.resolve("no-tab");
    return this.alone(sheetId, async () => {
      const title = await this.tabTitle(classId, sheetId, tab);
      if (title === undefined) return "no-tab";
      if (!this.mayWrite(classId, title)) return "not-allowed";
      const steps = plan(await this.o.port.read(sheetId, title), await this.o.port.formulas(sheetId, title));
      if (steps.length > 0) {
        await this.o.port.arrange(sheetId, title, steps);
        this.store(classId, sheetId, title, EDIT, { kind: "cells", tab: title, cells: [] }, feature, "done", { attempted: true });
      }
      return "done";
    });
  }

  /** The latest edit of this class's file, put back; undefined when there was none. Undoing twice does it again. */
  undoEdit(classId: string, feature: string): Promise<EditOutcome> | undefined {
    const row = this.o.db.prepare("SELECT tab, payload_json FROM p_linglot_sheet_writes WHERE class_id = ? AND sheet_id = ? AND header = ? AND kind = 'cells' ORDER BY updated_at DESC, rowid DESC LIMIT 1").get(classId, this.o.classes.get(classId)?.sheetId ?? "", EDIT) as { tab: string; payload_json: string } | undefined;
    const was = row === undefined ? undefined : (JSON.parse(row.payload_json) as { was?: SheetCell[] }).was;
    return row === undefined || was === undefined ? undefined : this.edit(classId, row.tab, was, feature);
  }

  /** True when the cell holds what Vinh wrote there himself; false for a person's cell, or one a person changed since. `title`: the tab's real title. */
  isOwn(classId: string, title: string, a1: string, text: string): boolean {
    const sheetId = this.o.classes.get(classId)?.sheetId;
    return sheetId !== undefined && text !== "" && this.botValue(sheetId, title, a1) === text;
  }

  writeBlock(classId: string, block: SheetBlock, o: { feature: string; mode: Mode }): Promise<WriteOutcome> {
    return this.submit(classId, block.tab, block.header, { kind: "block", block }, o);
  }

  /** Writes `values` (row label → value) into the column headed `columnHeader`; a missing column is skipped, never created. */
  fillColumn(classId: string, tab: string, columnHeader: string, values: Record<string, string>, o: { feature: string; mode: Mode }): Promise<WriteOutcome> {
    return this.submit(classId, tab, columnHeader, { kind: "column", tab, columnHeader, values }, o);
  }

  /** When one of these writes of his (by `label`) last went into his own tab of the class's file. */
  writtenAt(classId: string, labels: readonly string[]): Date | undefined {
    const r = this.o.db
      .prepare(`SELECT MAX(updated_at) AS at FROM p_linglot_sheet_writes WHERE class_id = ? AND sheet_id = ? AND state = 'done' AND header IN (${labels.map(() => "?").join(", ")})`)
      .get(classId, this.o.classes.get(classId)?.sheetId ?? "", ...labels) as { at: string | null };
    return r.at === null ? undefined : new Date(r.at);
  }

  /** Writes waiting for another try, oldest first. */
  pending(): SheetWriteRow[] {
    return (this.o.db.prepare("SELECT * FROM p_linglot_sheet_writes WHERE state = 'queued' ORDER BY created_at, id").all() as Row[]).map(toRow);
  }

  /** The drafts stored on the Vietnam day of `d` (shadow mode), for the digest. */
  draftsForDay(d: Date): { classId: string; tab: string; header: string }[] {
    const p = vnParts(d);
    const from = vnDate(p.y, p.m, p.d);
    const to = new Date(from.getTime() + DAY_MS);
    const rows = this.o.db
      .prepare("SELECT class_id, tab, header FROM p_linglot_sheet_writes WHERE state = 'draft' AND updated_at >= ? AND updated_at < ? ORDER BY updated_at, id")
      .all(from.toISOString(), to.toISOString()) as { class_id: string; tab: string; header: string }[];
    return rows.map((r) => ({ classId: r.class_id, tab: r.tab, header: r.header }));
  }

  /** Tries every queued write again (each key once), then raises one alert per class whose writes wait for more than a day. */
  async retry(): Promise<void> {
    if (this.retrying) return;
    this.retrying = true;
    try {
      for (const w of this.pending()) {
        const row = this.o.db.prepare("SELECT payload_json FROM p_linglot_sheet_writes WHERE id = ?").get(w.id) as { payload_json: string };
        const payload = JSON.parse(row.payload_json) as Payload;
        // The mode switch is how an operator stops the bot touching sheets: it holds for writes already queued too.
        const mode = this.o.modeOf(w.feature, w.classId);
        if (this.o.classes.get(w.classId)?.sheetId !== w.sheetId) {
          this.store(w.classId, w.sheetId, w.tab, w.header, payload, w.feature, "skipped", { attempted: false, error: "The class has another file now, so the write waiting for the old one was dropped." });
        } else if (mode === "off") {
          this.store(w.classId, w.sheetId, w.tab, w.header, payload, w.feature, "skipped", { attempted: false, error: `The feature ${w.feature} was switched off, so the queued write was dropped.` });
        } else if (mode === "shadow") {
          this.store(w.classId, w.sheetId, w.tab, w.header, payload, w.feature, "draft", { attempted: false });
        } else {
          await this.attempt(w.classId, w.sheetId, payload, w.feature, w.tab, w.header);
        }
      }
      this.alertIfBehind();
    } finally {
      this.retrying = false;
    }
  }

  private async submit(classId: string, tab: string, header: string, payload: Payload, o: { feature: string; mode: Mode }): Promise<WriteOutcome> {
    if (o.mode === "off") return skipped(`Tính năng ${o.feature} đang tắt, nên bot không ghi vào bảng tính.`, `The feature ${o.feature} is off, so the bot does not write to the sheet.`);
    const sheetId = this.o.classes.get(classId)?.sheetId;
    if (sheetId === undefined || sheetId === "") return skipped(`Lớp ${classId} chưa có liên kết bảng tính, nên bot chưa ghi được.`, `Class ${classId} has no spreadsheet link yet, so the bot cannot write to it.`);
    // A class he has not started with is only drafted, like its messages.
    const held = this.o.modeOf(o.feature, classId) === "shadow";
    if (o.mode === "shadow" || held) {
      this.store(classId, sheetId, tab, header, payload, o.feature, "draft", { attempted: false });
      return { state: "draft" };
    }
    if (!this.mayWrite(classId, tab)) return this.notOurs(classId, tab);
    return this.attempt(classId, sheetId, payload, o.feature, tab, header);
  }

  /** Runs `attempt` after every earlier write on the same spreadsheet has finished, so two writes never both append one block. */
  private attempt(classId: string, sheetId: string, payload: Payload, feature: string, tab: string, header: string): Promise<WriteOutcome> {
    return this.alone(sheetId, () => this.attemptNow(classId, sheetId, payload, feature, tab, header));
  }

  private alone<T>(sheetId: string, work: () => Promise<T>): Promise<T> {
    const run = (this.locks.get(sheetId) ?? Promise.resolve()).then(work);
    const tail = run.catch(() => undefined);
    this.locks.set(sheetId, tail);
    void tail.then(() => {
      if (this.locks.get(sheetId) === tail) this.locks.delete(sheetId);
    });
    return run;
  }

  private async attemptNow(classId: string, sheetId: string, payload: Payload, feature: string, tab: string, header: string): Promise<WriteOutcome> {
    let out: WriteOutcome;
    try {
      // Asked again here: a write that waited in the queue meets the setting of now, not of then.
      if (!this.mayWrite(classId, tab)) {
        out = this.notOurs(classId, tab);
        this.store(classId, sheetId, tab, header, payload, feature, "skipped", { attempted: false, error: out.reasonEn ?? "" });
        return out;
      }
      if (foldVi(tab) === foldVi(this.policyOf(classId).ownTab)) await this.ensureOwnTab(classId);
      out =
        payload.kind === "block"
          ? await this.applyBlock(classId, sheetId, payload.block)
          : payload.kind === "cells"
            ? await this.applyCells(classId, sheetId, payload)
            : await this.applyColumn(classId, sheetId, payload);
    } catch (err) {
      this.store(classId, sheetId, tab, header, payload, feature, "queued", { attempted: true, error: err instanceof Error ? err.message : String(err) });
      return { state: "queued" };
    }
    this.store(classId, sheetId, tab, header, payload, feature, out.state === "skipped" ? "skipped" : "done", { attempted: true, ...(out.reasonEn !== undefined ? { error: out.reasonEn } : {}) });
    return out;
  }

  /** One row per (class, tab, header, kind). A write that starts waiting again starts its 24-hour clock again. */
  private store(classId: string, sheetId: string, tab: string, header: string, payload: Payload, feature: string, state: SheetWriteRow["state"], o: { attempted: boolean; error?: string }): void {
    const now = this.o.clock.now().toISOString();
    const db = this.o.db;
    db.transaction(() => {
      const prev = db.prepare("SELECT id, state FROM p_linglot_sheet_writes WHERE class_id = ? AND tab = ? AND header = ? AND kind = ? ORDER BY created_at DESC LIMIT 1").get(classId, tab, header, payload.kind) as
        | { id: string; state: string }
        | undefined;
      const tries = o.attempted ? 1 : 0;
      if (prev === undefined) {
        db.prepare(
          "INSERT INTO p_linglot_sheet_writes (id, class_id, sheet_id, tab, header, feature, kind, payload_json, state, attempts, last_error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ).run(randomUUID(), classId, sheetId, tab, header, feature, payload.kind, JSON.stringify(payload), state, tries, o.error ?? null, now, now);
        return;
      }
      const restart = state === "queued" && prev.state !== "queued";
      db.prepare(
        `UPDATE p_linglot_sheet_writes SET sheet_id = ?, feature = ?, payload_json = ?, state = ?, last_error = ?, updated_at = ?,
           attempts = ${restart ? "?" : "attempts + ?"}${restart ? ", created_at = ?" : ""} WHERE id = ?`,
      ).run(sheetId, feature, JSON.stringify(payload), state, o.error ?? null, now, tries, ...(restart ? [now] : []), prev.id);
    })();
  }

  private async tabTitle(classId: string, sheetId: string, prefix: string): Promise<string | undefined> {
    return findTab(await this.o.port.tabs(sheetId), prefix, this.ownTab(classId));
  }

  private notOurs(classId: string, tab: string): WriteOutcome {
    return skipped(
      `Lớp ${classId} chưa cho bot ghi vào tab "${tab}"; bot chỉ ghi vào tab “${this.policyOf(classId).ownTab}” của mình. Muốn cho ghi: Bảng điều khiển, mục Cài đặt, “Cho Vinh ghi vào các tab của giáo viên trong file lớp”.`,
      `Class ${classId} does not let the bot write in the tab "${tab}"; it writes only in its own tab “${this.policyOf(classId).ownTab}”. To allow it: dashboard, Settings, “Let Vinh write in the teachers' tabs of the class's file”.`,
    );
  }

  private noTab(classId: string, tab: string): WriteOutcome {
    return skipped(`Bảng tính lớp ${classId} không có tab "${tab}", nên bot không ghi.`, `The sheet of class ${classId} has no tab "${tab}", so the bot wrote nothing.`);
  }

  private botValue(sheetId: string, tab: string, a1: string): string | undefined {
    return (this.o.db.prepare("SELECT value FROM p_linglot_sheet_cells WHERE sheet_id = ? AND tab = ? AND a1 = ?").get(sheetId, tab, a1) as { value: string } | undefined)?.value;
  }

  private remember(classId: string, sheetId: string, tab: string, cells: SheetCell[]): void {
    const now = this.o.clock.now().toISOString();
    const st = this.o.db.prepare(
      "INSERT INTO p_linglot_sheet_cells (sheet_id, tab, a1, class_id, value, written_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (sheet_id, tab, a1) DO UPDATE SET class_id = excluded.class_id, value = excluded.value, written_at = excluded.written_at",
    );
    this.o.db.transaction(() => {
      for (const c of cells) st.run(sheetId, tab, c.a1, classId, String(c.value), now);
    })();
  }

  private async applyBlock(classId: string, sheetId: string, block: SheetBlock): Promise<WriteOutcome> {
    const title = await this.tabTitle(classId, sheetId, block.tab);
    if (title === undefined) return this.noTab(classId, block.tab);
    const rows = await this.o.port.read(sheetId, title);
    const col = block.col ?? 0;
    const grid: (string | number)[][] = [[block.header], ...block.rows];
    const header = foldVi(block.header);
    const at = rows.findIndex((r) => foldVi(r[col] ?? "") === header);
    if (at < 0) {
      // A new block: below the last used row, one empty row after the content above it.
      const spacer = lastUsedRow(rows) > 0;
      const lead = Array.from({ length: col }, () => "");
      const placed = grid.map((r) => [...lead, ...r]);
      const { firstRow } = await this.o.port.append(sheetId, title, spacer ? [[""], ...placed] : placed);
      const top = firstRow + (spacer ? 1 : 0);
      this.remember(classId, sheetId, title, grid.flatMap((r, i) => r.map((value, j) => ({ a1: a1Of(top + i, col + j + 1), value }))));
      return { state: "done" };
    }
    const toWrite: SheetCell[] = [];
    const personChanged: PersonChange[] = [];
    grid.forEach((r, i) =>
      r.forEach((value, j) => {
        const a1 = a1Of(at + 1 + i, col + j + 1);
        const current = rows[at + i]?.[col + j] ?? "";
        const want = String(value);
        if (current === want) return;
        if (this.botValue(sheetId, title, a1) === current) toWrite.push({ a1, value });
        else personChanged.push({ cell: a1, bot: want, person: current });
      }),
    );
    if (toWrite.length > 0) {
      await this.o.port.write(sheetId, title, toWrite);
      this.remember(classId, sheetId, title, toWrite);
    }
    return personChanged.length > 0 ? { state: "done", personChanged } : { state: "done" };
  }

  private async applyCells(classId: string, sheetId: string, p: Extract<Payload, { kind: "cells" }>): Promise<WriteOutcome> {
    const title = await this.tabTitle(classId, sheetId, p.tab);
    if (title === undefined) return this.noTab(classId, p.tab);
    const rows = await this.o.port.read(sheetId, title);
    const toWrite: SheetCell[] = [];
    const personChanged: PersonChange[] = [];
    for (const c of p.cells) {
      const { row, col } = parseA1(c.a1);
      const current = rows[row - 1]?.[col - 1] ?? "";
      if (current === String(c.value)) continue;
      if (current === "" || this.botValue(sheetId, title, c.a1) === current || p.told?.[c.a1] === current) toWrite.push(c);
      else personChanged.push({ cell: c.a1, bot: String(c.value), person: current });
    }
    if (toWrite.length > 0) {
      // Colours, dropdowns and joined cells are given in his own tab only, and never where somebody has written.
      const own = starts(title, this.ownTab(classId));
      const looks = own ? (p.looks ?? []).filter((l) => cellsIn(rows, l.to).every((c) => c.text === "" || this.botValue(sheetId, title, c.a1) === c.text)) : [];
      await this.o.port.write(sheetId, title, own ? toWrite : toWrite.map(({ a1, value }) => ({ a1, value })), looks);
      this.remember(classId, sheetId, title, toWrite);
    }
    return personChanged.length > 0 ? { state: "done", personChanged } : { state: "done" };
  }

  private async applyColumn(classId: string, sheetId: string, p: Extract<Payload, { kind: "column" }>): Promise<WriteOutcome> {
    const title = await this.tabTitle(classId, sheetId, p.tab);
    if (title === undefined) return this.noTab(classId, p.tab);
    const rows = await this.o.port.read(sheetId, title);
    const want = foldVi(p.columnHeader);
    let headRow = -1;
    let col = -1;
    for (let r = 0; r < rows.length && headRow < 0; r++) {
      const c = (rows[r] ?? []).findIndex((cell) => foldVi(cell) === want);
      if (c >= 0) [headRow, col] = [r, c];
    }
    if (headRow < 0) {
      return skipped(
        `Tab "${title}" của lớp ${classId} chưa có cột "${p.columnHeader}"; bot không tự tạo cột, cần thêm cột rồi bot sẽ ghi.`,
        `Tab "${title}" of class ${classId} has no column "${p.columnHeader}"; the bot never creates a column, so add it and the bot will write.`,
      );
    }
    const toWrite: SheetCell[] = [];
    const personChanged: PersonChange[] = [];
    const missingRows: string[] = [];
    for (const [raw, value] of Object.entries(p.values)) {
      const [label, at] = raw.split(ROW_MARK) as [string, string | undefined];
      const key = foldVi(label);
      const named = (row: string[] | undefined): boolean => (row ?? []).slice(0, col).some((cell) => foldVi(cell) === key);
      // The student's own row when it still holds their name; otherwise the first row with the name.
      const want = at === undefined ? -1 : Number(at) - 1;
      const r = want > headRow && named(rows[want]) ? want : rows.findIndex((row, i) => i > headRow && named(row));
      if (r < 0) {
        missingRows.push(label);
        continue;
      }
      const a1 = a1Of(r + 1, col + 1);
      const current = rows[r]?.[col] ?? "";
      if (current === value) continue;
      if (current === "" || this.botValue(sheetId, title, a1) === current) toWrite.push({ a1, value });
      else personChanged.push({ cell: a1, bot: value, person: current });
    }
    if (toWrite.length > 0) {
      await this.o.port.write(sheetId, title, toWrite);
      this.remember(classId, sheetId, title, toWrite);
    }
    return { state: "done", ...(personChanged.length > 0 ? { personChanged } : {}), ...(missingRows.length > 0 ? { missingRows } : {}) };
  }

  private alertIfBehind(): void {
    const cutoff = new Date(this.o.clock.now().getTime() - DAY_MS).toISOString();
    const waiting = this.o.db.prepare("SELECT class_id, COUNT(*) AS n, MIN(created_at) AS since, MAX(last_error) AS err FROM p_linglot_sheet_writes WHERE state = 'queued' GROUP BY class_id").all() as {
      class_id: string;
      n: number;
      since: string;
      err: string | null;
    }[];
    const behind = new Set<string>();
    for (const w of waiting) {
      behind.add(w.class_id);
      if (w.since > cutoff || this.alerted.has(w.class_id)) continue;
      this.alerted.add(w.class_id);
      const err = w.err ?? "";
      this.o.alert({
        level: "warn",
        key: `sheets-behind:${w.class_id}`,
        titleVi: `Bảng tính lớp ${w.class_id} chưa cập nhật được hơn 1 ngày`,
        detailVi: `${w.n} lần ghi vào bảng tính lớp ${w.class_id} vẫn đang chờ (lỗi gần nhất: ${err}). Bot tự thử lại; nếu vẫn lỗi, kiểm tra bảng tính còn chia sẻ quyền chỉnh sửa cho tài khoản của bot và khóa GOOGLE_SA_JSON.`,
        titleEn: `The sheet of class ${w.class_id} has not been updated for more than a day`,
        detailEn: `${w.n} write(s) to the sheet of class ${w.class_id} are still waiting (last error: ${err}). The bot keeps retrying; if it still fails, check that the sheet is still shared with the bot's account as editor and the GOOGLE_SA_JSON key.`,
      });
    }
    for (const c of [...this.alerted]) if (!behind.has(c)) this.alerted.delete(c);
  }
}

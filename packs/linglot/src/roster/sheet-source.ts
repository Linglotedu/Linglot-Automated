import { foldVi } from "@linglot/core";
import { GoogleAuth, RosterNotConfigured, SHEETS_READONLY_SCOPE } from "../sheets/google-auth.js";
import { refusedWith, SheetError } from "../sheets/errors.js";
import { parseDanhSach, type RosterEntry } from "./danh-sach.js";

export type { RosterEntry };

/** Where a class's student list comes from. */
export interface RosterSource {
  read(classId: string): Promise<RosterEntry[]>;
}

export { RosterNotConfigured };

/** Splits CSV text into rows of cells (quotes, doubled quotes and line breaks inside quotes are handled). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^﻿/u, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i] as string;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** A roster from CSV text per class (tests and manual import). */
export class CsvRoster implements RosterSource {
  constructor(private readonly files: Record<string, string>) {}

  read(classId: string): Promise<RosterEntry[]> {
    const csv = this.files[classId];
    if (csv === undefined) return Promise.reject(new RosterNotConfigured(`Lớp ${classId} chưa có danh sách.`, `Class ${classId} has no list yet.`));
    return Promise.resolve(parseDanhSach(parseCsv(csv)));
  }
}

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

type GoogleSheetRosterOptions = {
  /** The service-account JSON (secret `GOOGLE_SA_JSON`); undefined when it is not set. */
  serviceAccountJson: () => Promise<string | undefined>;
  /** Spreadsheet id per class (setting `group-registry.sheets`). */
  sheets: () => Record<string, string>;
  fetch: typeof fetch;
  now?: () => number;
};

/** Reads a class's DANH SÁCH tab with the Sheets REST API (v4), using plain `fetch` and a read-only service-account token. */
export class GoogleSheetRoster implements RosterSource {
  private readonly auth: GoogleAuth;

  constructor(private readonly o: GoogleSheetRosterOptions) {
    this.auth = new GoogleAuth({ serviceAccountJson: o.serviceAccountJson, fetch: o.fetch, now: o.now ?? Date.now, scope: SHEETS_READONLY_SCOPE });
  }

  private async get<T>(url: string, token: string): Promise<T> {
    const res = await this.o.fetch(url, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw refusedWith(res.status, `Không đọc được Google Sheets (mã ${res.status})`);
    return (await res.json()) as T;
  }

  async read(classId: string): Promise<RosterEntry[]> {
    await this.auth.check();
    const id = this.o.sheets()[classId];
    if (id === undefined || id === "") throw new RosterNotConfigured(`Lớp ${classId} chưa có liên kết bảng tính (cài đặt group-registry.sheets).`, `Class ${classId} has no spreadsheet link yet (setting group-registry.sheets).`);
    const token = await this.auth.token();
    const base = `${SHEETS}/${encodeURIComponent(id)}`;
    const meta = await this.get<{ sheets?: { properties?: { title?: string } }[] }>(`${base}?fields=sheets.properties.title`, token);
    const tab = (meta.sheets ?? []).map((s) => s.properties?.title).find((t): t is string => typeof t === "string" && foldVi(t).startsWith("danh sach"));
    if (tab === undefined) throw new SheetError("no-tab", `Bảng tính của lớp ${classId} không có tab "DANH SÁCH"`);
    const data = await this.get<{ values?: unknown[][] }>(`${base}/values/${encodeURIComponent(`'${tab.replace(/'/g, "''")}'`)}?majorDimension=ROWS`, token);
    const rows = (data.values ?? []).map((r) => r.map((c) => (typeof c === "string" ? c : typeof c === "number" ? String(c) : "")));
    return parseDanhSach(rows);
  }
}

import { createSign } from "node:crypto";
import { foldVi } from "@linglot/core";
import { parseDanhSach, type RosterEntry } from "./danh-sach.js";

export type { RosterEntry };

/** Where a class's student list comes from. */
export interface RosterSource {
  read(classId: string): Promise<RosterEntry[]>;
}

/** The source cannot be used yet (no key, no link for the class). Not a failure: the import reports it and does nothing. */
export class RosterNotConfigured extends Error {
  constructor(readonly messageVi: string, readonly messageEn: string) {
    super(messageVi);
    this.name = "RosterNotConfigured";
  }
}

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

const SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const REFRESH_MARGIN_MS = 60_000;

type ServiceAccount = { client_email: string; private_key: string; token_uri?: string };

const b64url = (b: Buffer | string): string => Buffer.from(b).toString("base64url");

export type GoogleSheetRosterOptions = {
  /** The service-account JSON (secret `GOOGLE_SA_JSON`); undefined when it is not set. */
  serviceAccountJson: () => Promise<string | undefined>;
  /** Spreadsheet id per class (setting `group-registry.sheets`). */
  sheets: () => Record<string, string>;
  fetch: typeof fetch;
  now?: () => number;
};

/**
 * Reads a class's DANH SÁCH tab with the Sheets REST API (v4), using plain `fetch`. Auth is a service-account JWT signed
 * with RS256 and exchanged for an access token, which is kept until 60 s before it expires.
 */
export class GoogleSheetRoster implements RosterSource {
  private token: { value: string; expiresAt: number; email: string } | undefined;

  constructor(private readonly o: GoogleSheetRosterOptions) {}

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  private async account(): Promise<ServiceAccount> {
    const raw = await this.o.serviceAccountJson();
    if (raw === undefined || raw.trim() === "") throw new RosterNotConfigured("Chưa cấu hình khóa Google (GOOGLE_SA_JSON), nên chưa nhập được danh sách lớp.", "No Google key (GOOGLE_SA_JSON) is set up yet, so class lists cannot be imported.");
    try {
      const sa = JSON.parse(raw) as Partial<ServiceAccount>;
      if (typeof sa.client_email === "string" && typeof sa.private_key === "string") return sa as ServiceAccount;
    } catch {
      // falls through to the message below
    }
    throw new RosterNotConfigured("Khóa Google (GOOGLE_SA_JSON) không đọc được; cần dán lại tệp khóa tài khoản dịch vụ.", "The Google key (GOOGLE_SA_JSON) cannot be read; paste the service-account key file again.");
  }

  private async accessToken(sa: ServiceAccount): Promise<string> {
    const now = this.now();
    if (this.token && this.token.email === sa.client_email && this.token.expiresAt - REFRESH_MARGIN_MS > now) return this.token.value;
    const aud = sa.token_uri ?? DEFAULT_TOKEN_URI;
    const iat = Math.floor(now / 1000);
    const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud, iat, exp: iat + 3600 }));
    const signature = createSign("RSA-SHA256").update(`${head}.${claims}`).sign(sa.private_key).toString("base64url");
    const res = await this.o.fetch(aud, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claims}.${signature}` }).toString(),
    });
    if (!res.ok) throw new Error(`Google từ chối khóa tài khoản dịch vụ (mã ${res.status})`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (typeof body.access_token !== "string") throw new Error("Google không trả về mã truy cập");
    this.token = { value: body.access_token, expiresAt: now + (body.expires_in ?? 3600) * 1000, email: sa.client_email };
    return body.access_token;
  }

  private async get<T>(url: string, token: string): Promise<T> {
    const res = await this.o.fetch(url, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Không đọc được Google Sheets (mã ${res.status})`);
    return (await res.json()) as T;
  }

  async read(classId: string): Promise<RosterEntry[]> {
    const sa = await this.account();
    const id = this.o.sheets()[classId];
    if (id === undefined || id === "") throw new RosterNotConfigured(`Lớp ${classId} chưa có liên kết bảng tính (cài đặt group-registry.sheets).`, `Class ${classId} has no spreadsheet link yet (setting group-registry.sheets).`);
    const token = await this.accessToken(sa);
    const base = `${SHEETS}/${encodeURIComponent(id)}`;
    const meta = await this.get<{ sheets?: { properties?: { title?: string } }[] }>(`${base}?fields=sheets.properties.title`, token);
    const tab = (meta.sheets ?? []).map((s) => s.properties?.title).find((t): t is string => typeof t === "string" && foldVi(t).startsWith("danh sach"));
    if (tab === undefined) throw new Error(`Bảng tính của lớp ${classId} không có tab "DANH SÁCH"`);
    const data = await this.get<{ values?: unknown[][] }>(`${base}/values/${encodeURIComponent(`'${tab.replace(/'/g, "''")}'`)}?majorDimension=ROWS`, token);
    const rows = (data.values ?? []).map((r) => r.map((c) => (typeof c === "string" ? c : typeof c === "number" ? String(c) : "")));
    return parseDanhSach(rows);
  }
}

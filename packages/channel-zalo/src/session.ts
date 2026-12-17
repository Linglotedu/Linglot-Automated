import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** What zca-js needs to sign in again without a QR code. Never log this. */
export type SavedSession = { imei: string; userAgent: string; cookie: unknown[] };

export type SessionFs = { rename?: (from: string, to: string) => void };

const isSession = (v: unknown): v is SavedSession => {
  if (typeof v !== "object" || v === null) return false;
  const s = v as Record<string, unknown>;
  return typeof s.imei === "string" && typeof s.userAgent === "string" && Array.isArray(s.cookie);
};

/** The session file: read tolerantly, written atomically (temp file then rename). */
export class SessionStore {
  constructor(
    private readonly file: string,
    private readonly fs: SessionFs = {},
  ) {}

  load(): SavedSession | undefined {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      return undefined;
    }
    return isSession(parsed) ? parsed : undefined;
  }

  save(session: SavedSession): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(session), { mode: 0o600 });
      (this.fs.rename ?? renameSync)(tmp, this.file);
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
  }
}

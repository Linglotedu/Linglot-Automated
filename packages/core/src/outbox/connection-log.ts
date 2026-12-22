import type { Db } from "../db/database.js";

/** Connected but not noted for this long: the PC slept, or the bot was off. */
const GAP_MS = 3 * 60_000;
const WRITE_EVERY_MS = 20_000;

/** When the account was last connected, kept over a restart, and since when messages may have been missed. */
export class ConnectionLog {
  private lastGapAt: Date | undefined;

  constructor(private readonly db: Db) {}

  /** The channel is connected now. After a gap (`wasDown`: it was seen disconnected): when it was last connected before. */
  connected(now: Date, wasDown: boolean): Date | undefined {
    const last = this.get("last-connected");
    const away = last === undefined ? 0 : now.getTime() - last.getTime();
    const gap = last !== undefined && (wasDown || away > GAP_MS) ? last : undefined;
    if (gap !== undefined) {
      this.lastGapAt = now;
      if (this.missedSince() === undefined) this.set("missed-since", gap);
    }
    if (last === undefined || gap !== undefined || away < 0 || away >= WRITE_EVERY_MS) this.set("last-connected", now);
    return gap;
  }

  missedSince(): Date | undefined {
    return this.get("missed-since");
  }

  /** What was missed has been read, by a reading that started at `from`: a gap since then is still open. */
  caughtUp(from: Date): void {
    if (this.lastGapAt !== undefined && this.lastGapAt.getTime() > from.getTime()) this.set("missed-since", from);
    else this.db.prepare("DELETE FROM connection_state WHERE key = 'missed-since'").run();
  }

  private get(key: string): Date | undefined {
    const row = this.db.prepare("SELECT at FROM connection_state WHERE key = ?").get(key) as { at: string } | undefined;
    return row && new Date(row.at);
  }

  private set(key: string, at: Date): void {
    this.db.prepare("INSERT INTO connection_state (key, at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET at = excluded.at").run(key, at.toISOString());
  }
}

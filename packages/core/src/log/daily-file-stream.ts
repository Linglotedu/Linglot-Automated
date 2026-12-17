import { closeSync, mkdirSync, openSync, readdirSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { Writable } from "node:stream";
import { systemClock, type Clock } from "../time/clock.js";
import { vnParts } from "../time/vn-time.js";

const FILE_RE = /^bot-(\d{4}-\d{2}-\d{2})\.log$/;
const DAY_MS = 86_400_000;

export function vnDateStamp(d: Date): string {
  const p = vnParts(d);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

/**
 * A writable that appends to `bot-YYYY-MM-DD.log`, dated by the Vietnam calendar, and moves to the
 * next file at Vietnam midnight. Writes are synchronous so a crash loses nothing and tests need no
 * waiting. Files older than `retentionDays` are deleted when the stream is created.
 */
export class DailyFileStream extends Writable {
  private fd: number | undefined;
  private day = "";

  constructor(
    private readonly dir: string,
    retentionDays: number,
    private readonly clock: Clock = systemClock,
  ) {
    super();
    mkdirSync(dir, { recursive: true });
    this.prune(retentionDays);
  }

  private prune(retentionDays: number): void {
    const cutoff = vnDateStamp(new Date(this.clock.now().getTime() - retentionDays * DAY_MS));
    for (const name of readdirSync(this.dir)) {
      const match = FILE_RE.exec(name);
      if (!match || match[1]! >= cutoff) continue;
      try {
        unlinkSync(join(this.dir, name));
      } catch {
        // A locked or already-removed file must never stop the bot from starting.
      }
    }
  }

  private release(): void {
    if (this.fd !== undefined) closeSync(this.fd);
    this.fd = undefined;
  }

  override _write(chunk: Buffer | string, _enc: BufferEncoding, done: (err?: Error | null) => void): void {
    try {
      const today = vnDateStamp(this.clock.now());
      if (this.fd === undefined || today !== this.day) {
        this.release();
        this.fd = openSync(join(this.dir, `bot-${today}.log`), "a");
        this.day = today;
      }
      writeSync(this.fd, typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
      done();
    } catch (err) {
      done(err as Error);
    }
  }

  override _final(done: (err?: Error | null) => void): void {
    try {
      this.release();
      done();
    } catch (err) {
      done(err as Error);
    }
  }
}

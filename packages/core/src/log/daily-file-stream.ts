import { closeSync, mkdirSync, openSync, readdirSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { Writable } from "node:stream";
import { systemClock, type Clock } from "../time/clock.js";
import { vnParts } from "../time/vn-time.js";

const DAY_MS = 86_400_000;

function vnDateStamp(d: Date): string {
  const p = vnParts(d);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

/**
 * A writable that appends to `<program>-YYYY-MM-DD.log`, dated by the Vietnam calendar, and moves to the
 * next file at Vietnam midnight. Writes are synchronous so a crash loses nothing and tests need no
 * waiting. Files older than `retentionDays` are deleted when the stream is created.
 */
export class DailyFileStream extends Writable {
  private fd: number | undefined;
  private day = "";
  private lastReport = -Infinity;

  constructor(
    private readonly dir: string,
    retentionDays: number,
    private readonly clock: Clock = systemClock,
    /** The program whose log this is: "bot", or "zalo" for the one that holds the Zalo connection. */
    private readonly program: "bot" | "zalo" = "bot",
  ) {
    super();
    if (!Number.isInteger(retentionDays) || retentionDays < 1) {
      throw new Error(`retentionDays must be a positive whole number, got ${String(retentionDays)}`);
    }
    mkdirSync(dir, { recursive: true });
    this.prune(retentionDays);
  }

  private prune(retentionDays: number): void {
    const cutoff = vnDateStamp(new Date(this.clock.now().getTime() - retentionDays * DAY_MS));
    for (const name of readdirSync(this.dir)) {
      const day = /-(\d{4}-\d{2}-\d{2})\.log$/.exec(name)?.[1];
      if (day === undefined || day >= cutoff || name !== `${this.program}-${day}.log`) continue;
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
        this.fd = openSync(join(this.dir, `${this.program}-${today}.log`), "a");
        this.day = today;
      }
      writeSync(this.fd, typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
      done();
    } catch (err) {
      // Logging must never take the bot down: drop the line, say so at most once a minute, retry next time.
      try {
        this.release();
      } catch {
        this.fd = undefined;
      }
      this.day = "";
      const now = this.clock.now().getTime();
      if (now - this.lastReport >= 60_000) {
        this.lastReport = now;
        process.stderr.write(`log write failed: ${(err as Error).message}\n`);
      }
      done();
    }
  }

  override _final(done: (err?: Error | null) => void): void {
    try {
      this.release();
      done();
    } catch {
      done();
    }
  }
}

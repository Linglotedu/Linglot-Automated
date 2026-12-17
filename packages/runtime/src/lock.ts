import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

export const LOCK_FILE = "bot.lock";

/** Thrown when another live bot already holds `data/bot.lock`. */
export class BotLockedError extends Error {
  readonly messageVi: string;
  constructor(readonly pid: number, readonly startedAt: string) {
    super(`Another bot (pid ${pid}, started ${startedAt}) is running on this data folder`);
    this.name = "BotLockedError";
    this.messageVi = `Đã có một bot khác đang chạy trên thư mục dữ liệu này (tiến trình ${pid}, bắt đầu ${startedAt}). Chỉ được chạy một bot cho mỗi tài khoản.`;
  }
}

export type BotLock = { file: string; release(): void };

type LockBody = { pid: number; startedAt: string };

/** Lock files this process holds: a second bot in the same process is refused too. */
const heldHere = new Set<string>();

/** True when a process with this id exists (signal 0 checks without touching it). */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readLock(file: string): LockBody | undefined {
  try {
    const body = JSON.parse(readFileSync(file, "utf8")) as Partial<LockBody>;
    return typeof body.pid === "number" && typeof body.startedAt === "string" ? { pid: body.pid, startedAt: body.startedAt } : undefined;
  } catch {
    return undefined;
  }
}

/** Who holds the lock of `dataDir`, if a live process does. */
export function lockHolder(dataDir: string, alive: (pid: number) => boolean = processAlive): LockBody | undefined {
  const body = readLock(join(dataDir, LOCK_FILE));
  return body && alive(body.pid) ? body : undefined;
}

/**
 * Takes the exclusive `data/bot.lock` (M16): one bot per data folder, so one per Zalo account. A lock left by a
 * process that no longer exists (crash, power cut) is taken over. Throws `BotLockedError` when a live bot holds it.
 */
export function acquireBotLock(dataDir: string, o: { pid?: number; startedAt: string; alive?: (pid: number) => boolean }): BotLock {
  const file = join(dataDir, LOCK_FILE);
  const pid = o.pid ?? process.pid;
  const alive = o.alive ?? processAlive;
  mkdirSync(dirname(file), { recursive: true });
  const body = JSON.stringify({ pid, startedAt: o.startedAt } satisfies LockBody);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(file, "wx");
      try {
        writeSync(fd, body);
      } finally {
        closeSync(fd);
      }
      heldHere.add(file);
      return {
        file,
        release: () => {
          if (!heldHere.delete(file)) return;
          if (readLock(file)?.pid === pid) rmSync(file, { force: true });
        },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const held = readLock(file);
      if (heldHere.has(file)) throw new BotLockedError(held?.pid ?? pid, held?.startedAt ?? "?");
      if (held && held.pid !== pid && alive(held.pid)) throw new BotLockedError(held.pid, held.startedAt);
      rmSync(file, { force: true }); // stale (or our own from an earlier run in this process): take it over
    }
  }
  throw new Error(`Could not take ${file}`);
}

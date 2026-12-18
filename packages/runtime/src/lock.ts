import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { HEARTBEAT_STALE_MS, readHeartbeat } from "@linglot/core";

export const LOCK_FILE = "bot.lock";

/** Thrown when another live bot already holds `data/bot.lock`. */
export class BotLockedError extends Error {
  readonly messageVi: string;
  readonly messageEn: string;
  constructor(readonly pid: number, readonly startedAt: string) {
    super(`Another bot (pid ${pid}, started ${startedAt}) is running on this data folder`);
    this.name = "BotLockedError";
    this.messageVi = `Đã có một bot khác đang chạy trên thư mục dữ liệu này (tiến trình ${pid}, bắt đầu ${startedAt}). Chỉ được chạy một bot cho mỗi tài khoản.`;
    this.messageEn = `Another bot is already running on this data folder (process ${pid}, started ${startedAt}). Only one bot may run per account.`;
  }
}

export type BotLock = { file: string; release(): void };

type LockBody = { pid: number; startedAt: string };

/** How long a `starting` heartbeat keeps the lock without beating again. */
export const STARTING_GRACE_MS = 15 * 60_000;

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

const same = (a: LockBody | undefined, b: LockBody | undefined): boolean => a?.pid === b?.pid && a?.startedAt === b?.startedAt;

/**
 * True while the holder still counts as a running bot: its PID is alive and, if `health.json` carries the same PID,
 * its heartbeat is less than 3 minutes old (15 minutes while its phase is `starting`). Windows reuses PIDs, so an old lock may name an unrelated live process;
 * a heartbeat from that PID that stopped long ago gives it away.
 */
function holderLive(dataDir: string, held: LockBody, now: Date, alive: (pid: number) => boolean): boolean {
  if (!alive(held.pid)) return false;
  const hb = readHeartbeat(join(dataDir, "health.json"));
  if (hb && hb.pid === held.pid) {
    const at = new Date(hb.at).getTime();
    if (Number.isNaN(at)) return true;
    const age = now.getTime() - at;
    // A long start-up (big migration) may beat rarely: while "starting" and for up to 15 minutes, a live PID decides alone.
    if (hb.phase === "starting" && age <= STARTING_GRACE_MS) return true;
    if (age > HEARTBEAT_STALE_MS) return false;
  }
  return true;
}

/** Who holds the lock of `dataDir`, if a live bot does. */
export function lockHolder(dataDir: string, o: { now?: Date; alive?: (pid: number) => boolean } = {}): LockBody | undefined {
  const body = readLock(join(dataDir, LOCK_FILE));
  return body && holderLive(dataDir, body, o.now ?? new Date(), o.alive ?? processAlive) ? body : undefined;
}

/**
 * Takes the exclusive `data/bot.lock` (M16): one bot per data folder, so one per Zalo account. A lock whose holder
 * is not a live bot (process gone, or its heartbeat stale — see `holderLive`) is taken over atomically: a new lock
 * is written to a temporary file and renamed over the old one only if the old one is still the one we judged stale.
 * Throws `BotLockedError` when a live bot holds it. `startedAt` (ISO) is also the "now" for the staleness check.
 */
export function acquireBotLock(dataDir: string, o: { pid?: number; startedAt: string; alive?: (pid: number) => boolean }): BotLock {
  const file = join(dataDir, LOCK_FILE);
  const pid = o.pid ?? process.pid;
  const alive = o.alive ?? processAlive;
  const now = new Date(o.startedAt);
  mkdirSync(dirname(file), { recursive: true });
  const mine: LockBody = { pid, startedAt: o.startedAt };
  const body = JSON.stringify(mine);
  const taken = (): BotLock => {
    heldHere.add(file);
    return {
      file,
      release: () => {
        if (!heldHere.delete(file)) return;
        if (same(readLock(file), mine)) rmSync(file, { force: true });
      },
    };
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = openSync(file, "wx");
      try {
        writeSync(fd, body);
      } finally {
        closeSync(fd);
      }
      return taken();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    const held = readLock(file);
    if (heldHere.has(file)) throw new BotLockedError(held?.pid ?? pid, held?.startedAt ?? "?");
    if (held && held.pid !== pid && holderLive(dataDir, held, now, alive)) throw new BotLockedError(held.pid, held.startedAt);
    // Stale: replace it in one rename, after checking nobody replaced it meanwhile.
    const temp = `${file}.${pid}.tmp`;
    writeFileSync(temp, body);
    if (!same(readLock(file), held)) {
      rmSync(temp, { force: true });
      continue;
    }
    renameSync(temp, file);
    if (same(readLock(file), mine)) return taken();
  }
  throw new Error(`Could not take ${file}`);
}

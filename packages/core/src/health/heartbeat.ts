import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ChannelStatus } from "../channel/channel.js";
import type { LoadReport } from "../features/plugin-host.js";
import type { Clock } from "../time/clock.js";

/**
 * What the bot is doing. The launcher gives a bot that is `starting` or `needs-qr` 10 minutes before it restarts it.
 * `needs-attention`: running, but the channel could not start. `failed`: the bot could not start; `reasonVi` says why.
 */
export type HealthPhase = "starting" | "running" | "needs-qr" | "needs-attention" | "stopping" | "failed";

/** The heartbeat file `data/health.json`. The launcher, the updater's health watch and `doctor` read it. */
export type HealthStatus = {
  at: string;
  version: string;
  pid: number;
  phase: HealthPhase;
  channel: ChannelStatus;
  queue: { queued: number; drafts: number };
  features: LoadReport;
  /** Set while family sends are held because the machine's clock is not trusted. */
  familyHold?: string;
  familyHoldEn?: string;
  /** Why the bot is not working normally (phase `failed` or `needs-attention`), for people; `reasonEn` in English. */
  reasonVi?: string;
  reasonEn?: string;
  /** The daily automatic update as set on this machine (setting scope `updates`); the launcher schedules by it. */
  updates?: { auto: boolean; at: string };
  /** True while a broadcast is going out: the launcher's automatic update waits for the next day. */
  broadcasting?: boolean;
};

/** Writes a `failed` heartbeat: the bot could not start and `reasonVi` says why (launcher, admin page, doctor read it). */
export function writeFailedHeartbeat(file: string, o: { at: Date; reasonVi: string; reasonEn: string; version?: string; pid?: number }): void {
  writeHeartbeat(file, {
    at: o.at.toISOString(), version: o.version ?? "", pid: o.pid ?? process.pid, phase: "failed", reasonVi: o.reasonVi, reasonEn: o.reasonEn,
    channel: { connected: false }, queue: { queued: 0, drafts: 0 }, features: { loaded: [], failed: [] },
  });
}

export const HEARTBEAT_INTERVAL_MS = 30_000;
/** Older than this, the bot counts as hung (the launcher restarts it, `doctor` says so). */
export const HEARTBEAT_STALE_MS = 3 * 60_000;

/** Writes the heartbeat through a temporary file and a rename, so a reader never sees half a file. */
export function writeHeartbeat(file: string, status: HealthStatus): void {
  mkdirSync(dirname(file), { recursive: true });
  const body = `${JSON.stringify(status, null, 2)}\n`;
  const temp = `${file}.tmp`;
  writeFileSync(temp, body, "utf8");
  try {
    renameSync(temp, file);
  } catch {
    // Windows refuses the rename while another process has the file open; a direct write still keeps it fresh.
    writeFileSync(file, body, "utf8");
  }
}

/** The last heartbeat, or undefined when there is none or it cannot be read. */
export function readHeartbeat(file: string): HealthStatus | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as HealthStatus;
  } catch {
    return undefined;
  }
}

/** How old the heartbeat is, from its `at` field (falling back to the file's modification time). */
export function heartbeatAgeMs(file: string, now: Date): number | undefined {
  const hb = readHeartbeat(file);
  const at = hb ? new Date(hb.at).getTime() : Number.NaN;
  if (!Number.isNaN(at)) return now.getTime() - at;
  try {
    return now.getTime() - statSync(file).mtimeMs;
  } catch {
    return undefined;
  }
}

/** Writes the heartbeat now and then every `intervalMs` (default 30 s) on the injected clock. */
export class Heartbeat {
  private cancel: (() => void) | undefined;
  private running = false;

  constructor(
    private readonly o: {
      file: string;
      clock: Pick<Clock, "now" | "setTimer">;
      snapshot: () => Omit<HealthStatus, "at">;
      intervalMs?: number;
      onError?: (err: unknown) => void;
    },
  ) {}

  /** Writes one heartbeat at once. Never throws. */
  beat(): void {
    try {
      writeHeartbeat(this.o.file, { at: this.o.clock.now().toISOString(), ...this.o.snapshot() });
    } catch (err) {
      this.o.onError?.(err);
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.beat();
    this.arm();
  }

  stop(): void {
    this.running = false;
    this.cancel?.();
    this.cancel = undefined;
  }

  private arm(): void {
    const at = new Date(this.o.clock.now().getTime() + (this.o.intervalMs ?? HEARTBEAT_INTERVAL_MS));
    this.cancel = this.o.clock.setTimer(at, () => {
      if (!this.running) return;
      this.beat();
      this.arm();
    });
  }
}

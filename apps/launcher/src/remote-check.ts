import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LogFn } from "./log.js";
import { realTimers, type Timers } from "./supervisor.js";

/** Every 5 minutes while the bot is healthy. healthchecks.io then tells Tri when the pings stop. */
export const PING_INTERVAL_MS = 5 * 60_000;
/** After failed pings the next one waits longer (5, 10, 20, then 30 minutes), and only the failure is logged. */
const MAX_BACKOFF_MS = 30 * 60_000;
/** The URL is read from the encrypted store at most this often, so a new one saved in Settings is used within the hour. */
const URL_CACHE_MS = 60 * 60_000;
/** A heartbeat older than this means the bot is not running (as the supervisor's own watch). */
const HEARTBEAT_FRESH_MS = 3 * 60_000;
/** Zalo down for longer than this is an outage (the bot's own 20-minute alert threshold). */
const ZALO_DOWN_MS = 20 * 60_000;

/**
 * The one place that decides whether the bot counts as healthy for the remote check: health.json is fresh, the phase
 * is "running", no send hold is set (Zalo refusing the account), and Zalo is connected or has been down for less than
 * 20 minutes. Anything else, including an unreadable file, is not healthy: the pings stop and the outside service
 * alerts. The PC being off, asleep or offline, or the service being killed, stops the pings too, since the launcher
 * sends them.
 */
export function healthyForPing(health: unknown, now: number): boolean {
  if (typeof health !== "object" || health === null) return false;
  const h = health as { at?: unknown; phase?: unknown; sendHold?: unknown; channel?: { connected?: unknown; since?: unknown } };
  const at = typeof h.at === "string" ? Date.parse(h.at) : Number.NaN;
  if (!(now - at <= HEARTBEAT_FRESH_MS)) return false;
  if (h.phase !== "running" || h.sendHold !== undefined) return false;
  if (h.channel?.connected === true) return true;
  const since = typeof h.channel?.since === "string" ? Date.parse(h.channel.since) : Number.NaN;
  return now - since < ZALO_DOWN_MS;
}

export function readHealth(dataDir: string): unknown {
  try {
    return JSON.parse(readFileSync(join(dataDir, "health.json"), "utf8")) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * The outside "dead-man" ping (healthchecks.io style): a plain GET to the secret URL every 5 minutes while the bot is
 * healthy. A failure is only logged, with a backoff: the outside service is the one that alerts. The URL is never logged.
 */
export class RemoteCheck {
  private timer: unknown;
  private failures = 0;
  private cached: { url: string | undefined; at: number } | undefined;
  private stopped = false;
  /** The round in progress (tests wait for it). */
  current: Promise<void> = Promise.resolve();
  private readonly timers: Timers;

  constructor(
    private readonly o: {
      getUrl: () => Promise<string | undefined>;
      health: () => unknown;
      log: LogFn;
      timers?: Timers;
      fetchImpl?: typeof fetch;
    },
  ) {
    this.timers = o.timers ?? realTimers;
  }

  start(): void {
    this.stopped = false;
    this.schedule(PING_INTERVAL_MS);
  }

  stop(): void {
    this.stopped = true;
    this.timers.clearTimeout(this.timer);
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    this.timer = this.timers.setTimeout(() => void (this.current = this.tick()), ms);
  }

  private async url(): Promise<string | undefined> {
    const now = this.timers.now();
    if (this.cached && now - this.cached.at < URL_CACHE_MS) return this.cached.url;
    let url: string | undefined;
    try {
      url = (await this.o.getUrl())?.trim() || undefined;
    } catch {
      this.o.log("remote check: the URL could not be read");
    }
    this.cached = { url, at: now };
    return url;
  }

  /** One round: pings when healthy and a URL is set; schedules the next round. */
  async tick(): Promise<void> {
    let next = PING_INTERVAL_MS;
    try {
      if (healthyForPing(this.o.health(), this.timers.now())) {
        const url = await this.url();
        if (url !== undefined) {
          const ok = await this.ping(url);
          if (ok) this.failures = 0;
          else {
            this.failures++;
            this.cached = undefined; // read it again next time: it may have been changed
            next = Math.min(PING_INTERVAL_MS * 2 ** this.failures, MAX_BACKOFF_MS);
          }
        }
      }
    } finally {
      this.schedule(next);
    }
  }

  private async ping(url: string): Promise<boolean> {
    try {
      const res = await (this.o.fetchImpl ?? fetch)(url, { method: "GET", signal: AbortSignal.timeout(10_000) });
      await res.body?.cancel();
      if (!res.ok) this.o.log(`remote check: ping answered HTTP ${res.status}`);
      return res.ok;
    } catch (err) {
      // The error text can carry the URL, which is the secret: only its class is logged.
      this.o.log(`remote check: ping failed (${err instanceof Error ? err.name : "error"})`);
      return false;
    }
  }
}

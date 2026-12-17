import { mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { Db } from "../db/database.js";
import type { EventBus } from "../events/bus.js";
import type { CoreEvents } from "../events/types.js";
import type { PlatformLog } from "../features/feature.js";
import type { SettingsRegistry } from "../settings/settings.js";
import type { Clock } from "../time/clock.js";
import type { Alert, AlertLevel, AlertSink } from "./sinks.js";

export type AlertInput = { level: AlertLevel; key: string; titleVi: string; detailVi: string; at?: Date | undefined };

export type AlertRow = {
  id: number;
  at: Date;
  level: AlertLevel;
  key: string;
  titleVi: string;
  detailVi: string;
  sentTo: string[];
  digestedAt: Date | null;
  /** 1 for the alert itself, plus one per repeat suppressed within the hour. */
  repeatCount: number;
};

export type AlertsDeps = {
  events: Pick<EventBus<CoreEvents>, "on">;
  clock: Clock;
  db: Db;
  log: PlatformLog;
  sinks: AlertSink[];
};

const DEDUPE_MS = 60 * 60_000;

export const alertSettingsSchema = z.object({ emailTo: z.array(z.string().min(1)) });
export function registerAlertSettings(registry: SettingsRegistry): void {
  registry.register("alerts", alertSettingsSchema, { emailTo: [] });
}

const pendingFileSchema = z.object({
  level: z.enum(["info", "warn", "critical"]),
  key: z.string().min(1),
  titleVi: z.string(),
  detailVi: z.string(),
  at: z.string().refine((s) => !Number.isNaN(new Date(s).getTime())).optional(),
});

type Row = {
  id: number; at: string; level: AlertLevel; key: string; title_vi: string; detail_vi: string;
  sent_to: string; digested_at: string | null; repeat_count: number;
};
const toRow = (r: Row): AlertRow => ({
  id: r.id, at: new Date(r.at), level: r.level, key: r.key, titleVi: r.title_vi, detailVi: r.detail_vi,
  sentTo: r.sent_to === "" ? [] : r.sent_to.split(","), digestedAt: r.digested_at ? new Date(r.digested_at) : null, repeatCount: r.repeat_count,
});
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Alerts reach Tri by Telegram and e-mail. critical goes to every sink at once, warn to the sinks that take warnings
 * (Telegram) and to the next digest, info to the digest only. The same key within an hour is stored once.
 * Sending never blocks or throws into the caller.
 */
export class Alerts {
  private readonly inflight = new Set<Promise<void>>();

  constructor(private readonly d: AlertsDeps) {}

  /** Subscribes to `alert.raised`. Returns the unsubscribe function. */
  start(): () => void {
    return this.d.events.on("alert.raised", (a) => this.raise(a));
  }

  raise(a: AlertInput): void {
    try {
      const at = a.at ?? this.d.clock.now();
      const id = this.store({ ...a, at });
      if (id === undefined) return;
      const alert: Alert = { level: a.level, key: a.key, titleVi: a.titleVi, detailVi: a.detailVi, at };
      const sinks = this.d.sinks.filter((s) => a.level === "critical" || (a.level === "warn" && s.minLevel === "warn"));
      if (sinks.length === 0) return;
      const p = this.deliver(id, alert, sinks).finally(() => this.inflight.delete(p));
      this.inflight.add(p);
    } catch (err) {
      this.d.log.error({ key: a.key, err: msgOf(err) }, "alert could not be recorded");
    }
  }

  /** Resolves when every send started so far has finished. */
  async flush(): Promise<void> {
    while (this.inflight.size > 0) await Promise.all([...this.inflight]);
  }

  /** The alerts since `since` that no digest has reported yet, oldest first. */
  digestItems(since: Date): AlertRow[] {
    const rows = this.d.db.prepare("SELECT * FROM alerts WHERE at >= ? AND digested_at IS NULL ORDER BY at, id").all(since.toISOString()) as Row[];
    return rows.map(toRow);
  }

  markDigested(ids: number[]): void {
    const stmt = this.d.db.prepare("UPDATE alerts SET digested_at = ? WHERE id = ?");
    const now = this.d.clock.now().toISOString();
    this.d.db.transaction(() => ids.forEach((id) => stmt.run(now, id)))();
  }

  /** Raises the alerts the launcher wrote to `dir` while the bot was down, then deletes each file. A malformed file moves to `dir/bad`. */
  async drainPendingFiles(dir: string): Promise<void> {
    let names: string[];
    try {
      names = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile() && e.name.endsWith(".json")).map((e) => e.name).sort();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      throw err;
    }
    for (const name of names) {
      const file = join(dir, name);
      let parsed: z.infer<typeof pendingFileSchema>;
      try {
        parsed = pendingFileSchema.parse(JSON.parse(await readFile(file, "utf8")));
      } catch {
        this.d.log.warn({ file: name }, "pending alert file is malformed; moved to bad/");
        await mkdir(join(dir, "bad"), { recursive: true });
        await rename(file, join(dir, "bad", name));
        continue;
      }
      this.raise({ level: parsed.level, key: parsed.key, titleVi: parsed.titleVi, detailVi: parsed.detailVi, at: parsed.at ? new Date(parsed.at) : undefined });
      await rm(file, { force: true });
    }
  }

  /** Stores the alert, or counts it as a repeat. Returns the new row's id, or undefined for a repeat. */
  private store(a: AlertInput & { at: Date }): number | undefined {
    const from = new Date(a.at.getTime() - DEDUPE_MS).toISOString();
    const prior = this.d.db.prepare("SELECT id FROM alerts WHERE key = ? AND at > ? ORDER BY at DESC, id DESC LIMIT 1").get(a.key, from) as { id: number } | undefined;
    if (prior) {
      this.d.db.prepare("UPDATE alerts SET repeat_count = repeat_count + 1 WHERE id = ?").run(prior.id);
      return undefined;
    }
    const r = this.d.db
      .prepare("INSERT INTO alerts (at, level, key, title_vi, detail_vi) VALUES (?, ?, ?, ?, ?)")
      .run(a.at.toISOString(), a.level, a.key, a.titleVi, a.detailVi);
    return Number(r.lastInsertRowid);
  }

  private async deliver(id: number, alert: Alert, sinks: AlertSink[]): Promise<void> {
    const sent: string[] = [];
    await Promise.all(
      sinks.map(async (s) => {
        try {
          if ((await s.send(alert)) === "sent") sent.push(s.name);
        } catch (err) {
          this.d.log.warn({ sink: s.name, key: alert.key, err: msgOf(err) }, "alert sink failed");
        }
      }),
    );
    if (sent.length === 0) return;
    try {
      this.d.db.prepare("UPDATE alerts SET sent_to = ? WHERE id = ?").run(sent.sort().join(","), id);
    } catch (err) {
      this.d.log.error({ key: alert.key, err: msgOf(err) }, "alert delivery could not be recorded");
    }
  }
}

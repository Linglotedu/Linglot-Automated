import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { Db } from "../db/database.js";
import type { EventBus } from "../events/bus.js";
import type { CoreEvents } from "../events/types.js";
import type { PlatformLog } from "../features/feature.js";
import type { SettingsRegistry } from "../settings/settings.js";
import type { Clock } from "../time/clock.js";
import type { Alert, AlertLevel, AlertSink } from "./sinks.js";

/** Every alert is written in both languages; Telegram, e-mail and the digest show the control room's language. */
export type AlertInput = { level: AlertLevel; key: string; titleVi: string; detailVi: string; titleEn: string; detailEn: string; at?: Date | undefined };

export type AlertRow = {
  id: number;
  at: Date;
  level: AlertLevel;
  key: string;
  titleVi: string;
  detailVi: string;
  /** The Vietnamese text for a row stored before alerts had English. */
  titleEn: string;
  detailEn: string;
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
  /** Send caps, read for every alert (setting scope `alerts`). Defaults apply when omitted. */
  limits?: () => AlertLimits;
};

/** Critical alerts bypass `maxPerMinute` and `maxPerMinutePerSink`; they have their own cap. */
export type AlertLimits = { maxPerMinute: number; maxPerMinutePerSink: number; maxCriticalPerMinute: number };
const DEFAULT_LIMITS: AlertLimits = { maxPerMinute: 30, maxPerMinutePerSink: 20, maxCriticalPerMinute: 10 };
const SUMMARY_TITLES = 5;
const MAX_DETAIL = 3500;
const WINDOW_MS = 60_000;
/** A file that does not parse and was written this recently may still be mid-write. */
const FRESH_FILE_MS = 10_000;
const RANK: Record<AlertLevel, number> = { info: 0, warn: 1, critical: 2 };

const DEDUPE_MS = 60 * 60_000;
/** A critical alert that a sink failed to take is sent to it again after 1, 5, 15, 60 minutes, then hourly, for a day. */
const RETRY_MINUTES = [1, 5, 15, 60];
const RETRY_FOR_MS = 24 * 3_600_000;

/** What the alert channel last did, per sink: when it last delivered, and its last error since then. */
export type SinkHealth = { name: string; lastOkAt: Date | undefined; lastError: { at: Date; message: string } | undefined };
export type SinkTestResult = { name: string; result: "sent" | "skipped" } | { name: string; result: "failed"; error: string };

const TEST_ALERT = {
  key: "alerts.test",
  titleVi: "Gửi thử báo động",
  titleEn: "Test alert",
  detailVi: "Đây là tin thử từ Bảng điều khiển Linglot. Nhận được tin này nghĩa là kênh báo động đang chạy.",
  detailEn: "This is a test message from the Linglot dashboard. If it arrived, the alert channel works.",
};

export const alertSettingsSchema = z.object({
  emailTo: z.array(z.string().min(1)),
  maxPerMinute: z.number().int().min(1),
  maxPerMinutePerSink: z.number().int().min(1),
  maxCriticalPerMinute: z.number().int().min(1),
});
export function registerAlertSettings(registry: SettingsRegistry): void {
  registry.register("alerts", alertSettingsSchema, { emailTo: [], ...DEFAULT_LIMITS }, {
    fields: { emailTo: { labelVi: "Địa chỉ e-mail nhận cảnh báo", labelEn: "E-mail addresses that receive alerts", edit: "readonly" } },
  });
}

const pendingFileSchema = z.object({
  level: z.enum(["info", "warn", "critical"]),
  key: z.string().min(1),
  titleVi: z.string(),
  detailVi: z.string(),
  titleEn: z.string().optional(),
  detailEn: z.string().optional(),
  at: z.string().refine((s) => !Number.isNaN(new Date(s).getTime())).optional(),
});

type Row = {
  id: number; at: string; level: AlertLevel; key: string; title_vi: string; detail_vi: string; title_en: string; detail_en: string;
  sent_to: string; digested_at: string | null; repeat_count: number;
};
const toRow = (r: Row): AlertRow => ({
  id: r.id, at: new Date(r.at), level: r.level, key: r.key, titleVi: r.title_vi, detailVi: r.detail_vi,
  titleEn: r.title_en === "" ? r.title_vi : r.title_en, detailEn: r.detail_en === "" ? r.detail_vi : r.detail_en,
  sentTo: r.sent_to === "" ? [] : r.sent_to.split(","), digestedAt: r.digested_at ? new Date(r.digested_at) : null, repeatCount: r.repeat_count,
});
const criticalNote = (titles: string[] | undefined, lead: string): string =>
  titles && titles.length > 0 ? `\n${lead}: ${titles.slice(0, SUMMARY_TITLES).join("; ")}${titles.length > SUMMARY_TITLES ? "…" : ""}` : "";
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Alerts reach Tri by Telegram and e-mail. critical goes to every sink at once, warn to the sinks that take warnings
 * (Telegram) and to the next digest, info to the digest only. The same key within an hour is stored once.
 * Sending never blocks or throws into the caller.
 */
export class Alerts {
  private readonly inflight = new Set<Promise<void>>();
  /** When each key last went out without being stored (database write failed). */
  private readonly unstored = new Map<string, number>();
  private readonly health = new Map<string, { lastOkAt?: Date; lastError?: { at: Date; message: string } }>();
  private readonly retryTimers = new Set<() => void>();
  private win: { end: number; total: number; critical: number; heldCritical: Map<string, { vi: string; en: string }[]>; perSink: Map<string, number>; held: Map<string, number>; cancel: () => void } | undefined;

  constructor(private readonly d: AlertsDeps) {}

  /**
   * Subscribes to `alert.raised`, and sends again the critical alerts of the last day that reached no sink (a restart
   * during an outage of Telegram). Returns the function that stops both.
   */
  start(): () => void {
    const off = this.d.events.on("alert.raised", (a) => this.raise(a));
    try {
      const from = new Date(this.d.clock.now().getTime() - RETRY_FOR_MS).toISOString();
      const rows = this.d.db.prepare("SELECT * FROM alerts WHERE level = 'critical' AND sent_to = '' AND at >= ? ORDER BY at, id").all(from) as Row[];
      for (const r of rows) {
        const row = toRow(r);
        const alert: Alert = { level: "critical", key: row.key, titleVi: row.titleVi, detailVi: row.detailVi.slice(0, MAX_DETAIL), titleEn: row.titleEn, detailEn: row.detailEn.slice(0, MAX_DETAIL), at: row.at };
        this.scheduleRetry(row.id, alert, [...this.d.sinks], 0);
      }
    } catch (err) {
      this.d.log.warn({ err: msgOf(err) }, "unsent critical alerts could not be read");
    }
    return () => {
      off();
      this.stop();
    };
  }

  /** Cancels the pending retries. */
  stop(): void {
    for (const cancel of this.retryTimers) cancel();
    this.retryTimers.clear();
  }

  /** Each sink's last delivery and its last error since then. A restart reads the last delivery from the stored alerts. */
  sinkHealth(): SinkHealth[] {
    return this.d.sinks.map((s) => {
      const h = this.health.get(s.name);
      return { name: s.name, lastOkAt: h?.lastOkAt ?? this.storedLastOk(s.name), lastError: h?.lastError };
    });
  }

  private storedLastOk(name: string): Date | undefined {
    try {
      const row = this.d.db.prepare("SELECT MAX(at) AS at FROM alerts WHERE ',' || sent_to || ',' LIKE ?").get(`%,${name},%`) as { at: string | null } | undefined;
      return row?.at ? new Date(row.at) : undefined;
    } catch {
      return undefined;
    }
  }

  private noteOk(name: string): void {
    this.health.set(name, { lastOkAt: this.d.clock.now() });
  }

  private noteError(name: string, err: unknown): void {
    this.health.set(name, { ...this.health.get(name), lastError: { at: this.d.clock.now(), message: msgOf(err) } });
  }

  /**
   * Sends one test alert to every sink, or only to the one named `only` (the dashboard's “Gửi thử báo động”). A test
   * that got through is recorded as an alert row already digested (so no digest repeats it), with the sinks that took
   * it: the dashboard's “working” light reads it back after a restart instead of saying nothing was ever sent.
   */
  async sendTest(only?: string): Promise<SinkTestResult[]> {
    const alert: Alert = { level: "info", ...TEST_ALERT, at: this.d.clock.now() };
    const out: SinkTestResult[] = [];
    for (const s of this.d.sinks.filter((x) => only === undefined || x.name === only)) {
      try {
        const result = await s.send(alert);
        if (result === "sent") this.noteOk(s.name);
        out.push({ name: s.name, result });
      } catch (err) {
        this.noteError(s.name, err);
        out.push({ name: s.name, result: "failed", error: msgOf(err) });
      }
    }
    const took = out.filter((r) => r.result === "sent").map((r) => r.name);
    if (took.length > 0) {
      try {
        const at = alert.at.toISOString();
        this.d.db
          .prepare("INSERT INTO alerts (at, level, key, title_vi, detail_vi, title_en, detail_en, sent_to, digested_at) VALUES (?, 'info', ?, ?, ?, ?, ?, ?, ?)")
          .run(at, TEST_ALERT.key, TEST_ALERT.titleVi, TEST_ALERT.detailVi, TEST_ALERT.titleEn, TEST_ALERT.detailEn, took.join(","), at);
      } catch (err) {
        // The send itself worked; only the record for after a restart is missing.
        this.d.log.warn({ err: msgOf(err) }, "test alert could not be recorded");
      }
    }
    return out;
  }

  private scheduleRetry(id: number | null, alert: Alert, sinks: AlertSink[], attempt: number): void {
    const minutes = RETRY_MINUTES[Math.min(attempt, RETRY_MINUTES.length - 1)] as number;
    const at = new Date(this.d.clock.now().getTime() + minutes * 60_000);
    if (at.getTime() > alert.at.getTime() + RETRY_FOR_MS) return;
    const cancel = this.d.clock.setTimer(at, () => {
      this.retryTimers.delete(cancel);
      this.track(this.deliver(id, alert, sinks, attempt + 1));
    });
    this.retryTimers.add(cancel);
  }

  raise(a: AlertInput): void {
    const at = a.at ?? this.d.clock.now();
    let id: number | null;
    try {
      const stored = this.store({ ...a, at });
      if (stored === undefined) return;
      id = stored;
    } catch (err) {
      // A full disk or a busy database must not silence the alert: warn and critical still go to the sinks, at most
      // once an hour per key (kept in memory, since the database cannot dedupe).
      this.d.log.error({ key: a.key, err: msgOf(err) }, "alert could not be recorded; sending it without storing");
      if (a.level === "info" || !this.firstUnstored(a.key, at)) return;
      id = null;
    }
    try {
      const alert: Alert = { level: a.level, key: a.key, titleVi: a.titleVi, detailVi: a.detailVi.slice(0, MAX_DETAIL), titleEn: a.titleEn, detailEn: a.detailEn.slice(0, MAX_DETAIL), at };
      const wanted = this.d.sinks.filter((s) => a.level === "critical" || (a.level === "warn" && s.minLevel === "warn"));
      const sinks = this.admit(wanted, a.level, { vi: a.titleVi, en: a.titleEn });
      if (sinks.length === 0) return;
      this.track(this.deliver(id, alert, sinks));
    } catch (err) {
      this.d.log.error({ key: a.key, err: msgOf(err) }, "alert could not be sent");
    }
  }

  /** True for the first alert of `key` that could not be stored within the hour. */
  private firstUnstored(key: string, at: Date): boolean {
    const last = this.unstored.get(key);
    if (last !== undefined && at.getTime() - last < DEDUPE_MS) return false;
    this.unstored.set(key, at.getTime());
    return true;
  }

  private track(p0: Promise<void>): void {
    const p = p0.finally(() => this.inflight.delete(p));
    this.inflight.add(p);
  }

  /** Applies the per-minute caps. Returns the sinks that may send now; the rest count as held for the window's summary. */
  private admit(wanted: AlertSink[], level: AlertLevel, title: { vi: string; en: string }): AlertSink[] {
    if (wanted.length === 0) return [];
    const limits = this.d.limits?.() ?? DEFAULT_LIMITS;
    const nowMs = this.d.clock.now().getTime();
    if (this.win && nowMs >= this.win.end) this.closeWindow();
    if (!this.win) {
      const end = (Math.floor(nowMs / WINDOW_MS) + 1) * WINDOW_MS;
      const w = { end, total: 0, critical: 0, heldCritical: new Map<string, { vi: string; en: string }[]>(), perSink: new Map<string, number>(), held: new Map<string, number>(), cancel: () => {} };
      w.cancel = this.d.clock.setTimer(new Date(end), () => { if (this.win === w) this.closeWindow(); });
      this.win = w;
    }
    const w = this.win;
    if (level === "critical") {
      if (w.critical >= limits.maxCriticalPerMinute) {
        for (const s of wanted) {
          w.held.set(s.name, (w.held.get(s.name) ?? 0) + 1);
          w.heldCritical.set(s.name, [...(w.heldCritical.get(s.name) ?? []), title]);
        }
        return [];
      }
      w.critical += 1;
      return wanted;
    }
    if (w.total >= limits.maxPerMinute) {
      for (const s of wanted) w.held.set(s.name, (w.held.get(s.name) ?? 0) + 1);
      return [];
    }
    w.total += 1;
    const ok: AlertSink[] = [];
    for (const s of wanted) {
      const used = w.perSink.get(s.name) ?? 0;
      if (used >= limits.maxPerMinutePerSink) {
        w.held.set(s.name, (w.held.get(s.name) ?? 0) + 1);
      } else {
        w.perSink.set(s.name, used + 1);
        ok.push(s);
      }
    }
    return ok;
  }

  /** Ends the current window and sends one summary to each sink that held alerts back. */
  private closeWindow(): void {
    const w = this.win;
    this.win = undefined;
    if (!w) return;
    w.cancel();
    for (const [name, n] of w.held) {
      const sink = this.d.sinks.find((s) => s.name === name);
      if (!sink || n === 0) continue;
      const summary: Alert = {
        level: "warn", key: "alerts-held", titleVi: "Cảnh báo bị giữ lại", titleEn: "Alerts held back",
        detailVi: `Đã có thêm ${n} cảnh báo bị giữ lại — xem Bảng điều khiển, mục Bảo trì, phần “Lỗi và cảnh báo gần đây”.${criticalNote(w.heldCritical.get(name)?.map((x) => x.vi), "Cảnh báo nghiêm trọng bị giữ lại")}`,
        detailEn: `${n} more alerts were held back — see the dashboard, Maintenance, “Recent errors and alerts”.${criticalNote(w.heldCritical.get(name)?.map((x) => x.en), "Critical alerts held back")}`,
        at: this.d.clock.now(),
      };
      this.track(
        sink.send(summary).then(
          () => {},
          (err: unknown) => this.d.log.warn({ sink: name, err: msgOf(err) }, "alert summary failed"),
        ),
      );
    }
  }

  /** Resolves when every send started so far has finished. */
  async flush(): Promise<void> {
    while (this.inflight.size > 0) await Promise.all([...this.inflight]);
  }

  /** The alerts since `since` that no digest has reported yet, oldest first. */
  digestItems(since: Date): AlertRow[] {
    const rows = this.d.db.prepare("SELECT * FROM alerts WHERE at >= ? AND digested_at IS NULL ORDER BY at, id").all(since.toISOString()) as Row[];
    return rows.map((r) => {
      const row = toRow(r);
      return row.repeatCount > 1 ? { ...row, titleVi: `${row.titleVi} (×${row.repeatCount})`, titleEn: `${row.titleEn} (×${row.repeatCount})` } : row;
    });
  }

  markDigested(ids: number[]): void {
    const stmt = this.d.db.prepare("UPDATE alerts SET digested_at = ? WHERE id = ?");
    const now = this.d.clock.now().toISOString();
    this.d.db.transaction(() => ids.forEach((id) => stmt.run(now, id)))();
  }

  /**
   * Raises the alerts the launcher wrote to `dir` while the bot was down, then deletes each file.
   * Contract: the launcher writes `<name>.json.tmp` and renames it to `<name>.json`, so a `.json` file is whole
   * (the `.json` filter skips `.tmp`). Defensively, a file that cannot be read is left for the next drain, and an
   * unparsable file written less than 10 s ago is skipped this time; only an older one moves to `dir/bad`.
   * One bad file never stops the others.
   */
  async drainPendingFiles(dir: string): Promise<void> {
    let names: string[];
    try {
      names = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile() && e.name.endsWith(".json")).map((e) => e.name).sort();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      throw err;
    }
    for (const name of names) {
      try {
        await this.drainOne(dir, name);
      } catch (err) {
        this.d.log.warn({ file: name, err: msgOf(err) }, "pending alert file left for the next drain");
      }
    }
  }

  private async drainOne(dir: string, name: string): Promise<void> {
    const file = join(dir, name);
    const [text, info] = await Promise.all([readFile(file, "utf8"), stat(file)]); // a read error leaves the file in place
    let parsed: z.infer<typeof pendingFileSchema>;
    try {
      parsed = pendingFileSchema.parse(JSON.parse(text));
    } catch {
      if (this.d.clock.now().getTime() - info.mtimeMs < FRESH_FILE_MS) return;
      this.d.log.warn({ file: name }, "pending alert file is malformed; moved to bad/");
      await mkdir(join(dir, "bad"), { recursive: true });
      await rename(file, join(dir, "bad", name));
      return;
    }
    // The launcher writes both languages; a file from an older launcher has only Vietnamese.
    this.raise({
      level: parsed.level, key: parsed.key, titleVi: parsed.titleVi, detailVi: parsed.detailVi,
      titleEn: parsed.titleEn ?? parsed.titleVi, detailEn: parsed.detailEn ?? parsed.detailVi, at: parsed.at ? new Date(parsed.at) : undefined,
    });
    await rm(file, { force: true });
  }

  /** Stores the alert, or counts it as a repeat. Returns the new row's id, or undefined for a repeat. */
  private store(a: AlertInput & { at: Date }): number | undefined {
    const from = new Date(a.at.getTime() - DEDUPE_MS).toISOString();
    const prior = this.d.db.prepare("SELECT id, level FROM alerts WHERE key = ? AND at > ? ORDER BY at DESC, id DESC").all(a.key, from) as { id: number; level: AlertLevel }[];
    // A higher level than anything already seen for this key in the hour is a new alert (warn, then critical).
    if (prior.length > 0 && Math.max(...prior.map((p) => RANK[p.level])) >= RANK[a.level]) {
      this.d.db.prepare("UPDATE alerts SET repeat_count = repeat_count + 1 WHERE id = ?").run(prior[0]!.id);
      return undefined;
    }
    const r = this.d.db
      .prepare("INSERT INTO alerts (at, level, key, title_vi, detail_vi, title_en, detail_en) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(a.at.toISOString(), a.level, a.key, a.titleVi, a.detailVi, a.titleEn, a.detailEn);
    return Number(r.lastInsertRowid);
  }

  private async deliver(id: number | null, alert: Alert, sinks: AlertSink[], attempt = 0): Promise<void> {
    const sent: string[] = [];
    const failed: AlertSink[] = [];
    await Promise.all(
      sinks.map(async (s) => {
        try {
          if ((await s.send(alert)) === "sent") {
            sent.push(s.name);
            this.noteOk(s.name);
          }
        } catch (err) {
          failed.push(s);
          this.noteError(s.name, err);
          this.d.log.warn({ sink: s.name, key: alert.key, err: msgOf(err) }, "alert sink failed");
        }
      }),
    );
    // A critical alert matters too much to lose to a short outage; it goes to Tri only, so a repeat does no harm.
    if (alert.level === "critical" && failed.length > 0) this.scheduleRetry(id, alert, failed, attempt);
    if (sent.length === 0 || id === null) return;
    try {
      const prior = (this.d.db.prepare("SELECT sent_to FROM alerts WHERE id = ?").get(id) as { sent_to: string } | undefined)?.sent_to ?? "";
      const all = new Set([...(prior === "" ? [] : prior.split(",")), ...sent]);
      this.d.db.prepare("UPDATE alerts SET sent_to = ? WHERE id = ?").run([...all].sort().join(","), id);
    } catch (err) {
      this.d.log.error({ key: alert.key, err: msgOf(err) }, "alert delivery could not be recorded");
    }
  }
}

/* eslint-disable @typescript-eslint/require-await -- stubs implement async interfaces */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase, type Db } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { EventBus } from "../events/bus.js";
import type { CoreEvents } from "../events/types.js";
import { coreMigrations } from "../settings/core-migrations.js";
import { alertFromTemplate } from "./alert-template.js";
import { Alerts, registerAlertSettings } from "./alerts.js";
import { EmailSink, TelegramSink, type Alert, type AlertSink, type MailTransport } from "./sinks.js";
import { SettingsRegistry } from "../settings/settings.js";

let now = new Date("2026-12-18T03:00:00Z");
let timers: { at: Date; fn: () => void }[] = [];
const clock = {
  now: () => now,
  sleep: async () => {},
  setTimer: (at: Date, fn: () => void) => {
    const t = { at, fn };
    timers.push(t);
    return () => void (timers = timers.filter((x) => x !== t));
  },
};
/** Moves the fake clock to `to` and runs the timers that are due. */
function advanceTo(to: Date): void {
  now = to;
  for (const t of timers.filter((x) => x.at <= to)) {
    timers = timers.filter((x) => x !== t);
    t.fn();
  }
}
let dir: string;
let db: Db;
let events: EventBus<CoreEvents>;
const logs: { warn: unknown[]; error: unknown[] } = { warn: [], error: [] };
const log = { info: () => {}, warn: (o: unknown) => void logs.warn.push(o), error: (o: unknown) => void logs.error.push(o) };

beforeEach(() => {
  now = new Date("2026-12-18T03:00:00Z");
  logs.warn = [];
  logs.error = [];
  timers = [];
  dir = mkdtempSync(join(tmpdir(), "linglot-alerts-"));
  db = openDatabase(join(dir, "a.db"));
  migrate(db, coreMigrations(), { clock, ownerOrder: ["core"] });
  events = new EventBus<CoreEvents>();
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function fakeSink(name: string, minLevel: "warn" | "critical", fail = false): AlertSink & { sent: Alert[] } {
  const sent: Alert[] = [];
  return {
    name, minLevel, sent,
    status: async () => "ok",
    send: async (a) => {
      if (fail) throw new Error("boom");
      sent.push(a);
      return "sent";
    },
  };
}
const input = (level: "info" | "warn" | "critical", key = "k1") => ({ level, key, titleVi: "Tiêu đề", detailVi: "Chi tiết", titleEn: "Title", detailEn: "Detail" });

describe("Alerts routing", () => {
  it("sends critical to every sink, warn to the Telegram-level sink only, info to none", async () => {
    const tg = fakeSink("telegram", "warn");
    const mail = fakeSink("email", "critical");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg, mail] });
    alerts.raise(input("critical", "c"));
    alerts.raise(input("warn", "w"));
    alerts.raise(input("info", "i"));
    await alerts.flush();
    expect(tg.sent.map((a) => a.key).sort()).toEqual(["c", "w"]);
    expect(mail.sent.map((a) => a.key)).toEqual(["c"]);
    const rows = alerts.digestItems(new Date(0));
    expect(rows.map((r) => [r.key, r.sentTo])).toEqual([["c", ["email", "telegram"]], ["w", ["telegram"]], ["i", []]]);
  });

  it("the 'Zalo is back' line (its template, raised at warn) reaches Telegram, like the critical alert before it", async () => {
    const tg = fakeSink("telegram", "warn");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg] });
    const templates = join(import.meta.dirname, "..", "..", "templates");
    alerts.raise({ level: "critical", key: "channel.needs-sign-in", ...alertFromTemplate(templates, "channel-needs-sign-in") });
    alerts.raise({ level: "warn", key: "channel.back", ...alertFromTemplate(templates, "channel-back") });
    await alerts.flush();
    expect(tg.sent.map((a) => [a.key, a.titleVi])).toEqual([["channel.needs-sign-in", "Zalo mất kết nối hơn 20 phút"], ["channel.back", "Zalo đã kết nối lại"]]);
    expect(tg.sent[1]?.detailVi).toContain("Không cần làm gì thêm.");
  });

  it("a failing sink is logged and does not block the other", async () => {
    const tg = fakeSink("telegram", "warn", true);
    const mail = fakeSink("email", "critical");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg, mail] });
    alerts.raise(input("critical"));
    await alerts.flush();
    expect(mail.sent).toHaveLength(1);
    expect(logs.warn).toHaveLength(1);
    expect(alerts.digestItems(new Date(0))[0]!.sentTo).toEqual(["email"]);
  });

  it("stores the same key once within an hour and counts the repeats", async () => {
    const tg = fakeSink("telegram", "warn");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg] });
    alerts.raise(input("warn"));
    now = new Date(now.getTime() + 59 * 60_000);
    alerts.raise(input("warn"));
    await alerts.flush();
    expect(tg.sent).toHaveLength(1);
    expect(alerts.digestItems(new Date(0))).toMatchObject([{ repeatCount: 2 }]);
    now = new Date(now.getTime() + 2 * 60_000);
    alerts.raise(input("warn"));
    await alerts.flush();
    expect(tg.sent).toHaveLength(2);
  });

  it("start() takes alerts from the event bus; raise never throws into the emitter", async () => {
    const tg = fakeSink("telegram", "warn");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg] });
    const stop = alerts.start();
    await events.emit("alert.raised", input("warn", "bus"));
    await alerts.flush();
    expect(tg.sent).toHaveLength(1);
    stop();
    await events.emit("alert.raised", input("warn", "after-stop"));
    expect(tg.sent).toHaveLength(1);
    db.close();
    expect(() => alerts.raise(input("warn", "closed"))).not.toThrow();
    expect(logs.error).toHaveLength(1);
    db = openDatabase(join(dir, "a.db"));
  });

  it("does not wait for a slow sink", () => {
    const slow: AlertSink = { name: "slow", minLevel: "warn", status: async () => "ok", send: () => new Promise(() => {}) };
    const alerts = new Alerts({ events, clock, db, log, sinks: [slow] });
    expect(() => alerts.raise(input("warn"))).not.toThrow();
  });

  it("keeps alerts across a restart for the digest, and marks them digested", () => {
    new Alerts({ events, clock, db, log, sinks: [] }).raise(input("info"));
    const again = new Alerts({ events, clock, db, log, sinks: [] });
    const items = again.digestItems(new Date(now.getTime() - 1000));
    expect(items).toHaveLength(1);
    expect(again.digestItems(new Date(now.getTime() + 1000))).toHaveLength(0);
    again.markDigested(items.map((i) => i.id));
    expect(again.digestItems(new Date(0))).toHaveLength(0);
  });
});

describe("drainPendingFiles", () => {
  it("raises each file once, deletes it, and moves a malformed file to bad/", async () => {
    const pending = join(dir, "pending");
    mkdirSync(pending);
    writeFileSync(join(pending, "1.json"), JSON.stringify({ level: "critical", key: "bot-down", titleVi: "Bot dừng", detailVi: "Bot không chạy", at: "2026-12-18T01:00:00Z" }));
    writeFileSync(join(pending, "2.json"), "{not json");
    writeFileSync(join(pending, "3.json"), JSON.stringify({ level: "loud", key: "x" }));
    const old = new Date(now.getTime() - 60_000);
    utimesSync(join(pending, "2.json"), old, old);
    utimesSync(join(pending, "3.json"), old, old);
    const mail = fakeSink("email", "critical");
    const alerts = new Alerts({ events, clock, db, log, sinks: [mail] });
    await alerts.drainPendingFiles(pending);
    await alerts.flush();
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.at.toISOString()).toBe("2026-12-18T01:00:00.000Z");
    expect(readdirSync(pending).sort()).toEqual(["bad"]);
    expect(readdirSync(join(pending, "bad")).sort()).toEqual(["2.json", "3.json"]);
    await alerts.drainPendingFiles(pending);
    await alerts.drainPendingFiles(join(dir, "missing"));
    expect(mail.sent).toHaveLength(1);
  });
});

describe("storm control", () => {
  it("caps sends per sink per minute, stores everything, and sends one summary", async () => {
    const tg = fakeSink("telegram", "warn");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg], limits: () => ({ maxPerMinute: 1000, maxPerMinutePerSink: 20, maxCriticalPerMinute: 10 }) });
    for (let i = 0; i < 100; i++) alerts.raise(input("warn", `loop-${i}`));
    await alerts.flush();
    expect(tg.sent).toHaveLength(20);
    expect(alerts.digestItems(new Date(0))).toHaveLength(100);
    advanceTo(new Date(now.getTime() + 60_000));
    await alerts.flush();
    expect(tg.sent).toHaveLength(21);
    expect(tg.sent[20]).toMatchObject({ detailVi: "Đã có thêm 80 cảnh báo bị giữ lại — xem Bảng điều khiển, mục Bảo trì, phần “Lỗi và cảnh báo gần đây”." });
    alerts.raise(input("warn", "next-window"));
    await alerts.flush();
    expect(tg.sent).toHaveLength(22);
  });

  it("a critical alert still goes out when warn noise has used the caps", async () => {
    const tg = fakeSink("telegram", "warn");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg] });
    for (let i = 0; i < 30; i++) alerts.raise(input("warn", `noise-${i}`));
    alerts.raise({ ...input("critical", "bot-down"), titleVi: "Bot dừng" });
    await alerts.flush();
    expect(tg.sent.filter((a) => a.level === "critical")).toHaveLength(1);
    expect(tg.sent.filter((a) => a.level === "warn")).toHaveLength(20);
  });

  it("caps critical alerts separately and names the held ones in the summary", async () => {
    const tg = fakeSink("telegram", "warn");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg] });
    for (let i = 0; i < 12; i++) alerts.raise({ ...input("critical", `c${i}`), titleVi: `Sự cố ${i}` });
    await alerts.flush();
    expect(tg.sent).toHaveLength(10);
    advanceTo(new Date(now.getTime() + 60_000));
    await alerts.flush();
    expect(tg.sent).toHaveLength(11);
    expect(tg.sent[10]!.detailVi).toBe("Đã có thêm 2 cảnh báo bị giữ lại — xem Bảng điều khiển, mục Bảo trì, phần “Lỗi và cảnh báo gần đây”.\nCảnh báo nghiêm trọng bị giữ lại: Sự cố 10; Sự cố 11");
  });

  it("applies the global cap across alerts", async () => {
    const tg = fakeSink("telegram", "warn");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg], limits: () => ({ maxPerMinute: 3, maxPerMinutePerSink: 20, maxCriticalPerMinute: 10 }) });
    for (let i = 0; i < 10; i++) alerts.raise(input("warn", `k${i}`));
    await alerts.flush();
    expect(tg.sent).toHaveLength(3);
    advanceTo(new Date(now.getTime() + 60_000));
    await alerts.flush();
    expect(tg.sent[3]!.detailVi).toContain("7 cảnh báo");
  });

  it("truncates a long detail when sending, not when storing", async () => {
    const tg = fakeSink("telegram", "warn");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg] });
    alerts.raise({ ...input("warn"), detailVi: "x".repeat(5000) });
    await alerts.flush();
    expect(tg.sent[0]!.detailVi).toHaveLength(3500);
    expect(alerts.digestItems(new Date(0))[0]!.detailVi).toHaveLength(5000);
  });

  it("a higher level for the same key within the hour is sent; (×N) shows in the digest", async () => {
    const tg = fakeSink("telegram", "warn");
    const mail = fakeSink("email", "critical");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg, mail] });
    alerts.raise(input("warn"));
    alerts.raise(input("warn"));
    alerts.raise(input("critical"));
    alerts.raise(input("critical"));
    await alerts.flush();
    expect(tg.sent.map((a) => a.level)).toEqual(["warn", "critical"]);
    expect(mail.sent).toHaveLength(1);
    const items = alerts.digestItems(new Date(0));
    expect(items.map((i) => i.titleVi)).toEqual(["Tiêu đề (×2)", "Tiêu đề (×2)"]);
  });
});

describe("drainPendingFiles, files still being written", () => {
  it("skips a fresh unparsable file, leaves unreadable ones, and carries on with the rest", async () => {
    const pending = join(dir, "pending2");
    mkdirSync(pending);
    writeFileSync(join(pending, "a-fresh.json"), '{"level": "cri');
    const fresh = new Date(now.getTime() - 1000);
    utimesSync(join(pending, "a-fresh.json"), fresh, fresh);
    writeFileSync(join(pending, "b.json.tmp"), JSON.stringify({ level: "warn", key: "tmp", titleVi: "t", detailVi: "d" }));
    mkdirSync(join(pending, "c-dir.json"));
    writeFileSync(join(pending, "d-ok.json"), JSON.stringify({ level: "warn", key: "ok", titleVi: "t", detailVi: "d" }));
    const alerts = new Alerts({ events, clock, db, log, sinks: [] });
    await alerts.drainPendingFiles(pending);
    expect(readdirSync(pending).sort()).toEqual(["a-fresh.json", "b.json.tmp", "c-dir.json"]);
    expect(alerts.digestItems(new Date(0)).map((r) => r.key)).toEqual(["ok"]);
  });
});

describe("TelegramSink", () => {
  const secrets: Record<string, string> = { TELEGRAM_BOT_TOKEN: "123:SECRET", TELEGRAM_CHAT_ID: "-100" };
  const getSecret = async (n: string) => secrets[n];
  const alert: Alert = { level: "warn", key: "k", titleVi: "Tiêu đề", detailVi: "Chi tiết", at: new Date() };

  it("posts plain text with an icon to sendMessage", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const sink = new TelegramSink({ getSecret, fetchImpl: fetchImpl });
    expect(await sink.send(alert)).toBe("sent");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.telegram.org/bot123:SECRET/sendMessage");
    expect(JSON.parse(init.body as string)).toEqual({ chat_id: "-100", text: "🟠 Tiêu đề\nChi tiết" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("is not configured without secrets: skips, logs once, status says so", async () => {
    const fetchImpl = vi.fn();
    const sink = new TelegramSink({ getSecret: async () => undefined, fetchImpl: fetchImpl, log });
    expect(await sink.status()).toBe("not configured");
    expect(await sink.send(alert)).toBe("skipped");
    expect(await sink.send(alert)).toBe("skipped");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(logs.warn).toHaveLength(1);
  });

  it("fails on HTTP 429 (rate limited)", async () => {
    const limited = new TelegramSink({ getSecret, fetchImpl: async () => new Response("{}", { status: 429, headers: { "retry-after": "5" } }) });
    await expect(limited.send(alert)).rejects.toThrow("HTTP 429");
  });

  it("fails on HTTP errors and never leaks the token", async () => {
    const bad = new TelegramSink({ getSecret, fetchImpl: async () => new Response("no", { status: 401 }) });
    await expect(bad.send(alert)).rejects.toThrow("HTTP 401");
    const down = new TelegramSink({ getSecret, fetchImpl: async () => { throw new Error("connect https://api.telegram.org/bot123:SECRET/x"); } });
    await expect(down.send(alert)).rejects.not.toThrow(/SECRET/);
  });
});

describe("EmailSink", () => {
  const getSecret = async (n: string) => (n === "SMTP_URL" ? "smtps://alerts%40linglot.test:p%40ss@smtp.linglot.test:465" : undefined);
  const alert: Alert = { level: "critical", key: "k", titleVi: "Sự cố", detailVi: "Chi tiết sự cố", at: new Date() };

  it("sends from the SMTP user to the configured recipients", async () => {
    const sendMail = vi.fn(async () => ({}));
    const factory = vi.fn((): MailTransport => ({ sendMail }));
    const sink = new EmailSink({ getSecret, getRecipients: () => ["tri@linglot.test"], transportFactory: factory });
    expect(await sink.send(alert)).toBe("sent");
    expect(await sink.send(alert)).toBe("sent");
    expect(factory).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledWith({ from: "alerts@linglot.test", to: ["tri@linglot.test"], subject: "[Linglot] Sự cố", text: "Chi tiết sự cố" });
  });

  it("is not configured without a URL or recipients", async () => {
    const factory = vi.fn();
    const noTo = new EmailSink({ getSecret, getRecipients: () => [], transportFactory: factory as never, log });
    expect(await noTo.status()).toBe("not configured");
    expect(await noTo.send(alert)).toBe("skipped");
    const noUrl = new EmailSink({ getSecret: async () => undefined, getRecipients: () => ["a@b.test"], transportFactory: factory as never });
    expect(await noUrl.send(alert)).toBe("skipped");
    expect(factory).not.toHaveBeenCalled();
  });

  it("sends a file as an attachment to the same recipients", async () => {
    const sendMail = vi.fn(async () => ({}));
    const sink = new EmailSink({ getSecret, getRecipients: () => ["tri@linglot.test"], transportFactory: () => ({ sendMail }) });
    expect(await sink.sendFile({ subject: "Báo lỗi", text: "Gói đính kèm", file: "C:/dữ liệu/b.zip", filename: "b.zip" })).toBe("sent");
    expect(sendMail).toHaveBeenCalledWith({ from: "alerts@linglot.test", to: ["tri@linglot.test"], subject: "Báo lỗi", text: "Gói đính kèm", attachments: [{ filename: "b.zip", path: "C:/dữ liệu/b.zip" }] });
    const none = new EmailSink({ getSecret: async () => undefined, getRecipients: () => ["a@b.test"], transportFactory: () => ({ sendMail }) });
    expect(await none.sendFile({ subject: "s", text: "t", file: "f", filename: "f" })).toBe("skipped");
  });

  it("hides the password when the transport fails", async () => {
    const sink = new EmailSink({ getSecret, getRecipients: () => ["a@b.test"], transportFactory: () => ({ sendMail: async () => { throw Object.assign(new Error("auth failed for smtps://u:p%40ss@h"), { code: "EAUTH" }); } }) });
    await expect(sink.send(alert)).rejects.toThrow("E-mail send failed (EAUTH)");
  });
});

describe("alert settings", () => {
  it("emailTo defaults to an empty list", () => {
    const s = new SettingsRegistry(db, { now: () => now, logger: { warn: () => {} } });
    registerAlertSettings(s);
    expect(s.effective<{ emailTo: string[] }>("alerts").emailTo).toEqual([]);
    s.setOverride("alerts", "emailTo", ["tri@linglot.test"], "test", "t");
    expect(s.effective<{ emailTo: string[] }>("alerts").emailTo).toEqual(["tri@linglot.test"]);
  });
});

/** The test database, except that every write to `alerts` throws as a full disk does. */
function fullDisk(real: Db): Db {
  return new Proxy(real, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sql: string) => {
          if (/^\s*(INSERT|UPDATE)/i.test(sql)) throw Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" });
          return target.prepare(sql);
        };
      }
      const v: unknown = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

describe("an alert the database cannot hold (full disk, busy database)", () => {
  it("still goes to the sinks, critical and warn, and info does not", async () => {
    const tg = fakeSink("telegram", "warn");
    const mail = fakeSink("email", "critical");
    const alerts = new Alerts({ events, clock, db: fullDisk(db), log, sinks: [tg, mail] });
    alerts.raise(input("critical", "backup.failed"));
    alerts.raise(input("warn", "w"));
    alerts.raise(input("info", "i"));
    await alerts.flush();
    expect(tg.sent.map((a) => a.key).sort()).toEqual(["backup.failed", "w"]);
    expect(mail.sent.map((a) => a.key)).toEqual(["backup.failed"]);
    expect(logs.error.length).toBeGreaterThan(0);
  });

  it("sends the same key at most once an hour, so a broken database cannot flood Telegram", async () => {
    const tg = fakeSink("telegram", "warn");
    const alerts = new Alerts({ events, clock, db: fullDisk(db), log, sinks: [tg] });
    alerts.raise(input("critical", "k"));
    alerts.raise(input("critical", "k"));
    now = new Date(now.getTime() + 30 * 60_000);
    alerts.raise(input("critical", "k"));
    await alerts.flush();
    expect(tg.sent).toHaveLength(1);
    now = new Date(now.getTime() + 31 * 60_000);
    alerts.raise(input("critical", "k"));
    await alerts.flush();
    expect(tg.sent).toHaveLength(2);
  });
});

/** A sink that fails while `down` is true. */
function flakySink(name: string, minLevel: "warn" | "critical"): AlertSink & { sent: Alert[]; down: boolean } {
  const s = {
    name, minLevel, sent: [] as Alert[], down: true,
    status: async () => "ok" as const,
    send: async (a: Alert) => {
      if (s.down) throw new Error("Telegram answered HTTP 401");
      s.sent.push(a);
      return "sent" as const;
    },
  };
  return s;
}

describe("alert channel health and retries", () => {
  it("a critical alert that failed is sent again on a backoff, and recorded as sent once it goes", async () => {
    const tg = flakySink("telegram", "warn");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg] });
    alerts.raise(input("critical", "zalo.takeover"));
    await alerts.flush();
    expect(tg.sent).toHaveLength(0);
    advanceTo(new Date(now.getTime() + 60_000));
    await alerts.flush();
    expect(tg.sent).toHaveLength(0); // still down: tried again, failed again
    tg.down = false;
    advanceTo(new Date(now.getTime() + 5 * 60_000));
    await alerts.flush();
    expect(tg.sent.map((a) => a.key)).toEqual(["zalo.takeover"]);
    expect(alerts.digestItems(new Date(0))[0]!.sentTo).toEqual(["telegram"]);
    advanceTo(new Date(now.getTime() + 3 * 3_600_000));
    await alerts.flush();
    expect(tg.sent).toHaveLength(1); // sent once, never again
  });

  it("a warning that failed is not retried", async () => {
    const tg = flakySink("telegram", "warn");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg] });
    alerts.raise(input("warn", "w"));
    await alerts.flush();
    tg.down = false;
    advanceTo(new Date(now.getTime() + 3_600_000));
    await alerts.flush();
    expect(tg.sent).toHaveLength(0);
  });

  it("after a restart, a critical alert of the last day that reached nobody is sent again", async () => {
    const tg = flakySink("telegram", "warn");
    const first = new Alerts({ events, clock, db, log, sinks: [tg] });
    first.raise(input("critical", "db.full"));
    await first.flush();
    first.stop();
    tg.down = false;
    const again = new Alerts({ events, clock, db, log, sinks: [tg] });
    again.start();
    advanceTo(new Date(now.getTime() + 60_000));
    await again.flush();
    expect(tg.sent.map((a) => a.key)).toEqual(["db.full"]);
    expect(again.digestItems(new Date(0))[0]!.sentTo).toEqual(["telegram"]);
  });

  it("remembers for each sink when it last worked and its last error", async () => {
    const tg = flakySink("telegram", "warn");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg] });
    expect(alerts.sinkHealth()).toEqual([{ name: "telegram", lastOkAt: undefined, lastError: undefined }]);
    alerts.raise(input("warn", "a"));
    await alerts.flush();
    expect(alerts.sinkHealth()[0]).toMatchObject({ lastOkAt: undefined, lastError: { at: now, message: "Telegram answered HTTP 401" } });
    tg.down = false;
    const later = new Date(now.getTime() + 60_000);
    now = later;
    alerts.raise(input("warn", "b"));
    await alerts.flush();
    expect(alerts.sinkHealth()[0]).toMatchObject({ lastOkAt: later, lastError: undefined });
    // A restart still knows when it last worked (from the stored alerts).
    expect(new Alerts({ events, clock, db, log, sinks: [tg] }).sinkHealth()[0]!.lastOkAt).toEqual(later);
  });

  it("sendTest sends one test alert to every sink, puts nothing in a digest, and reports each result", async () => {
    const tg = flakySink("telegram", "warn");
    const mail = fakeSink("email", "critical");
    const off: AlertSink = { name: "off", minLevel: "critical", status: async () => "not configured", send: async () => "skipped" };
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg, mail, off] });
    expect(await alerts.sendTest()).toEqual([
      { name: "telegram", result: "failed", error: "Telegram answered HTTP 401" },
      { name: "email", result: "sent" },
      { name: "off", result: "skipped" },
    ]);
    expect(mail.sent[0]).toMatchObject({ key: "alerts.test" });
    expect(alerts.digestItems(new Date(0))).toEqual([]);
    expect(alerts.sinkHealth()[0]!.lastError?.message).toBe("Telegram answered HTTP 401");
  });

  it("a test alert that got through is still known after a restart; one that failed records nothing", async () => {
    const tg = flakySink("telegram", "warn");
    const alerts = new Alerts({ events, clock, db, log, sinks: [tg] });
    await alerts.sendTest("telegram");
    expect(new Alerts({ events, clock, db, log, sinks: [tg] }).sinkHealth()[0]!.lastOkAt).toBeUndefined();
    tg.down = false;
    const later = new Date(now.getTime() + 60_000);
    now = later;
    expect(await alerts.sendTest("telegram")).toEqual([{ name: "telegram", result: "sent" }]);
    // The restarted bot reads it back from the stored row (already digested, so no digest repeats it).
    const restarted = new Alerts({ events, clock, db, log, sinks: [tg] });
    expect(restarted.sinkHealth()[0]).toMatchObject({ lastOkAt: later, lastError: undefined });
    expect(restarted.digestItems(new Date(0))).toEqual([]);
  });
});

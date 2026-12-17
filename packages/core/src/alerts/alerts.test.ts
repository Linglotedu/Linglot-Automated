/* eslint-disable @typescript-eslint/require-await -- stubs implement async interfaces */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase, type Db } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { EventBus } from "../events/bus.js";
import type { CoreEvents } from "../events/types.js";
import { coreMigrations } from "../settings/core-migrations.js";
import { Alerts, registerAlertSettings } from "./alerts.js";
import { EmailSink, TelegramSink, type Alert, type AlertSink, type MailTransport } from "./sinks.js";
import { SettingsRegistry } from "../settings/settings.js";

let now = new Date("2026-12-18T03:00:00Z");
const clock = { now: () => now, sleep: async () => {}, setTimer: () => () => {} };
let dir: string;
let db: Db;
let events: EventBus<CoreEvents>;
const logs: { warn: unknown[]; error: unknown[] } = { warn: [], error: [] };
const log = { info: () => {}, warn: (o: unknown) => void logs.warn.push(o), error: (o: unknown) => void logs.error.push(o) };

beforeEach(() => {
  now = new Date("2026-12-18T03:00:00Z");
  logs.warn = [];
  logs.error = [];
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
const input = (level: "info" | "warn" | "critical", key = "k1") => ({ level, key, titleVi: "Tiêu đề", detailVi: "Chi tiết" });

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

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { coreMigrations } from "../settings/core-migrations.js";
import { measureClockDrift } from "./clock-drift.js";
import { formatDoctor, runDoctor, type DoctorSecrets } from "./doctor.js";
import { Heartbeat, heartbeatAgeMs, readHeartbeat, writeHeartbeat, type HealthStatus } from "./heartbeat.js";
import { purgeFilesOlderThan } from "./maintenance.js";
import { copyDatabase, preMigrateBackupFile, prunePreMigrateBackups } from "./self-test.js";

const T0 = new Date("2026-12-18T03:00:00Z");
let dir: string;
let now: Date;
let timers: { at: Date; fn: () => void; live: boolean }[];
const clock = {
  now: () => now,
  sleep: () => Promise.resolve(),
  setTimer(at: Date, fn: () => void) {
    const t = { at, fn, live: true };
    timers.push(t);
    return () => void (t.live = false);
  },
};
function advance(ms: number): void {
  const until = now.getTime() + ms;
  for (;;) {
    const next = timers.filter((t) => t.live && t.at.getTime() <= until).sort((a, b) => a.at.getTime() - b.at.getTime())[0];
    if (!next) break;
    next.live = false;
    now = next.at;
    next.fn();
  }
  now = new Date(until);
}

const status = (over: Partial<HealthStatus> = {}): Omit<HealthStatus, "at"> => ({
  version: "0.1.0", pid: 42, phase: "running", channel: { connected: true }, queue: { queued: 0, drafts: 0 }, features: { loaded: [], failed: [] }, ...over,
});
const dateFetch = (date: string | null): typeof fetch =>
  () => Promise.resolve(new Response(null, { headers: date ? { date } : {} }));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dữ liệu thử nghiệm-"));
  now = T0;
  timers = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("heartbeat", () => {
  it("writes at once, then every 30 s, and stops", () => {
    const file = join(dir, "health.json");
    let phase: HealthStatus["phase"] = "starting";
    const hb = new Heartbeat({ file, clock, snapshot: () => status({ phase }) });
    hb.start();
    expect(readHeartbeat(file)).toMatchObject({ at: T0.toISOString(), phase: "starting", pid: 42 });
    phase = "running";
    advance(29_000);
    expect(readHeartbeat(file)?.phase).toBe("starting");
    advance(1_000);
    expect(readHeartbeat(file)).toMatchObject({ at: new Date(T0.getTime() + 30_000).toISOString(), phase: "running" });
    hb.stop();
    advance(60_000);
    expect(readHeartbeat(file)?.at).toBe(new Date(T0.getTime() + 30_000).toISOString());
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it("reports the age of the last beat, and nothing when there is none", () => {
    const file = join(dir, "health.json");
    expect(heartbeatAgeMs(file, T0)).toBeUndefined();
    writeHeartbeat(file, { at: T0.toISOString(), ...status() });
    expect(heartbeatAgeMs(file, new Date(T0.getTime() + 90_000))).toBe(90_000);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ version: "0.1.0" });
  });
});

describe("pre-migration copies", () => {
  it("names them by time and keeps the newest 5", () => {
    expect(preMigrateBackupFile(dir, T0)).toBe(join(dir, "backups", "pre-migrate-20261218-030000.sqlite"));
    for (let i = 1; i <= 7; i++) writeFileSync(join(dir, "backups", `pre-migrate-20261218-03000${i}.sqlite`), "x");
    writeFileSync(join(dir, "backups", "linglot-20261218-023000.tar.gz"), "x");
    prunePreMigrateBackups(dir);
    expect(readdirSync(join(dir, "backups")).sort()).toEqual([
      "linglot-20261218-023000.tar.gz", ...[3, 4, 5, 6, 7].map((i) => `pre-migrate-20261218-03000${i}.sqlite`),
    ]);
  });
});

describe("copyDatabase", () => {
  it("writes a complete copy under the final name and leaves no temporary file", async () => {
    const src = join(dir, "live.sqlite");
    const db = openDatabase(src);
    db.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('hello')");
    db.close();
    await copyDatabase(src, join(dir, "copy.sqlite"));
    const copy = openDatabase(join(dir, "copy.sqlite"));
    expect(copy.prepare("SELECT v FROM t").get()).toEqual({ v: "hello" });
    copy.close();
    expect(readdirSync(dir).filter((n) => n.includes(".tmp"))).toEqual([]);
  });

  it("never leaves a file under the final name when the copy fails", async () => {
    writeFileSync(join(dir, "not-a-db.sqlite"), "this is not sqlite at all, just text that is long enough to read");
    await expect(copyDatabase(join(dir, "not-a-db.sqlite"), join(dir, "copy.sqlite"))).rejects.toThrow();
    expect(existsSync(join(dir, "copy.sqlite"))).toBe(false);
    expect(readdirSync(dir).filter((n) => n.startsWith("copy"))).toEqual([]);
  });
});

describe("clock drift", () => {
  it("measures the local clock against the Date header", async () => {
    const r = await measureClockDrift({ fetchImpl: dateFetch(new Date(T0.getTime() - 5 * 60_000).toUTCString()), clock });
    expect(r).toEqual({ ok: true, driftMs: 5 * 60_000 });
  });

  it("reports a missing header or a network error instead of throwing", async () => {
    expect(await measureClockDrift({ fetchImpl: dateFetch(null), clock })).toEqual({ ok: false, error: "no Date header" });
    const broken = (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch;
    expect(await measureClockDrift({ fetchImpl: broken, clock })).toEqual({ ok: false, error: "offline" });
  });
});

describe("purgeFilesOlderThan", () => {
  it("deletes only matching files older than the limit, in sub-folders too", async () => {
    mkdirSync(join(dir, "a", "b"), { recursive: true });
    const old = new Date(T0.getTime() - 100 * 86_400_000);
    for (const [name, at] of [["a/b/old.log", old], ["a/new.log", T0], ["a/old.txt", old]] as const) {
      writeFileSync(join(dir, name), "x");
      utimesSync(join(dir, name), at, at);
    }
    expect(await purgeFilesOlderThan(dir, 90, clock, (n) => n.endsWith(".log"))).toBe(1);
    expect([existsSync(join(dir, "a/b/old.log")), existsSync(join(dir, "a/new.log")), existsSync(join(dir, "a/old.txt"))]).toEqual([false, true, true]);
    expect(await purgeFilesOlderThan(join(dir, "missing"), 1, clock)).toBe(0);
  });
});

describe("doctor", () => {
  const secrets = (values: Record<string, string>, metas: Record<string, { setAt: string; expiresAt?: string; unreadable?: true }> = {}): DoctorSecrets => ({
    get: (n) => Promise.resolve(values[n]),
    meta: (n) => Promise.resolve(metas[n] ?? (values[n] ? { setAt: T0.toISOString() } : undefined)),
  });

  it("passes a healthy data folder", async () => {
    mkdirSync(join(dir, "db"));
    const db = openDatabase(join(dir, "db", "linglot.sqlite"));
    migrate(db, coreMigrations(), { clock, ownerOrder: ["core"] });
    db.close();
    writeHeartbeat(join(dir, "health.json"), { at: new Date(T0.getTime() - 20_000).toISOString(), ...status() });
    mkdirSync(join(dir, "backups"));
    writeFileSync(join(dir, "backups", "linglot-20261218-023000.tar.gz"), "x");
    utimesSync(join(dir, "backups", "linglot-20261218-023000.tar.gz"), new Date(T0.getTime() - 3_600_000), new Date(T0.getTime() - 3_600_000));
    const lines = await runDoctor({
      dataDir: dir, clock, fetchImpl: dateFetch(T0.toUTCString()),
      hostChecks: () => Promise.resolve([{ ok: true, messageVi: "Dịch vụ đang chạy." }]),
      secrets: secrets(
        { AI_GROQ_KEY: "k", TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "c", SMTP_URL: "smtp://a@b", GITHUB_READ_TOKEN: "g" },
        { GITHUB_READ_TOKEN: { setAt: T0.toISOString(), expiresAt: "2027-06-01" } },
      ),
      settingsProblems: () => Promise.resolve([]),
    });
    expect(lines.filter((l) => l.status !== "ok")).toEqual([]);
    expect(formatDoctor(lines)).toContain("✓ Cơ sở dữ liệu nguyên vẹn.");
  });

  it("flags a stale heartbeat, an old backup, an expiring token, a bad override, a missing passphrase and clock drift", async () => {
    writeHeartbeat(join(dir, "health.json"), { at: new Date(T0.getTime() - 10 * 60_000).toISOString(), ...status() });
    mkdirSync(join(dir, "backups"));
    writeFileSync(join(dir, "backups", "linglot-20261210-023000.tar.gz"), "x");
    utimesSync(join(dir, "backups", "linglot-20261210-023000.tar.gz"), new Date(T0.getTime() - 8 * 86_400_000), new Date(T0.getTime() - 8 * 86_400_000));
    const lines = await runDoctor({
      dataDir: dir, clock, fetchImpl: dateFetch(new Date(T0.getTime() + 10 * 60_000).toUTCString()), backupCopyDir: "E:\\sao lưu",
      secrets: secrets({ GITHUB_READ_TOKEN: "g" }, { GITHUB_READ_TOKEN: { setAt: T0.toISOString(), expiresAt: "2027-01-05" } }),
      settingsProblems: () => Promise.resolve([{ scope: "outbox", path: "x", classId: "", problem: "invalid", messageVi: "Cài đặt \"outbox.x\" sai.", messageEn: "Setting \"outbox.x\" is wrong." }]),
    });
    const text = formatDoctor(lines);
    expect(text).toContain("✗ Nhịp tim cuối cách đây 10 phút");
    expect(text).toContain("✗ Bản sao lưu mới nhất đã 8 ngày");
    expect(text).toContain("! Token GitHub hết hạn sau 18 ngày");
    expect(text).toContain("✗ Cài đặt \"outbox.x\" sai.");
    expect(text).toContain("✗ Đã chọn thư mục sao lưu ngoài máy nhưng thiếu mật khẩu");
    expect(text).toContain("! Đồng hồ máy chậm 10 phút.");
    expect(text).toContain("! Chưa có cơ sở dữ liệu");
  });
});

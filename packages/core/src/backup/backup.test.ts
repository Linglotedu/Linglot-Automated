/* eslint-disable @typescript-eslint/require-await -- stubs implement async interfaces */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as tar from "tar";
import type { AlertInput } from "../alerts/alerts.js";
import { openDatabase, type Db } from "../db/database.js";
import { createBackup, isMoved, prepareMove, restoreBackup, type MoveHost } from "./backup.js";
import { decryptFile, encryptFile, WrongPassphraseError } from "./crypto.js";
import { createNightlyBackup } from "./nightly.js";

let root: string;
let src: string;
let dest: string;
let db: Db;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "linglot dữ liệu thử nghiệm-"));
  src = join(root, "nguồn dữ liệu");
  dest = join(root, "đích dữ liệu");
  mkdirSync(join(src, "db"), { recursive: true });
  mkdirSync(join(src, "config"), { recursive: true });
  mkdirSync(join(src, "zalo"), { recursive: true });
  writeFileSync(join(src, "config", "machine.yaml"), "host: dev\nadmins: [u1]\n");
  writeFileSync(join(src, "config", "secrets.enc"), "SECRET-BLOB");
  writeFileSync(join(src, "config", "admin-token"), "TOKEN");
  writeFileSync(join(src, "zalo", "session.json"), '{"s":1}');
  db = openDatabase(join(src, "db", "linglot.sqlite"));
  db.exec("create table t(id integer primary key, v text)");
  for (let i = 0; i < 50; i++) db.prepare("insert into t(v) values (?)").run(`Nguyễn Văn ${i}`);
});
afterEach(() => {
  if (db.open) db.close();
  rmSync(root, { recursive: true, force: true });
});

const testClock = { now: () => new Date("2026-01-01T00:00:00Z"), sleep: async () => {}, setTimer: () => () => {} };
const count = (file: string): number => {
  const d = openDatabase(file);
  try { return (d.prepare("select count(*) c from t").get() as { c: number }).c; } finally { d.close(); }
};
function fakeHost(calls: string[], secrets: Record<string, string> = { A: "1" }): MoveHost & { imported: Record<string, string>[] } {
  const imported: Record<string, string>[] = [];
  return {
    imported,
    secretsExport: async () => { calls.push("export"); return secrets; },
    secretsImport: async (v) => { calls.push("import"); imported.push(v); },
    disableService: async () => { calls.push(`disable:moved=${isMoved(src)}`); },
    stopService: async () => { calls.push(`stop:moved=${isMoved(src)}`); },
  };
}
const leftovers = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).filter((n) => n.startsWith(".")) : []);

describe("backup and restore", () => {
  it("round-trips db rows and config in a path with spaces and Vietnamese, without secrets", async () => {
    const out = join(root, "bản sao", "b.tar.gz");
    const r = await createBackup({ dataDir: src, outFile: out, includeMedia: false, db, clock: testClock });
    expect(r.bytes).toBeGreaterThan(0);
    await restoreBackup({ file: out, dataDir: dest });
    expect(count(join(dest, "db", "linglot.sqlite"))).toBe(50);
    expect(readFileSync(join(dest, "config", "machine.yaml"), "utf8")).toBe("host: dev\nadmins: [u1]\n");
    expect(readFileSync(join(dest, "zalo", "session.json"), "utf8")).toBe('{"s":1}');
    expect(existsSync(join(dest, "config", "secrets.enc"))).toBe(false);
    expect(existsSync(join(dest, "config", "admin-token"))).toBe(false);
    expect(leftovers(dest)).toEqual([]);
    expect(leftovers(src)).toEqual([]);
  });

  it("refuses to overwrite an existing database unless forced", async () => {
    const out = join(root, "b.tar.gz");
    await createBackup({ dataDir: src, outFile: out, includeMedia: false, db, clock: testClock });
    await expect(restoreBackup({ file: out, dataDir: src })).rejects.toThrow(/--force/);
    db.close();
    await restoreBackup({ file: out, dataDir: src, force: true });
    expect(count(join(src, "db", "linglot.sqlite"))).toBe(50);
    expect(readFileSync(join(src, "config", "secrets.enc"), "utf8")).toBe("SECRET-BLOB");
  });

  it("includes media only when asked", async () => {
    mkdirSync(join(src, "media"));
    writeFileSync(join(src, "media", "a.jpg"), "x");
    const out = join(root, "m.tar.gz");
    await createBackup({ dataDir: src, outFile: out, includeMedia: true, db, clock: testClock });
    await restoreBackup({ file: out, dataDir: dest });
    expect(existsSync(join(dest, "media", "a.jpg"))).toBe(true);
  });
});

describe("encryption", () => {
  it("round-trips and rejects a wrong passphrase, leaving no output", async () => {
    const plain = join(root, "p.bin");
    writeFileSync(plain, "xin chào ".repeat(1000));
    const enc = join(root, "p.enc");
    await encryptFile(plain, enc, "đúng mật khẩu");
    expect(readFileSync(enc).subarray(0, 6).toString()).toBe("LGLBK1");
    await decryptFile(enc, join(root, "ok.bin"), "đúng mật khẩu");
    expect(readFileSync(join(root, "ok.bin"), "utf8")).toBe("xin chào ".repeat(1000));
    await expect(decryptFile(enc, join(root, "bad.bin"), "sai")).rejects.toBeInstanceOf(WrongPassphraseError);
    expect(existsSync(join(root, "bad.bin"))).toBe(false);
  });
});

describe("prepareMove", () => {
  it("writes MOVED.txt before disable, then stops last; archive restores with secrets re-imported", async () => {
    const calls: string[] = [];
    const host = fakeHost(calls, { ZALO_KEY: "abc", BACKUP_PASSPHRASE: "p" });
    const file = await prepareMove({ clock: testClock, dataDir: src, db, host, passphrase: "mật khẩu chuyển máy" });
    expect(calls).toEqual(["export", "disable:moved=true", "stop:moved=true"]);
    expect(isMoved(src)).toBe(true);
    expect(leftovers(src)).toEqual([]);

    const calls2: string[] = [];
    const host2 = fakeHost(calls2);
    await restoreBackup({ file, dataDir: dest, passphrase: "mật khẩu chuyển máy", host: host2 });
    expect(host2.imported).toEqual([{ ZALO_KEY: "abc", BACKUP_PASSPHRASE: "p" }]);
    expect(count(join(dest, "db", "linglot.sqlite"))).toBe(50);
    expect(existsSync(join(dest, "secrets.json"))).toBe(false);
    expect(leftovers(dest)).toEqual([]);
    expect(isMoved(dest)).toBe(false);
  });

  it("wrong passphrase on restore writes nothing", async () => {
    const file = await prepareMove({ clock: testClock, dataDir: src, db, host: fakeHost([]), passphrase: "mật khẩu chuyển máy" });
    await expect(restoreBackup({ file, dataDir: dest, passphrase: "sai sai sai sai", host: fakeHost([]) })).rejects.toThrow(/Mật khẩu không đúng/);
    await expect(restoreBackup({ file, dataDir: dest, host: fakeHost([]) })).rejects.toThrow(/mật khẩu/i);
    expect(readdirSync(dest)).toEqual([]);
  });

  it("requires a passphrase and does nothing without one", async () => {
    const calls: string[] = [];
    await expect(prepareMove({ clock: testClock, dataDir: src, db, host: fakeHost(calls), passphrase: "" })).rejects.toThrow();
    expect(calls).toEqual([]);
    expect(isMoved(src)).toBe(false);
  });

  it("the archive's secrets never sit in plaintext inside a plain tar", async () => {
    const file = await prepareMove({ clock: testClock, dataDir: src, db, host: fakeHost([], { K: "TOPSECRETVALUE" }), passphrase: "mật khẩu chuyển máy" });
    expect(readFileSync(file).includes("TOPSECRETVALUE")).toBe(false);
    const names: string[] = [];
    await decryptFile(file, join(root, "x.tgz"), "mật khẩu chuyển máy");
    await tar.list({ file: join(root, "x.tgz"), onReadEntry: (e) => names.push(e.path) });
    expect(names).toContain("secrets.json");
  });
});

describe("nightly backup", () => {
  let now: Date;
  const clock = { now: () => now, sleep: async () => {}, setTimer: () => () => {} };
  const alerts: AlertInput[] = [];
  const log = { info() {}, warn() {}, error() {} };
  beforeEach(() => { now = new Date("2026-01-01T20:00:00Z"); alerts.length = 0; });

  it("excludes secrets, keeps exactly 30, copies encrypted off-site", async () => {
    const copy = join(root, "ngoài máy");
    const n = createNightlyBackup({ dataDir: src, db, clock, log, alerts: { raise: (a) => alerts.push(a) }, backupCopyDir: () => copy, getSecret: async () => "off-site-pass" });
    for (let i = 0; i < 33; i++) { now = new Date(now.getTime() + 86_400_000); await n.run(); }
    const dir = join(src, "backups");
    expect(readdirSync(dir)).toHaveLength(30);
    expect(readdirSync(copy)).toHaveLength(30);
    const newest = readdirSync(dir).sort().at(-1)!;
    const names: string[] = [];
    await tar.list({ file: join(dir, newest), onReadEntry: (e) => names.push(e.path) });
    expect(names).not.toContain("secrets.json");
    expect(names.some((p) => p.includes("secrets.enc"))).toBe(false);
    await decryptFile(join(copy, readdirSync(copy).sort().at(-1)!), join(root, "o.tgz"), "off-site-pass");
    expect(alerts).toEqual([]);
    expect(n.job.id).toBe("nightly-backup");
    expect(n.job.schedule({})).toEqual({ cron: "30 2 * * *" });
  }, 60_000);

  it("skips the off-site copy and warns once when the passphrase is missing", async () => {
    const copy = join(root, "ngoài máy");
    const n = createNightlyBackup({ dataDir: src, db, clock, log, alerts: { raise: (a) => alerts.push(a) }, backupCopyDir: () => copy, getSecret: async () => undefined });
    await n.run();
    now = new Date(now.getTime() + 86_400_000);
    await n.run();
    expect(existsSync(copy)).toBe(false);
    expect(alerts.filter((a) => a.key === "backup.offsite.no-passphrase")).toHaveLength(1);
  });
});

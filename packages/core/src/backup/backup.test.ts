/* eslint-disable @typescript-eslint/require-await -- stubs implement async interfaces */
import { existsSync, mkdirSync, utimesSync, symlinkSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as tar from "tar";
import type { AlertInput } from "../alerts/alerts.js";
import { openDatabase, type Db } from "../db/database.js";
import type { Kept } from "../features/feature.js";
import { ADMIN_PASSWORD_FILE, ADMIN_RESET_CODE_FILE, createBackup, EXCLUDED_CONFIG, prepareMove, restoreBackup, sweepStaging, type MoveHost } from "./backup.js";
import { isMoved } from "./moved.js";
import { decryptFile, encryptFile, WrongPassphraseError } from "./crypto.js";
import { createNightlyBackup } from "./nightly.js";
import { loadMachineConfig } from "../settings/machine-config.js";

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

const realClock = { now: () => new Date(), sleep: async () => {}, setTimer: () => () => {} };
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
  };
}
const leftovers = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).filter((n) => n.startsWith(".")) : []);

describe("backup and restore", () => {
  it("keeps this computer's own values (admin port, host, backup copy folder) when it restores another computer's machine.yaml", async () => {
    writeFileSync(join(src, "config", "machine.yaml"), "host: linux-docker\nadmins: [u1]\ncontrolGroupId: g-ctl\nbackupCopyDir: E:\\old\n");
    const out = join(root, "b.tar.gz");
    await createBackup({ dataDir: src, outFile: out, includeMedia: false, db, clock: testClock });
    mkdirSync(join(dest, "config"), { recursive: true });
    writeFileSync(join(dest, "config", "machine.yaml"), "host: linux-docker\nadminPort: 47801\nbackupCopyDir: F:\\here\ncontrolGroupId: g-old\n");
    await restoreBackup({ clock: realClock, file: out, dataDir: dest });
    const m = loadMachineConfig(dest);
    expect(m.adminPort).toBe(47801);
    expect(m.backupCopyDir).toBe("F:\\here");
    expect(m.host).toBe("linux-docker");
    expect(m.controlGroupId).toBe("g-ctl");
    expect(m.admins).toEqual(["u1"]);
    // The reverse: the source had its own port, this computer has none, so the default stays.
    writeFileSync(join(src, "config", "machine.yaml"), "host: linux-docker\nadminPort: 47801\n");
    await createBackup({ dataDir: src, outFile: out, includeMedia: false, db, clock: testClock });
    writeFileSync(join(dest, "config", "machine.yaml"), "host: linux-docker\n");
    await restoreBackup({ clock: realClock, file: out, dataDir: dest, force: true });
    expect(loadMachineConfig(dest).adminPort).toBe(47800);
  });

  it("never packs or restores the machine's own files: dashboard password, reset code, secrets and their key", async () => {
    for (const f of EXCLUDED_CONFIG) writeFileSync(join(src, "config", f), `SRC-${f}`);
    expect([...EXCLUDED_CONFIG]).toEqual(expect.arrayContaining([ADMIN_PASSWORD_FILE, ADMIN_RESET_CODE_FILE, "secrets.json", "secrets.key"]));
    const out = join(root, "b.tar.gz");
    await createBackup({ dataDir: src, outFile: out, includeMedia: false, db, clock: testClock });
    const names: string[] = [];
    await tar.t({ file: out, onReadEntry: (e) => void names.push(e.path) });
    for (const f of EXCLUDED_CONFIG) expect(names.some((n) => n.endsWith(`config/${f}`))).toBe(false);
    // An archive that carries them anyway (made by hand) leaves this machine's own files alone.
    const st = mkdtempSync(join(root, "st-"));
    await tar.x({ file: out, cwd: st });
    for (const f of EXCLUDED_CONFIG) writeFileSync(join(st, "config", f), "FROM-ARCHIVE");
    const forged = join(root, "forged.tar.gz");
    await tar.c({ gzip: true, file: forged, cwd: st }, readdirSync(st));
    mkdirSync(join(dest, "config"), { recursive: true });
    writeFileSync(join(dest, "config", ADMIN_PASSWORD_FILE), "MINE");
    await restoreBackup({ clock: realClock, file: forged, dataDir: dest, force: true });
    expect(readFileSync(join(dest, "config", ADMIN_PASSWORD_FILE), "utf8")).toBe("MINE");
    for (const f of [ADMIN_RESET_CODE_FILE, "secrets.json", "secrets.key"]) expect(existsSync(join(dest, "config", f))).toBe(false);
  });

  it("round-trips db rows and config in a path with spaces and Vietnamese, without secrets", async () => {
    const out = join(root, "bản sao", "b.tar.gz");
    const r = await createBackup({ dataDir: src, outFile: out, includeMedia: false, db, clock: testClock });
    expect(r.bytes).toBeGreaterThan(0);
    mkdirSync(join(dest, "config"), { recursive: true });
    writeFileSync(join(dest, "config", "machine.yaml"), "host: dev\n");
    await restoreBackup({ clock: realClock, file: out, dataDir: dest });
    expect(count(join(dest, "db", "linglot.sqlite"))).toBe(50);
    expect(readFileSync(join(dest, "config", "machine.yaml"), "utf8")).toBe("host: dev\nadmins: [u1]\n");
    // Another computer (no admin token of the source): the Zalo session stays behind.
    expect(existsSync(join(dest, "zalo", "session.json"))).toBe(false);
    expect(existsSync(join(dest, "config", "secrets.enc"))).toBe(false);
    expect(existsSync(join(dest, "config", "admin-token"))).toBe(false);
    expect(leftovers(dest)).toEqual([]);
    expect(leftovers(src)).toEqual([]);
  });

  it("leaves a marker naming when the backup was made, so the next start sends nothing from it again", async () => {
    const out = join(root, "b.tar.gz");
    await createBackup({ dataDir: src, outFile: out, includeMedia: false, db, clock: testClock });
    await restoreBackup({ clock: realClock, file: out, dataDir: dest });
    expect(JSON.parse(readFileSync(join(dest, "RESTORED.json"), "utf8"))).toMatchObject({ backupCreatedAt: "2026-01-01T00:00:00.000Z" });
  });

  it("does not bring the Zalo session of an ordinary backup to another computer, so two bots never share it", async () => {
    const out = join(root, "b.tar.gz");
    await createBackup({ dataDir: src, outFile: out, includeMedia: false, db, clock: testClock });
    mkdirSync(join(dest, "config"), { recursive: true });
    writeFileSync(join(dest, "config", "admin-token"), "ANOTHER-TOKEN");
    expect(await restoreBackup({ clock: realClock, file: out, dataDir: dest })).toEqual({ sessionDropped: true });
    expect(count(join(dest, "db", "linglot.sqlite"))).toBe(50);
    expect(existsSync(join(dest, "zalo", "session.json"))).toBe(false);
    // On the computer that made it, the session comes back.
    db.close();
    rmSync(join(src, "zalo"), { recursive: true });
    expect(await restoreBackup({ clock: realClock, file: out, dataDir: src, force: true })).toEqual({ sessionDropped: false });
    expect(readFileSync(join(src, "zalo", "session.json"), "utf8")).toBe('{"s":1}');
  });

  it("refuses to overwrite an existing database unless forced", async () => {
    const out = join(root, "b.tar.gz");
    await createBackup({ dataDir: src, outFile: out, includeMedia: false, db, clock: testClock });
    await expect(restoreBackup({ clock: realClock, file: out, dataDir: src })).rejects.toThrow(/--force/);
    db.close();
    await restoreBackup({ clock: realClock, file: out, dataDir: src, force: true });
    expect(count(join(src, "db", "linglot.sqlite"))).toBe(50);
    expect(readFileSync(join(src, "config", "secrets.enc"), "utf8")).toBe("SECRET-BLOB");
  });

  it("includes media only when asked", async () => {
    mkdirSync(join(src, "media"));
    writeFileSync(join(src, "media", "a.jpg"), "x");
    const out = join(root, "m.tar.gz");
    await createBackup({ dataDir: src, outFile: out, includeMedia: true, db, clock: testClock });
    await restoreBackup({ clock: realClock, file: out, dataDir: dest });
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
    expect(calls).toEqual(["export"]);
    expect(isMoved(src)).toBe(true);
    expect(leftovers(src)).toEqual([]);

    const calls2: string[] = [];
    const host2 = fakeHost(calls2);
    await restoreBackup({ clock: realClock, file, dataDir: dest, passphrase: "mật khẩu chuyển máy", host: host2 });
    expect(host2.imported).toEqual([{ ZALO_KEY: "abc", BACKUP_PASSPHRASE: "p" }]);
    expect(count(join(dest, "db", "linglot.sqlite"))).toBe(50);
    // A move file carries the Zalo session to the new computer.
    expect(readFileSync(join(dest, "zalo", "session.json"), "utf8")).toBe('{"s":1}');
    expect(existsSync(join(dest, "secrets.json"))).toBe(false);
    expect(leftovers(dest)).toEqual([]);
    expect(isMoved(dest)).toBe(false);
  });

  it("stored file paths point into the new data folder afterwards", async () => {
    db.prepare("insert into t(v) values (?)").run(join(src, "media", "zalo", "a.jpg"));
    db.prepare("insert into t(v) values (?)").run(JSON.stringify([{ path: join(src, "media", "b.png") }]));
    const file = await prepareMove({ clock: testClock, dataDir: src, db, host: fakeHost([]), passphrase: "mật khẩu chuyển máy" });
    await restoreBackup({ clock: realClock, file, dataDir: dest, passphrase: "mật khẩu chuyển máy", host: fakeHost([]) });
    const d = openDatabase(join(dest, "db", "linglot.sqlite"));
    const rows = (d.prepare("select v from t order by id desc limit 2").all() as { v: string }[]).map((r) => r.v);
    d.close();
    expect(rows[1]).toBe(join(dest, "media", "zalo", "a.jpg"));
    expect(JSON.parse(rows[0] ?? "")).toEqual([{ path: join(dest, "media", "b.png") }]);
  });

  it("wrong passphrase on restore writes nothing", async () => {
    const file = await prepareMove({ clock: testClock, dataDir: src, db, host: fakeHost([]), passphrase: "mật khẩu chuyển máy" });
    await expect(restoreBackup({ clock: realClock, file, dataDir: dest, passphrase: "sai sai sai sai", host: fakeHost([]) })).rejects.toThrow(/Mật khẩu không đúng/);
    await expect(restoreBackup({ clock: realClock, file, dataDir: dest, host: fakeHost([]) })).rejects.toThrow(/mật khẩu/i);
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

  it("keeps the newest 30 of those made by hand and of those made before a restore as well, and never takes a file to move with", async () => {
    const dir = join(src, "backups");
    mkdirSync(dir, { recursive: true });
    const made = (kind: string, from: number): string[] => Array.from({ length: 34 - from }, (_, i) => `linglot-${kind}-202512${String(from + i).padStart(2, "0")}-010203.tar.gz`);
    for (const name of [...made("manual", 1), ...made("truoc-khoi-phuc", 1), "move.lglbk"]) writeFileSync(join(dir, name), "x");
    await createNightlyBackup({ dataDir: src, db, clock, log, alerts: { raise: (a) => alerts.push(a) }, backupCopyDir: () => undefined, getSecret: async () => undefined }).run();
    expect(readdirSync(dir).filter((n) => !/^linglot-\d/u.test(n)).sort()).toEqual([...made("manual", 4), ...made("truoc-khoi-phuc", 4), "move.lglbk"]);
  });

  it("puts what lives elsewhere beside them, encrypted, thirty of each; one that fails is said once a night and holds up nothing", async () => {
    const copy = join(root, "ngoài máy");
    let n = 0;
    const kept: Kept[] = [
      { name: "gone", ending: "gz", titleVi: "trang kia", titleEn: "that site", write: () => Promise.reject(new Error("HTTP 503")) },
      { name: "homework", ending: "ndjson.gz", titleVi: "trang bài tập", titleEn: "the homework site", write: (file) => { writeFileSync(file, `rows ${++n}`); return Promise.resolve(true); } },
      { name: "none", ending: "gz", titleVi: "", titleEn: "", write: () => Promise.resolve(false) },
    ];
    const nightly = createNightlyBackup({ dataDir: src, db, clock, log, alerts: { raise: (a) => alerts.push(a) }, backupCopyDir: () => copy, getSecret: async () => "off-site-pass", kept: () => kept, keep: 3 });
    for (let i = 0; i < 4; i++) { now = new Date(now.getTime() + 86_400_000); await nightly.run(); }
    const there = readdirSync(copy).sort(), homework = there.filter((f) => f.startsWith("homework-"));
    expect(homework).toEqual(["homework-20260104-030000.ndjson.gz.lglbk", "homework-20260105-030000.ndjson.gz.lglbk", "homework-20260106-030000.ndjson.gz.lglbk"]);
    expect(there.filter((f) => f.startsWith("linglot-"))).toHaveLength(3);
    expect(there).toHaveLength(6);
    await decryptFile(join(copy, homework.at(-1)!), join(root, "h.gz"), "off-site-pass");
    expect(readFileSync(join(root, "h.gz"), "utf8")).toBe("rows 4");
    expect(alerts.map((a) => a.key)).toEqual(Array.from({ length: 4 }, () => "backup.kept.gone"));
    expect(alerts[0]!.detailVi).toContain("HTTP 503");
    expect(leftovers(src)).toEqual([]); // nothing of it stays behind in the clear
  });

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

describe("hardening", () => {
  const age = (p: string): void => { const t = new Date(Date.now() - 2 * 3_600_000); utimesSync(p, t, t); };

  it("does not sweep a fresh staging folder, but sweeps a 2-hour-old one", async () => {
    mkdirSync(join(src, ".move-fresh"));
    mkdirSync(join(src, ".move-old"));
    age(join(src, ".move-old"));
    await sweepStaging(src, realClock);
    expect(leftovers(src)).toEqual([".move-fresh"]);
  });

  it("two concurrent backups both succeed", async () => {
    const [a, b] = await Promise.all([1, 2].map((i) => createBackup({ dataDir: src, outFile: join(root, `c${i}.tar.gz`), includeMedia: false, db, clock: testClock })));
    expect(a!.bytes).toBeGreaterThan(0);
    expect(b!.bytes).toBeGreaterThan(0);
    expect(leftovers(src)).toEqual([]);
  });

  it("sweepStaging removes stale staging folders and runs at the start of backup/restore/move", async () => {
    for (const n of [".move-a", ".restore-b", ".backup-stage-c"]) { mkdirSync(join(src, n)); writeFileSync(join(src, n, "secrets.json"), "{}"); age(join(src, n)); }
    await sweepStaging(src, realClock);
    expect(leftovers(src)).toEqual([]);
    mkdirSync(join(src, ".move-x")); age(join(src, ".move-x"));
    await createBackup({ dataDir: src, outFile: join(root, "s.tar.gz"), includeMedia: false, db, clock: realClock });
    expect(leftovers(src)).toEqual([]);
    mkdirSync(join(src, ".restore-x")); age(join(src, ".restore-x"));
    await restoreBackup({ clock: realClock, file: join(root, "s.tar.gz"), dataDir: dest });
    mkdirSync(join(dest, ".restore-y")); age(join(dest, ".restore-y"));
    await restoreBackup({ clock: realClock, file: join(root, "s.tar.gz"), dataDir: dest, force: true });
    expect(leftovers(dest)).toEqual([]);
    mkdirSync(join(src, ".move-z")); age(join(src, ".move-z"));
    await prepareMove({ clock: realClock, dataDir: src, db, host: fakeHost([]), passphrase: "mật khẩu chuyển máy" });
    expect(leftovers(src)).toEqual([]);
  });

  async function crafted(build: (stage: string) => void): Promise<string> {
    const stage = join(root, "crafted");
    rmSync(stage, { recursive: true, force: true });
    mkdirSync(join(stage, "db"), { recursive: true });
    mkdirSync(join(stage, "config"), { recursive: true });
    const tmpDb = openDatabase(join(stage, "db", "linglot.sqlite"));
    tmpDb.exec("create table t(id integer)");
    tmpDb.close();
    writeFileSync(join(stage, "manifest.json"), "{}");
    build(stage);
    const out = join(root, "crafted.tar.gz");
    await tar.create({ gzip: true, file: out, cwd: stage, preservePaths: true }, readdirSync(stage));
    return out;
  }

  it("ignores or rejects ../, absolute, symlink, admin-token and secrets.enc entries", async () => {
    const outside = join(root, "evil.txt"); // where an escaped ../ entry would land
    const file = await crafted((st) => {
      mkdirSync(join(st, "zalo"));
      writeFileSync(join(st, "config", "admin-token"), "pwned");
      writeFileSync(join(st, "config", "secrets.enc"), "pwned");
      writeFileSync(join(st, "config", "machine.yaml"), "host: dev\n");
      try { symlinkSync(root, join(st, "zalo", "link"), "junction"); } catch { /* not permitted */ }
    });
    const sub = join(root, "hostile", "sub");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(root, "hostile", "evil.txt"), "x");
    const dotdot = join(root, "h2.tar.gz");
    await tar.create({ gzip: true, file: dotdot, cwd: sub, preservePaths: true }, ["../evil.txt"]);
    const absolute = join(root, "h3.tar.gz");
    await tar.create({ gzip: true, file: absolute, preservePaths: true }, [join(root, "hostile", "evil.txt")]);
    for (const bad of [dotdot, absolute]) {
      await expect(restoreBackup({ clock: realClock, file: bad, dataDir: join(root, "bad-dest") })).rejects.toThrow(/TAR_ENTRY|not valid|không hợp lệ|\.\.|absolute|path/i);
    }
    expect(existsSync(outside)).toBe(false);
    await restoreBackup({ clock: realClock, file, dataDir: dest });
    expect(existsSync(join(dest, "config", "admin-token"))).toBe(false);
    expect(existsSync(join(dest, "config", "secrets.enc"))).toBe(false);
    expect(existsSync(join(dest, "config", "machine.yaml"))).toBe(true);
    expect(existsSync(join(dest, "zalo", "link"))).toBe(false);
    expect(readdirSync(root).includes("evil.txt")).toBe(false);
  });

  it("does not import secrets when the database in the archive is corrupt", async () => {
    const file = await crafted((st) => {
      writeFileSync(join(st, "secrets.json"), '{"A":"1"}');
      writeFileSync(join(st, "db", "linglot.sqlite"), Buffer.alloc(8192, 7));
    });
    const calls: string[] = [];
    await expect(restoreBackup({ clock: realClock, file, dataDir: dest, host: fakeHost(calls) })).rejects.toThrow();
    expect(calls).toEqual([]);
    expect(existsSync(join(dest, "db"))).toBe(false);
  });

  it("encryptFile with a missing input rejects cleanly and leaves nothing", async () => {
    await expect(encryptFile(join(root, "nope"), join(root, "o.enc"), "pw")).rejects.toThrow(/ENOENT/);
    expect(readdirSync(root).filter((n) => n.startsWith("o.enc"))).toEqual([]);
  });

  it("NFD and NFC passphrases are the same", async () => {
    const plain = join(root, "p"); writeFileSync(plain, "abc");
    await encryptFile(plain, join(root, "e"), "Việt".normalize("NFC"));
    await decryptFile(join(root, "e"), join(root, "d"), "Việt".normalize("NFD"));
    expect(readFileSync(join(root, "d"), "utf8")).toBe("abc");
  });

  it("detects tampering and truncation, but passes I/O errors through", async () => {
    const plain = join(root, "p"); writeFileSync(plain, "abc".repeat(500));
    await encryptFile(plain, join(root, "e"), "pw");
    const bytes = readFileSync(join(root, "e"));
    bytes[40] = bytes[40]! ^ 1;
    writeFileSync(join(root, "t"), bytes);
    await expect(decryptFile(join(root, "t"), join(root, "o1"), "pw")).rejects.toBeInstanceOf(WrongPassphraseError);
    writeFileSync(join(root, "tr"), readFileSync(join(root, "e")).subarray(0, 60));
    await expect(decryptFile(join(root, "tr"), join(root, "o2"), "pw")).rejects.toBeInstanceOf(WrongPassphraseError);
    await expect(decryptFile(join(root, "missing"), join(root, "o3"), "pw")).rejects.not.toBeInstanceOf(WrongPassphraseError);
    expect(readdirSync(root).filter((n) => /^o\d/.test(n))).toEqual([]);
  });
});

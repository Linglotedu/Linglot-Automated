import { mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { integrityCheck, openDatabase, restoreDatabaseFile, type Db } from "./database.js";

let dir: string;
let open: Db[];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot dữ liệu-db-"));
  open = [];
});
afterEach(() => {
  for (const db of open) if (db.open) db.close();
  rmSync(dir, { recursive: true, force: true });
});
function db(file: string): Db {
  const d = openDatabase(file);
  open.push(d);
  return d;
}

describe("openDatabase", () => {
  it("sets the required pragmas", () => {
    const d = db(join(dir, "a.db"));
    expect(d.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(d.pragma("synchronous", { simple: true })).toBe(1);
    expect(d.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(d.pragma("busy_timeout", { simple: true })).toBe(5000);
  });

  it("gives back the statement it compiled before, through a schema change, but never one somebody changed", () => {
    const d = db(join(dir, "a.db"));
    d.exec("CREATE TABLE t (a TEXT)");
    d.prepare("INSERT INTO t VALUES (?)").run("x");
    const sql = "SELECT * FROM t";
    expect(d.prepare(sql)).toBe(d.prepare(sql));
    expect(d.prepare(sql).pluck().get()).toBe("x");
    expect(d.prepare(sql).get()).toEqual({ a: "x" });
    d.exec("ALTER TABLE t ADD COLUMN b TEXT DEFAULT 'y'");
    expect(d.prepare(sql).get()).toEqual({ a: "x", b: "y" });
    const seen: unknown[] = [];
    for (const r of d.prepare(sql).iterate()) seen.push(r, d.prepare(sql).get());
    expect(seen).toHaveLength(2);
  });

  it("integrityCheck is ok on a fresh database", () => {
    expect(integrityCheck(db(join(dir, "a.db")))).toBe("ok");
  });
});

describe("restoreDatabaseFile", () => {
  it("replaces the database with the backup and removes -wal and -shm", () => {
    const file = join(dir, "live.db");
    const backup = join(dir, "backup.db");
    const b = db(backup);
    b.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('old')");
    b.close();

    const live = db(file);
    live.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('new'); CREATE TABLE extra (x TEXT)");
    expect(existsSync(`${file}-wal`)).toBe(true);
    live.close();
    writeFileSync(`${file}-wal`, "stale");
    writeFileSync(`${file}-shm`, "stale");

    restoreDatabaseFile(file, backup);

    expect(existsSync(`${file}-wal`)).toBe(false);
    expect(existsSync(`${file}-shm`)).toBe(false);
    expect(readdirSync(dir).filter((f) => f.includes("tmp"))).toEqual([]);
    const restored = db(file);
    expect(restored.prepare("SELECT v FROM t").all()).toEqual([{ v: "old" }]);
    expect(restored.prepare("SELECT name FROM sqlite_master WHERE name='extra'").all()).toEqual([]);
  });

  it("works when the live file does not exist yet", () => {
    const backup = join(dir, "backup.db");
    const b = db(backup);
    b.exec("CREATE TABLE t (v TEXT)");
    b.close();
    restoreDatabaseFile(join(dir, "fresh.db"), backup);
    expect(db(join(dir, "fresh.db")).prepare("SELECT count(*) c FROM t").get()).toEqual({ c: 0 });
  });

  it("throws and leaves the live file alone when the backup is missing", () => {
    const file = join(dir, "live.db");
    const live = db(file);
    live.exec("CREATE TABLE t (v TEXT)");
    live.close();
    expect(() => restoreDatabaseFile(file, join(dir, "nope.db"))).toThrow();
    expect(db(file).prepare("SELECT count(*) c FROM t").get()).toEqual({ c: 0 });
  });
});

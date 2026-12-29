import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { integrityCheck, openDatabase, type Db } from "./database.js";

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

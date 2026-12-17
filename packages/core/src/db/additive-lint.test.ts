import { describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables } from "./additive-lint.js";

describe("lintAdditive", () => {
  it.each([
    "ALTER TABLE a DROP COLUMN b",
    "DROP TABLE a",
    "drop index if exists i",
    "ALTER TABLE a RENAME TO b",
    "ALTER TABLE a RENAME COLUMN x TO y",
    "ALTER TABLE a ADD COLUMN c TEXT NOT NULL",
    "ALTER TABLE a ADD c TEXT NOT NULL",
    "CREATE TABLE t (id TEXT);\nDROP TABLE t;",
  ])("rejects %s", (sql) => {
    expect(lintAdditive(sql)).not.toEqual([]);
  });

  it.each([
    "ALTER TABLE a ADD COLUMN c TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE a ADD COLUMN c TEXT",
    "CREATE TABLE IF NOT EXISTS x (id TEXT PRIMARY KEY)",
    "CREATE TABLE x (id TEXT NOT NULL, note TEXT NOT NULL DEFAULT 'a;b')",
    "CREATE INDEX IF NOT EXISTS i ON x(id)",
    "-- DROP TABLE a\nCREATE TABLE y (id TEXT) /* ALTER TABLE a RENAME TO b */;",
    "INSERT INTO x(id) VALUES ('DROP TABLE a')",
  ])("accepts %s", (sql) => {
    expect(lintAdditive(sql)).toEqual([]);
  });

  it("names the offending statement", () => {
    const problems = lintAdditive("CREATE TABLE t (id TEXT);\nDROP TABLE t;");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/DROP/i);
  });
});

describe("lintFeatureTables", () => {
  it("accepts names with the feature prefix", () => {
    const sql = `CREATE TABLE IF NOT EXISTS f_control_room_items (id TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS "f_control_room_items_idx" ON f_control_room_items(id);`;
    expect(lintFeatureTables(sql, "control-room")).toEqual([]);
  });

  it("rejects tables and indexes without the prefix", () => {
    const sql = "CREATE TABLE items (id TEXT);\nCREATE INDEX idx_items ON f_control_room_items(id);";
    expect(lintFeatureTables(sql, "control-room")).toHaveLength(2);
  });

  it("rejects another feature's prefix and ignores comments", () => {
    expect(lintFeatureTables("CREATE TABLE f_group_registry_x (id TEXT)", "control-room")).toHaveLength(1);
    expect(lintFeatureTables("-- CREATE TABLE bad (id TEXT)\nSELECT 1", "control-room")).toEqual([]);
  });

  it("checks virtual tables too", () => {
    expect(lintFeatureTables("CREATE VIRTUAL TABLE docs USING fts5(a)", "x")).toHaveLength(1);
  });
});

describe("lintAdditive: drop without COLUMN, transactions, DML policy", () => {
  it.each([
    "ALTER TABLE a DROP b",
    "CREATE TABLE z(i); COMMIT;",
    "BEGIN; CREATE TABLE z(i)",
    "ROLLBACK",
    "SAVEPOINT s",
    "RELEASE s",
    "END",
    "DELETE FROM a",
    "REPLACE INTO a VALUES (1)",
    "INSERT OR REPLACE INTO a VALUES (1)",
    "UPDATE OR REPLACE a SET x = 1",
    "PRAGMA foreign_keys = OFF",
    "VACUUM",
    "ATTACH DATABASE 'x.db' AS x",
    "DETACH DATABASE x",
  ])("rejects %s", (sql) => {
    expect(lintAdditive(sql)).not.toEqual([]);
  });

  it.each([
    "INSERT INTO a (x) VALUES (1)",
    "UPDATE a SET x = 1 WHERE y IS NULL",
    "CREATE TRIGGER t AFTER INSERT ON a BEGIN UPDATE b SET n = n + 1; INSERT INTO c(x) VALUES (new.x); END;\nCREATE TABLE d (id TEXT)",
  ])("accepts %s", (sql) => {
    expect(lintAdditive(sql)).toEqual([]);
  });

  it("still catches a bad statement after a trigger", () => {
    const sql = "CREATE TRIGGER t AFTER INSERT ON a BEGIN UPDATE b SET n = 1; END; COMMIT;";
    expect(lintAdditive(sql)).toHaveLength(1);
  });
});

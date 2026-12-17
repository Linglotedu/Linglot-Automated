import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Db } from "./database.js";
import { MigrationError, migrate, type Migration } from "./migrate.js";

let dir: string;
let d: Db;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-mig-"));
  d = openDatabase(join(dir, "a.db"));
});
afterEach(() => {
  d.close();
  rmSync(dir, { recursive: true, force: true });
});

const tables = () => (d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
const m = (owner: string, id: string, sql: string): Migration => ({ owner, id, sql });
const order = ["core", "ai", "pack:linglot", "feat-a", "feat-b"];
const clock = { now: () => new Date("2026-12-18T00:00:00Z") };

describe("migrate", () => {
  it("applies in owner order then id, once, and records them", () => {
    const list = [
      m("feat-a", "001", "CREATE TABLE f_feat_a_t (id TEXT)"),
      m("core", "002_more", "CREATE TABLE c2 (id TEXT)"),
      m("pack:linglot", "001", "CREATE TABLE p1 (id TEXT)"),
      m("core", "001_init", "CREATE TABLE c1 (id TEXT)"),
      m("ai", "001", "CREATE TABLE a1 (id TEXT)"),
    ];
    const r = migrate(d, list, { clock, ownerOrder: order });
    expect(r.applied).toEqual(["core/001_init", "core/002_more", "ai/001", "pack:linglot/001", "feat-a/001"]);
    expect(r.failures).toEqual([]);
    expect(tables()).toEqual(["_migrations", "a1", "c1", "c2", "f_feat_a_t", "p1"]);
    expect(d.prepare("SELECT owner, id FROM _migrations ORDER BY rowid").all()).toHaveLength(5);

    const again = migrate(d, list, { clock, ownerOrder: order });
    expect(again.applied).toEqual([]);
  });

  it("puts owners not in the list last, alphabetically", () => {
    const r = migrate(d, [m("zeta", "1", "SELECT 1"), m("alpha", "1", "SELECT 1"), m("core", "1", "SELECT 1")], { clock, ownerOrder: order });
    expect(r.applied).toEqual(["core/1", "alpha/1", "zeta/1"]);
  });

  it("calls beforeFirst once, only when something is pending", () => {
    let calls = 0;
    const list = [m("core", "1", "CREATE TABLE c (id TEXT)"), m("core", "2", "CREATE TABLE c2 (id TEXT)")];
    migrate(d, list, { clock, ownerOrder: order, beforeFirst: () => calls++ });
    expect(calls).toBe(1);
    migrate(d, list, { clock, ownerOrder: order, beforeFirst: () => calls++ });
    expect(calls).toBe(1);
  });

  it("calls beforeFirst before any migration has run", () => {
    let seen: string[] = [];
    migrate(d, [m("core", "1", "CREATE TABLE c (id TEXT)")], { clock, ownerOrder: order, beforeFirst: () => (seen = tables()) });
    expect(seen).not.toContain("c");
  });

  it("a failing feature migration rolls back only itself and skips that owner's later ones", () => {
    const list = [
      m("core", "1", "CREATE TABLE c (id TEXT)"),
      m("feat-a", "1", "CREATE TABLE f_feat_a_ok (id TEXT)"),
      m("feat-a", "2", "CREATE TABLE f_feat_a_half (id TEXT); INSERT INTO missing VALUES (1)"),
      m("feat-a", "3", "CREATE TABLE f_feat_a_later (id TEXT)"),
      m("feat-b", "1", "CREATE TABLE f_feat_b_t (id TEXT)"),
    ];
    const r = migrate(d, list, { clock, ownerOrder: order });
    expect(r.applied).toEqual(["core/1", "feat-a/1", "feat-b/1"]);
    expect(r.failures).toHaveLength(1);
    expect(r.failures[0]).toMatchObject({ owner: "feat-a", id: "2" });
    expect(r.failures[0]?.error).toBeInstanceOf(Error);
    expect(tables()).toEqual(["_migrations", "c", "f_feat_a_ok", "f_feat_b_t"]);

    // a fixed list applies the rest next time
    const fixed = list.map((x) => (x.id === "2" ? m("feat-a", "2", "CREATE TABLE f_feat_a_half (id TEXT)") : x));
    expect(migrate(d, fixed, { clock, ownerOrder: order }).applied).toEqual(["feat-a/2", "feat-a/3"]);
  });

  it("throws MigrationError when a core migration fails", () => {
    const list = [m("core", "1", "CREATE TABLE c (id TEXT)"), m("core", "2", "NOT SQL")];
    let err: unknown;
    try {
      migrate(d, list, { clock, ownerOrder: order });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(MigrationError);
    expect((err as MigrationError).owner).toBe("core");
    expect((err as MigrationError).id).toBe("2");
    expect(tables()).toContain("c");
  });

  it("rejects duplicate (owner, id) pairs", () => {
    expect(() => migrate(d, [m("core", "1", "SELECT 1"), m("core", "1", "SELECT 2")], { clock, ownerOrder: order })).toThrow(/duplicate/i);
  });
});

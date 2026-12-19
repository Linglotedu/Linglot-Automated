/* eslint-disable @typescript-eslint/require-await -- stubs implement async interfaces */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The rename of a folder named here fails, as when antivirus holds a file inside it on Windows. */
const failRenameTo = new Set<string>();
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    rename: async (from: string, to: string) => {
      if (failRenameTo.has(basename(to))) throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}'`), { code: "EPERM" });
      return real.rename(from, to);
    },
  };
});

const { openDatabase } = await import("../db/database.js");
const { createBackup, restoreBackup } = await import("./backup.js");

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "linglot khôi phục dở-")); });
afterEach(() => { failRenameTo.clear(); rmSync(root, { recursive: true, force: true }); });

const clock = { now: () => new Date("2026-01-01T00:00:00Z"), sleep: async () => {}, setTimer: () => () => {} };

describe("a restore that fails halfway", () => {
  it("still leaves the marker once the backup's database is in place, so its old queue is never sent again", async () => {
    const src = join(root, "nguồn");
    const dest = join(root, "đích");
    for (const d of ["db", "config", "media"]) mkdirSync(join(src, d), { recursive: true });
    writeFileSync(join(src, "config", "machine.yaml"), "host: dev\n");
    writeFileSync(join(src, "media", "ảnh.jpg"), "x");
    const db = openDatabase(join(src, "db", "linglot.sqlite"));
    db.exec("create table t(id integer primary key)");
    const out = join(root, "b.tar.gz");
    try { await createBackup({ dataDir: src, outFile: out, includeMedia: true, db, clock }); } finally { db.close(); }

    failRenameTo.add("media");
    await expect(restoreBackup({ clock, file: out, dataDir: dest })).rejects.toThrow(/EPERM/);
    expect(existsSync(join(dest, "db", "linglot.sqlite"))).toBe(true);
    expect(JSON.parse(readFileSync(join(dest, "RESTORED.json"), "utf8"))).toMatchObject({ backupCreatedAt: "2026-01-01T00:00:00.000Z" });
  });
});

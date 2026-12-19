import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coreMigrations, Directory, migrate, openDatabase, type Db } from "@linglot/core";
import type { LinglotEmit, LinglotEventName } from "../../src/domain/events.js";
import { packMigrations } from "../../src/migrations.js";

/** A database with the core and pack tables, a directory with the pack's roles and a clock the test moves. */
export type DomainDb = {
  db: Db;
  directory: Directory;
  clock: { now: () => Date; set: (d: Date) => void };
  emit: LinglotEmit;
  emitted: { name: LinglotEventName; payload: unknown }[];
  close: () => void;
};

export function domainDb(start = new Date("2026-12-20T03:00:00Z")): DomainDb {
  const dir = mkdtempSync(join(tmpdir(), "linglot-domain-"));
  const db = openDatabase(join(dir, "d.db"));
  let now = start;
  const clock = { now: () => now, set: (d: Date) => void (now = d) };
  migrate(db, [...coreMigrations(), ...packMigrations], { clock, ownerOrder: ["core", "pack:linglot"] });
  const directory = new Directory(db, clock);
  directory.registerRoles(["gv", "ta", "hs", "ph", "chuyen_mon"]);
  const emitted: DomainDb["emitted"] = [];
  const emit: LinglotEmit = (name, payload) => void emitted.push({ name, payload });
  return {
    db,
    directory,
    clock,
    emit,
    emitted,
    close: () => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { coreMigrations, migrate, openDatabase, vnDate, type Db } from "@linglot/core";
import { TeacherTasks } from "./domain/teacher-tasks.js";
import { packMigrations } from "./migrations.js";

const NOW = vnDate(2027, 1, 2, 3, 0);
const clock = { now: () => NOW };

let dir: string;
let db: Db;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-migrations-"));
  db = openDatabase(join(dir, "d.db"));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

/** The database as it was before migration `id`; the rest runs with the function it gives back. */
function before(id: string): () => { failures: unknown[] } {
  const all = [...coreMigrations(), ...packMigrations];
  const run = (list: typeof all) => migrate(db, list, { clock, ownerOrder: ["core", "pack:linglot"] });
  expect(run(all.filter((m) => m.owner === "core" || m.id < id)).failures).toEqual([]);
  return () => run(all);
}

describe("024_no_marking", () => {
  it("closes what he had asked for the marking, and leaves everything else open", () => {
    const rest = before("024_no_marking");
    const tasks = new TeacherTasks({ db, clock });
    const keys = ["grading:return:B1.9:g1:x", "answer-keys:ask:B1.9::Prepare 4:24", "hand-marked:B1.9:2026-W53", "weekly-stats:unmarked:B1.9:2026-W53", "teacher-watch:report:B1.9:s1"];
    for (const key of keys) tasks.open({ key, classId: "B1.9", text: { vi: "việc", en: "work" } });
    const ask = (id: string, action: string | null): unknown =>
      db.prepare("INSERT INTO asks (id, code, kind, text_vi, to_json, on_resolved_json, created_at) VALUES (?, ?, 'approval', 'x', '{}', ?, ?)")
        .run(id, `#A${id}`, action === null ? null : JSON.stringify({ action, args: {} }), NOW.toISOString());
    ask("1", "key.approve");
    ask("2", "week.plan.post");
    ask("3", null);
    const queue = (id: string, feature: string, state = "queued"): unknown =>
      db.prepare("INSERT INTO outbox (id, thread_id, thread_kind, purpose, message_json, priority, idempotency_key, part_group, part_index, feature, correlation_id, state, created_at, updated_at) VALUES (?, 'g', 'group', 'message', '{}', 1, ?, ?, 0, ?, 'c', ?, ?, ?)")
        .run(id, id, id, feature, state, NOW.toISOString(), NOW.toISOString());
    queue("o1", "grading");
    queue("o2", "grading", "sent");
    queue("o3", "answer-keys");
    queue("o4", "nudges");

    expect(rest().failures).toEqual([]);

    expect(tasks.openTasks("B1.9").map((t) => t.key).sort()).toEqual(keys.slice(2).sort());
    expect(db.prepare("SELECT id, state, notified FROM asks ORDER BY id").all()).toEqual([{ id: "1", state: "rejected", notified: 1 }, { id: "2", state: "open", notified: 0 }, { id: "3", state: "open", notified: 0 }]);
    expect(db.prepare("SELECT id, state FROM outbox ORDER BY id").all()).toEqual([{ id: "o1", state: "cancelled" }, { id: "o2", state: "sent" }, { id: "o3", state: "cancelled" }, { id: "o4", state: "queued" }]);
  });
});

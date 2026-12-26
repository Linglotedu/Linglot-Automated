import { randomUUID } from "node:crypto";
import { compactVi, foldVi, normalizeVi, type Clock, type Db } from "@linglot/core";
import type { LinglotEmit } from "./domain/events.js";
import { cutShort, matchStudent, speaksOf, type MatchThresholds, type RosterName } from "./matching.js";
import type { RosterEntry } from "./roster/danh-sach.js";

export type StudentRecord = { id: string; classId: string; name: string; row: number | null; active: boolean };

type Row = { id: string; class_id: string; name: string; sheet_row: number | null; active: number };

const toStudent = (r: Row): StudentRecord => ({ id: r.id, classId: r.class_id, name: r.name, row: r.sheet_row, active: r.active === 1 });

/** What a new sheet changes in a class's students. */
export type RosterDiff = {
  unchanged: number;
  /** Same student, the sheet row moved: applied silently. */
  moved: { id: string; row: number }[];
  added: RosterEntry[];
  /** A spelling change of a student already in the class (never a second student). `sure` is false when the match was only likely. */
  renamed: { id: string; from: string; to: string; row: number; score: number }[];
  /** On the class list before, not on the sheet now. */
  removed: { id: string; name: string }[];
  /** Names that appear more than once on the sheet (flagged, both kept). */
  duplicates: string[];
};

export const rosterChanged = (d: RosterDiff): boolean => d.added.length + d.renamed.length + d.removed.length > 0;

/** The last word of a name (the given name), diacritics kept, case ignored. */
const givenName = (name: string): string => normalizeVi(name).toLowerCase().split(" ").pop() ?? "";

/** Compares the sheet with the students the bot has for the class. Exact names pair first, then the closest spellings. */
export function diffRoster(existing: StudentRecord[], rows: RosterEntry[], th: MatchThresholds): RosterDiff {
  const diff: RosterDiff = { unchanged: 0, moved: [], added: [], renamed: [], removed: [], duplicates: [] };
  const seen = new Map<string, string[]>();
  for (const r of rows) seen.set(compactVi(r.name), [...(seen.get(compactVi(r.name)) ?? []), r.name]);
  diff.duplicates = [...seen.values()].filter((names) => names.length > 1).map((names) => names[0] as string);

  const free = [...existing];
  const same = (e: StudentRecord, r: RosterEntry): void => {
    free.splice(free.indexOf(e), 1);
    diff.unchanged++;
    if (e.row !== r.row) diff.moved.push({ id: e.id, row: r.row });
  };
  const rest: RosterEntry[] = [];
  for (const r of rows) {
    const e = free.find((x) => normalizeVi(x.name) === normalizeVi(r.name));
    if (e) same(e, r);
    else rest.push(r);
  }
  for (const r of rest) {
    // Marks added to a name written without any ("Nguyen Van An" -> "Nguyễn Văn An") is the same child, spelled properly.
    const unmarked = free.find((e) => foldVi(e.name) === foldVi(r.name) && normalizeVi(e.name).toLowerCase() === foldVi(e.name) && normalizeVi(r.name).toLowerCase() !== foldVi(r.name));
    if (unmarked) {
      free.splice(free.indexOf(unmarked), 1);
      diff.renamed.push({ id: unmarked.id, from: unmarked.name, to: r.name, row: r.row, score: 1 });
      continue;
    }
    const m = matchStudent(r.name, free.map((e) => ({ id: e.id, name: e.name })), th);
    const e = m.id === undefined ? undefined : free.find((x) => x.id === m.id);
    // A spelling change keeps the child: it must be a near-certain match with the same given name. Anything else is a
    // different child (a new one and a leaver), because a student id carries a private group with it. So is a name that now stands
    // for two ("Thanh Mai", then "Trần Thanh Mai" and "Lê Thanh Mai"): which of them it was, nobody has said.
    const shared = e !== undefined && rest.some((x) => x !== r && matchStudent(x.name, [e], th).score >= th.apply);
    const kept = e !== undefined && !shared && m.score >= th.apply && givenName(e.name) === givenName(r.name);
    // Cut short in the file ("Ng Thu Trang"): the full name stays.
    if (kept && cutShort(r.name, e.name)) same(e, r);
    else if (kept) {
      free.splice(free.indexOf(e), 1);
      diff.renamed.push({ id: e.id, from: e.name, to: r.name, row: r.row, score: m.score });
    } else diff.added.push(r);
  }
  diff.removed = free.map((e) => ({ id: e.id, name: e.name }));
  return diff;
}

/** The students of every class. Lives in the pack's table (M14); the core directory only holds opaque subject ids. */
export class StudentStore {
  /**
   * `emit`: the pack's events (`student.joined`, `student.left` from `apply`); tests and tools that only read may leave it
   * out.
   */
  constructor(
    private readonly db: Db,
    private readonly clock: Pick<Clock, "now">,
    private readonly emit: LinglotEmit = () => {},
  ) {}

  list(classId: string, o: { includeInactive?: boolean } = {}): StudentRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM p_linglot_students WHERE class_id = ?${o.includeInactive ? "" : " AND active = 1"} ORDER BY sheet_row, name`)
      .all(classId) as Row[];
    return rows.map(toStudent);
  }

  get(id: string): StudentRecord | null {
    const r = this.db.prepare("SELECT * FROM p_linglot_students WHERE id = ?").get(id) as Row | undefined;
    return r ? toStudent(r) : null;
  }

  /** When he first had this class's list: what its children handed in before that he never saw. */
  knownSince(classId: string): Date | undefined {
    const { at } = this.db.prepare("SELECT MIN(created_at) AS at FROM p_linglot_students WHERE class_id = ?").get(classId) as { at: string | null };
    return at === null ? undefined : new Date(at);
  }

  /** Whether a text speaks of a student of any class, also one who left. */
  namedIn(text: string): boolean {
    return speaksOf(text, this.db.prepare("SELECT DISTINCT name AS id, name FROM p_linglot_students").all() as RosterName[]);
  }

  /** Classes that have at least one active student. */
  classes(): string[] {
    return (this.db.prepare("SELECT DISTINCT class_id FROM p_linglot_students WHERE active = 1 ORDER BY class_id").all() as { class_id: string }[]).map((r) => r.class_id);
  }

  /**
   * Active students who joined the class at or after `since`: added after the class's first import (the first import is
   * the class itself, not new students). Oldest first.
   */
  joinedSince(classId: string, since: Date): (StudentRecord & { joinedAt: Date })[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM p_linglot_students WHERE class_id = ? AND active = 1 AND created_at >= ?
           AND created_at > (SELECT MIN(created_at) FROM p_linglot_students WHERE class_id = ?) ORDER BY created_at, sheet_row, name`,
      )
      .all(classId, since.toISOString(), classId) as (Row & { created_at: string })[];
    return rows.map((r) => ({ ...toStudent(r), joinedAt: new Date(r.created_at) }));
  }

  /** The first import of a class: every name becomes a student. */
  addMany(classId: string, rows: RosterEntry[]): StudentRecord[] {
    const at = this.clock.now().toISOString();
    const insert = this.db.prepare("INSERT INTO p_linglot_students (id, class_id, name, sheet_row, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)");
    return this.db.transaction(() =>
      rows.map((r) => {
        const id = randomUUID();
        insert.run(id, classId, r.name, r.row, at, at);
        return { id, classId, name: r.name, row: r.row, active: true };
      }),
    )();
  }

  /** Somebody who left is in the class again: the same student, with everything on file. */
  back(id: string): void {
    const at = this.clock.now();
    const r = this.get(id);
    if (r === null || r.active) return;
    this.db.prepare("UPDATE p_linglot_students SET active = 1, left_at = NULL, updated_at = ? WHERE id = ?").run(at.toISOString(), id);
    this.emit("student.joined", { studentId: id, classId: r.classId, at });
  }

  /** These were never students (a label of the sheet read as a name): they go, and nobody hears of anyone leaving. */
  forget(ids: readonly string[]): void {
    const at = this.clock.now().toISOString();
    for (const id of ids) this.db.prepare("UPDATE p_linglot_students SET active = 0, left_at = ?, updated_at = ? WHERE id = ? AND active = 1").run(at, at, id);
  }

  /**
   * Applies a diff: moved rows, new students, spelling changes (the student keeps their id) and leavers (kept, inactive).
   * Emits `student.joined` for each new student and `student.left` for each leaver, after the change is stored; a class
   * that had no student yet emits no `student.joined` (its first list is the class itself, not new students).
   */
  apply(classId: string, diff: RosterDiff): { added: number; renamed: number; removed: number } {
    const now = this.clock.now();
    const at = now.toISOString();
    const out = this.db.transaction(() => {
      const hadStudents = this.db.prepare("SELECT 1 FROM p_linglot_students WHERE class_id = ? LIMIT 1").get(classId) !== undefined;
      for (const m of diff.moved) this.db.prepare("UPDATE p_linglot_students SET sheet_row = ?, updated_at = ? WHERE id = ?").run(m.row, at, m.id);
      for (const r of diff.renamed) this.db.prepare("UPDATE p_linglot_students SET name = ?, sheet_row = ?, updated_at = ? WHERE id = ?").run(r.to, r.row, at, r.id);
      const left = diff.removed.filter((r) => this.db.prepare("UPDATE p_linglot_students SET active = 0, left_at = ?, updated_at = ? WHERE id = ? AND active = 1").run(at, at, r.id).changes > 0);
      const added = this.addMany(classId, diff.added);
      return { hadStudents, added, left, counts: { added: diff.added.length, renamed: diff.renamed.length, removed: diff.removed.length } };
    })();
    if (out.hadStudents) for (const s of out.added) this.emit("student.joined", { studentId: s.id, classId, at: now });
    for (const r of out.left) this.emit("student.left", { studentId: r.id, classId, at: now });
    return out.counts;
  }
}

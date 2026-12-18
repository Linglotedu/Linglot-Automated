import type { FeatureDb } from "@linglot/core";

export type PendingState = "open" | "confirmed" | "auto" | "closed";

export type Pending = {
  id: number;
  groupId: string;
  classId: string;
  candidateName: string;
  proposedStudentId: string | null;
  proposedScore: number;
  rejected: string[];
  state: PendingState;
  lastAskedOn: string | null;
  createdAt: string;
};

type Row = {
  id: number; group_id: string; class_id: string; candidate_name: string; proposed_student_id: string | null; proposed_score: number;
  rejected_json: string; state: PendingState; last_asked_on: string | null; created_at: string;
};

const toPending = (r: Row): Pending => ({
  id: r.id, groupId: r.group_id, classId: r.class_id, candidateName: r.candidate_name, proposedStudentId: r.proposed_student_id,
  proposedScore: r.proposed_score, rejected: JSON.parse(r.rejected_json) as string[], state: r.state, lastAskedOn: r.last_asked_on, createdAt: r.created_at,
});

export const codeOf = (id: number): string => `#G${id}`;

/** The feature's own tables: groups waiting for a person to confirm their student, and a few remembered values. */
export class RegistryStore {
  constructor(private readonly db: FeatureDb) {}

  get(id: number): Pending | null {
    const r = this.db.prepare("SELECT * FROM f_group_registry_pending WHERE id = ?").get(id) as Row | undefined;
    return r ? toPending(r) : null;
  }

  openFor(groupId: string): Pending | null {
    const r = this.db.prepare("SELECT * FROM f_group_registry_pending WHERE group_id = ? AND state = 'open'").get(groupId) as Row | undefined;
    return r ? toPending(r) : null;
  }

  /** Student ids a person said were wrong for this group (all items of the group, whatever their state). */
  rejectedFor(groupId: string): string[] {
    const rows = this.db.prepare("SELECT rejected_json FROM f_group_registry_pending WHERE group_id = ?").all(groupId) as { rejected_json: string }[];
    return [...new Set(rows.flatMap((r) => JSON.parse(r.rejected_json) as string[]))];
  }

  /** Opens an item for the group, or updates the open one's proposal. */
  propose(p: { groupId: string; classId: string; candidateName: string; studentId: string | null; score: number }, at: Date): Pending {
    const open = this.openFor(p.groupId);
    if (open) {
      this.db
        .prepare("UPDATE f_group_registry_pending SET class_id = ?, candidate_name = ?, proposed_student_id = ?, proposed_score = ? WHERE id = ?")
        .run(p.classId, p.candidateName, p.studentId, p.score, open.id);
      return this.get(open.id) as Pending;
    }
    const res = this.db
      .prepare("INSERT INTO f_group_registry_pending (group_id, class_id, candidate_name, proposed_student_id, proposed_score, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(p.groupId, p.classId, p.candidateName, p.studentId, p.score, at.toISOString());
    return this.get(Number(res.lastInsertRowid)) as Pending;
  }

  /** A person said the proposal is wrong: it is remembered and the item waits for "là <tên>". */
  reject(id: number): void {
    const p = this.get(id);
    if (!p) return;
    const rejected = p.proposedStudentId ? [...new Set([...p.rejected, p.proposedStudentId])] : p.rejected;
    this.db.prepare("UPDATE f_group_registry_pending SET rejected_json = ?, proposed_student_id = NULL, proposed_score = 0 WHERE id = ?").run(JSON.stringify(rejected), id);
  }

  close(groupId: string, state: Exclude<PendingState, "open">, at: Date, by?: string): void {
    this.db
      .prepare("UPDATE f_group_registry_pending SET state = ?, resolved_at = ?, resolved_by = ? WHERE group_id = ? AND state = 'open'")
      .run(state, at.toISOString(), by ?? null, groupId);
  }

  /** Open items of active groups, never-asked first, then the longest-ago asked. */
  openItems(): Pending[] {
    const rows = this.db
      .prepare(
        `SELECT p.* FROM f_group_registry_pending p JOIN dir_groups g ON g.zalo_id = p.group_id
         WHERE p.state = 'open' AND g.active = 1
         ORDER BY (p.last_asked_on IS NOT NULL), p.last_asked_on, p.id`,
      )
      .all() as Row[];
    return rows.map(toPending);
  }

  markAsked(ids: number[], day: string): void {
    for (const id of ids) this.db.prepare("UPDATE f_group_registry_pending SET last_asked_on = ? WHERE id = ?").run(day, id);
  }

  getState(key: string): string | undefined {
    return (this.db.prepare("SELECT value FROM f_group_registry_state WHERE key = ?").get(key) as { value: string } | undefined)?.value;
  }

  setState(key: string, value: string): void {
    this.db.prepare("INSERT INTO f_group_registry_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }
}

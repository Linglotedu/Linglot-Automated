import type { Db } from "../db/database.js";

export type GroupRow = {
  zalo_id: string; name: string; member_count: number; active: number; kind: string;
  class_id: string | null; subject_id: string | null; confidence: number;
  evidence_source: string; evidence_detail: string; evidence_at: string | null;
};

export type MemberRow = {
  group_zalo_id: string; person_zalo_id: string; role: string; subject_id: string | null;
  confidence: number; evidence_source: string; evidence_detail: string; evidence_at: string;
};

export type RoleRow = { role: string; class_id: string };

/** SQL for the directory tables. No rules live here. */
export class DirectoryRepo {
  constructor(private readonly db: Db) {}

  group(zaloId: string): GroupRow | undefined {
    return this.db.prepare("SELECT * FROM dir_groups WHERE zalo_id = ?").get(zaloId) as GroupRow | undefined;
  }

  insertGroup(zaloId: string, name: string, memberCount: number, at: string): void {
    this.db
      .prepare("INSERT INTO dir_groups (zalo_id, name, member_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run(zaloId, name, memberCount, at, at);
  }

  updateGroupInfo(zaloId: string, name: string, memberCount: number, at: string): void {
    this.db.prepare("UPDATE dir_groups SET name = ?, member_count = ?, updated_at = ? WHERE zalo_id = ?").run(name, memberCount, at, zaloId);
  }

  setActive(zaloId: string, active: boolean, at: string): void {
    this.db.prepare("UPDATE dir_groups SET active = ?, updated_at = ? WHERE zalo_id = ?").run(active ? 1 : 0, at, zaloId);
  }

  writeClassification(
    zaloId: string,
    c: { kind: string; classId: string | null; subjectId: string | null; confidence: number; source: string; detail: string; evidenceAt: string },
    at: string,
  ): void {
    this.db
      .prepare(
        `UPDATE dir_groups SET kind = ?, class_id = ?, subject_id = ?, confidence = ?,
           evidence_source = ?, evidence_detail = ?, evidence_at = ?, updated_at = ? WHERE zalo_id = ?`,
      )
      .run(c.kind, c.classId, c.subjectId, c.confidence, c.source, c.detail, c.evidenceAt, at, zaloId);
  }

  groupsOfClass(classId: string): GroupRow[] {
    return this.db.prepare("SELECT * FROM dir_groups WHERE class_id = ? AND active = 1 ORDER BY zalo_id").all(classId) as GroupRow[];
  }

  activeGroups(): GroupRow[] {
    return this.db.prepare("SELECT * FROM dir_groups WHERE active = 1 ORDER BY zalo_id").all() as GroupRow[];
  }

  groupsOfSubject(subjectId: string): GroupRow[] {
    return this.db.prepare("SELECT * FROM dir_groups WHERE subject_id = ? AND active = 1 ORDER BY zalo_id").all(subjectId) as GroupRow[];
  }

  unconfirmed(): GroupRow[] {
    return this.db
      .prepare("SELECT * FROM dir_groups WHERE active = 1 AND evidence_source <> 'person' ORDER BY zalo_id")
      .all() as GroupRow[];
  }

  voice(zaloId: string): { subject_id: string; voice: number; set_by: string; set_at: string } | undefined {
    return this.db.prepare("SELECT subject_id, voice, set_by, set_at FROM dir_group_voice WHERE group_zalo_id = ?").get(zaloId) as
      | { subject_id: string; voice: number; set_by: string; set_at: string }
      | undefined;
  }

  writeVoice(zaloId: string, subjectId: string, on: boolean, by: string, at: string): void {
    this.db
      .prepare(
        `INSERT INTO dir_group_voice (group_zalo_id, subject_id, voice, set_by, set_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(group_zalo_id) DO UPDATE SET subject_id = excluded.subject_id, voice = excluded.voice, set_by = excluded.set_by, set_at = excluded.set_at`,
      )
      .run(zaloId, subjectId, on ? 1 : 0, by, at);
  }

  member(groupZaloId: string, personZaloId: string): MemberRow | undefined {
    return this.db
      .prepare("SELECT * FROM dir_members WHERE group_zalo_id = ? AND person_zalo_id = ?")
      .get(groupZaloId, personZaloId) as MemberRow | undefined;
  }

  members(groupZaloId: string): MemberRow[] {
    return this.db.prepare("SELECT * FROM dir_members WHERE group_zalo_id = ? ORDER BY person_zalo_id").all(groupZaloId) as MemberRow[];
  }

  writeMember(m: MemberRow): void {
    this.db
      .prepare(
        `INSERT INTO dir_members (group_zalo_id, person_zalo_id, role, subject_id, confidence, evidence_source, evidence_detail, evidence_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(group_zalo_id, person_zalo_id) DO UPDATE SET
           role = excluded.role, subject_id = excluded.subject_id, confidence = excluded.confidence,
           evidence_source = excluded.evidence_source, evidence_detail = excluded.evidence_detail, evidence_at = excluded.evidence_at`,
      )
      .run(m.group_zalo_id, m.person_zalo_id, m.role, m.subject_id, m.confidence, m.evidence_source, m.evidence_detail, m.evidence_at);
  }

  grant(personZaloId: string, role: string, classId: string, at: string): void {
    this.db
      .prepare("INSERT INTO dir_roles (person_zalo_id, role, class_id, granted_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
      .run(personZaloId, role, classId, at);
  }

  revoke(personZaloId: string, role: string, classId: string): void {
    this.db.prepare("DELETE FROM dir_roles WHERE person_zalo_id = ? AND role = ? AND class_id = ?").run(personZaloId, role, classId);
  }

  roles(personZaloId: string): RoleRow[] {
    return this.db
      .prepare("SELECT role, class_id FROM dir_roles WHERE person_zalo_id = ? ORDER BY role, class_id")
      .all(personZaloId) as RoleRow[];
  }
}

import type { Db } from "../db/database.js";
import type { Clock } from "../time/clock.js";
import { foldVi, normalizeVi } from "../time/normalize-vi.js";
import { DirectoryRepo, type GroupRow, type MemberRow } from "./repo.js";

/** Roles are strings; packs add their own with `Directory.registerRoles`. */
export type Role = string;
/** `owner`: the owner of the centre. Holds `bql` too; when two approvers disagree, the owner's answer counts. */
export const CORE_ROLES = ["admin", "bql", "owner", "staff"] as const;

/** `teachers`: the group of one class's teachers. `staff`: the centre-wide staff group; who may write there: outbox/gate.ts. */
export type GroupKind = "main" | "private" | "control" | "staff" | "teachers" | "one_to_one" | "test" | "unknown";

/**
 * Where a classification comes from. "person": somebody said so. "name": the group's own name says plainly what it is. Both
 * count as confirmed; a person's word always wins over a name. The others are guesses.
 */
export type Evidence = { source: "rule" | "sheet" | "ai" | "name" | "person"; detail: string; at: Date };

export type GroupRecord = {
  zaloId: string;
  name: string;
  memberCount: number;
  active: boolean;
  kind: GroupKind;
  /** Opaque to core. */
  classId?: string;
  /** Opaque to core (the Linglot pack stores its student id here). */
  subjectId?: string;
  confidence: number;
  evidence?: Evidence;
  /** True when a person said what the group is, or its name says it plainly (evidence "person" or "name"). */
  confirmed: boolean;
  /** When the account first saw the group: what was written there before that, nobody here has read. */
  since?: Date;
};

type MemberRecord = {
  groupZaloId: string;
  personZaloId: string;
  role: Role;
  subjectId?: string;
  confidence: number;
  evidence: Evidence;
  confirmed: boolean;
};

type Classification = {
  kind: GroupKind;
  classId?: string;
  subjectId?: string;
  confidence: number;
  evidence: Evidence;
};

type DirectoryLogger = { warn(obj: Record<string, unknown>, msg?: string): void };

/** "GV- MINH ANH 1-1", "gv Minh Anh": a teachers' group by its name, whatever it was once taken for. */
export const namedForTeachers = (name: string): boolean => /^\s*(?:gv|giao vien)(?![\p{L}\p{N}])/iu.test(foldVi(name));

/** A person said it, or the name says it plainly. A group named for the teachers is no family's unless a person said so. */
function settled(r: GroupRow): boolean {
  if (r.evidence_source === "person") return true;
  return r.evidence_source === "name" && !((r.kind === "private" || r.kind === "one_to_one") && namedForTeachers(r.name));
}

/** A directory call that cannot be honoured (unknown group, unclassified group, unknown role). */
export class DirectoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DirectoryError";
  }
}

type HeldRole = { role: Role; classId?: string };

function toGroup(r: GroupRow): GroupRecord {
  const g: GroupRecord = {
    zaloId: r.zalo_id,
    name: r.name,
    memberCount: r.member_count,
    active: r.active === 1,
    kind: r.kind as GroupKind,
    confidence: r.confidence,
    confirmed: settled(r),
    since: new Date(r.created_at),
  };
  if (r.class_id !== null) g.classId = r.class_id;
  if (r.subject_id !== null) g.subjectId = r.subject_id;
  if (r.evidence_source !== "" && r.evidence_at !== null) {
    g.evidence = { source: r.evidence_source as Evidence["source"], detail: r.evidence_detail, at: new Date(r.evidence_at) };
  }
  return g;
}

function toMember(r: MemberRow): MemberRecord {
  const m: MemberRecord = {
    groupZaloId: r.group_zalo_id,
    personZaloId: r.person_zalo_id,
    role: r.role,
    confidence: r.confidence,
    evidence: { source: r.evidence_source as Evidence["source"], detail: r.evidence_detail, at: new Date(r.evidence_at) },
    confirmed: r.evidence_source === "person",
  };
  if (r.subject_id !== null) m.subjectId = r.subject_id;
  return m;
}

/**
 * People, roles and groups. Core knows nothing about students or classes: class and subject ids are opaque.
 * A classification or member role confirmed by a person is never replaced by another source.
 */
export class Directory {
  private readonly repo: DirectoryRepo;
  private readonly roles = new Set<string>(CORE_ROLES);

  constructor(
    db: Db,
    private readonly clock: Pick<Clock, "now">,
    private readonly log?: DirectoryLogger,
  ) {
    this.repo = new DirectoryRepo(db);
  }

  /** Packs add their roles (gv, ta, hs, ph, ...). Safe to call more than once. */
  registerRoles(roles: string[]): void {
    for (const r of roles) this.roles.add(r);
  }

  private requireRole(role: string): void {
    if (!this.roles.has(role)) throw new DirectoryError(`Unknown role "${role}"`);
  }

  private stamp(): string {
    return this.clock.now().toISOString();
  }

  upsertGroup(g: { zaloId: string; name: string; memberCount: number }): { created: boolean; renamedFrom?: string } {
    const existing = this.repo.group(g.zaloId);
    if (!existing) {
      this.repo.insertGroup(g.zaloId, g.name, g.memberCount, this.stamp());
      return { created: true };
    }
    this.repo.updateGroupInfo(g.zaloId, g.name, g.memberCount, this.stamp());
    if (normalizeVi(existing.name) !== normalizeVi(g.name)) return { created: false, renamedFrom: existing.name };
    return { created: false };
  }

  setGroupActive(zaloId: string, active: boolean): void {
    if (!this.repo.group(zaloId)) {
      this.log?.warn({ zaloId, active }, "setGroupActive ignored: unknown group");
      return;
    }
    this.repo.setActive(zaloId, active, this.stamp());
  }

  classifyGroup(zaloId: string, c: Classification): void {
    const existing = this.repo.group(zaloId);
    if (!existing) throw new DirectoryError(`Unknown group ${zaloId}`);
    if (existing.evidence_source === "person" && c.evidence.source !== "person") {
      this.log?.warn({ zaloId, source: c.evidence.source, kind: c.kind }, "classification ignored: group already confirmed by a person");
      return;
    }
    this.repo.writeClassification(
      zaloId,
      {
        kind: c.kind,
        classId: c.classId ?? null,
        subjectId: c.subjectId ?? null,
        confidence: c.confidence,
        source: c.evidence.source,
        detail: c.evidence.detail,
        evidenceAt: c.evidence.at.toISOString(),
      },
      this.stamp(),
    );
  }

  /** Records person evidence for the group's current classification. */
  confirmGroup(zaloId: string, by: string): void {
    const g = this.repo.group(zaloId);
    if (!g) throw new DirectoryError(`Unknown group ${zaloId}`);
    if (g.kind === "unknown") {
      throw new DirectoryError(`Group ${zaloId} has no classification yet; classify it before confirming`);
    }
    this.repo.writeClassification(
      zaloId,
      {
        kind: g.kind,
        classId: g.class_id,
        subjectId: g.subject_id,
        confidence: 1,
        source: "person",
        detail: `confirmed by ${by}`,
        evidenceAt: this.stamp(),
      },
      this.stamp(),
    );
  }

  group(zaloId: string): GroupRecord | null {
    const r = this.repo.group(zaloId);
    return r ? toGroup(r) : null;
  }

  /** Active groups of a class. */
  groupsOfClass(classId: string): GroupRecord[] {
    return this.repo.groupsOfClass(classId).map(toGroup);
  }

  /** Every active group. */
  activeGroups(): GroupRecord[] {
    return this.repo.activeGroups().map(toGroup);
  }

  /** Active groups mapped to one subject (opaque to core). */
  groupsOfSubject(subjectId: string): GroupRecord[] {
    return this.repo.groupsOfSubject(subjectId).map(toGroup);
  }

  /** Active groups that are not confirmed, by a person or by a plain name. */
  unconfirmed(): GroupRecord[] {
    return this.repo.activeGroups().filter((r) => !settled(r)).map(toGroup);
  }

  /**
   * May the account write in this family's group? On as soon as the group is confirmed, until a person switches it off
   * (`setVoice`): that stays off, whoever the group is about later, until a person switches it on again.
   */
  voiceOn(zaloId: string): boolean {
    const g = this.repo.group(zaloId);
    return g !== undefined && g.active === 1 && settled(g) && this.repo.voice(zaloId)?.voice !== 0;
  }

  /** Switches the account's voice in a family's group off, or on again. */
  setVoice(zaloId: string, on: boolean, by: string): void {
    const g = this.repo.group(zaloId);
    if (!g) throw new DirectoryError(`Unknown group ${zaloId}`);
    this.repo.writeVoice(zaloId, g.subject_id ?? "", on, by, this.stamp());
  }

  setMemberRole(
    groupZaloId: string,
    personZaloId: string,
    r: { role: Role; subjectId?: string; confidence: number; evidence: Evidence },
  ): void {
    this.requireRole(r.role);
    const existing = this.repo.member(groupZaloId, personZaloId);
    if (existing?.evidence_source === "person" && r.evidence.source !== "person") {
      this.log?.warn(
        { groupZaloId, personZaloId, source: r.evidence.source, role: r.role },
        "member role ignored: already confirmed by a person",
      );
      return;
    }
    this.repo.writeMember({
      group_zalo_id: groupZaloId,
      person_zalo_id: personZaloId,
      role: r.role,
      subject_id: r.subjectId ?? null,
      confidence: r.confidence,
      evidence_source: r.evidence.source,
      evidence_detail: r.evidence.detail,
      evidence_at: r.evidence.at.toISOString(),
    });
  }

  memberRole(groupZaloId: string, personZaloId: string): MemberRecord | null {
    const r = this.repo.member(groupZaloId, personZaloId);
    return r ? toMember(r) : null;
  }

  membersOf(groupZaloId: string): MemberRecord[] {
    return this.repo.members(groupZaloId).map(toMember);
  }

  grantRole(personZaloId: string, role: Role, scope?: { classId?: string }): void {
    this.requireRole(role);
    this.repo.grant(personZaloId, role, scope?.classId ?? "", this.stamp());
  }

  revokeRole(personZaloId: string, role: Role, scope?: { classId?: string }): void {
    this.repo.revoke(personZaloId, role, scope?.classId ?? "");
  }

  /** Roles a person has from where they are, beside those granted; the pack says which. `granted`: those granted. */
  private implied: ((personZaloId: string, granted: readonly HeldRole[]) => HeldRole[]) | undefined;
  implyRoles(f: (personZaloId: string, granted: readonly HeldRole[]) => HeldRole[]): void {
    this.implied = f;
  }

  /** True for a role for every class, or one scoped to `classId`. */
  hasRole(personZaloId: string, role: Role, classId?: string): boolean {
    return this.rolesOf(personZaloId).some((r) => r.role === role && (r.classId === undefined || r.classId === classId));
  }

  rolesOf(personZaloId: string): HeldRole[] {
    const granted = this.repo.roles(personZaloId).map((r): HeldRole => (r.class_id === "" ? { role: r.role } : { role: r.role, classId: r.class_id }));
    const more = this.implied?.(personZaloId, granted) ?? [];
    return [...granted, ...more.filter((m) => !granted.some((g) => g.role === m.role && g.classId === m.classId))];
  }
}

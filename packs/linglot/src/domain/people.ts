import type { Clock, Db, Directory, GroupRecord } from "@linglot/core";
import { levelOf, type ClassStore } from "./classes.js";
import { staffNameOf } from "../member-roles.js";
import { parseHm } from "./text.js";

/** What a question or a problem is about; decides who hears of it first (feature architecture §3.2). */
export type RouteTopic = "homework" | "grades" | "teaching" | "progress" | "fees" | "complaints" | "policy" | "other";

export type WorkingHours = { from: string; to: string };

/** A staff member the bot could not reach by direct message, and since when (feature `staff`, decision 17). */
export type Unreachable = { personId: string; since: Date };

/** Working hours of a person nobody set them for (feature architecture §3.2). */
export const DEFAULT_HOURS: WorkingHours = { from: "06:00", to: "23:30" };

/** Roles that make a person staff of every class. */
const STAFF_EVERYWHERE = new Set(["bql", "admin", "staff", "chuyen_mon"]);
/** Groups with nobody in them but the centre's people. */
const STAFF_GROUPS = new Set(["staff", "teachers", "control"]);

const minutes = (hhmm: string): number => {
  const { h, m } = parseHm(hhmm);
  return h * 60 + m;
};

/**
 * Who does what for a class: whether a person is staff of it, who its GV is, whom to tell about a topic and in which
 * order, when each person works (pack table `p_linglot_staff_hours`) and which staff the bot cannot reach by DM
 * (`p_linglot_staff_reach`).
 */
export class People {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly directory: Pick<Directory, "hasRole" | "rolesOf" | "groupsOfClass" | "group">;
  private readonly classes: Pick<ClassStore, "get">;
  private readonly defaultHours: () => WorkingHours;
  /** What people said they, or a colleague, are called, by Zalo id (`persona.titles`). */
  private readonly titles: () => Record<string, string>;
  /** Whom the management named to be asked in the main teacher's place (`teacher-watch.asked` of the class), "" for nobody. */
  private readonly asked: (classId: string) => string;

  /** `defaultHours`: the hours of a person nobody set them for (the setting `staff.defaultHours`); 06:00–23:30 when absent. */
  constructor(o: { db: Db; clock: Pick<Clock, "now">; directory: Pick<Directory, "hasRole" | "rolesOf" | "groupsOfClass" | "group">; classes: Pick<ClassStore, "get">; defaultHours?: () => WorkingHours; titles?: () => Record<string, string>; asked?: (classId: string) => string }) {
    this.db = o.db;
    this.titles = o.titles ?? (() => ({}));
    this.asked = o.asked ?? (() => "");
    this.clock = o.clock;
    this.directory = o.directory;
    this.classes = o.classes;
    this.defaultHours = o.defaultHours ?? (() => DEFAULT_HOURS);
  }

  /**
   * The GV or TA of the class, BQL, admin, staff or chuyên môn (of any class), or somebody in the class's confirmed teacher group
   * who is not known as family.
   */
  isStaffOf(zaloId: string, classId: string): boolean {
    const c = this.classes.get(classId);
    if (c?.gvId === zaloId || (c?.ta !== undefined && c.ta !== "bot" && c.ta === zaloId)) return true;
    if (this.directory.hasRole(zaloId, "gv", classId) || this.directory.hasRole(zaloId, "ta", classId)) return true;
    return this.directory.rolesOf(zaloId).some((r) => STAFF_EVERYWHERE.has(r.role)) || this.inTeacherGroup(zaloId, classId);
  }

  /** Somebody of the centre, whichever class: by a role, or in a group only the centre's people are in. */
  isStaff(zaloId: string): boolean {
    return this.directory.rolesOf(zaloId).some((r) => STAFF_EVERYWHERE.has(r.role) || r.role === "gv" || r.role === "ta") || this.groupsWith(zaloId).some((g) => g.active && STAFF_GROUPS.has(g.kind));
  }

  /** One of the management who does not teach the class: in a student's own group that may be the parent. */
  onlyManages(zaloId: string, classId: string): boolean {
    const c = this.classes.get(classId);
    const teaches = c?.gvId === zaloId || c?.ta === zaloId || this.directory.hasRole(zaloId, "gv", classId) || this.directory.hasRole(zaloId, "ta", classId);
    return !teaches && this.directory.rolesOf(zaloId).some((r) => r.role === "bql" || r.role === "admin");
  }

  /** In the class's confirmed teacher group, and not known as family. */
  inTeacherGroup(zaloId: string, classId: string): boolean {
    const groups = this.directory.groupsOfClass(classId).filter((g) => g.active && g.confirmed && g.kind === "teachers");
    return groups.some((g) => this.membersOf(g.zaloId).some((m) => m.id === zaloId)) && !this.isFamily(zaloId);
  }

  /** Known as a student or a parent: by a role, by a person's word, or by their name in a family's group. How somebody writes ("cháu …") proves nothing here: teachers write so too. */
  isFamily(zaloId: string): boolean {
    return this.directory.rolesOf(zaloId).some((r) => r.role === "hs" || r.role === "ph") || this.db.prepare("SELECT 1 FROM dir_members WHERE person_zalo_id = ? AND role IN ('hs', 'ph') AND (evidence_source <> 'rule' OR evidence_detail LIKE 'tên hiển thị%') LIMIT 1").get(zaloId) !== undefined;
  }

  /**
   * Whoever is in a class's confirmed teacher group teaches that class, though nobody said so; it ends when they leave the group.
   * Anybody there: only somebody whose role covers every class already needs nothing more.
   */
  impliedRoles(zaloId: string, granted: readonly { role: string; classId?: string }[]): { role: string; classId: string }[] {
    if (granted.some((r) => r.classId === undefined && r.role !== "hs" && r.role !== "ph")) return [];
    const taught = new Set(this.groupsWith(zaloId).flatMap((g) => (g.active && g.confirmed && g.kind === "teachers" && g.classId !== undefined ? [g.classId] : [])));
    return [...taught].map((classId) => ({ role: "gv", classId }));
  }

  /** The groups a person is in, from the lists kept so far. */
  private groupsWith(zaloId: string): GroupRecord[] {
    const ids = this.db.prepare("SELECT group_id AS id FROM p_linglot_group_members WHERE person_id = ?").all(zaloId) as { id: string }[];
    return ids.flatMap(({ id }) => this.directory.group(id) ?? []);
  }

  /** Who is in a Zalo group, from the lists kept so far. `name` is empty until it was read. */
  membersOf(groupId: string): { id: string; name: string }[] {
    return this.db.prepare("SELECT person_id AS id, name FROM p_linglot_group_members WHERE group_id = ? ORDER BY person_id").all(groupId) as { id: string; name: string }[];
  }

  /** Replaces the list of who is in a group; a name read before stays when this list has none. */
  keepMembers(groupId: string, members: readonly { id: string; name?: string }[]): void {
    const names = new Map(this.membersOf(groupId).map((m) => [m.id, m.name]));
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM p_linglot_group_members WHERE group_id = ?").run(groupId);
      const insert = this.db.prepare("INSERT OR REPLACE INTO p_linglot_group_members (group_id, person_id, name) VALUES (?, ?, ?)");
      for (const m of members) insert.run(groupId, m.id, m.name ?? names.get(m.id) ?? "");
    })();
  }

  /** How the management called this person when giving them a class ("cô Lan"); the bare name replaces what Zalo shows. */
  setName(zaloId: string, name: string, title: string | undefined, by: string): void {
    this.db
      .prepare(
        "INSERT INTO p_linglot_staff_names (person_id, name, title, set_by, set_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (person_id) DO UPDATE SET name = excluded.name, title = coalesce(excluded.title, title), set_by = excluded.set_by, set_at = excluded.set_at",
      )
      .run(zaloId, name, title ?? null, by, this.clock.now().toISOString());
  }

  /** "thầy" or "cô": as they or a colleague said, else as the management called them when giving them a class; undefined while nobody said. */
  titleOf(zaloId: string): string | undefined {
    const own = this.titles()[zaloId];
    const kept = (this.db.prepare("SELECT title FROM p_linglot_staff_names WHERE person_id = ?").get(zaloId) as { title: string | null } | undefined)?.title;
    return /^(?:thầy|cô)(?=\s|$)/iu.exec((own ?? kept ?? "").normalize("NFC").trim())?.[0].toLocaleLowerCase("vi");
  }

  /** The title people use, while somebody said it, and the name: the management's, else the Zalo name without "Gv -", else "". */
  private known(zaloId: string): { title: string | undefined; name: string } {
    const r = this.db.prepare("SELECT name, title FROM p_linglot_staff_names WHERE person_id = ?").get(zaloId) as { name: string; title: string | null } | undefined;
    const shown = (): string => {
      const m = this.db.prepare("SELECT sender_name AS n FROM messages WHERE sender_id = ? AND sender_name <> '' ORDER BY at DESC LIMIT 1").get(zaloId) as { n: string } | undefined;
      if (m !== undefined) return staffNameOf(m.n);
      const g = this.db.prepare("SELECT name AS n FROM p_linglot_group_members WHERE person_id = ? AND name <> '' LIMIT 1").get(zaloId) as { n: string } | undefined;
      return g === undefined ? "" : staffNameOf(g.n);
    };
    return { title: this.titleOf(zaloId) ?? r?.title ?? undefined, name: (r?.name ?? shown()).trim() };
  }

  /** How to address a teacher at the start of a message: "Cô Lan"; while nobody said which, "Cô (Thầy)" without the name, as the management asked. */
  callOf(zaloId: string): string {
    const { title, name } = this.known(zaloId);
    return title === undefined ? "Cô (Thầy)" : `${title.charAt(0).toLocaleUpperCase("vi")}${title.slice(1)} ${name.split(/\s+/u).at(-1) ?? ""}`.trim();
  }

  /** How they are named to others: "Cô Lan", the bare name while nobody said "cô" or "thầy", "" when none is known. */
  nameOf(zaloId: string): string {
    const { title, name } = this.known(zaloId);
    return title === undefined ? name : this.callOf(zaloId);
  }

  gvOf(classId: string): string | undefined {
    return this.classes.get(classId)?.gvId;
  }

  /** The person named in the main teacher's place, while they are in the class's teacher group: a tag reaches nobody else. */
  private insteadOf(classId: string): string | undefined {
    const named = this.asked(classId);
    return named !== "" && this.inTeacherGroup(named, classId) ? named : undefined;
  }

  /** Whom Vinh asks for the class's work, and tags: the main teacher, or the person named in their place. What a teacher answers for (pay, lapses) stays with `gvOf`. */
  askedOf(classId: string): string | undefined {
    return this.insteadOf(classId) ?? this.gvOf(classId);
  }

  /**
   * The Zalo ids to tell about `topic` for the class, first one first (§3.2): homework and grades → the human TA, then
   * the GV; teaching and progress → the GV, then the class's chuyên môn (the class's own, else the chuyên môn of its
   * level, else one for every class), or BQL while there is none (F-3); fees, complaints, policy and anything else →
   * BQL. Before them all, for what the teachers answer, the person named in the main teacher's place (`askedOf`). The bot as
   * TA, missing people and repeats are left out.
   */
  route(topic: RouteTopic, classId: string): string[] {
    const c = this.classes.get(classId);
    const ta = c?.ta !== undefined && c.ta !== "bot" ? c.ta : undefined;
    let ids: (string | undefined)[];
    switch (topic) {
      case "homework":
      case "grades":
        ids = [this.insteadOf(classId), ta, c?.gvId];
        break;
      case "teaching":
      case "progress": {
        ids = [this.insteadOf(classId), c?.gvId, ...this.chuyenMonOf(classId, c?.chuyenMonId, c?.level ?? levelOf(classId))];
        break;
      }
      default:
        ids = this.holders("bql", "");
    }
    const out: string[] = [];
    for (const id of ids) if (id !== undefined && id !== "" && id !== "bot" && !out.includes(id)) out.push(id);
    return out;
  }

  /** The chuyên môn of a class, narrowest first: its own, its level's (a role scoped to "B2"), every class's; else BQL. */
  private chuyenMonOf(classId: string, own: string | undefined, level: string | undefined): string[] {
    if (own !== undefined) return [own];
    for (const scope of [classId, ...(level !== undefined ? [level] : []), ""]) {
      const found = this.holders("chuyen_mon", scope);
      if (found.length > 0) return found;
    }
    return this.holders("bql", "");
  }

  /** The working hours of a person, HH:mm Vietnam time; the default hours (06:00–23:30) until someone sets them. */
  hours(zaloId: string): WorkingHours {
    const r = this.db.prepare("SELECT from_hm, to_hm FROM p_linglot_staff_hours WHERE person_id = ?").get(zaloId) as { from_hm: string; to_hm: string } | undefined;
    if (r) return { from: r.from_hm, to: r.to_hm };
    const d = this.defaultHours();
    // A default whose end is not after its start is not usable: the built-in hours stand in.
    try {
      if (minutes(d.to) > minutes(d.from)) return { from: d.from, to: d.to };
    } catch {
      // Not HH:mm: the built-in hours below.
    }
    return { ...DEFAULT_HOURS };
  }

  /** Replaces the list of staff the bot cannot reach by DM (the staff feature's daily check). */
  setUnreachable(list: Unreachable[]): void {
    const at = this.clock.now().toISOString();
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM p_linglot_staff_reach").run();
      const insert = this.db.prepare("INSERT INTO p_linglot_staff_reach (person_id, unreachable_since, checked_at) VALUES (?, ?, ?)");
      for (const u of list) insert.run(u.personId, u.since.toISOString(), at);
    })();
  }

  /** Staff the bot could not reach by DM at the last daily check, longest first. */
  unreachable(): Unreachable[] {
    return (
      this.db.prepare("SELECT person_id, unreachable_since FROM p_linglot_staff_reach ORDER BY unreachable_since, person_id").all() as { person_id: string; unreachable_since: string }[]
    ).map((r) => ({ personId: r.person_id, since: new Date(r.unreachable_since) }));
  }

  setHours(zaloId: string, from: string, to: string, by: string): void {
    if (minutes(to) <= minutes(from)) throw new Error(`Working hours cannot end (${to}) before they start (${from})`);
    this.db
      .prepare(
        "INSERT INTO p_linglot_staff_hours (person_id, from_hm, to_hm, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (person_id) DO UPDATE SET from_hm = excluded.from_hm, to_hm = excluded.to_hm, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
      )
      .run(zaloId, from, to, this.clock.now().toISOString(), by);
  }

  /** Holders of a role with exactly this scope ("" = every class), longest held first. */
  holders(role: string, classId: string): string[] {
    return (
      this.db.prepare("SELECT person_zalo_id FROM dir_roles WHERE role = ? AND class_id = ? ORDER BY granted_at, person_zalo_id").all(role, classId) as { person_zalo_id: string }[]
    ).map((r) => r.person_zalo_id);
  }
}

import type { Clock, Db, Directory } from "@linglot/core";
import type { ClassStore } from "./classes.js";
import { parseHm } from "./text.js";

/** What a question or a problem is about; decides who hears of it first (feature architecture §3.2). */
export type RouteTopic = "homework" | "grades" | "teaching" | "progress" | "fees" | "complaints" | "policy" | "other";

export type WorkingHours = { from: string; to: string };

/** Working hours of a person nobody set them for (feature architecture §3.2). */
export const DEFAULT_HOURS: WorkingHours = { from: "08:00", to: "21:30" };

/** Roles that make a person staff of every class. */
const STAFF_EVERYWHERE = new Set(["bql", "admin", "staff", "chuyen_mon"]);

const minutes = (hhmm: string): number => {
  const { h, m } = parseHm(hhmm);
  return h * 60 + m;
};

/**
 * Who does what for a class: whether a person is staff of it, who its GV is, whom to tell about a topic and in which
 * order, and when each person works (pack table `p_linglot_staff_hours`).
 */
export class People {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly directory: Pick<Directory, "hasRole" | "rolesOf">;
  private readonly classes: Pick<ClassStore, "get">;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; directory: Pick<Directory, "hasRole" | "rolesOf">; classes: Pick<ClassStore, "get"> }) {
    this.db = o.db;
    this.clock = o.clock;
    this.directory = o.directory;
    this.classes = o.classes;
  }

  /** The GV or TA of the class, or BQL, admin, staff or chuyên môn (of any class). */
  isStaffOf(zaloId: string, classId: string): boolean {
    const c = this.classes.get(classId);
    if (c?.gvId === zaloId || (c?.ta !== undefined && c.ta !== "bot" && c.ta === zaloId)) return true;
    if (this.directory.hasRole(zaloId, "gv", classId) || this.directory.hasRole(zaloId, "ta", classId)) return true;
    return this.directory.rolesOf(zaloId).some((r) => STAFF_EVERYWHERE.has(r.role));
  }

  gvOf(classId: string): string | undefined {
    return this.classes.get(classId)?.gvId;
  }

  /**
   * The Zalo ids to tell about `topic` for the class, first one first (§3.2): homework and grades → the human TA, then
   * the GV; teaching and progress → the GV, then the class's chuyên môn, or BQL while it has none (F-3); fees,
   * complaints, policy and anything else → BQL. The bot as TA, missing people and repeats are left out.
   */
  route(topic: RouteTopic, classId: string): string[] {
    const c = this.classes.get(classId);
    const ta = c?.ta !== undefined && c.ta !== "bot" ? c.ta : undefined;
    let ids: (string | undefined)[];
    switch (topic) {
      case "homework":
      case "grades":
        ids = [ta, c?.gvId];
        break;
      case "teaching":
      case "progress": {
        const chuyenMon = c?.chuyenMonId !== undefined ? [c.chuyenMonId] : this.holders("chuyen_mon", classId);
        ids = [c?.gvId, ...(chuyenMon.length > 0 ? chuyenMon : this.holders("bql", ""))];
        break;
      }
      default:
        ids = this.holders("bql", "");
    }
    const out: string[] = [];
    for (const id of ids) if (id !== undefined && id !== "" && id !== "bot" && !out.includes(id)) out.push(id);
    return out;
  }

  /** The working hours of a person, HH:mm Vietnam time; 08:00–21:30 until someone sets them. */
  hours(zaloId: string): WorkingHours {
    const r = this.db.prepare("SELECT from_hm, to_hm FROM p_linglot_staff_hours WHERE person_id = ?").get(zaloId) as { from_hm: string; to_hm: string } | undefined;
    return r ? { from: r.from_hm, to: r.to_hm } : { ...DEFAULT_HOURS };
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
  private holders(role: string, classId: string): string[] {
    return (
      this.db.prepare("SELECT person_zalo_id FROM dir_roles WHERE role = ? AND class_id = ? ORDER BY granted_at, person_zalo_id").all(role, classId) as { person_zalo_id: string }[]
    ).map((r) => r.person_zalo_id);
  }
}

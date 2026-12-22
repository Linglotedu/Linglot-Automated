import type { GroupRecord } from "../directory/directory.js";
import type { Pinned, ThreadClass } from "../pipeline/relevance.js";
import type { PermissionRule } from "./types.js";

/**
 * The access layers: who may ask the account (Vinh) for which kind of action, and where. ONE table, here; the same
 * table is in docs/design/2026-12-19-vinh-conduct.md. The pipeline asks `placeVerdict` before it runs anything a
 * person asked for; the command bus still checks each action's own `permission` (this table never lets anyone do
 * more than their roles allow, it only decides where and how a permitted action is handled).
 *
 * Identity is always the Zalo id and the role table (`dir_roles`, plus a person's role in a family group), never the
 * display name: someone who renames themselves "Thu Hà" is still "unknown".
 */

/** How far an action reaches. Declared on an action (`ActionDef.reach`), else derived by `reachOf`. */
export type Reach = "read" | "thread" | "class" | "multi" | "system";
const REACH_ORDER: readonly Reach[] = ["read", "thread", "class", "multi", "system"];

/** A person's rank, highest first. Only the highest role a person holds counts. */
export type Rank = "admin" | "bql" | "chuyen_mon" | "gv" | "ta" | "staff" | "parent" | "student" | "unknown";
const RANK_ORDER: readonly Rank[] = ["admin", "bql", "chuyen_mon", "gv", "ta", "staff", "parent", "student", "unknown"];

/** Where a message was written: the pipeline's thread class. */
export type Place = ThreadClass;
export const PLACES: readonly Place[] = ["dm", "control", "test", "staff", "teachers", "main", "private", "one_to_one", "unknown"];

/**
 * - `run`: handle it here as usual (read-backs, approvals and trial mode apply as always).
 * - `private`: carried out, but nothing internal is shown in front of the families: one short, natural line here
 *   ("Dạ vâng ạ, em nhắn cô chi tiết nhé.") and the rest by direct message: the answer, the result, or the read-back
 *   that waits for 'đúng' when the command was written in free words. Approval codes go to the control room as always.
 * - `redirect`: ask the person, as a colleague would, to bring it to the shared group (control group, or the staff
 *   group for staff-level actions) so the higher-ups see what is asked.
 * - `refuse`: one polite sentence (internal places only).
 * - `silent`: nothing (parents' and students' messages are not commands).
 */
export type Verdict = "run" | "private" | "redirect" | "refuse" | "silent";

/** The highest reach each rank may ask for at all. Above it: `refuse` in internal places, `silent` elsewhere. */
const RANK_CEILING: Record<Rank, Reach | undefined> = {
  admin: "system",
  bql: "system",
  chuyen_mon: "multi",
  gv: "class",
  ta: "class",
  staff: "read",
  parent: undefined,
  student: undefined,
  unknown: undefined,
};

/** Places where families read along: the account never handles a command in front of them. */
const FAMILY_PLACES: readonly Place[] = ["main", "private", "one_to_one", "unknown"];
export const isFamilyPlace = (p: Place): boolean => FAMILY_PLACES.includes(p);

/** The places where commands belong ("commandable"): the control and test groups. */
const COMMAND_PLACES: readonly Place[] = ["control", "test"];

const atMost = (reach: Reach, ceiling: Reach): boolean => REACH_ORDER.indexOf(reach) <= REACH_ORDER.indexOf(ceiling);
const small = (reach: Reach): boolean => atMost(reach, "class");

const MANAGEMENT: readonly Rank[] = ["admin", "bql"];
const STAFF: readonly Rank[] = ["chuyen_mon", "gv", "ta", "staff"];
/** The ranks family actions are for: parents, students, and anyone else in a family's thread. */
const FAMILY_RANKS: readonly Rank[] = ["parent", "student", "unknown"];
export const isFamilyRank = (r: Rank): boolean => FAMILY_RANKS.includes(r);
/** A family's own threads, where a staff member's thread request may run quietly (never the class's main group: every post there is the management's to approve). */
const THREAD_PLACES: readonly Place[] = ["private", "one_to_one"];

/** An action's flags the table reads besides its reach (`ActionDef.readOnly`, `family`, `classWide`, `quietInThread`). */
type AccessFlags = { readOnly?: boolean; family?: "read" | "notice"; classWide?: boolean; quietInThread?: boolean; outsider?: boolean };
/**
 * Facts about the thread: `mapped` when a person confirmed the group's kind and class (M23; an unconfirmed family group
 * gets nothing from the family layer); `ownClass` when the requester holds a role in that class.
 */
export type PlaceFacts = { mapped?: boolean; ownClass?: boolean };

/**
 * The table. Read it as: rank (management / staff / everyone else) × place × reach → verdict.
 *
 * | who \ where            | DM                 | control, test | staff group, teacher group   | class main, family private, 1-1, unknown |
 * |------------------------|--------------------|---------------|------------------------------|------------------------------------------|
 * | admin, BQL             | run                | run           | run                          | private (carried out; details by DM)     |
 * | chuyên môn, GV, TA,    | read-only or up to | run           | run; a multi/system change   | read → private; others → redirect        |
 * | other staff            | class → run;       |               | → redirect                   | (discreet)                               |
 * |                        | others → redirect  |               |                              |                                          |
 * | parent, student,       | silent             | refuse        | refuse                       | silent                                   |
 * | unknown                |                    |               |                              |                                          |
 *
 * Management may command anywhere: the place never stops them, it only decides what is said where.
 * A read-only action (`readOnly`) runs for staff in a DM and the staff group whatever its reach (a chuyên môn's look at
 * every B2 class); a staff member's change to one class (a GV's "Cho Minh nộp đến chủ nhật") runs in a DM with its
 * read-back, as the scenarios (§3, §5) have it. Only changes wider than a class go to the shared group.
 * Staff are further capped by `RANK_CEILING` (chuyên môn up to multi-group, GV and TA up to their class, other staff
 * read-only): above it `refuse` in internal places, `silent` in family places.
 *
 * Two layers on top, both only in a group whose mapping a person confirmed (`at.mapped`):
 * - **Family actions** (`family: "read" | "notice"`) for parents and students: run in a family's private or 1-1 group only.
 *   A member nobody has placed yet (unknown) gets a "notice" and class facts (`classWide`), never a student's. In a class
 *   main group, a DM and the internal groups they stay as above.
 * - **Thread requests in one's own class** (`quietInThread`, reach "thread"): staff in a private or 1-1 group of
 *   a class they hold a role in (`at.ownClass`), and the management in any, run them there, quietly. In another class's group: redirect, as above.
 */
export function placeVerdict(rank: Rank, place: Place, reach: Reach, flags: AccessFlags = {}, at: PlaceFacts = {}): Verdict {
  const family = isFamilyPlace(place);
  if (FAMILY_RANKS.includes(rank) && flags.family !== undefined && at.mapped === true) {
    // Someone nobody has placed yet may tell the centre something, but hears nothing about a student.
    if (place === "private" || place === "one_to_one") return rank === "unknown" && flags.family === "read" && flags.classWide !== true ? "silent" : "run";
  }
  // Someone nobody knows, by direct message: only what is made for them (passing their words on).
  if (rank === "unknown" && place === "dm" && flags.outsider === true) return "run";
  const ceiling = RANK_CEILING[rank];
  if (ceiling === undefined || !atMost(reach, ceiling)) {
    if (family || (place === "dm" && ceiling === undefined)) return "silent";
    return "refuse";
  }
  const quietHere = flags.quietInThread === true && reach === "thread" && at.mapped === true && THREAD_PLACES.includes(place);
  if (MANAGEMENT.includes(rank)) {
    if (quietHere) return "run";
    return family ? "private" : "run";
  }
  if (STAFF.includes(rank)) {
    if (COMMAND_PLACES.includes(place)) return "run";
    if (place === "staff" || place === "teachers" || place === "dm") return small(reach) || flags.readOnly === true ? "run" : "redirect";
    if (quietHere && at.ownClass === true) return "run";
    return reach === "read" ? "private" : "redirect";
  }
  return family || place === "dm" ? "silent" : "refuse";
}

/**
 * The one class a person works in as GV or TA, when it is exactly one and they hold no role over every class (management,
 * chuyên môn): what a request of theirs that names no class is about. Undefined otherwise (several classes: they name it).
 */
export function ownClassOf(roles: { role: string; classId?: string }[]): string | undefined {
  if (roles.some((r) => r.classId === undefined || r.role === "chuyen_mon")) return undefined;
  const classes = new Set(roles.filter((r) => r.role === "gv" || r.role === "ta").map((r) => r.classId));
  return classes.size === 1 ? [...classes][0] : undefined;
}

/** Role names (as stored in `dir_roles` and group membership) → rank. */
const ROLE_RANK: Record<string, Rank> = {
  admin: "admin", owner: "bql", bql: "bql", chuyen_mon: "chuyen_mon", gv: "gv", ta: "ta", staff: "staff", ph: "parent", hs: "student",
};

/** The highest rank among a person's roles; "unknown" without any. */
export function rankOf(roles: Iterable<string>): Rank {
  let best = RANK_ORDER.length - 1;
  for (const r of roles) {
    const rank = ROLE_RANK[r];
    if (rank !== undefined) best = Math.min(best, RANK_ORDER.indexOf(rank));
  }
  return RANK_ORDER[best] as Rank;
}

/**
 * An action's reach: its own `reach`, else from its flags. Read-only → "read"; a command limited to the person's own
 * class (`role:x(own-class)` rules) → "class"; anything else → "multi" (the safe side: never handled in front of
 * families, and above the ceiling of GV and TA).
 */
export function reachOf(a: { reach?: Reach; readOnly?: boolean; permission: PermissionRule[] }): Reach {
  if (a.reach) return a.reach;
  if (a.readOnly) return "read";
  if (a.permission.length > 0 && a.permission.every((p) => p === "scheduler" || p.endsWith("(own-class)"))) return "class";
  return "multi";
}

/** The place of a requester's thread: a direct message (thread = the person, not a group), a pinned group, or the group's kind. */
export function placeOf(threadId: string, zaloId: string, group: GroupRecord | null, pinned: Pinned): Place {
  if (threadId === pinned.controlGroupId) return "control";
  if (threadId === pinned.testGroupId) return "test";
  if (threadId === zaloId && group === null) return "dm";
  if (!group || group.kind === "control" || group.kind === "test" || (group.kind === "teachers" && !group.confirmed)) return "unknown";
  return group.kind;
}

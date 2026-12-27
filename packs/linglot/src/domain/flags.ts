import { randomUUID } from "node:crypto";
import { foldVi, type Bi, type Clock, type Db } from "@linglot/core";
import type { LinglotEmit } from "./events.js";
import type { Graded } from "./scoring.js";

/** What a risk flag is about (feature architecture §6.1). Facts, never a label ("kém", "lười" are never written). */
export const FLAG_TYPES = ["absent", "missing-work", "falling", "no-homework", "check-own-work"] as const;
export type FlagType = (typeof FLAG_TYPES)[number];

/** `reminded`: the GV said they reminded the student; `escalated`: told again to the GV and BQL; `closed`: done. */
export type FlagState = "open" | "reminded" | "escalated" | "closed";

/** One dated fact behind a flag, in both languages ("vắng buổi 12 (15/12)"). `date` is the Vietnam day, yyyy-mm-dd. */
export type Evidence = { date: string; vi: string; en: string };

export type Flag = {
  id: string;
  studentId: string;
  classId: string;
  type: FlagType;
  /** The article it rests on ("Điều 12.2"). */
  rule: string;
  evidence: Evidence[];
  state: FlagState;
  /** Raised while the feature ran in shadow: kept out of counts, reports and messages. */
  shadow: boolean;
  raisedAt: Date;
  remindedBy?: string;
  remindedAt?: Date;
  escalatedAt?: Date;
  closedBy?: string;
  closedAt?: Date;
  closeReason?: string;
};

type FlagRow = {
  id: string;
  student_id: string;
  class_id: string;
  type: string;
  rule: string;
  evidence_json: string;
  state: string;
  shadow: number;
  raised_at: string;
  reminded_by: string | null;
  reminded_at: string | null;
  escalated_at: string | null;
  closed_by: string | null;
  closed_at: string | null;
  close_reason: string | null;
};

function toFlag(r: FlagRow): Flag {
  const f: Flag = {
    id: r.id,
    studentId: r.student_id,
    classId: r.class_id,
    type: r.type as FlagType,
    rule: r.rule,
    evidence: JSON.parse(r.evidence_json) as Evidence[],
    state: r.state as FlagState,
    shadow: r.shadow === 1,
    raisedAt: new Date(r.raised_at),
  };
  if (r.reminded_by !== null) f.remindedBy = r.reminded_by;
  if (r.reminded_at !== null) f.remindedAt = new Date(r.reminded_at);
  if (r.escalated_at !== null) f.escalatedAt = new Date(r.escalated_at);
  if (r.closed_by !== null) f.closedBy = r.closed_by;
  if (r.closed_at !== null) f.closedAt = new Date(r.closed_at);
  if (r.close_reason !== null) f.closeReason = r.close_reason;
  return f;
}

/** The level of a class code ("B2.2" → "B2"), for `open({ level })`. */
const levelOfClass = (classId: string): string => (/^IE\d+$/u.test(classId) ? "IELTS" : (/^([ABC][12])\./u.exec(classId)?.[1] ?? ""));

/**
 * Risk flags (pack table `p_linglot_flags`): one open flag per student, type and shadow at a time. A flag is raised by
 * the rules below (code, never a model), told to the GV and BQL by the risk-flags feature, and closed by a person or after
 * clean weeks.
 */
export class FlagStore {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly emit: LinglotEmit;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; emit: LinglotEmit }) {
    this.db = o.db;
    this.clock = o.clock;
    this.emit = o.emit;
  }

  /** Stores a new flag and emits `flag.raised`; undefined (nothing stored or emitted) when one of that type is already open. */
  raise(f: { studentId: string; classId: string; type: FlagType; evidence: Evidence[]; rule: string; shadow: boolean }): Flag | undefined {
    const id = randomUUID();
    const added = this.db
      .prepare(
        `INSERT INTO p_linglot_flags (id, student_id, class_id, type, rule, evidence_json, state, shadow, raised_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?) ON CONFLICT DO NOTHING`,
      )
      .run(id, f.studentId, f.classId, f.type, f.rule, JSON.stringify(f.evidence), f.shadow ? 1 : 0, this.clock.now().toISOString()).changes;
    if (added === 0) return undefined;
    this.emit("flag.raised", { flagId: id, studentId: f.studentId, classId: f.classId, type: f.type, shadow: f.shadow });
    return this.get(id);
  }

  get(id: string): Flag | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_flags WHERE id = ?").get(id) as FlagRow | undefined;
    return r ? toFlag(r) : undefined;
  }

  /**
   * Open flags (not closed), oldest first: of a class, a level ("B2"), a student, or every class. Shadow flags only with
   * `shadow: true` (then only those), so a trial week never reaches a count.
   */
  open(o: { classId?: string; level?: string; studentId?: string; shadow?: boolean } = {}): Flag[] {
    const rows = this.db.prepare("SELECT * FROM p_linglot_flags WHERE closed_at IS NULL AND shadow = ? ORDER BY raised_at, rowid").all(o.shadow === true ? 1 : 0) as FlagRow[];
    return rows
      .map(toFlag)
      .filter((f) => (o.classId === undefined || f.classId === o.classId) && (o.studentId === undefined || f.studentId === o.studentId) && (o.level === undefined || levelOfClass(f.classId) === o.level));
  }

  /** The student's open flag of a type, if any. */
  openOf(studentId: string, type: FlagType, shadow: boolean): Flag | undefined {
    return this.open({ studentId, shadow }).find((f) => f.type === type);
  }

  /** When the student's last flag of this type was closed (a new flag counts only facts after it). */
  lastClosedAt(studentId: string, type: FlagType, shadow: boolean): Date | undefined {
    const r = this.db.prepare("SELECT MAX(closed_at) AS at FROM p_linglot_flags WHERE student_id = ? AND type = ? AND shadow = ? AND closed_at IS NOT NULL").get(studentId, type, shadow ? 1 : 0) as
      | { at: string | null }
      | undefined;
    return r?.at ? new Date(r.at) : undefined;
  }

  /** Flags raised or closed in [from, to) (real ones only), for counts in reports. */
  between(from: Date, to: Date): Flag[] {
    const rows = this.db
      .prepare("SELECT * FROM p_linglot_flags WHERE shadow = 0 AND ((raised_at >= ? AND raised_at < ?) OR (closed_at >= ? AND closed_at < ?)) ORDER BY raised_at, rowid")
      .all(from.toISOString(), to.toISOString(), from.toISOString(), to.toISOString()) as FlagRow[];
    return rows.map(toFlag);
  }

  /** The GV says they reminded the student ("chị nhắc Minh rồi"): the flag stays open, marked reminded. Safe to repeat. */
  remind(id: string, by: string): Flag {
    const f = this.mustOpen(id);
    if (f.state !== "reminded") this.db.prepare("UPDATE p_linglot_flags SET state = 'reminded', reminded_by = ?, reminded_at = ? WHERE id = ? AND closed_at IS NULL").run(by, this.clock.now().toISOString(), id);
    return this.get(id) as Flag;
  }

  /** Told again to the GV and BQL (Điều 11.5 step 2). Safe to repeat. */
  escalate(id: string): Flag {
    const f = this.mustOpen(id);
    if (f.state !== "escalated") this.db.prepare("UPDATE p_linglot_flags SET state = 'escalated', escalated_at = ? WHERE id = ? AND closed_at IS NULL").run(this.clock.now().toISOString(), id);
    return this.get(id) as Flag;
  }

  /** Closes the flag and emits `flag.closed`; closing a closed flag changes nothing and emits nothing. */
  close(id: string, by: string, reason: string): Flag {
    const f = this.get(id);
    if (!f) throw new RangeError(`No flag ${id}`);
    if (f.closedAt !== undefined) return f;
    const changed = this.db.prepare("UPDATE p_linglot_flags SET state = 'closed', closed_by = ?, closed_at = ?, close_reason = ? WHERE id = ? AND closed_at IS NULL").run(by, this.clock.now().toISOString(), reason, id).changes;
    if (changed > 0) this.emit("flag.closed", { flagId: id, studentId: f.studentId, classId: f.classId, type: f.type, by, reason });
    return this.get(id) as Flag;
  }

  private mustOpen(id: string): Flag {
    const f = this.get(id);
    if (!f) throw new RangeError(`No flag ${id}`);
    if (f.closedAt !== undefined) throw new RangeError(`Flag ${id} is closed`);
    return f;
  }
}

// --- the rules: pure functions over facts -------------------------------------------------------------------------------

const ddmm = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/**
 * `absent` (Điều 12.2): `min` (2) or more missed sessions among the given ones (the last four held). Excused absences count
 * unless `countExcused` is false; the evidence says which were excused. Undefined when the line is not reached.
 */
export function absentRule(absences: { date: string; n?: number; excused: boolean }[], o: { min: number; countExcused: boolean }): Evidence[] | undefined {
  const counted = absences.filter((a) => o.countExcused || !a.excused);
  if (counted.length < o.min) return undefined;
  return counted.map((a) => {
    const which = a.n !== undefined ? { vi: `buổi ${a.n} `, en: `session ${a.n} ` } : { vi: "buổi ", en: "session " };
    const why = a.excused ? { vi: " (gia đình đã báo)", en: " (the family told us)" } : { vi: "", en: "" };
    return { date: a.date, vi: `vắng ${which.vi}(${ddmm(a.date)})${why.vi}`, en: `absent from ${which.en}(${ddmm(a.date)})${why.en}` };
  });
}

/** One closed week of a student: what was missing (kinds as people say them), and whether the week does not count (paused). */
export type WeekWork = { isoWeek: string; monday: string; missing: { vi: string; en: string }[]; excluded: boolean };

/** `missing-work` (Điều 7.1): `min` (2) or more closed weeks with an assignment missing; paused and excused weeks are left out. */
export function missingWorkRule(weeks: WeekWork[], o: { min: number }): Evidence[] | undefined {
  const bad = weeks.filter((w) => !w.excluded && w.missing.length > 0);
  if (bad.length < o.min) return undefined;
  return bad.map((w) => ({
    date: w.monday,
    vi: `tuần ${ddmm(w.monday)} thiếu ${w.missing.map((m) => m.vi).join(", ")}`,
    en: `week of ${ddmm(w.monday)}: ${w.missing.map((m) => m.en).join(", ")} missing`,
  }));
}

/** The TAK12 levels as steps (Không đạt 0 … Rất tốt 3), so a level can fall like a score; the older words keep their step. */
export const LEVEL_STEPS: Record<string, number> = { "Không đạt": 0, "Chưa đạt": 0, "Đạt": 1, "Khá": 1.5, "Hoàn thành": 2, "Tốt": 2, "Rất tốt": 3 };

/**
 * `falling` (Điều 12.2): the last `weeks` (3) closed weeks' results going down each week, by at least `minDrop` in total
 * (1.0 point, or one level). `series` is oldest first, one value per week. Equal weeks are not a fall.
 */
export function fallingRule(series: { isoWeek: string; monday: string; value: number; shown: Bi }[], o: { weeks: number; minDrop: number; what: { vi: string; en: string } }): Evidence[] | undefined {
  if (series.length < o.weeks || o.weeks < 2) return undefined;
  const last = series.slice(-o.weeks);
  for (let i = 1; i < last.length; i++) if (!((last[i] as { value: number }).value < (last[i - 1] as { value: number }).value)) return undefined;
  const first = last[0] as { value: number };
  const end = last[last.length - 1] as { value: number };
  if (first.value - end.value < o.minDrop - 1e-9) return undefined;
  return last.map((w) => ({ date: w.monday, vi: `${o.what.vi} tuần ${ddmm(w.monday)}: ${w.shown.vi}`, en: `${o.what.en} week of ${ddmm(w.monday)}: ${w.shown.en}` }));
}

/** A result on one scale of four steps (0…3), for comparing homework with class work: a mark /10 or stars /5. */
export const stepOfMark = (x: number): number => (x >= 9 ? 3 : x >= 7 ? 2 : x >= 5 ? 1 : 0);
export const stepOfStars = (stars: number): number => (stars >= 5 ? 3 : stars >= 4 ? 2 : stars >= 3 ? 1 : 0);

/**
 * `check-own-work` (Điều 3.2), first form: homework results `gap` (2) or more steps above the student's in-class stars and
 * test results. Needs both sides; a question for the GV only, never a judgement.
 */
export function aboveClassRule(o: { homework: { step: number; shown: Bi; date: string } | undefined; inClass: { step: number; shown: Bi; date: string } | undefined; gap: number }): Evidence[] | undefined {
  if (!o.homework || !o.inClass) return undefined;
  if (o.homework.step - o.inClass.step < o.gap) return undefined;
  return [
    { date: o.homework.date, vi: `bài về nhà ${o.homework.shown.vi}`, en: `homework ${o.homework.shown.en}` },
    { date: o.inClass.date, vi: `trên lớp ${o.inClass.shown.vi}`, en: `in class ${o.inClass.shown.en}` },
  ];
}

const norm = (s: string): string => foldVi(s).replace(/\s+/gu, " ").trim();

/**
 * `check-own-work`, second form: two students' answers on the same book page are the same, wrong ones included: at least
 * `minItems` answered items in common, all written the same, and at least `minSameWrong` of them wrong in both.
 */
export function sameAnswers(a: Graded[], b: Graded[], o: { minItems: number; minSameWrong: number }): boolean {
  const byLabel = new Map(b.map((x) => [`${norm(x.exercise)}|${norm(x.item)}`, x]));
  let common = 0;
  let wrong = 0;
  for (const x of a) {
    const y = byLabel.get(`${norm(x.exercise)}|${norm(x.item)}`);
    if (!y || norm(x.answer) === "" || norm(y.answer) === "") continue;
    common++;
    if (norm(x.answer) !== norm(y.answer)) return false;
    if (x.verdict === "wrong" && y.verdict === "wrong") wrong++;
  }
  return common >= o.minItems && wrong >= o.minSameWrong;
}

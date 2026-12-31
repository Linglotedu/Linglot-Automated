import { randomUUID } from "node:crypto";
import { type Clock, type Db } from "@linglot/core";
import { addDays, assertDate, weekdayOf } from "./calendar.js";
import type { AssignmentKind, LinglotEmit } from "./events.js";

export type { AssignmentKind } from "./events.js";

const ASSIGNMENT_KINDS: readonly AssignmentKind[] = ["workbook", "k12", "shadowing", "summary", "notebook", "workbook_fix", "writing_fix", "supplementary", "test"];
const WEEK_STATUSES = ["drafting", "approved", "posted", "closed", "skipped"] as const;
const ISO_WEEK = /^(\d{4})-W(\d{2})$/;

/** The Monday (yyyy-mm-dd) of an ISO week written "2026-W52". */
export function mondayOfIsoWeek(isoWeek: string): string {
  const m = ISO_WEEK.exec(isoWeek);
  if (!m) throw new Error(`Invalid ISO week "${isoWeek}", expected yyyy-Www`);
  const year = Number(m[1]);
  const week = Number(m[2]);
  // 4 January is always in week 1.
  const jan4 = `${year}-01-04`;
  const monday1 = addDays(jan4, 1 - weekdayOf(jan4));
  return addDays(monday1, (week - 1) * 7);
}

export type SupplementaryItem = { kind: "text" | "photo" | "file"; text?: string; mediaRef?: string; at: string };

export type WeekStatus = (typeof WEEK_STATUSES)[number];

export type WeekRecord = {
  classId: string;
  isoWeek: string;
  /** The week's Monday, yyyy-mm-dd. */
  startDate: string;
  planText?: string;
  supplementary: SupplementaryItem[];
  planApprovedBy?: string;
  planPostedAt?: string;
  /** A person posted the plan before the bot did. */
  postedByPerson?: { by: string; at: string };
  status: WeekStatus;
};

export type WeekPatch = Partial<Omit<WeekRecord, "classId" | "isoWeek">>;

export type Assignment = {
  id: string;
  classId: string;
  isoWeek: string;
  kind: AssignmentKind;
  title: string;
  dueAt: Date;
  sessionId?: string;
  createdAt: Date;
  /** Given on the homework site: its id there. */
  site?: string;
};

/** The `subject_key` of homework only a colleague spoke of: a title is never this. */
const SAID = "#said";
/** The `subject_key` of homework given on the homework site; its id there follows. */
const SITE = "site:";

/** Written work has another name in every class: a summary here, a letter there. It is called as the class's own plan calls it. */
const NAMED_BY_THE_CLASS: ReadonlySet<AssignmentKind> = new Set(["summary", "notebook", "writing_fix"]);

/** What people call a piece of homework. `byKind`: the name of its kind, whose first letter also says how to write it ("vở ghi" in a sentence, "Vở ghi" in a list). */
export function workName(a: Pick<Assignment, "kind" | "title">, byKind: string): string {
  const title = a.title.trim();
  if (title === "" || !NAMED_BY_THE_CLASS.has(a.kind)) return byKind;
  const first = byKind.charAt(0);
  return first === first.toLocaleLowerCase("vi") ? title.charAt(0).toLocaleLowerCase("vi") + title.slice(1) : title;
}

type WeekRow = {
  class_id: string;
  iso_week: string;
  start_date: string;
  plan_text: string | null;
  supplementary_json: string;
  plan_approved_by: string | null;
  plan_posted_at: string | null;
  posted_by_person: string | null;
  posted_by_person_at: string | null;
  status: string;
};

type AssignmentRow = { id: string; class_id: string; iso_week: string; kind: string; title: string; due_at: string; session_id: string | null; subject_key: string; created_at: string };

function toWeek(r: WeekRow): WeekRecord {
  const w: WeekRecord = {
    classId: r.class_id,
    isoWeek: r.iso_week,
    startDate: r.start_date,
    supplementary: JSON.parse(r.supplementary_json) as SupplementaryItem[],
    status: r.status as WeekStatus,
  };
  if (r.plan_text !== null) w.planText = r.plan_text;
  if (r.plan_approved_by !== null) w.planApprovedBy = r.plan_approved_by;
  if (r.plan_posted_at !== null) w.planPostedAt = r.plan_posted_at;
  if (r.posted_by_person !== null) w.postedByPerson = { by: r.posted_by_person, at: r.posted_by_person_at ?? "" };
  return w;
}

function toAssignment(r: AssignmentRow): Assignment {
  const a: Assignment = {
    id: r.id,
    classId: r.class_id,
    isoWeek: r.iso_week,
    kind: r.kind as AssignmentKind,
    title: r.title,
    dueAt: new Date(r.due_at),
    createdAt: new Date(r.created_at),
  };
  if (r.session_id !== null) a.sessionId = r.session_id;
  if (r.subject_key.startsWith(SITE)) a.site = r.subject_key.slice(SITE.length);
  return a;
}

/**
 * The weeks of each class (plan, supplementary material, how the plan was posted) and their homework (pack tables
 * `p_linglot_weeks`, `p_linglot_assignments`). An assignment is kept once per class, week, kind and session (or title
 * when it has no session), so a step that runs again adds nothing.
 */
export class WeekStore {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly emit: LinglotEmit;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; emit: LinglotEmit }) {
    this.db = o.db;
    this.clock = o.clock;
    this.emit = o.emit;
  }

  get(classId: string, isoWeek: string): WeekRecord | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_weeks WHERE class_id = ? AND iso_week = ?").get(classId, isoWeek) as WeekRow | undefined;
    return r ? toWeek(r) : undefined;
  }

  /** Creates the week (status drafting, starting on its Monday) or changes the given fields; undefined is left as it is. */
  upsert(classId: string, isoWeek: string, patch: WeekPatch, by: string): WeekRecord {
    if (patch.status !== undefined && !WEEK_STATUSES.includes(patch.status)) throw new Error(`Unknown week status "${String(patch.status)}"`);
    if (patch.startDate !== undefined) assertDate(patch.startDate);
    const now = this.clock.now().toISOString();
    const set: [string, unknown][] = [];
    if (patch.startDate !== undefined) set.push(["start_date", patch.startDate]);
    if (patch.planText !== undefined) set.push(["plan_text", patch.planText]);
    if (patch.supplementary !== undefined) set.push(["supplementary_json", JSON.stringify(patch.supplementary)]);
    if (patch.planApprovedBy !== undefined) set.push(["plan_approved_by", patch.planApprovedBy]);
    if (patch.planPostedAt !== undefined) set.push(["plan_posted_at", patch.planPostedAt]);
    if (patch.postedByPerson !== undefined) set.push(["posted_by_person", patch.postedByPerson.by], ["posted_by_person_at", patch.postedByPerson.at]);
    if (patch.status !== undefined) set.push(["status", patch.status]);
    this.db.transaction(() => {
      this.db
        .prepare("INSERT INTO p_linglot_weeks (class_id, iso_week, start_date, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
        .run(classId, isoWeek, patch.startDate ?? mondayOfIsoWeek(isoWeek), now, by);
      if (set.length === 0) return;
      this.db
        .prepare(`UPDATE p_linglot_weeks SET ${set.map(([c]) => `${c} = ?`).join(", ")}, updated_at = ?, updated_by = ? WHERE class_id = ? AND iso_week = ?`)
        .run(...set.map(([, v]) => v), now, by, classId, isoWeek);
    })();
    return this.get(classId, isoWeek) as WeekRecord;
  }

  /**
   * Adds the assignment and returns its id; the same class, week, kind and session (or title, without a session) gives
   * back the id of the one already there, unchanged. Emits `assignment.created` for a new one only.
   */
  addAssignment(a: { classId: string; isoWeek: string; kind: AssignmentKind; title: string; dueAt: Date; sessionId?: string; /** A colleague's word, not the plan's: it stays when the plan is read again. */ said?: boolean }): string {
    if (!ASSIGNMENT_KINDS.includes(a.kind)) throw new Error(`Unknown assignment kind "${String(a.kind)}"`);
    if (!ISO_WEEK.test(a.isoWeek)) throw new Error(`Invalid ISO week "${a.isoWeek}", expected yyyy-Www`);
    if (Number.isNaN(a.dueAt.getTime())) throw new Error("Invalid due date");
    const subjectKey = a.said === true ? SAID : (a.sessionId ?? a.title);
    const id = randomUUID();
    const added = this.db
      .prepare(
        "INSERT INTO p_linglot_assignments (id, class_id, iso_week, kind, title, due_at, session_id, subject_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
      )
      .run(id, a.classId, a.isoWeek, a.kind, a.title, a.dueAt.toISOString(), a.sessionId ?? null, subjectKey, this.clock.now().toISOString()).changes;
    if (added === 0) {
      const existing = this.db
        .prepare("SELECT id FROM p_linglot_assignments WHERE class_id = ? AND iso_week = ? AND kind = ? AND subject_key = ?")
        .get(a.classId, a.isoWeek, a.kind, subjectKey) as { id: string };
      return existing.id;
    }
    this.emit("assignment.created", {
      id,
      classId: a.classId,
      isoWeek: a.isoWeek,
      kind: a.kind,
      dueAt: a.dueAt,
      ...(a.sessionId === undefined ? {} : { sessionId: a.sessionId }),
    });
    return id;
  }

  /**
   * Makes `list` the week's homework (what the class's plan says). An item keeps its id, so work already handed in stays on it:
   * the same kind and title first, then the same kind with a changed title or day. What is no longer in the list is removed, and work
   * handed in for it is work without a place again, which the teachers are shown. For a class on the homework site the plan does not speak of its
   * Workbook (`onSite`).
   * Emits `assignment.created` for a new one only; true when anything changed.
   */
  replaceAssignments(classId: string, isoWeek: string, list: { kind: AssignmentKind; title: string; dueAt: Date; sessionId?: string }[], by: string): boolean {
    if (!ISO_WEEK.test(isoWeek)) throw new Error(`Invalid ISO week "${isoWeek}", expected yyyy-Www`);
    for (const a of list) {
      if (!ASSIGNMENT_KINDS.includes(a.kind)) throw new Error(`Unknown assignment kind "${String(a.kind)}"`);
      if (Number.isNaN(a.dueAt.getTime())) throw new Error("Invalid due date");
    }
    if (this.onSite(classId, isoWeek)) list = list.filter((a) => a.kind !== "workbook");
    const before = this.assignments(classId, isoWeek).filter((b) => b.site === undefined);
    const free = new Set(before);
    const said = new Set((this.db.prepare("SELECT id FROM p_linglot_assignments WHERE class_id = ? AND iso_week = ? AND subject_key = ?").all(classId, isoWeek, SAID) as { id: string }[]).map((r) => r.id));
    const take = (same: (b: Assignment) => boolean): Assignment | undefined => {
      const hit = [...free].find(same);
      if (hit) free.delete(hit);
      return hit;
    };
    const kept = new Map<number, Assignment>();
    const passes: ((a: (typeof list)[number], b: Assignment) => boolean)[] = [
      (a, b) => b.kind === a.kind && b.title === a.title && b.dueAt.getTime() === a.dueAt.getTime(),
      (a, b) => b.kind === a.kind && b.title === a.title,
      (a, b) => b.kind === a.kind,
    ];
    for (const same of passes) {
      list.forEach((a, i) => {
        const hit = kept.has(i) ? undefined : take((b) => same(a, b));
        if (hit) kept.set(i, hit);
      });
    }
    for (const b of [...free]) if (said.has(b.id)) free.delete(b);
    const created: { id: string; a: (typeof list)[number] }[] = [];
    let changed = free.size > 0;
    this.db.transaction(() => {
      for (const b of free) this.remove(b.id);
      list.forEach((a, i) => {
        const b = kept.get(i);
        if (b) {
          const sessionId = a.sessionId ?? b.sessionId;
          if (b.title === a.title && b.dueAt.getTime() === a.dueAt.getTime() && b.sessionId === sessionId) return;
          changed = true;
          // The key of a row that changes is its own id: two items of one kind may carry the same title.
          this.db.prepare("UPDATE p_linglot_assignments SET title = ?, due_at = ?, session_id = ?, subject_key = ? WHERE id = ?").run(a.title, a.dueAt.toISOString(), sessionId ?? null, b.id, b.id);
          return;
        }
        changed = true;
        const id = randomUUID();
        this.db
          .prepare("INSERT INTO p_linglot_assignments (id, class_id, iso_week, kind, title, due_at, session_id, subject_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(id, classId, isoWeek, a.kind, a.title, a.dueAt.toISOString(), a.sessionId ?? null, id, this.clock.now().toISOString());
        created.push({ id, a });
      });
      if (changed) this.upsert(classId, isoWeek, {}, by);
    })();
    for (const { id, a } of created) this.emit("assignment.created", { id, classId, isoWeek, kind: a.kind, dueAt: a.dueAt, ...(a.sessionId === undefined ? {} : { sessionId: a.sessionId }) });
    return changed;
  }

  /** Takes a piece of homework out; what was handed in for it stays, without a place. */
  private remove(id: string): void {
    this.db.prepare("UPDATE p_linglot_submissions SET assignment_id = NULL WHERE assignment_id = ?").run(id);
    this.db.prepare("DELETE FROM p_linglot_assignments WHERE id = ?").run(id);
  }

  /** From the week of its first homework on the homework site, a class's Workbook is what is given there. */
  onSite(classId: string, isoWeek: string): boolean {
    const { first } = this.db.prepare("SELECT MIN(iso_week) AS first FROM p_linglot_site_homework WHERE class_id = ?").get(classId) as { first: string | null };
    return first !== null && isoWeek >= first;
  }

  /**
   * Makes what was given on the homework site the week's Workbook. A piece keeps its id as long as it is given there; a new one takes the place of
   * a Workbook of the plan, with what was handed in for that. The site marks it: nobody is asked for a key, so `assignment.created` is not emitted.
   */
  replaceSite(classId: string, isoWeek: string, list: { site: string; title: string; dueAt: Date }[]): void {
    const said = new Set((this.db.prepare("SELECT id FROM p_linglot_assignments WHERE class_id = ? AND iso_week = ? AND subject_key = ?").all(classId, isoWeek, SAID) as { id: string }[]).map((r) => r.id));
    const rows = this.assignments(classId, isoWeek).filter((a) => a.kind === "workbook" && !said.has(a.id));
    const planned = rows.filter((a) => a.site === undefined);
    this.db.transaction(() => {
      for (const x of list) {
        const had = rows.find((a) => a.site === x.site) ?? planned.shift();
        if (had === undefined) {
          this.db
            .prepare("INSERT INTO p_linglot_assignments (id, class_id, iso_week, kind, title, due_at, session_id, subject_key, created_at) VALUES (?, ?, ?, 'workbook', ?, ?, NULL, ?, ?)")
            .run(randomUUID(), classId, isoWeek, x.title, x.dueAt.toISOString(), SITE + x.site, this.clock.now().toISOString());
        } else if (had.site !== x.site || had.title !== x.title || had.dueAt.getTime() !== x.dueAt.getTime()) {
          this.db.prepare("UPDATE p_linglot_assignments SET title = ?, due_at = ?, session_id = NULL, subject_key = ? WHERE id = ?").run(x.title, x.dueAt.toISOString(), SITE + x.site, had.id);
        }
      }
      for (const b of [...planned, ...rows.filter((a) => a.site !== undefined && !list.some((x) => x.site === a.site))]) this.remove(b.id);
    })();
  }

  /** Whether a piece of homework is for this student: what is given on the homework site is for those who are in the class there. */
  isFor(a: Assignment, studentId: string): boolean {
    return a.site === undefined || this.db.prepare("SELECT 1 FROM p_linglot_site_students WHERE homework_id = ? AND student_id = ?").get(a.site, studentId) !== undefined;
  }

  /** The week's assignments in the order they were added. */
  assignments(classId: string, isoWeek: string): Assignment[] {
    const rows = this.db.prepare("SELECT * FROM p_linglot_assignments WHERE class_id = ? AND iso_week = ? ORDER BY created_at, rowid").all(classId, isoWeek) as AssignmentRow[];
    return rows.map(toAssignment);
  }
}

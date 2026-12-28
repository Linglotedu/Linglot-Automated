import { vnDate, vnParts, type Clock, type Db, type VnWeekday } from "@linglot/core";
import type { ClassStore, Slot } from "./classes.js";
import type { LinglotEmit } from "./events.js";
import { parseHm } from "./text.js";

/**
 * Sessions in a course when nothing else is set: 24 (BS-1; the class files are ruled for 24, the final is in session 24).
 * Each class keeps its own length (`cycleLength`, set with its start date: "khóa 20 buổi").
 */
export const DEFAULT_CYCLE_LENGTH = 24;

const DAY_MS = 86_400_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Throws unless `date` is a real calendar day written yyyy-mm-dd. */
export function assertDate(date: string): void {
  const m = DATE.exec(date);
  const t = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
  if (!m || Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== date) throw new Error(`Invalid date "${date}", expected yyyy-mm-dd`);
}

function utcDay(date: string): number {
  assertDate(date);
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/** The calendar day `n` days after `date` (yyyy-mm-dd; n may be negative). */
export function addDays(date: string, n: number): string {
  return new Date(utcDay(date) + n * DAY_MS).toISOString().slice(0, 10);
}

/** 1 = Monday … 7 = Sunday, for a calendar day. */
export function weekdayOf(date: string): VnWeekday {
  const dow = new Date(utcDay(date)).getUTCDay();
  return (dow === 0 ? 7 : dow) as VnWeekday;
}

/** The Vietnam calendar day of an instant, yyyy-mm-dd. */
export function vnDay(d: Date): string {
  const p = vnParts(d);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

/** The Vietnam instant of `hm` ("20:00") on a day. */
export function atTime(date: string, hm: string): Date {
  assertDate(date);
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

/** `<classId>-<yyyy-mm-dd>-<hhmm>`, the same id the Zoom attendance handoff gives a session. */
export function sessionIdOf(classId: string, date: string, start: string): string {
  const { h, m } = parseHm(start);
  return `${classId}-${date}-${String(h).padStart(2, "0")}${String(m).padStart(2, "0")}`;
}

export type ComputedSession = { id: string; date: string; startAt: Date; endAt: Date; inBreak: boolean };

/**
 * The sessions a timetable gives from `from` to `to` (both days included), on the Vietnam clock whatever the
 * machine's time zone. `slots(date)` gives the slots in force on that date; only those on the date's weekday count.
 * A session on a day inside a break (both ends included) is returned with `inBreak`.
 */
export function sessionsBetween(o: { classId: string; slots: (date: string) => Slot[]; breaks: { from: string; to: string }[]; from: string; to: string }): ComputedSession[] {
  const out: ComputedSession[] = [];
  for (let date = o.from; date <= o.to; date = addDays(date, 1)) {
    const weekday = weekdayOf(date);
    const inBreak = o.breaks.some((b) => b.from <= date && date <= b.to);
    const [y, m, d] = date.split("-").map(Number) as [number, number, number];
    const slots = o.slots(date).filter((s) => s.weekday === weekday);
    for (const s of [...slots].sort((a, b) => a.start.localeCompare(b.start))) {
      const { h, m: min } = parseHm(s.start);
      const startAt = vnDate(y, m, d, h, min);
      out.push({ id: sessionIdOf(o.classId, date, s.start), date, startAt, endAt: new Date(startAt.getTime() + s.durationMin * 60_000), inBreak });
    }
  }
  return out;
}

/** A lesson as the plan in the class's file gives it: "20:00", with the session number it writes. */
export type PlannedLesson = { start: string; n?: number };

/**
 * What was said in the chat about a day's lessons (`says`). `texts`: what the day's cell in the class's file may say without the
 * word being out of date; empty while the week is in no file. `by`: a Zalo id, or "file" when a person's later cell counts.
 */
type DayWord = { date: string; lessons: PlannedLesson[]; texts: string[]; reason: string; by: string; /** The cell in the file is not to be corrected any more. */ keepFile?: true };

/** A lesson ends 1 h 45 after it starts (BS-1 §14) when no timetable says otherwise. */
const DEFAULT_LESSON_MIN = 105;

export type SessionStatus = "planned" | "held" | "cancelled" | "superseded";

export type SessionRecord = {
  id: string;
  classId: string;
  date: string;
  startAt: Date;
  endAt: Date;
  /** 1…cycleLength within the cycle; absent for a cancelled or superseded session. */
  n?: number;
  cycle?: number;
  status: SessionStatus;
  cancelReason?: string;
  zoomLinkAt?: Date;
  reportAt?: Date;
  recordingUrl?: string;
  createdAt: Date;
};

type SessionRow = {
  id: string;
  class_id: string;
  date: string;
  start_at: string;
  end_at: string;
  n: number | null;
  cycle: number | null;
  status: string;
  cancel_reason: string | null;
  zoom_link_at: string | null;
  report_at: string | null;
  recording_url: string | null;
  created_at: string;
};

function toSession(r: SessionRow): SessionRecord {
  const s: SessionRecord = {
    id: r.id,
    classId: r.class_id,
    date: r.date,
    startAt: new Date(r.start_at),
    endAt: new Date(r.end_at),
    status: r.status as SessionStatus,
    createdAt: new Date(r.created_at),
  };
  if (r.n !== null) s.n = r.n;
  if (r.cycle !== null) s.cycle = r.cycle;
  if (r.cancel_reason !== null) s.cancelReason = r.cancel_reason;
  if (r.zoom_link_at !== null) s.zoomLinkAt = new Date(r.zoom_link_at);
  if (r.report_at !== null) s.reportAt = new Date(r.report_at);
  if (r.recording_url !== null) s.recordingUrl = r.recording_url;
  return s;
}

/** A lesson report as stored: the parsed fields, the star ratings, the absentees and the lines nobody could read. */
export type SessionReport = {
  sessionId: string;
  msgId?: string;
  receivedAt: Date;
  fields: Record<string, unknown>;
  /** Star ratings and per-student comments; stars are absent on a comment written without them. */
  ratings: { name: string; stars?: number; comment?: string }[];
  absentees: string[];
  unparsed: string[];
  recordingUrl?: string;
};

type ReportRow = { session_id: string; msg_id: string | null; received_at: string; fields_json: string; ratings_json: string; absentees_json: string; unparsed_json: string };

/**
 * The sessions of every class (`p_linglot_sessions`), generated from the timetable a number of days ahead. A session
 * of an old timetable becomes `superseded` and a session inside a new break `cancelled`; rows are never deleted, and a
 * session that has already started is never rewritten. Sessions are numbered within the class's cycle, counting
 * only planned and held sessions from the class's start date.
 */
export class SessionCalendar {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly classes: ClassStore;
  private readonly emit: LinglotEmit;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; classes: ClassStore; emit: LinglotEmit }) {
    this.db = o.db;
    this.clock = o.clock;
    this.classes = o.classes;
    this.emit = o.emit;
  }

  /**
   * Brings the calendar of one class in line with its timetable for `days` days from `fromDate`. Safe to repeat: a
   * second run with nothing changed adds and supersedes nothing. A class that is not active gets no new sessions.
   */
  generate(classId: string, fromDate: string, days: number): { added: number; superseded: number } {
    const c = this.classes.get(classId);
    if (!c) return { added: 0, superseded: 0 };
    const to = addDays(fromDate, days - 1);
    const from = c.startDate !== undefined && c.startDate > fromDate ? c.startDate : fromDate;
    const breaks = this.classes.breaksOf(classId);
    const said = new Map(this.words(classId, from).map((w) => [w.date, w.lessons]));
    const plan = this.planDays(classId);
    const slots = (d: string): Slot[] => (said.get(d) ?? plan.get(d))?.map((l) => ({ weekday: weekdayOf(d), start: l.start, durationMin: this.durationOn(classId, d) })) ?? this.classes.slotsOn(classId, d);
    // A lesson said for a day of a break is given all the same.
    const spoken = (s: ComputedSession): boolean => said.get(s.date)?.some((l) => sessionIdOf(classId, s.date, l.start) === s.id) === true;
    const computed = (c.status === "active" ? sessionsBetween({ classId, slots, breaks, from, to }) : []).map((s) => (s.inBreak && spoken(s) ? { ...s, inBreak: false } : s));
    const now = this.clock.now();
    const planned: SessionRecord[] = [];
    const cancelled: { sessionId: string; reason: string }[] = [];
    let superseded = 0;

    this.db.transaction(() => {
      const existing = new Map(
        (this.db.prepare("SELECT * FROM p_linglot_sessions WHERE class_id = ? AND date >= ? AND date <= ?").all(classId, fromDate, to) as SessionRow[]).map((r) => [r.id, r]),
      );
      const wanted = new Set<string>();
      for (const s of computed) {
        const row = existing.get(s.id);
        const future = s.startAt.getTime() > now.getTime();
        if (s.inBreak) {
          if (row?.status === "planned" && future) {
            const reason = breaks.find((b) => b.from <= s.date && s.date <= b.to)?.reason ?? "";
            this.db.prepare("UPDATE p_linglot_sessions SET status = 'cancelled', cancel_reason = ? WHERE id = ?").run(reason, s.id);
            cancelled.push({ sessionId: s.id, reason });
          }
          continue;
        }
        wanted.add(s.id);
        if (!row) {
          this.db
            .prepare("INSERT INTO p_linglot_sessions (id, class_id, date, start_at, end_at, status, created_at) VALUES (?, ?, ?, ?, ?, 'planned', ?)")
            .run(s.id, classId, s.date, s.startAt.toISOString(), s.endAt.toISOString(), now.toISOString());
        } else if ((row.status === "superseded" || (row.status === "cancelled" && spoken(s))) && future) {
          // The timetable came back to this time, or somebody said the lesson is given after all: the session is planned again.
          this.db.prepare("UPDATE p_linglot_sessions SET status = 'planned', cancel_reason = NULL, end_at = ? WHERE id = ?").run(s.endAt.toISOString(), s.id);
        } else {
          // Same weekday and start, new duration: a future planned session follows the timetable's end time.
          if (row.status === "planned" && future && row.end_at !== s.endAt.toISOString()) {
            this.db.prepare("UPDATE p_linglot_sessions SET end_at = ? WHERE id = ?").run(s.endAt.toISOString(), s.id);
          }
          continue;
        }
        planned.push({ id: s.id, classId, date: s.date, startAt: s.startAt, endAt: s.endAt, status: "planned", createdAt: now });
      }
      for (const row of existing.values()) {
        if (row.status !== "planned" || wanted.has(row.id) || new Date(row.start_at).getTime() <= now.getTime()) continue;
        if (computed.some((s) => s.id === row.id && s.inBreak)) continue;
        this.db.prepare("UPDATE p_linglot_sessions SET status = 'superseded' WHERE id = ?").run(row.id);
        superseded++;
      }
      this.renumber(classId);
    })();

    for (const s of planned) this.emit("session.planned", { sessionId: s.id, classId, date: s.date, startAt: s.startAt });
    for (const x of cancelled) this.emit("session.cancelled", { sessionId: x.sessionId, classId, reason: x.reason, by: "break" });
    return { added: planned.length, superseded };
  }

  /**
   * The week as the plan in the class's file gives it: these lessons and no others, whatever the typed timetable says, with the
   * session numbers the plan writes. Only days from today on change; a lesson a person called off stays off, and a break holds.
   * `days`: every day of the week the plan speaks for (a day with no lesson has an empty list). `off`: the class is free that day
   * (`classes.offOn`).
   */
  applyPlan(classId: string, week: { monday: string; days: { date: string; lessons: PlannedLesson[]; off?: true }[] }): { added: number; superseded: number } {
    assertDate(week.monday);
    const today = vnDay(this.clock.now());
    const sunday = addDays(week.monday, 6);
    this.db.transaction(() => {
      const st = this.db.prepare(
        "INSERT INTO p_linglot_plan_days (class_id, date, lessons_json, set_at, off) VALUES (?, ?, ?, ?, ?) ON CONFLICT (class_id, date) DO UPDATE SET lessons_json = excluded.lessons_json, set_at = excluded.set_at, off = excluded.off",
      );
      for (const d of week.days) {
        assertDate(d.date);
        if (d.date < week.monday || d.date > sunday) throw new Error(`${d.date} is not in the week of ${week.monday}`);
        for (const l of d.lessons) parseHm(l.start);
        st.run(classId, d.date, JSON.stringify(d.lessons), this.clock.now().toISOString(), d.off === true ? 1 : 0);
      }
    })();
    const from = today > week.monday ? today : week.monday;
    if (from > sunday) return { added: 0, superseded: 0 };
    return this.generate(classId, from, weekdayOf(sunday) - weekdayOf(from) + 1);
  }

  /**
   * Somebody said how this day goes: these lessons and no others, whatever the plan in the file, the timetable or a break says.
   * `texts`: what the day's cell in the file says now (see `DayWord`).
   */
  says(classId: string, w: DayWord): { added: number; superseded: number } {
    assertDate(w.date);
    for (const l of w.lessons) parseHm(l.start);
    this.db
      .prepare(
        "INSERT INTO p_linglot_day_words (class_id, date, lessons_json, texts_json, reason, said_by, said_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (class_id, date) DO UPDATE SET lessons_json = excluded.lessons_json, texts_json = excluded.texts_json, reason = excluded.reason, said_by = excluded.said_by, said_at = excluded.said_at, to_file = 1",
      )
      .run(classId, w.date, JSON.stringify(w.lessons), JSON.stringify(w.texts), w.reason, w.by, this.clock.now().toISOString());
    return this.generate(classId, w.date, 1);
  }

  /** What was said about the days from `from` on, in order. */
  words(classId: string, from: string): DayWord[] {
    const rows = this.db.prepare("SELECT date, lessons_json, texts_json, reason, said_by, to_file FROM p_linglot_day_words WHERE class_id = ? AND date >= ? ORDER BY date").all(classId, from) as {
      date: string; lessons_json: string; texts_json: string; reason: string; said_by: string; to_file: number;
    }[];
    return rows.map((r) => ({ date: r.date, lessons: JSON.parse(r.lessons_json) as PlannedLesson[], texts: JSON.parse(r.texts_json) as string[], reason: r.reason, by: r.said_by, ...(r.to_file === 0 ? { keepFile: true as const } : {}) }));
  }

  /** Nobody says any more that the day is off: its lessons go as the timetable and the plan have them. False when nobody had said so. */
  giveBack(classId: string, date: string): boolean {
    const words = this.db.prepare("DELETE FROM p_linglot_day_words WHERE class_id = ? AND date = ? AND lessons_json = '[]'").run(classId, date).changes;
    const lessons = this.db.prepare("UPDATE p_linglot_sessions SET status = 'superseded', cancel_reason = NULL WHERE class_id = ? AND date = ? AND status = 'cancelled' AND start_at > ?").run(classId, date, this.clock.now().toISOString()).changes;
    this.generate(classId, date, 1);
    return words + lessons > 0;
  }

  /**
   * The lessons of this day were called off and none is given: its number is used again. So it is when that was said before the
   * lesson was in the calendar; a lesson moved to another day is not called off (its row stays, superseded).
   */
  calledOff(classId: string, date: string): boolean {
    const states = (this.db.prepare("SELECT status FROM p_linglot_sessions WHERE class_id = ? AND date = ?").all(classId, date) as { status: string }[]).map((r) => r.status);
    if (states.length === 0) return this.words(classId, date).some((w) => w.date === date && w.lessons.length === 0);
    return states.includes("cancelled") && !states.includes("planned") && !states.includes("held");
  }

  /** The file is left as it is for everything said so far: what was said still counts, its cells are not corrected later. */
  keepFile(classId: string): void {
    this.db.prepare("UPDATE p_linglot_day_words SET to_file = 0 WHERE class_id = ? AND to_file = 1").run(classId);
  }

  /** The day's cell may say these too without the word being out of date (what Vinh writes there himself). */
  acceptText(classId: string, date: string, texts: string[]): void {
    const w = this.words(classId, date).find((x) => x.date === date);
    if (w) this.db.prepare("UPDATE p_linglot_day_words SET texts_json = ? WHERE class_id = ? AND date = ?").run(JSON.stringify([...new Set([...w.texts, ...texts])]), classId, date);
  }

  /** The lessons of these days as the plan in the class's file, or somebody's word, has them: also of the days that had passed when he first read it, which have no session. */
  written(classId: string, from: string, to: string): Pick<SessionRecord, "date" | "startAt" | "endAt" | "n">[] {
    return [...this.saidDays(classId)].filter(([date]) => date >= from && date <= to).flatMap(([date, lessons]) => lessons.map((l) => {
      const startAt = atTime(date, l.start);
      return { date, startAt, endAt: new Date(startAt.getTime() + this.durationOn(classId, date) * 60_000), ...(l.n === undefined ? {} : { n: l.n }) };
    }));
  }

  /**
   * The lessons that begin between two instants, called-off ones left out. Those of the days before he came to a class stand in its plan only, and
   * before the first day of that, as it usually meets: the work of his first week there was given out at such a lesson.
   */
  lessonsIn(classId: string, from: Date, to: Date): Pick<SessionRecord, "date" | "startAt" | "endAt">[] {
    const [first, last] = [vnDay(from), vnDay(to)];
    const known = this.list(classId, atTime(first, "00:00"), atTime(addDays(last, 1), "00:00"));
    return [...known.filter((s) => s.status === "planned" || s.status === "held"), ...this.written(classId, first, last).filter((l) => !known.some((s) => s.date === l.date)), ...this.beforeRecord(classId, first, last)]
      .filter((l) => l.startAt >= from && l.startAt <= to)
      .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  }

  /** The lessons of these days that lie before the first day on record, by the days and hours the class usually meets. */
  private beforeRecord(classId: string, first: string, last: string): Pick<SessionRecord, "date" | "startAt" | "endAt">[] {
    const { day } = this.db
      .prepare("SELECT min(date) AS day FROM (SELECT date FROM p_linglot_sessions WHERE class_id = ? UNION ALL SELECT date FROM p_linglot_plan_days WHERE class_id = ?)")
      .get(classId, classId) as { day: string | null };
    if (day === null || first >= day) return [];
    const began = this.classes.get(classId)?.startDate ?? "";
    const slots = this.usual(classId);
    const out: Pick<SessionRecord, "date" | "startAt" | "endAt">[] = [];
    for (let date = first; date <= last && date < day; date = addDays(date, 1)) {
      if (date < began || this.classes.offOn(classId, date)) continue;
      for (const s of slots.filter((x) => x.weekday === weekdayOf(date))) {
        const startAt = atTime(date, s.start);
        out.push({ date, startAt, endAt: new Date(startAt.getTime() + s.durationMin * 60_000) });
      }
    }
    return out;
  }

  /**
   * The lesson a piece of homework comes from, as far as the calendar tells: the Workbook is given out at the one lesson in the seven days
   * before the day it is due, lesson notes are of the last lesson up to that day. Undefined when no lesson, or more than one, could be meant, and for all other work.
   */
  lessonOf(a: { classId: string; kind: string; dueAt: Date }): Pick<SessionRecord, "date" | "startAt" | "endAt"> | undefined {
    if (a.kind !== "workbook" && a.kind !== "notebook") return undefined;
    const due = vnDay(a.dueAt);
    const end = atTime(a.kind === "workbook" ? due : addDays(due, 1), "00:00");
    const lessons = this.lessonsIn(a.classId, atTime(addDays(due, -7), "00:00"), new Date(end.getTime() - 1));
    return a.kind === "notebook" ? lessons.at(-1) : lessons.length === 1 ? lessons[0] : undefined;
  }

  /** The days from `from` on that the plan in the class's file speaks for. */
  plannedDays(classId: string, from: string): string[] {
    return (this.db.prepare("SELECT date FROM p_linglot_plan_days WHERE class_id = ? AND date >= ? ORDER BY date").all(classId, from) as { date: string }[]).map((r) => r.date);
  }

  /**
   * The days and hours the class meets: its timetable, else as its lessons and the plan in its file go in the weeks around now (a
   * class he has just come to has a plan of last week and no lesson yet). Empty while none of them says.
   */
  usual(classId: string): Slot[] {
    const today = vnDay(this.clock.now());
    const week = Array.from({ length: 7 }, (_, i) => this.classes.slotsOn(classId, addDays(today, i))).flat();
    const slots = new Map<string, Slot>();
    if (week.length > 0) for (const s of week) slots.set(`${s.weekday} ${s.start}`, s);
    else {
      for (const [date, lessons] of this.planDays(classId)) {
        if (date < addDays(today, -7) || date > addDays(today, 14)) continue;
        for (const l of lessons) slots.set(`${weekdayOf(date)} ${l.start}`, { weekday: weekdayOf(date), start: l.start, durationMin: this.durationOn(classId, date) });
      }
      const now = this.clock.now().getTime();
      for (const s of this.list(classId, new Date(now - 7 * DAY_MS), new Date(now + 14 * DAY_MS), { status: ["planned", "held"] })) {
        const p = vnParts(s.startAt);
        const slot = { weekday: weekdayOf(s.date), start: `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`, durationMin: Math.round((s.endAt.getTime() - s.startAt.getTime()) / 60_000) };
        slots.set(`${slot.weekday} ${slot.start}`, slot);
      }
    }
    return [...slots.values()].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
  }

  /** The plan of a file that is the class's no more: from `from` on its days count no longer. The caller lays the days out again. */
  dropPlan(classId: string, from: string): void {
    this.db.prepare("DELETE FROM p_linglot_plan_days WHERE class_id = ? AND date >= ?").run(classId, from);
  }

  private planDays(classId: string): Map<string, PlannedLesson[]> {
    const rows = this.db.prepare("SELECT date, lessons_json FROM p_linglot_plan_days WHERE class_id = ?").all(classId) as { date: string; lessons_json: string }[];
    return new Map(rows.map((r) => [r.date, JSON.parse(r.lessons_json) as PlannedLesson[]]));
  }

  /** The same with what somebody said of a day, which goes before the plan. */
  private saidDays(classId: string): Map<string, PlannedLesson[]> {
    return new Map([...this.planDays(classId), ...this.words(classId, "0000-00-00").map((w) => [w.date, w.lessons] as const)]);
  }

  private numbersIn(classId: string, days: ReadonlyMap<string, readonly PlannedLesson[]>): Map<string, number> {
    return new Map([...days].flatMap(([date, lessons]) => lessons.flatMap((l) => (l.n === undefined ? [] : [[sessionIdOf(classId, date, l.start), l.n] as const]))));
  }

  /** The lesson's number stands in the plan in the class's file; else it is counted on from the lesson before. */
  numberInPlan(s: Pick<SessionRecord, "id" | "classId" | "n">): boolean {
    return s.n !== undefined && this.numbersIn(s.classId, this.planDays(s.classId)).get(s.id) === s.n;
  }

  /** How long a lesson of the plan lasts: as the class's timetable says that day, else on any day of the week, else 105 minutes (BS-1 §14). */
  private durationOn(classId: string, date: string): number {
    for (let i = 0; i < 7; i++) {
      const slot = this.classes.slotsOn(classId, addDays(date, i))[0];
      if (slot) return slot.durationMin;
    }
    return DEFAULT_LESSON_MIN;
  }

  /** Cancels a planned session. False when it is unknown or no longer planned (a repeat changes nothing). */
  cancel(sessionId: string, reason: string, by: string): boolean {
    const row = this.db.prepare("SELECT class_id FROM p_linglot_sessions WHERE id = ?").get(sessionId) as { class_id: string } | undefined;
    if (!row) return false;
    const changed = this.db.transaction((): boolean => {
      const r = this.db.prepare("UPDATE p_linglot_sessions SET status = 'cancelled', cancel_reason = ? WHERE id = ? AND status = 'planned'").run(reason, sessionId);
      if (r.changes === 0) return false;
      // Calling it off is the newer word than one that said it is given.
      const date = (this.db.prepare("SELECT date FROM p_linglot_sessions WHERE id = ?").get(sessionId) as { date: string }).date;
      const word = this.words(row.class_id, date).find((w) => w.date === date);
      if (word) this.db.prepare("UPDATE p_linglot_day_words SET lessons_json = ? WHERE class_id = ? AND date = ?").run(JSON.stringify(word.lessons.filter((l) => sessionIdOf(row.class_id, date, l.start) !== sessionId)), row.class_id, date);
      this.renumber(row.class_id);
      return true;
    })();
    if (changed) this.emit("session.cancelled", { sessionId, classId: row.class_id, reason, by });
    return changed;
  }

  /** Sessions of a class starting in [from, to), in time order. */
  list(classId: string, from: Date, to: Date, o: { status?: SessionStatus[] } = {}): SessionRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM p_linglot_sessions WHERE class_id = ? AND start_at >= ? AND start_at < ? ORDER BY start_at")
      .all(classId, from.toISOString(), to.toISOString()) as SessionRow[];
    return rows.map(toSession).filter((s) => o.status === undefined || o.status.includes(s.status));
  }

  get(id: string): SessionRecord | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_sessions WHERE id = ?").get(id) as SessionRow | undefined;
    return r ? toSession(r) : undefined;
  }

  /** The planned and held sessions of every class on the Vietnam day of `now`, in time order. */
  today(now: Date): SessionRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM p_linglot_sessions WHERE date = ? AND status IN ('planned', 'held') ORDER BY start_at, class_id")
      .all(vnDay(now)) as SessionRow[];
    return rows.map(toSession);
  }

  /** When a Zoom link for the session was first seen. Kept on a repeat: false when the session is unknown or already has one. */
  markZoomLink(id: string, at: Date): boolean {
    return this.db.prepare("UPDATE p_linglot_sessions SET zoom_link_at = ? WHERE id = ? AND zoom_link_at IS NULL").run(at.toISOString(), id).changes > 0;
  }

  /** The recording link of a session, sent apart from its report (before or after it). The first one is kept: false on a repeat. */
  setRecording(id: string, url: string): boolean {
    return this.db.prepare("UPDATE p_linglot_sessions SET recording_url = ? WHERE id = ? AND recording_url IS NULL").run(url, id).changes > 0;
  }

  /** The session took place (its report arrived). Only a planned session changes. */
  markHeld(id: string): void {
    this.db.prepare("UPDATE p_linglot_sessions SET status = 'held' WHERE id = ? AND status = 'planned'").run(id);
  }

  /**
   * Stores the lesson report of a session (`p_linglot_session_reports`), its time and recording link on the session, and
   * marks a planned session held. Once per session: false when the session is unknown or already has a report.
   */
  recordReport(id: string, r: Omit<SessionReport, "sessionId">): boolean {
    return this.db.transaction((): boolean => {
      if (!this.db.prepare("SELECT 1 FROM p_linglot_sessions WHERE id = ?").get(id)) return false;
      const added = this.db
        .prepare(
          "INSERT INTO p_linglot_session_reports (session_id, msg_id, received_at, fields_json, ratings_json, absentees_json, unparsed_json) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
        )
        .run(id, r.msgId ?? null, r.receivedAt.toISOString(), JSON.stringify(r.fields), JSON.stringify(r.ratings), JSON.stringify(r.absentees), JSON.stringify(r.unparsed)).changes;
      if (added === 0) return false;
      this.db
        .prepare("UPDATE p_linglot_sessions SET report_at = ?, recording_url = COALESCE(?, recording_url), status = CASE WHEN status = 'planned' THEN 'held' ELSE status END WHERE id = ?")
        .run(r.receivedAt.toISOString(), r.recordingUrl ?? null, id);
      return true;
    })();
  }

  /** The stored lesson report of a session, if any. */
  reportOf(id: string): SessionReport | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_session_reports WHERE session_id = ?").get(id) as ReportRow | undefined;
    if (!r) return undefined;
    const recording = (this.db.prepare("SELECT recording_url FROM p_linglot_sessions WHERE id = ?").get(id) as { recording_url: string | null } | undefined)?.recording_url;
    return {
      sessionId: r.session_id,
      ...(r.msg_id === null ? {} : { msgId: r.msg_id }),
      receivedAt: new Date(r.received_at),
      fields: JSON.parse(r.fields_json) as Record<string, unknown>,
      ratings: JSON.parse(r.ratings_json) as SessionReport["ratings"],
      absentees: JSON.parse(r.absentees_json) as string[],
      unparsed: JSON.parse(r.unparsed_json) as string[],
      ...(recording === null || recording === undefined ? {} : { recordingUrl: recording }),
    };
  }

  /**
   * Numbers the planned and held sessions from the start date, after the cycle offset, wrapping at the cycle length. A number
   * the class's plan writes counts over the one worked out here, and the later sessions go on from it; a "1" starts a new cycle.
   */
  private renumber(classId: string): void {
    const c = this.classes.get(classId);
    const length = Math.max(1, c?.cycleLength ?? DEFAULT_CYCLE_LENGTH);
    const offset = c?.cycleOffset ?? 0;
    let n = offset % length;
    let cycle = Math.floor(offset / length) + 1;
    const written = this.numbersIn(classId, this.saidDays(classId));
    const rows = this.db.prepare("SELECT id, date, status FROM p_linglot_sessions WHERE class_id = ? ORDER BY start_at, id").all(classId) as { id: string; date: string; status: string }[];
    const set = this.db.prepare("UPDATE p_linglot_sessions SET n = ?, cycle = ? WHERE id = ?");
    for (const r of rows) {
      const counted = (r.status === "planned" || r.status === "held") && (c?.startDate === undefined || r.date >= c.startDate);
      if (!counted) {
        set.run(null, null, r.id);
        continue;
      }
      const plan = written.get(r.id);
      // A plan that writes one lesson more than the course has (25 of 24) means a longer course, not a new cycle.
      if ((n >= length && plan !== n + 1) || (plan === 1 && n > 0)) {
        n = 0;
        cycle++;
      }
      n = plan ?? n + 1;
      set.run(n, cycle, r.id);
    }
  }
}

import { isoWeekVn, type Clock, type Db } from "@linglot/core";
import { z } from "zod";
import { resolveName } from "../matching.js";
import type { StudentStore } from "../students.js";
import type { ScoreStore } from "./scores.js";
import type { WeekStore } from "./weeks.js";

const MIN = 60_000;
const DAY = 86_400_000;
/** Homework due from three weeks ago to a month ahead: what is handed in late still comes in, what was given early is known. */
const BACK_MS = 21 * DAY;
const AHEAD_MS = 31 * DAY;
/** A test is spoken of for a term. */
const TESTS_BACK_MS = 90 * DAY;
/** The site is not asked twice within a minute. */
const AGAIN_MS = MIN;
/** An answer older than this says nothing any more about who has not handed in. */
const GOOD_MS = 30 * MIN;
const TIMEOUT_MS = 15_000;
/** Somebody who asks in a chat waits no longer than this for a fresh look; then what was said last has to do. */
const CHAT_MS = 3_000;
const SITE = "homework";

const zAnswer = z.array(
  z.object({
    homework: z.string().min(1).max(100),
    room: z.string().min(1).max(40),
    title: z.string().min(1).max(200),
    due: z.string().refine((s) => !Number.isNaN(Date.parse(s)), "not a time"),
    questions: z.number().int().min(0).default(0),
    students: z.array(z.object({
      outside: z.string().nullable(), name: z.string(), first: z.number().min(0).max(10).nullable(), last: z.number().min(0).max(10).nullable().default(null),
      state: z.enum(["new", "doing", "handed"]).optional(), done: z.number().int().min(0).default(0), late: z.boolean().default(false), minutes: z.number().min(0).default(0),
    })),
  }),
);
type Answer = z.infer<typeof zAnswer>;
type Told = Answer[number]["students"][number];
/** How a student stands with a homework there. `first` counts; `done` of all questions are answered in a try that is still open. */
export interface SiteStanding { studentId: string; state: "new" | "doing" | "handed"; done: number; first?: number; last?: number; late: boolean; minutes: number }
/** A test there whose results the students can see already; without a score nothing was handed in. */
export interface SiteTest { title: string; closes: Date; students: { studentId: string; score?: number }[] }

/**
 * The site where a class does its Workbook on the screen. It marks the work and decides what counts; here is only
 * what it said last, put where reminders, tables and answers look anyway: the homework given there is the week's Workbook of the class
 * (`WeekStore.replaceSite`), and the first try is the child's score, like a list from K12. Nothing is worked out here.
 */
export class HomeworkSite {
  private asking: Promise<void> | undefined;
  private triedAt = 0;
  /** The tests by class, the newest first; undefined until the site has told of them. In memory alone: whoever asks among the staff hears of a test, no week, no table and no reminder knows it. */
  private tested: Map<string, SiteTest[]> | undefined;
  /** Students there who are nobody in the class's list, by homework: said in the log when the number changes. */
  private readonly strangers = new Map<string, number>();
  private readonly o: {
    db: Db; clock: Pick<Clock, "now">; weeks: WeekStore; scores: ScoreStore; students: Pick<StudentStore, "list">;
    fetch: typeof fetch; key: () => Promise<string | undefined>; url: () => string; warn: (what: Record<string, unknown>, message: string) => void;
  };

  constructor(o: HomeworkSite["o"]) {
    this.o = o;
  }

  /** Its address as people write it. */
  host(): string {
    return this.o.url().replace(/^https:\/\//u, "").replace(/\/+$/u, "");
  }

  /** When the site last answered; undefined while it never has. */
  answeredAt(): Date | undefined {
    const r = this.o.db.prepare("SELECT at FROM p_linglot_site_answers WHERE site = ?").get(SITE) as { at: string } | undefined;
    return r ? new Date(r.at) : undefined;
  }

  /** What he knows of the site is new enough to say that somebody has not handed in. */
  fresh(): boolean {
    const at = this.answeredAt();
    return at !== undefined && this.o.clock.now().getTime() - at.getTime() < GOOD_MS;
  }

  /** Asks the site, at most once a minute. Never throws: without an answer everything stays as it was last said. */
  async refresh(): Promise<void> {
    const now = this.o.clock.now().getTime();
    if (this.asking === undefined && now - this.triedAt < AGAIN_MS) return;
    this.triedAt = now;
    this.asking ??= this.ask().finally(() => {
      this.asking = undefined;
    });
    await this.asking;
  }

  /** A fresh look for an answer in a chat about one of the classes there. */
  async glance(classId: string): Promise<void> {
    const works = this.tested === undefined || this.tested.has(classId) || this.o.db.prepare("SELECT 1 FROM p_linglot_site_homework WHERE class_id = ? LIMIT 1").get(classId) !== undefined;
    if (!works) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.refresh(), new Promise<void>((r) => { timer = setTimeout(r, CHAT_MS); })]);
    clearTimeout(timer);
  }

  /** How everybody stands with a homework there, as the site said last, and how many questions it has. */
  standing(homework: string): { questions: number; students: SiteStanding[] } {
    const h = this.o.db.prepare("SELECT questions FROM p_linglot_site_homework WHERE id = ?").get(homework) as { questions: number } | undefined;
    const rows = this.o.db.prepare("SELECT * FROM p_linglot_site_students WHERE homework_id = ? ORDER BY rowid").all(homework) as { student_id: string; state: SiteStanding["state"]; done: number; first: number | null; last: number | null; late: number; minutes: number }[];
    return { questions: h?.questions ?? 0, students: rows.map((r) => ({ studentId: r.student_id, state: r.state, done: r.done, late: r.late === 1, minutes: r.minutes, ...(r.first === null ? {} : { first: r.first }), ...(r.last === null ? {} : { last: r.last }) })) };
  }

  /** The tests of a class whose results are open, the newest first. */
  tests(classId: string): SiteTest[] {
    return this.tested?.get(classId) ?? [];
  }

  private async ask(): Promise<void> {
    const key = await this.o.key().catch(() => undefined);
    if (key === undefined || key === "") return; // no site is connected
    const now = this.o.clock.now();
    const read = async (what: "week" | "tests", back: number, ahead: number, take: (answer: Answer, from: Date, to: Date) => void): Promise<void> => {
      const [from, to] = [new Date(now.getTime() - back), new Date(now.getTime() + ahead)];
      try {
        const url = new URL(`/api/internal/${what}`, this.o.url());
        url.searchParams.set("from", from.toISOString());
        url.searchParams.set("to", to.toISOString());
        const res = await this.o.fetch(url, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        take(zAnswer.parse(await res.json()), from, to);
      } catch (err) {
        this.o.warn({ asked: what, err: err instanceof Error ? err.message.slice(0, 300) : String(err) }, "the homework site did not answer");
      }
    };
    // Each by itself: without the tests the homework still counts.
    await Promise.all([read("week", BACK_MS, AHEAD_MS, (answer, from, to) => this.take(answer, from, to, now)), read("tests", TESTS_BACK_MS, AHEAD_MS, (answer) => this.takeTests(answer))]);
  }

  private takeTests(answer: Answer): void {
    const tested = new Map<string, SiteTest[]>();
    for (const h of [...answer].sort((a, b) => Date.parse(b.due) - Date.parse(a.due))) {
      const list = this.o.students.list(h.room);
      if (list.length === 0) continue;
      const students = [...this.who(h, list)].map(([studentId, s]) => ({ studentId, ...(s.first === null ? {} : { score: s.first }) }));
      tested.set(h.room, [...(tested.get(h.room) ?? []), { title: h.title, closes: new Date(h.due), students }]);
    }
    this.tested = tested;
  }

  private take(answer: Answer, from: Date, to: Date, now: Date): void {
    const { db, weeks, scores } = this.o;
    const lists = new Map([...new Set(answer.map((h) => h.room))].map((c) => [c, this.o.students.list(c)]));
    // A class he does not have is none of his business.
    const given = answer.filter((h) => (lists.get(h.room)?.length ?? 0) > 0).map((h) => ({ ...h, dueAt: new Date(h.due), week: isoWeekVn(new Date(h.due)), who: this.who(h, lists.get(h.room) ?? []) }));
    const touched = new Map<string, { classId: string; week: string }>();
    const touch = (classId: string, week: string): void => void touched.set(`${classId} ${week}`, { classId, week });
    db.transaction(() => {
      const known = db.prepare("SELECT id, class_id, iso_week FROM p_linglot_site_homework WHERE due_at >= ? AND due_at < ?").all(from.toISOString(), to.toISOString()) as { id: string; class_id: string; iso_week: string }[];
      for (const k of known) {
        touch(k.class_id, k.iso_week);
        if (given.some((h) => h.homework === k.id)) continue;
        db.prepare("DELETE FROM p_linglot_site_homework WHERE id = ?").run(k.id);
        db.prepare("DELETE FROM p_linglot_site_students WHERE homework_id = ?").run(k.id);
      }
      for (const h of given) {
        touch(h.room, h.week);
        db.prepare("INSERT INTO p_linglot_site_homework (id, class_id, iso_week, title, due_at, questions) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET class_id = excluded.class_id, iso_week = excluded.iso_week, title = excluded.title, due_at = excluded.due_at, questions = excluded.questions")
          .run(h.homework, h.room, h.week, h.title, h.dueAt.toISOString(), h.questions);
        db.prepare("DELETE FROM p_linglot_site_students WHERE homework_id = ?").run(h.homework);
        for (const [id, s] of h.who) {
          db.prepare("INSERT INTO p_linglot_site_students (homework_id, student_id, state, done, first, last, late, minutes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
            .run(h.homework, id, s.first !== null ? "handed" : (s.state ?? "new"), s.done, s.first, s.last, s.late ? 1 : 0, Math.round(s.minutes));
        }
      }
      db.prepare("INSERT INTO p_linglot_site_answers (site, at) VALUES (?, ?) ON CONFLICT (site) DO UPDATE SET at = excluded.at").run(SITE, now.toISOString());
    })();
    // A Workbook the plan has for a later week already goes too: its plan is not read again as long as nobody changes it.
    const planned = db.prepare(`SELECT DISTINCT a.class_id, a.iso_week FROM p_linglot_assignments a WHERE a.kind = 'workbook' AND a.subject_key NOT LIKE 'site:%' AND a.subject_key <> '#said'
      AND a.iso_week >= (SELECT MIN(iso_week) FROM p_linglot_site_homework WHERE class_id = a.class_id)`).all() as { class_id: string; iso_week: string }[];
    for (const p of planned) touch(p.class_id, p.iso_week);
    for (const { classId, week } of touched.values()) {
      const rows = db.prepare("SELECT id, title, due_at FROM p_linglot_site_homework WHERE class_id = ? AND iso_week = ? ORDER BY due_at, id").all(classId, week) as { id: string; title: string; due_at: string }[];
      weeks.replaceSite(classId, week, rows.map((r) => ({ site: r.id, title: r.title, dueAt: new Date(r.due_at) })));
    }
    for (const h of given) {
      const a = weeks.assignments(h.room, h.week).find((x) => x.site === h.homework);
      if (a === undefined) continue;
      const marks = scores.forWeek(h.room, h.week).filter((s) => s.kind === "workbook" && (s.assignmentId === a.id || s.assignmentId === undefined));
      for (const [studentId, { first }] of h.who) {
        const mine = marks.filter((s) => s.studentId === studentId);
        if (mine.some((s) => s.source === "gv" || s.source === "ta")) continue; // what a colleague said of it stays
        const had = mine.find((s) => s.assignmentId === a.id)?.source;
        if (first !== null) scores.record({ classId: h.room, isoWeek: h.week, studentId, kind: "workbook", assignmentId: a.id, value: first, source: "import" });
        else if (had === "import") scores.dropImported(h.room, h.week, ["workbook"], { studentId, assignmentId: a.id }); // the teacher has it done once more
      }
    }
  }

  /** The students of a homework by their id here. One who was added there by hand has only a name. */
  private who(h: Answer[number], list: ReturnType<StudentStore["list"]>): Map<string, Told> {
    const out = new Map<string, Told>();
    for (const s of h.students) if (s.outside !== null && list.some((x) => x.id === s.outside)) out.set(s.outside, s);
    const rest = h.students.filter((s) => s.outside === null || !out.has(s.outside));
    let strangers = 0;
    for (const s of rest) {
      const r = resolveName(s.name, list.filter((x) => !out.has(x.id)));
      if (r.ok) out.set(r.student.id, s);
      else strangers++;
    }
    if ((this.strangers.get(h.homework) ?? 0) !== strangers) {
      this.strangers.set(h.homework, strangers);
      if (strangers > 0) this.o.warn({ classId: h.room, homework: h.title, students: strangers }, "students of the homework site are not in the class's list");
    }
    return out;
  }
}

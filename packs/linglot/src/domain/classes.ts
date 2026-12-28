import { foldVi, normalizeVi, type Bi, type Clock, type Db, type Directory, type VnWeekday } from "@linglot/core";
import { CLASS_ID_PATTERN, isOneToOne, learnerName, learnerOf, oneToOneId } from "../class-id.js";
import { resolveName } from "../matching.js";
import { plainName, recognizeGroup } from "../recognition.js";
import { addDays, assertDate, DEFAULT_CYCLE_LENGTH, vnDay, weekdayOf } from "./calendar.js";
import type { LinglotEmit } from "./events.js";
import { parseHm } from "./text.js";

/** One weekly lesson time of a class. */
export type Slot = { weekday: VnWeekday; start: string /* "20:00" */; durationMin: number };

export type ClassLevel = "A2" | "B1" | "B2" | "C1" | "IELTS";

export type ClassRecord = {
  id: string;
  level: ClassLevel;
  kind: "group" | "one_to_one";
  gvId?: string;
  /** "bot" while the bot is the class's TA, else the human TA's Zalo id. */
  ta: string;
  chuyenMonId?: string;
  sheetId?: string;
  /** yyyy-mm-dd: sessions are counted from this day. */
  startDate?: string;
  status: "active" | "paused" | "ended";
  zoomLink?: string;
  cycleLength: number;
  cycleOffset: number;
};

export type ClassBreak = { from: string; to: string; reason: string };

type ClassRow = {
  id: string;
  level: string;
  kind: string;
  gv_id: string | null;
  ta: string;
  chuyen_mon_id: string | null;
  sheet_id: string | null;
  start_date: string | null;
  status: string;
  zoom_link: string | null;
  cycle_length: number;
  cycle_offset: number;
};

export const LEVELS: readonly ClassLevel[] = ["A2", "B1", "B2", "C1", "IELTS"];

function toClass(r: ClassRow): ClassRecord {
  const c: ClassRecord = {
    id: r.id,
    level: r.level as ClassLevel,
    kind: r.kind as ClassRecord["kind"],
    ta: r.ta,
    status: r.status as ClassRecord["status"],
    cycleLength: r.cycle_length,
    cycleOffset: r.cycle_offset,
  };
  if (r.gv_id !== null) c.gvId = r.gv_id;
  if (r.chuyen_mon_id !== null) c.chuyenMonId = r.chuyen_mon_id;
  if (r.sheet_id !== null) c.sheetId = r.sheet_id;
  if (r.start_date !== null) c.startDate = r.start_date;
  if (r.zoom_link !== null) c.zoomLink = r.zoom_link;
  return c;
}

/** The level a class code names: "B2.2" → B2, "IE4" → IELTS. A 1-1 class names none and is IELTS here; its own stands on record (`levelIn`). */
export function levelOf(id: string): ClassLevel | undefined {
  if (/^IE\d+$/.test(id) || isOneToOne(id)) return "IELTS";
  const l = /^([ABC][12])\./.exec(id)?.[1];
  return LEVELS.find((x) => x === l);
}

/** The level of a class: as on record, else as its code names it. */
export const levelIn = (db: Db, id: string): ClassLevel | undefined =>
  (db.prepare("SELECT level FROM p_linglot_classes WHERE id = ?").get(id) as { level: ClassLevel } | undefined)?.level ?? levelOf(id);

/**
 * A class of the centre can be called this: a level it teaches and a number up to 99, or a learner's name and "1-1". Whether anyone
 * has set the class up is another matter, and whether there is such a learner too (`ClassStore.possible`).
 */
export const isPossibleClass = (id: string): boolean => isOneToOne(id) || (levelOf(id) !== undefined && /(?:\.|IE)[1-9]\d?$/.test(id));

/** How many accents a name is written with: of two spellings of one learner the fuller is the right one. */
const accents = (name: string): number => normalizeVi(name).normalize("NFD").match(/\p{M}|đ/giu)?.length ?? 0;

/** Field of ClassRecord → column of p_linglot_classes. */
const COLUMNS = {
  level: "level",
  kind: "kind",
  gvId: "gv_id",
  ta: "ta",
  chuyenMonId: "chuyen_mon_id",
  sheetId: "sheet_id",
  startDate: "start_date",
  status: "status",
  zoomLink: "zoom_link",
  cycleLength: "cycle_length",
  cycleOffset: "cycle_offset",
} as const satisfies Record<Exclude<keyof ClassRecord, "id">, string>;

type Field = keyof typeof COLUMNS;

/** What he may work out from the class's file and groups. */
const WORKED_OUT = ["gvId", "ta", "startDate"] as const satisfies readonly Field[];
type WorkedOut = (typeof WORKED_OUT)[number];

/**
 * Classes, their weekly timetable and their breaks (pack tables `p_linglot_classes`, `p_linglot_class_slots`,
 * `p_linglot_class_breaks`). The class GV and a human TA are mirrored as the class-scoped directory roles `gv` and
 * `ta`, so permissions follow the class record. Every change emits `class.changed`; a repeat changes nothing.
 */
export class ClassStore {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly directory: Pick<Directory, "activeGroups" | "groupsOfClass" | "grantRole" | "revokeRole">;
  private readonly emit: LinglotEmit;
  private readonly newClass: () => Partial<Omit<ClassRecord, "id">>;

  /** `newClass`: what a class made by `ensure` starts with (the length of a course, from the settings). */
  constructor(o: { db: Db; clock: Pick<Clock, "now">; directory: Pick<Directory, "activeGroups" | "groupsOfClass" | "grantRole" | "revokeRole">; emit: LinglotEmit; newClass?: () => Partial<Omit<ClassRecord, "id">> }) {
    this.db = o.db;
    this.clock = o.clock;
    this.directory = o.directory;
    this.emit = o.emit;
    this.newClass = o.newClass ?? (() => ({}));
  }

  /**
   * The class, made when nobody has set it up yet: speaking about "IE8" is enough for it to exist, whatever is still unknown
   * about it. Every feature makes classes this way. Throws only for a code no class can have (`isPossibleClass`). Whether a 1-1
   * learner is there is asked first (`possible`).
   */
  ensure(id: string, by: string): ClassRecord {
    return this.get(id) ?? this.upsert(id, this.newClass(), by);
  }

  /** The class as it stands, or as it would be when made now: for reading about a class nobody has set up. Changes nothing. */
  view(id: string): ClassRecord {
    return this.get(id) ?? { id, level: this.levelNamed(id) ?? "B1", kind: isOneToOne(id) ? "one_to_one" : "group", ta: "bot", status: "active", cycleLength: DEFAULT_CYCLE_LENGTH, cycleOffset: 0, ...this.newClass() };
  }

  get(id: string): ClassRecord | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_classes WHERE id = ?").get(id) as ClassRow | undefined;
    return r ? toClass(r) : undefined;
  }

  /** False for a class of one learner. */
  isGroup(id: string): boolean {
    return this.view(id).kind === "group";
  }

  /**
   * The classes of one learner: those on record, and those a 1-1 group he is in is named after (the learner's own or their teachers').
   * Two spellings are one learner, the one with more accents counts; two chats that differ in accents only are two learners, also when one
   * of them has their class already.
   */
  private oneToOnes(): { id: string; name: string; level: ClassLevel }[] {
    const known = this.list().filter((c) => isOneToOne(c.id)).map((c) => ({ id: c.id, name: learnerOf(c.id), level: c.level }));
    const seen = new Map<string, { name: string; chat: boolean; group: string; classId: string | undefined }[]>();
    for (const g of this.directory.activeGroups()) {
      const r = recognizeGroup(g.name, { control: [], test: [], staff: [] });
      if (r.learnerName === undefined || !plainName(r.learnerName)) continue;
      const key = foldVi(r.learnerName);
      seen.set(key, [...(seen.get(key) ?? []), { name: learnerName(r.learnerName), chat: r.kind === "one_to_one", group: g.name, classId: g.classId }]);
    }
    const named = [...seen].flatMap(([key, all]) => {
      const chats = all.filter((s) => s.chat);
      const spelt = [...new Set(chats.map((s) => s.name))];
      const have = known.filter((k) => foldVi(k.name) === key);
      // The chat of a class on record: the one it was given, else the one spelt like it, else the only one.
      const theirs = have.flatMap((k) => [k.name, (chats.find((s) => s.classId === k.id) ?? (spelt.includes(k.name) || spelt.length > 1 ? undefined : chats[0]))?.name ?? k.name]);
      const names = have.length > 0 ? spelt.filter((n) => !theirs.includes(n)) : spelt.length > 1 ? spelt : [all.map((s) => s.name).reduce((x, y) => (accents(y) > accents(x) ? y : x))];
      const said = all.map((s) => /(?<![\p{L}\p{N}])[abc][12](?![\p{L}\p{N}])/iu.exec(s.group)?.[0].toUpperCase());
      return names.map((name) => ({ id: oneToOneId(name), name, level: LEVELS.find((l) => said.includes(l)) ?? ("IELTS" as const) }));
    });
    return [...known, ...named];
  }

  /** What a class not on record would be: by its code, or for a 1-1 class by its group's name. */
  private levelNamed(id: string): ClassLevel | undefined {
    return (isOneToOne(id) ? this.oneToOnes().find((x) => x.id === id)?.level : undefined) ?? levelOf(id);
  }

  /** Is there, or can there be, a class of this name? One of a single learner only when he is in a 1-1 group of theirs. */
  possible(id: string): boolean {
    return this.get(id) !== undefined || (isOneToOne(id) ? this.oneToOnes().some((x) => x.id === id) : isPossibleClass(id));
  }

  /**
   * The class somebody means: a 1-1 class also without accents, without "1-1", by the learner's full or given name. Anything else, and
   * what could be two of them, stays as it was said.
   */
  named(said: string): string {
    if (CLASS_ID_PATTERN.test(said) || this.get(said) !== undefined) return said;
    const all = this.oneToOnes();
    if (said === "1-1") return all.length === 1 ? (all[0]?.id ?? said) : said;
    const learner = foldVi(learnerOf(said));
    const same = all.filter((x) => foldVi(x.name) === learner);
    if (same.length > 1) return same.find((x) => x.id === oneToOneId(learnerOf(said)))?.id ?? said;
    const longer = all.filter((x) => learner.endsWith(` ${foldVi(x.name)}`));
    const hit = same[0] ?? (longer.length === 1 ? longer[0] : undefined);
    if (hit !== undefined) return hit.id;
    const r = resolveName(learner, all);
    return r.ok ? r.student.id : said;
  }

  /** The class a group's name says it is of: by its code, or by the one learner it is named after. */
  ofGroup(r: { classId?: string; learnerName?: string }): string | undefined {
    if (r.classId !== undefined || r.learnerName === undefined) return r.classId;
    const id = this.named(oneToOneId(r.learnerName));
    return this.possible(id) ? id : undefined;
  }

  /** The classes of one learner a sentence names: "lớp Minh Anh", "Minh Anh 1-1". */
  oneToOnesIn(text: string): string[] {
    const t = ` ${foldVi(text).split(/[^\p{L}\p{N}-]+/u).join(" ")} `;
    return / (?:lop|kem|class|1-1) /u.test(t) ? this.oneToOnes().filter((x) => t.includes(` ${foldVi(x.name)} `)).map((x) => x.id) : [];
  }

  /** The 1-1 classes there are or can be, for whoever named one that is not. */
  oneToOneIds(): string[] {
    return this.oneToOnes().map((x) => x.id);
  }

  list(o: { status?: ClassRecord["status"] } = {}): ClassRecord[] {
    const rows = (
      o.status === undefined
        ? this.db.prepare("SELECT * FROM p_linglot_classes ORDER BY id").all()
        : this.db.prepare("SELECT * FROM p_linglot_classes WHERE status = ? ORDER BY id").all(o.status)
    ) as ClassRow[];
    return rows.map(toClass);
  }

  /**
   * Creates the class or changes the given fields (an undefined field is left as it is). A new class takes its level
   * from its code unless the patch names one.
   */
  upsert(id: string, patch: Partial<Omit<ClassRecord, "id">>, by: string): ClassRecord {
    const said = WORKED_OUT.filter((f) => patch[f] !== undefined);
    const out = this.write(id, patch, by);
    for (const f of said) this.note(id, f, "");
    return out;
  }

  /**
   * What Vinh worked out himself about who teaches the class or when it started: kept only while nobody has said it, now or
   * later. False when a person's word (or the same value) stands.
   */
  workOut(id: string, field: WorkedOut, value: string, by: string): boolean {
    if (!this.mayWorkOut(id, field) || this.get(id)?.[field] === value) return false;
    this.write(id, { [field]: value }, by);
    this.note(id, field, value);
    return true;
  }

  /** Nobody has said it: it is not known yet, or he worked it out himself. */
  mayWorkOut(id: string, field: WorkedOut): boolean {
    const now = this.get(id)?.[field];
    const mine = (this.db.prepare("SELECT value FROM p_linglot_worked_out WHERE class_id = ? AND field = ?").get(id, field) as { value: string } | undefined)?.value;
    return mine === undefined ? now === undefined || (field === "ta" && now === "bot") : mine !== "" && mine === now;
  }

  /** What he worked out from a file that is the class's no more is unknown again; a person's word stays. */
  forgetWorkedOut(id: string, by: string, fields: readonly WorkedOut[] = WORKED_OUT): void {
    const c = this.get(id);
    const mine = fields.filter((f) => c?.[f] !== undefined && this.mayWorkOut(id, f) && !(f === "ta" && c.ta === "bot"));
    if (c === undefined || mine.length === 0) return;
    this.db.transaction(() => {
      for (const f of mine) {
        this.db.prepare(`UPDATE p_linglot_classes SET ${COLUMNS[f]} = ? WHERE id = ?`).run(f === "ta" ? "bot" : null, id);
        this.db.prepare("DELETE FROM p_linglot_worked_out WHERE class_id = ? AND field = ?").run(id, f);
        if (f !== "startDate") this.mirrorRole(id, f === "gvId" ? "gv" : "ta", c[f], null);
      }
    })();
    this.emit("class.changed", { classId: id, fields: mine, by });
  }

  private note(id: string, field: WorkedOut, value: string): void {
    this.db.prepare("INSERT INTO p_linglot_worked_out (class_id, field, value) VALUES (?, ?, ?) ON CONFLICT (class_id, field) DO UPDATE SET value = excluded.value").run(id, field, value);
  }

  private write(id: string, patch: Partial<Omit<ClassRecord, "id">>, by: string): ClassRecord {
    // The event goes out after the commit: a handler runs at once and must see the change.
    const fields = this.db.transaction((): string[] => {
      if (patch.level !== undefined && !LEVELS.includes(patch.level)) throw new Error(`Unknown level "${String(patch.level)}"`);
      const before = this.get(id);
      const fields: string[] = [];
      if (!before) {
        const level = patch.level ?? this.levelNamed(id);
        if (level === undefined) throw new Error(`The level of class "${id}" is not known; give it with the class`);
        this.db
          .prepare("INSERT INTO p_linglot_classes (id, level, kind, cycle_length, updated_at) VALUES (?, ?, ?, ?, ?)")
          .run(id, level, isOneToOne(id) ? "one_to_one" : "group", DEFAULT_CYCLE_LENGTH, this.clock.now().toISOString());
        fields.push("created");
      }
      const current = this.get(id) as ClassRecord;
      for (const field of Object.keys(COLUMNS) as Field[]) {
        const value = patch[field];
        if (value === undefined || value === current[field]) continue;
        if (field === "startDate") assertDate(value as string);
        this.db.prepare(`UPDATE p_linglot_classes SET ${COLUMNS[field]} = ?, updated_at = ? WHERE id = ?`).run(value, this.clock.now().toISOString(), id);
        fields.push(field);
      }
      this.mirrorRole(id, "gv", current.gvId, patch.gvId);
      this.mirrorRole(id, "ta", current.ta === "bot" ? undefined : current.ta, patch.ta === "bot" ? null : patch.ta);
      return fields;
    })();
    if (fields.length > 0) this.emit("class.changed", { classId: id, fields, by });
    return this.get(id) as ClassRecord;
  }

  /** `next` undefined: unchanged; null: nobody holds the role any more. */
  private mirrorRole(classId: string, role: "gv" | "ta", previous: string | undefined, next: string | null | undefined): void {
    if (next === undefined || next === previous) return;
    if (previous !== undefined) this.directory.revokeRole(previous, role, { classId });
    if (next !== null) this.directory.grantRole(next, role, { classId });
  }

  /** The slots in force on a date (yyyy-mm-dd) that fall on that date's weekday. */
  slotsOn(id: string, date: string): Slot[] {
    assertDate(date);
    return this.slotsBy(id)(date);
  }

  /** The same for many dates: the timetable is read once. */
  slotsBy(id: string): (date: string) => Slot[] {
    const rows = this.db
      .prepare("SELECT weekday, start, duration_min, from_date, to_date FROM p_linglot_class_slots WHERE class_id = ? ORDER BY start")
      .all(id) as { weekday: number; start: string; duration_min: number; from_date: string; to_date: string | null }[];
    return (date) =>
      rows
        .filter((r) => r.from_date <= date && (r.to_date === null || r.to_date >= date) && r.weekday === weekdayOf(date))
        .map((r) => ({ weekday: r.weekday as VnWeekday, start: r.start, durationMin: r.duration_min }));
  }

  /** True when a timetable said later begins after `date`: an older week of the plan no longer shows how the class meets. */
  timetableNewerThan(id: string, date: string): boolean {
    return this.db.prepare("SELECT 1 FROM p_linglot_class_slots WHERE class_id = ? AND from_date > ? AND (to_date IS NULL OR to_date >= from_date) LIMIT 1").get(id, date) !== undefined;
  }

  /** Replaces the timetable from `fromDate` on; the slots before it stay as they were (history is kept). */
  setSlots(id: string, slots: Slot[], fromDate: string, by: string): void {
    this.require(id);
    assertDate(fromDate);
    for (const s of slots) {
      parseHm(s.start);
      if (!Number.isInteger(s.weekday) || s.weekday < 1 || s.weekday > 7) throw new Error(`Invalid weekday ${String(s.weekday)}`);
      if (!Number.isInteger(s.durationMin) || s.durationMin <= 0) throw new Error(`Invalid duration ${String(s.durationMin)}`);
    }
    this.db.transaction(() => {
      // A slot that started on or after fromDate ends before it begins: it is never in force again.
      this.db.prepare("UPDATE p_linglot_class_slots SET to_date = ? WHERE class_id = ? AND (to_date IS NULL OR to_date >= ?)").run(addDays(fromDate, -1), id, fromDate);
      const insert = this.db.prepare("INSERT INTO p_linglot_class_slots (class_id, weekday, start, duration_min, from_date) VALUES (?, ?, ?, ?, ?)");
      for (const s of slots) insert.run(id, s.weekday, s.start, s.durationMin, fromDate);
      this.touch(id);
    })();
    this.emit("class.changed", { classId: id, fields: ["slots"], by });
  }

  /**
   * A holiday or pause from `from` to `to` (both days included). Several days with the first or the last day of a recorded break
   * are that break with its new dates ("chỉ nghỉ đến hết 2/1 thôi"); otherwise the days come together, and one that is off
   * already stays off.
   */
  addBreak(id: string, from: string, to: string, reason: string, by: string): void {
    if (to < from) throw new Error(`A break cannot end (${to}) before it starts (${from})`);
    this.writeBreaks(id, from, to, by, (old) => {
      const all = [{ from, to, reason }, ...old.filter((b) => from === to || (b.from !== from && b.to !== to))];
      const said = (from === to ? [...old, ...all] : [...all, ...old]).find((b) => b.reason !== "")?.reason ?? "";
      return [{ from: all.map((b) => b.from).sort()[0] as string, to: all.map((b) => b.to).sort().at(-1) as string, reason: said }];
    });
  }

  /** The class is not off on these days after all: they are taken out of its breaks. */
  endBreak(id: string, from: string, to: string, by: string): void {
    this.writeBreaks(id, from, to, by, (old) => old.flatMap((b) => [{ ...b, to: addDays(from, -1) }, { ...b, from: addDays(to, 1) }].filter((x) => x.from <= x.to)));
  }

  /** Writes the breaks anew that touch these days. */
  private writeBreaks(id: string, from: string, to: string, by: string, next: (old: ClassBreak[]) => ClassBreak[]): void {
    this.require(id);
    assertDate(from);
    assertDate(to);
    const old = this.breaksOf(id).filter((b) => b.from <= to && from <= b.to);
    const now = next(old);
    if (JSON.stringify(now) === JSON.stringify(old)) return;
    this.db.transaction(() => {
      for (const b of old) this.db.prepare("DELETE FROM p_linglot_class_breaks WHERE class_id = ? AND from_date = ? AND to_date = ?").run(id, b.from, b.to);
      for (const b of now) this.db.prepare("INSERT INTO p_linglot_class_breaks (class_id, from_date, to_date, reason) VALUES (?, ?, ?, ?)").run(id, b.from, b.to, b.reason);
      this.touch(id);
    })();
    this.emit("class.changed", { classId: id, fields: ["breaks"], by });
  }

  /**
   * Is the class off on this day (default: today), by a break somebody told him of or by the plan in its file ("Nghỉ Tết")? He then
   * reminds no family of it and asks its teachers for nothing of his own accord. A single lesson called off is no such day: the
   * homework goes on. A lesson somebody said is given that day counts over the plan.
   */
  offOn(id: string, date: string = vnDay(this.clock.now())): boolean {
    if (this.inBreak(id, date)) return true;
    return this.db
      .prepare("SELECT 1 FROM p_linglot_plan_days p WHERE p.class_id = ? AND p.date = ? AND p.off = 1 AND NOT EXISTS (SELECT 1 FROM p_linglot_day_words w WHERE w.class_id = p.class_id AND w.date = p.date AND w.lessons_json <> '[]')")
      .get(id, date) !== undefined;
  }

  /** The day is in a break somebody told him of. */
  inBreak(id: string, date: string): boolean {
    return this.db.prepare("SELECT 1 FROM p_linglot_class_breaks WHERE class_id = ? AND from_date <= ? AND to_date >= ? LIMIT 1").get(id, date, date) !== undefined;
  }

  /** The first day from `from` to `to` (both included) on which the class is not off. */
  firstDayOn(id: string, from: string, to: string): string | undefined {
    for (let d = from; d <= to; d = addDays(d, 1)) if (!this.offOn(id, d)) return d;
    return undefined;
  }

  breaksOf(id: string): ClassBreak[] {
    return (this.db.prepare("SELECT from_date, to_date, reason FROM p_linglot_class_breaks WHERE class_id = ? ORDER BY from_date, to_date").all(id) as { from_date: string; to_date: string; reason: string }[]).map(
      (r) => ({ from: r.from_date, to: r.to_date, reason: r.reason }),
    );
  }

  /**
   * The one active main group of the class (its 1-1 group for a one_to_one class). Anything else (none, two, or only
   * an inactive one) is refused with the reason in Vietnamese and English, so nothing is posted to a guessed group. The
   * group counts once it is confirmed, by a person or by its plain name; a second one nobody is sure of does not get in its way.
   */
  mainGroupOf(id: string): { ok: true; groupId: string } | { ok: false; reason: Bi } {
    const kind = this.get(id)?.kind === "one_to_one" ? "one_to_one" : "main";
    const groups = this.directory.groupsOfClass(id).filter((g) => g.active && g.kind === kind);
    const sure = groups.filter((g) => g.confirmed);
    const only = sure.length === 1 ? sure[0] : groups[0];
    if (sure.length === 1 && only) return { ok: true, groupId: only.zaloId };
    if (groups.length === 1 && only) {
      return {
        ok: false,
        reason: {
          vi: `Bot chưa chắc nhóm “${only.name}” có phải nhóm chính của lớp ${id} không, nên chưa gửi gì vào đó. Nhắn trong nhóm điều hành: “nhóm ${only.name} là nhóm chính lớp ${id}”.`,
          en: `The bot is not sure that the group “${only.name}” is the main group of class ${id}, so it posts nothing there. Type in the control group: “the group ${only.name} is the main group of ${id}”.`,
        },
      };
    }
    if (groups.length === 0) {
      return {
        ok: false,
        reason: {
          vi: `Lớp ${id} chưa có nhóm chính nào mà bot đang ở trong (hoặc nhóm đã ngừng hoạt động), nên bot không gửi gì vào nhóm của lớp này. Hãy kiểm tra nhóm chính của lớp trên bảng điều khiển: tên nhóm, và bot còn trong nhóm không.`,
          en: `Class ${id} has no active main group that the bot is in (or the group was deactivated), so the bot posts nothing to this class's groups. Check the class's main group on the admin page: its name, and whether the bot is still in it.`,
        },
      };
    }
    const names = groups.map((g) => `“${g.name}”`).join(", ");
    return {
      ok: false,
      reason: {
        vi: `Lớp ${id} có ${groups.length} nhóm chính (${names}), nên bot không gửi gì vào nhóm của lớp này. Nhắn trong nhóm điều hành nhóm nào đúng, ví dụ “nhóm … là nhóm chính lớp ${id}”.`,
        en: `Class ${id} has ${groups.length} main groups (${names}), so the bot posts nothing to this class's groups. Say in the control group which one is right, for example “the group … is the main group of ${id}”.`,
      },
    };
  }

  /**
   * Where to write to the class's teachers: its one confirmed teacher group ("GV B1.9"); the main teacher alone (`threadKind:
   * "user"`) while there is none, or two. Never the centre-wide staff group. Use `tellTeachers`, which also tags the teacher.
   */
  teacherGroupOf(id: string): { ok: true; groupId: string; threadKind: "group" | "user" } | { ok: false; reason: Bi } {
    const group = this.confirmedTeacherGroup(id);
    if (group !== undefined) return { ok: true, groupId: group, threadKind: "group" };
    const gv = this.get(id)?.gvId;
    if (gv !== undefined) return { ok: true, groupId: gv, threadKind: "user" };
    return {
      ok: false,
      reason: {
        vi: `Lớp ${id} chưa có nhóm giáo viên được xác nhận, cũng chưa có giáo viên chính, nên bot không biết nhắn ai. Nhắn trong nhóm điều hành: “Lớp ${id}: GV chính cô …, trợ giảng cô …”.`,
        en: `Class ${id} has no confirmed teacher group and no main teacher, so the bot has nobody to write to. Type in the control group: “Lớp ${id}: GV chính cô …, trợ giảng cô …”.`,
      },
    };
  }

  private confirmedTeacherGroup(id: string): string | undefined {
    const groups = this.directory.groupsOfClass(id).filter((g) => g.active && g.kind === "teachers" && g.confirmed);
    return groups.length === 1 ? groups[0]?.zaloId : undefined;
  }

  private require(id: string): void {
    if (!this.get(id)) throw new Error(`Unknown class "${id}"`);
  }

  private touch(id: string): void {
    this.db.prepare("UPDATE p_linglot_classes SET updated_at = ? WHERE id = ?").run(this.clock.now().toISOString(), id);
  }
}

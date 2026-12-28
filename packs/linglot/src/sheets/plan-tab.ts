import { foldVi, type Bi } from "@linglot/core";
import { addDays, weekdayOf } from "../domain/calendar.js";
import type { AssignmentKind } from "../domain/events.js";
import type { ExamKind } from "../domain/exams.js";
import type { JoinedCells } from "./client.js";

/*
 * The KẾ HOẠCH tab of a class's file: one block per week, a header with the week's number and dates, then one row per day with
 * the day's work in free words. Pure: rows in, weeks out. Weeks are known by their dates, never by their number or position.
 */

/** `n`: the session number, counted on from the lessons before it when the one written breaks the count. */
type PlanLesson = { start?: string; n?: number };
/** Work handed in that day. `weak`: the cell says to do it ("làm Workbook"), not to hand it in. */
export type PlanWork = { kind: AssignmentKind; title: string; weak?: true };
export type CellReading = { lessons: PlanLesson[]; work: PlanWork[]; /** The Workbook set that day ("nhận Workbook 12"), by its title. */ workbookSet?: string; exam?: ExamKind; /** "Nghỉ học". */ off: boolean; /** Work named in words the rules do not know. */ unread: string[] };
export type PlanDay = CellReading & {
  date: string;
  /** The day as written: "Thứ 3". */
  label: string;
  text: string;
  /** The one cell the text stands in (0-based), and it is this day's alone; absent when it is spread over several. */
  at?: { row: number; col: number };
  /** The text stands in a cell joined with those of the days before: a day off is this day's too, work or a lesson is the first day's. */
  under?: true;
};
export type PlanWeek = {
  monday: string;
  /** The week's number, counted on when the one written breaks the count. */
  number?: number;
  header: string;
  /** Lines between the header and the first day ("Đợt học thứ 2", "Ngày | Nhiệm vụ"), as rows from the block's column. */
  intro: string[][];
  days: PlanDay[];
  /** 0-based column of the block. */
  col: number;
};
/** Something in the file that looks wrong. `key` is stable while the cell stays as it is. */
type PlanProblem = { key: string; monday: string; text: Bi };

const MAX_AHEAD_DAYS = 60;
const DAY_VI = ["", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật"];
const DAY_EN = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Unicode as people read it, line breaks kept (a cell's lines are its tasks). */
const nfc = (s: string): string => s.normalize("NFC").replace(/\r\n?/gu, "\n");
const ddmm = (date: string): string => `${date.slice(8)}/${date.slice(5, 7)}`;
/** "14/12 - 20/12" for the week that starts on `monday`. */
export const weekSpan = (monday: string): string => `${ddmm(monday)} - ${ddmm(addDays(monday, 6))}`;
/** "Thứ 3 (29/12)" / "Tuesday (29/12)". */
export const dayName = (date: string): Bi => ({ vi: `${DAY_VI[weekdayOf(date)] ?? ""} (${ddmm(date)})`, en: `${DAY_EN[weekdayOf(date)] ?? ""} (${ddmm(date)})` });

// --- a day's cell ---------------------------------------------------------------------------------------------------------------

const TIME = /(?<![\d/.])(\d{1,2})\s*(?:h|g|gio|:)\s*([0-5]\d)?(?!\d)/u;
const BARE_BUOI = /\bbuoi\s*(?:hoc\s*)?(?:so\s*|thu\s*)?(\d{1,2})(?![\p{L}\d])/u;
const LESSON = /^(?:vao\s+)?hoc(?!\s*(?:thuoc|tu\b|lai|ky|bai|phi|sinh))\b/u;
const LESSON_NO = /^buoi\s*(?:hoc\s*)?(?:so\s*|thu\s*)?\d{1,2}(?![\p{L}\d])/u;
/** The hour before the lesson: "19h30: Học buổi 5: Grammar". */
const LEAD_HOUR = /^\d{1,2}\s*(?:h|g|gio|:)\s*(?:[0-5]\d)?\s*[:.–—-]?\s*(?=\p{L})/u;
/** The hour in the words after the lesson, also behind the stage: "HỌC BUỔI 1 - ĐỢT 2 lúc 20h". */
const THEN_HOUR = /^(?:(?:dot|giai doan)\s*\d{1,2}\s*)?(?:luc|tu|vao)?\s*\d{1,2}\s*(?:h|g|:)/u;
/** Or behind more of what the lesson is: "Buổi 6 Grammar - Vocabulary: 19h". Not the hour something is due: "hạn cuối: 22h". */
const NAMED_HOUR = /^(?!han\b|deadline\b|dl\b|nop\b|nap\b)\p{L}[\p{L}\s]{1,30}:\s*\d{1,2}\s*(?:h|g)/u;
const OFF = /^(?:(?:ca\s+)?lop\s+|trung tam\s+|hom nay\s+|duoc\s+)*(?:nghi(?:\s*(?:hoc|le|tet|gio to|quoc khanh|giua|1|mot|ca)\b|$)|khong\s+(?:co\s+)?(?:hoc|buoi hoc)\b)/u;
/** "Học sinh nghỉ học nên không có bài bổ trợ" is a day off too, unless the cell names a lesson; "HS nghỉ học buổi trước xem lại record" is none. */
const STUDENTS_OFF = /^(?:cac\s+)?(?:hoc sinh|hs|em|con|ban)\s+(?:duoc\s+)?nghi\s*(?:(?:le|tet)\b|(?:hoc\s*)?(?:$|(?:nen|vi|do)\b))/u;
/** A day off that is a holiday by its name, whatever stands around it: "Nghỉ lễ 2/9", "Nghỉ học (trùng lịch nghỉ lễ)". */
const HOLIDAY = /\bnghi(?:\s+\p{L}+)?[^\p{L}]+(?:le|tet|gio to|quoc khanh)\b/u;
const EXAM = /\b(?:(?:kiem tra|thi|test|ktra|kt)\s*(giua|cuoi)\s*(?:khoa|ky|ki|dot|giai doan)|(mid\s*-?\s*term)|(final)\b(?:\s*(?:test|exam))?)/u;
/** Work around an exam is not the exam: "ôn thi giữa kỳ", "chữa bài thi", "nộp bài kiểm tra giữa khóa". */
const NOT_EXAM = /\b(?:on|on tap|chuan bi|luyen|chua|tra|xem|diem|ket qua|dap an|nop|nap|sau|truoc)\b/u;
const TEACHER = /^(?:gv|giao vien|tro giang|tg)\b|^(?:co|thay)(?:\s+(?:va\s+)?(?:co|thay))?\s+(?:cham|chua|tra|giao|thong ke|gui|kiem tra|nhan xet)\b|^(?:cham|tra|giao|chua|thong ke)\b/u;
const DUE = /\b(?:nop|nap|gui)\b/u;
const WEAK = /\b(?:hoan thanh|lam|chep|quay|ghi am|viet|luyen|on)\b/u;
const GIVEN = /\b(?:nhan|lay)\b/u;
/** Words about homework in general, and about nothing at all: nothing to hand in by themselves. */
const GENERAL = /\b(?:con thieu|btvn|bai tap ve nha|cac bai|het bai|day du|kiem tra lai|bo sung|xem lai|on (?:bai|tap|thi)|chuan bi|tu hoc|doc truoc|nghi ngoi)\b/u;

const FIX = /\b(?:(?:vo|bai)\s*(?:chep\s*)?(?:bai\s*)?(?:chua|sua)|chep\s*(?:lai\s*)?(?:bai\s*|vo\s*)?.*\b(?:chua|sua)|chep\s+lai|vo\s*chep\s+(?:bai\s*)?(?:tap\s*)?(?:viet|tom tat|writing|essay|letter|email|wb|workbook|work book)|da\s+(?:chua|sua))\b/u;
const IS_WORKBOOK = /\b(?:workbook|work book|wb)\b/u;
const IS_WRITING = /\b(?:viet|tom tat|writing|essay|letter|email|summary)\b/u;

/** The homework a clause names, by its own words. */
function objectsOf(c: string): PlanWork[] {
  if (FIX.test(c)) {
    const wb = IS_WORKBOOK.test(c);
    // "Vở chép chữa" by itself is the book a corrected piece of writing is copied into.
    const writing = IS_WRITING.test(c) || (!wb && /\bvo\s*chep\b/u.test(c));
    return [...(wb ? [{ kind: "workbook_fix" as const, title: "Vở chữa Workbook" }] : []), ...(writing ? [{ kind: "writing_fix" as const, title: "Vở chữa bài viết" }] : [])];
  }
  const out: PlanWork[] = [];
  const no = /\b(?:workbook|work book|wb)\s*(?:buoi\s*|unit\s*|so\s*)?(\d{1,2})\b(?!\s*[h/])/u.exec(c)?.[1];
  if (IS_WORKBOOK.test(c)) out.push({ kind: "workbook", title: no === undefined ? "Workbook" : `Workbook ${Number(no)}` });
  if (/(?:\b(?:tak\s*12|k\s*12)\b|tieng\s*anh\s*(?:lop\s*)?k?\s*12)/u.test(c)) out.push({ kind: "k12", title: "TAK12" });
  if (/\bshadow(?:ing)?\b/u.test(c)) out.push({ kind: "shadowing", title: "Shadowing" });
  const writing = /\b(tom tat|summary)\b|\b(essay)\b|\b(letter)\b|\b(email)\b|\b(review)\b|\b(bai viet|writing)\b/u.exec(c);
  if (writing) out.push({ kind: "summary", title: ["Bài tóm tắt", "Essay", "Letter", "Email", "Review", "Bài viết"][writing.slice(1).findIndex((x) => x !== undefined)] ?? "Bài viết" });
  // "Vở chép của buổi học tuần trước": what was copied down in the lesson. Only "chữa", or a piece of work named with it, makes it the book of corrections.
  const book = /\bvo\s*(ghi|chep)\b|\bvo\b(?=\s*(?:bai hoc)?$)/u.exec(c);
  if (book) out.push({ kind: "notebook", title: book[1] === "chep" ? "Vở chép" : "Vở ghi" });
  if (/\bbo tro\b/u.test(c)) out.push({ kind: "supplementary", title: "Bài bổ trợ" });
  return out;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** The first time of day in folded text: "20h", "20h30", "8h tối". Nobody has a lesson before 7 in the morning. */
function timeIn(c: string): string | undefined {
  const m = TIME.exec(c);
  if (!m) return undefined;
  let h = Number(m[1]);
  if (h > 23) return undefined;
  if (h < 12 && (/\b(?:toi|chieu|pm)\b/u.test(c) || h < 7)) h += 12;
  return `${pad(h)}:${m[2] ?? "00"}`;
}

/** Reads one day's cell. Only what its words say: no lesson, no hour and no homework is ever assumed. */
export function readCell(text: string): CellReading {
  const out: CellReading = { lessons: [], work: [], off: false, unread: [] };
  let studentsOff = false;
  const lesson = (n: number | undefined, start: string | undefined): void => {
    const last = out.lessons.at(-1);
    const other = last !== undefined && ((n !== undefined && last.n !== undefined && n !== last.n) || (start !== undefined && last.start !== undefined && start !== last.start));
    const at = last === undefined || other ? {} : last;
    if (at !== last) out.lessons.push(at);
    if (n !== undefined) at.n = n;
    if (start !== undefined) at.start = start;
  };
  for (const line of text.split(/[\r\n;•]+/u).map(foldVi)) {
    // One clause per piece of work: cut at punctuation, at "và", and before every "nộp / nạp / nhận".
    const clauses = line
      .split(/,|\+|&|[()]|\.(?=\s|$)|\s[-–—]\s|\bva\b|(?<=[\p{L}\d])\/(?=\p{L})|(?=\b(?:nop|nap|nhan)\b)/u)
      .map((c) => c.replace(/^[\s\-–—*:.]+|[\s:.!]+$/gu, ""))
      .filter((c) => c !== "");
    let verb: "due" | "weak" | "given" | "teacher" | "lesson" | "off" | undefined;
    for (const c of clauses) {
      const exam = EXAM.exec(c);
      if (exam && !NOT_EXAM.test(c.replace(exam[0], "")) && verb !== "due" && verb !== "given") {
        out.exam = exam[1] === "giua" || exam[2] !== undefined ? "midterm" : "final";
        lesson(undefined, timeIn(c));
        verb = "lesson";
        const n = BARE_BUOI.exec(c)?.[1];
        if (n !== undefined) lesson(Number(n), undefined);
        continue;
      }
      if (OFF.test(c) || STUDENTS_OFF.test(c)) {
        if (OFF.test(c)) out.off = true;
        else studentsOff = true;
        verb = "off";
        continue;
      }
      const said = c.replace(LEAD_HOUR, "");
      if (LESSON.test(said) || LESSON_NO.test(said)) {
        const n = BARE_BUOI.exec(c)?.[1];
        // The number is no hour: "Buổi 5: 19h30".
        const start = timeIn(c.replace(BARE_BUOI, " "));
        // "Học từ mới" names no lesson: a lesson line has a number, an hour, or nothing but the word.
        if (n !== undefined || start !== undefined || /^(?:vao\s+)?hoc(?:\s*(?:bu|tren lop|online|zoom|voi gv))?$/u.test(said)) {
          lesson(n === undefined ? undefined : Number(n), start);
          verb = "lesson";
          continue;
        }
      }
      if (verb === "lesson" && (THEN_HOUR.test(c) || NAMED_HOUR.test(c))) {
        if (out.lessons.at(-1)?.start === undefined) lesson(undefined, timeIn(c));
        continue;
      }
      if (TEACHER.test(c) && !DUE.test(c)) {
        verb = "teacher";
        continue;
      }
      const own = DUE.test(c) ? "due" : GIVEN.test(c) ? "given" : WEAK.test(c) ? "weak" : undefined;
      if (own !== undefined) verb = own;
      const named = objectsOf(c);
      const set = verb === "given" ? named.find((w) => w.kind === "workbook") : undefined;
      if (set) out.workbookSet = set.title;
      if (verb === "due" || verb === "weak") {
        for (const w of named) out.work.push(verb === "weak" ? { ...w, weak: true } : w);
        if (named.length === 0 && verb === "due" && !GENERAL.test(c) && /\p{L}{2}/u.test(c.replace(DUE, ""))) out.unread.push(c);
      } else if (verb === undefined) {
        // "Shadowing" alone in a cell: the day's work. A time alone belongs to the lesson of the line above.
        if (named.length > 0) out.work.push(...named);
        else if (/^(?:luc|tu)?\s*\d{1,2}\s*(?:h|g|:)/u.test(c) && out.lessons.length > 0 && out.lessons.at(-1)?.start === undefined) lesson(undefined, timeIn(c));
      } else if (verb === "lesson" && named.length > 0) {
        out.unread.push(c);
      }
    }
  }
  // A day off has no lesson, whatever else the cell still says about it.
  if (out.off) out.lessons = [];
  else out.off = studentsOff && out.lessons.length === 0;
  out.work = out.work.filter((w, i) => out.work.findIndex((x) => x.kind === w.kind) === i);
  return out;
}

/** So many days off in a row are a break, whatever they are called. */
const BREAK_DAYS = 3;

/**
 * The days of a week on which the class is free: a holiday, or one of several days off in a row. "Nghỉ học" on a single day only
 * calls its lesson off; the homework goes on. `days`: the whole week, in order.
 */
export function freeDays(days: readonly { date: string; text: string; off?: boolean }[]): Set<string> {
  const free = new Set<string>();
  let row: string[] = [];
  for (const d of days) {
    row = d.off === true ? [...row, d.date] : [];
    if (row.length >= BREAK_DAYS) for (const date of row) free.add(date);
    if (d.off === true && HOLIDAY.test(foldVi(d.text))) free.add(d.date);
  }
  return free;
}

/** From this hour a lesson is in the evening. */
const EVENING = "17:00";

/**
 * The work due in a week, day by day: "làm Workbook" on one day counts only while no other day says to hand the Workbook in. The
 * Workbook set in a lesson on Saturday evening is due on the Sunday after it, in the same week (BS-1 §7).
 */
export function dueWork(days: PlanDay[]): { date: string; kind: AssignmentKind; title: string }[] {
  const handedIn = new Set(days.flatMap((d) => d.work.filter((w) => w.weak !== true).map((w) => w.kind)));
  const due = days.flatMap((d) => d.work.filter((w) => w.weak !== true || !handedIn.has(w.kind)).map((w) => ({ date: d.date, kind: w.kind, title: w.title })));
  const saturday = days.find((d) => weekdayOf(d.date) === 6);
  if (saturday?.workbookSet !== undefined && saturday.lessons.some((l) => l.start === undefined || l.start >= EVENING)) {
    const sunday = addDays(saturday.date, 1);
    if (!due.some((w) => w.date === sunday && w.kind === "workbook")) due.push({ date: sunday, kind: "workbook", title: saturday.workbookSet });
  }
  return due;
}

// --- the tab --------------------------------------------------------------------------------------------------------------------

const HEADER = /\bke\s*hoach?\s*tuan\b/u;
const DAY = /^(?:thu\s*([2-7])|t([2-7])|(cn|chu\s*nhat))\b/u;
const WEEK_NO = /\btuan\s*(?:so\s*|thu\s*)?(\d{1,2})\b(?!\s*\/)/u;
const DATE = /(?<![\d/.])(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{4}|\d{2}))?(?![\d/])/gu;
/** The stage a header may begin with: "ĐỢT 2: KẾ HOẠCH TUẦN 1 …". */
const STAGE = /^\s*((?:đợt|giai\s*đoạn)\s*(?:học\s*)?(?:thứ\s*|số\s*)?\d{1,2})(?!\d)[\s:.,–—-]*/iu;
/** The stage a week's header begins with, as it is written there. */
export const stageIn = (header: string): string | undefined => STAGE.exec(nfc(header))?.[1];

const dayOf = (cell: string): number | undefined => {
  const m = DAY.exec(foldVi(cell).trim());
  return m ? (m[3] !== undefined ? 7 : Number(m[1] ?? m[2]) - 1) : undefined;
};

/**
 * The rows of a week's plan as somebody copied them from a picture, each with its date in the week of `monday`: a Sunday that stands
 * before the other days is the one before that Monday. A row without the name of a day is left out.
 */
export function datedRows<T extends { day: string }>(rows: readonly T[], monday: string): (T & { date: string })[] {
  return rows.flatMap((r, i) => {
    const weekday = dayOf(r.day);
    if (weekday === undefined) return [];
    const before = weekday === 7 && rows.slice(i + 1).some((x) => (dayOf(x.day) ?? 7) < 7);
    return [{ ...r, date: addDays(monday, before ? -1 : weekday - 1) }];
  });
}

type Written = { text: string; dates: string[][] };

/** "14/12" of a file read on `today`: the year written, else the latest year that is not far ahead (a plan is never written months ahead). */
function resolve(d: string[], today: string, withYear: boolean): string | undefined {
  const limit = addDays(today, MAX_AHEAD_DAYS);
  const of = (y: number): string | undefined => {
    const date = `${y}-${pad(Number(d[1]))}-${pad(Number(d[0]))}`;
    return Number.isNaN(Date.parse(date)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date ? undefined : date;
  };
  if (withYear && d[2] !== undefined) return of(d[2].length === 2 ? 2000 + Number(d[2]) : Number(d[2]));
  for (let y = Number(today.slice(0, 4)) + 1; ; y--) {
    const date = of(y);
    if (date === undefined || date <= limit) return date;
  }
}

const mondayOf = (date: string): string => addDays(date, 1 - weekdayOf(date));

/**
 * The Monday a header means. The two ends agree: that week. Only one end is right (a Monday first, or a Sunday last): the week
 * of that end. Otherwise the week after the block above, else the week the first date falls in.
 */
function weekOf(w: Written, today: string, expected: string | undefined): { monday: string; ok: boolean } | undefined {
  let best: { monday: string; ok: boolean } | undefined;
  for (const withYear of [true, false]) {
    const [from, to] = [w.dates[0], w.dates[1]].map((d) => (d === undefined ? undefined : resolve(d, today, withYear)));
    if (from === undefined && to === undefined) continue;
    const a = from !== undefined && weekdayOf(from) === 1 ? from : undefined;
    const b = to !== undefined && weekdayOf(to) === 7 ? addDays(to, -6) : undefined;
    if (a !== undefined && a === b) return { monday: a, ok: true };
    const monday = a !== undefined && b !== undefined ? (expected === a || expected === b ? expected : a) : (a ?? b ?? expected ?? mondayOf((from ?? to) as string));
    // One date only, and it is the Monday: nothing is wrong.
    best ??= { monday, ok: a !== undefined && w.dates.length === 1 };
  }
  return best;
}

const written = (cell: string): Written => ({ text: nfc(cell).trim(), dates: [...foldVi(cell).matchAll(DATE)].map((m) => [m[1] as string, m[2] as string, ...(m[3] === undefined ? [] : [m[3]])]) });
const rangeText = (w: Written): string => w.dates.slice(0, 2).map((d) => d.join("/")).join(" - ");

/** The week a statistics header names ("Tuần 24 (14/12 - 20/12)", "ĐỢT 2: TUẦN 1 (21/12 - 27/12)"), by its dates; `expected`: the week the order of the tab suggests. */
export function weekInHeader(cell: string, today: string, expected?: string): { monday: string; number?: number; stage?: string } | undefined {
  const f = foldVi(nfc(cell).replace(STAGE, "")).trim();
  if (!/^tuan\b/u.test(f)) return undefined;
  const w = written(cell);
  const when = w.dates.length === 0 ? undefined : weekOf(w, today, expected);
  const no = WEEK_NO.exec(f.replace(DATE, " "))?.[1];
  const stage = stageIn(cell);
  return when && { monday: when.monday, ...(no === undefined ? {} : { number: Number(no) }), ...(stage === undefined ? {} : { stage }) };
}

type Block = { col: number; header: string; intro: string[][]; days: { row: number; weekday: number; label: string; lines: string[]; at?: { row: number; col: number } | undefined; under?: true | undefined }[] };

function blocksOf(rows: string[][], joined: readonly JoinedCells[]): Block[] {
  const out: Block[] = [];
  let at: Block | undefined;
  let gap = false;
  for (const [r, row] of rows.entries()) {
    const h = row.findIndex((c) => HEADER.test(foldVi(c)));
    if (h >= 0) {
      at = { col: h, header: nfc(row[h] as string).trim(), intro: [], days: [] };
      out.push(at);
      gap = false;
      continue;
    }
    if (!at) continue;
    if (!row.some((c) => c.trim() !== "")) {
      gap = true;
      continue;
    }
    const d = row.findIndex((c) => dayOf(c) !== undefined);
    const last = at.days.at(-1);
    if (d >= 0 && (last === undefined || (dayOf(row[d] as string) as number) > last.weekday)) {
      const cells = row.flatMap((c, col) => (col > d && c.trim() !== "" ? [{ col, text: nfc(c).trim() }] : []));
      const col = cells.length === 0 ? d + 1 : cells.length === 1 ? cells[0]?.col : undefined;
      const day = { row: r, weekday: dayOf(row[d] as string) as number, label: nfc(row[d] as string).trim() };
      // "Nghỉ Tết" in one cell from Thursday to Sunday: it stands in Thursday's row, and is Friday's, Saturday's and Sunday's too.
      const { days } = at;
      const over = cells.length > 0 ? [] : joined.filter((j) => j.col > d && r < j.row + j.rows && days.some((x) => x.row === j.row) && (rows[j.row]?.[j.col] ?? "").trim() !== "");
      if (over.length > 0) {
        for (const x of days) if (over.some((j) => j.row === x.row)) x.at = undefined;
        days.push({ ...day, lines: over.map((j) => nfc(rows[j.row]?.[j.col] ?? "").trim()), under: true });
      } else days.push({ ...day, lines: cells.map((c) => c.text), ...(col === undefined ? {} : { at: { row: r, col } }) });
      gap = false;
    } else if (d < 0 && !gap && last !== undefined) {
      // A day written over two rows: the second has no day name.
      last.lines.push(...row.map((c) => nfc(c).trim()).filter((c) => c !== ""));
      last.at = undefined;
    } else if (d < 0 && !gap && last === undefined) {
      at.intro.push(row.slice(at.col).map((c) => nfc(c)));
    }
  }
  return out.filter((b) => b.days.length > 0);
}

type ParseOptions = {
  /** The lesson of that day was called off: its number is used again for the next one. */
  cancelled?: (date: string) => boolean;
  /** The tab's cells joined over several rows (`ClassSheets.readTabs`). */
  joined?: readonly JoinedCells[];
};

/** A plan typed in a chat as rows of a tab: "Thứ 2: Nộp Shadowing" becomes a day and its work. */
export const typedRows = (text: string): string[][] =>
  text.split("\n").map((line) => {
    const day = /^\s*(thứ\s*[2-7]|t[2-7]|cn|chủ\s*nhật)\s*[:|.-]\s*(.*)$/iu.exec(line);
    return day ? [day[1] as string, day[2] as string] : [line];
  });

/**
 * The weeks of a KẾ HOẠCH tab in the order of their dates, and what looks wrong in it. Of two blocks for one week the lower one
 * counts. A number that breaks the count is reported once and replaced by the expected one; the numbers after it are then
 * followed as the teacher writes them.
 */
export function parsePlanTab(rows: string[][], today: string, o: ParseOptions = {}): { weeks: PlanWeek[]; problems: PlanProblem[] } {
  const problems: PlanProblem[] = [];
  const byMonday = new Map<string, PlanWeek>();
  let expected: string | undefined;
  for (const b of blocksOf(rows, o.joined ?? [])) {
    const w = written(b.header);
    const when = w.dates.length === 0 ? (expected === undefined ? undefined : { monday: expected, ok: true }) : weekOf(w, today, expected);
    if (!when) continue;
    const { monday } = when;
    expected = addDays(monday, 7);
    const no = WEEK_NO.exec(foldVi(b.header).replace(DATE, " "))?.[1];
    const name = no === undefined ? "tuần" : `tuần ${Number(no)}`;
    if (!when.ok) {
      problems.push({
        key: `plan-dates:${monday}:${rangeText(w)}`, monday,
        text: { vi: `${name} ghi “${rangeText(w)}”, chắc là ${weekSpan(monday)} phải không ạ?`, en: `the header of week ${no ?? ""} says “${rangeText(w)}”; is it ${weekSpan(monday)}?` },
      });
    }
    if (byMonday.has(monday)) {
      problems.push({ key: `plan-twice:${monday}`, monday, text: { vi: `tuần ${weekSpan(monday)} có hai bảng kế hoạch, em theo bảng phía dưới được không ạ?`, en: `the week ${weekSpan(monday)} has two plans; shall I follow the lower one?` } });
    }
    byMonday.set(monday, {
      monday, header: b.header, intro: b.intro, col: b.col,
      ...(no === undefined ? {} : { number: Number(no) }),
      days: b.days.map((d) => {
        const text = d.lines.join("\n");
        // Of a cell over several days only the day off is each day's: its lesson and its work are given once, on the first.
        const reading = d.under ? { ...readCell(""), off: readCell(text).off } : readCell(text);
        return { date: addDays(monday, d.weekday - 1), label: d.label, text, ...reading, ...(d.at ? { at: d.at } : {}), ...(d.under ? { under: d.under } : {}) };
      }),
    });
  }
  const weeks = [...byMonday.values()].sort((a, b) => a.monday.localeCompare(b.monday));

  let prev: { monday: string; written: number; number: number; stage: string } | undefined;
  let last: { date: string; written: number; n: number } | undefined;
  for (const w of weeks) {
    const firstLesson = w.days.flatMap((d) => d.lessons).find((l) => l.n !== undefined);
    if (w.number !== undefined) {
      const stage = foldVi(stageIn(w.header) ?? "");
      const wrote = w.number;
      let number = wrote;
      if (prev) {
        const gap = Math.round((Date.parse(w.monday) - Date.parse(prev.monday)) / (7 * 86_400_000));
        const follows = [prev.written + 1, prev.written + gap, prev.number + 1, prev.number + gap].includes(number);
        const newStage = (stage !== "" && stage !== prev.stage) || (number === 1 && prev.written !== 1 && (firstLesson?.n === 1 || prev.written >= 12));
        if (!follows && !newStage) {
          number = prev.number + gap;
          problems.push({
            key: `plan-week:${w.monday}:${wrote}`, monday: w.monday,
            text: { vi: `bảng ${weekSpan(w.monday)} ghi tuần ${wrote}, em đếm thì là tuần ${number} phải không ạ?`, en: `the plan of ${weekSpan(w.monday)} says week ${wrote}; I count week ${number}, is that right?` },
          });
        }
      }
      w.number = number;
      prev = { monday: w.monday, written: wrote, number, stage };
    }
    for (const d of w.days) {
      for (const l of d.lessons) {
        if (l.n === undefined) {
          // A lesson without a number still counts.
          if (last && o.cancelled?.(d.date) !== true) last = { date: d.date, written: last.written + 1, n: last.n + 1 };
          continue;
        }
        const wrote = l.n;
        if (last && wrote !== last.n + 1 && wrote !== last.written + 1 && !(wrote === 1 && (last.written >= 12 || w.number === 1) && last.written !== 1)) {
          l.n = last.n + 1;
          const day = dayName(d.date);
          problems.push({
            key: `plan-lesson:${d.date}:${wrote}`, monday: w.monday,
            text: { vi: `${day.vi} ghi buổi ${wrote}, em đếm thì là buổi ${l.n} phải không ạ?`, en: `${day.en} says lesson ${wrote}; I count lesson ${l.n}, is that right?` },
          });
        }
        if (o.cancelled?.(d.date) === true) last = { date: d.date, written: wrote - 1, n: l.n - 1 };
        else last = { date: d.date, written: wrote, n: l.n };
      }
    }
  }
  return { weeks, problems };
}

// --- the statistics tab's week numbers ----------------------------------------------------------------------------------------------

/**
 * Week headers of a statistics tab that look wrong: a date range that is no week, and a number that does not move with the
 * plan's. The tab may keep counting weeks over the stages, so only the step from one week to the next is compared, inside one stage.
 */
export function statsHeaderProblems(rows: string[][], plan: PlanWeek[], today: string): PlanProblem[] {
  const heads = new Map<string, { no: number; text: string }>();
  const problems: PlanProblem[] = [];
  let expected: string | undefined;
  const cells = rows.flatMap((r) => r.filter((c) => written(c).dates.length >= 2 && weekInHeader(c, today) !== undefined));
  // Stacked weeks may run downwards either way: without an order the neighbour says nothing.
  for (const c of cells) {
    const w = written(c);
    const when = weekOf(w, today, expected);
    if (!when) continue;
    expected = addDays(when.monday, 7);
    const no = WEEK_NO.exec(foldVi(c).replace(DATE, " "))?.[1];
    if (!when.ok) {
      const name = no === undefined ? "một tuần" : `tuần ${Number(no)}`;
      problems.push({
        key: `stats-dates:${when.monday}:${rangeText(w)}`, monday: when.monday,
        text: { vi: `bên bảng thống kê, ${name} ghi “${rangeText(w)}”, chắc là ${weekSpan(when.monday)} phải không ạ?`, en: `in the statistics tab, week ${no ?? ""} says “${rangeText(w)}”; is it ${weekSpan(when.monday)}?` },
      });
    }
    if (no !== undefined && !heads.has(when.monday)) heads.set(when.monday, { no: Number(no), text: w.text });
  }
  for (const p of plan) {
    const before = plan.find((x) => x.monday === addDays(p.monday, -7));
    const now = heads.get(p.monday);
    const was = heads.get(addDays(p.monday, -7));
    if (!before || !now || !was || p.number === undefined || before.number === undefined || p.number !== before.number + 1 || now.no === was.no + 1) continue;
    problems.push({
      key: `stats-week:${p.monday}:${now.no}`, monday: p.monday,
      text: {
        vi: `bảng thống kê ghi tuần ${now.no} cho ${weekSpan(p.monday)}, tuần trước đó là tuần ${was.no}, chắc là tuần ${was.no + 1} phải không ạ?`,
        en: `the statistics tab says week ${now.no} for ${weekSpan(p.monday)} and week ${was.no} before it; is it week ${was.no + 1}?`,
      },
    });
  }
  return problems;
}

/**
 * The words for these, a line each. The dates of several weeks written wrong are one line, and no question: it is somebody's
 * way of writing them, and the real days count anyway.
 */
export function inFewLines(problems: readonly { key: string; text: Bi }[]): Bi[] {
  const dates = problems.filter((p) => /^(?:plan|stats)-dates:/u.test(p.key));
  if (new Set(dates.map((p) => p.key.split(":")[1])).size < 2) return problems.map((p) => p.text);
  const of = (tab: string): string => dates.filter((p) => p.key.startsWith(tab)).map((p) => `“${p.key.split(":").slice(2).join(":")}”`).join(", ");
  const [plan, stats] = [of("plan-"), of("stats-")];
  const all = (inStats: string): string => [plan, stats === "" ? "" : `${inStats} ${stats}`].filter((x) => x !== "").join("; ");
  return [
    {
      vi: `ngày ghi ở mấy tuần bị lệch (${all("bên bảng thống kê")}). Em vẫn tính mỗi tuần từ Thứ 2 đến Chủ nhật ạ.`,
      en: `the dates of several weeks are off (${all("in the statistics tab")}). I still count each week from Monday to Sunday.`,
    },
    ...problems.filter((p) => !dates.includes(p)).map((p) => p.text),
  ];
}

// --- next week's block --------------------------------------------------------------------------------------------------------------

export type NextWeekOptions = {
  cycleLength: number;
  cancelled: (date: string) => boolean;
  /** The class is off that day (a break the centre entered): the reason, or "". */
  off: (date: string) => string | undefined;
};
export type NextWeek = { header: string; /** Two columns: the day and its work, after the lines under the header. */ rows: string[][]; /** The date of each row that is a day. */ dates: (string | undefined)[]; newStage: boolean; from: PlanWeek };

/** A week to copy: lessons as usual, no exam, no day off, none called off. */
const isNormal = (w: PlanWeek, o: NextWeekOptions): boolean => w.days.some((d) => d.lessons.length > 0) && w.days.every((d) => d.exam === undefined && !d.off && (d.lessons.length === 0 || !o.cancelled(d.date)));

const BUOI = /(bu[ổoô]i\s*(?:h[ọo]c\s*)?(?:s[ốo]\s*|th[ứu]\s*)?)(\d{1,2})(?![\d/h])/giu;
const WB = /((?:workbook|work book|wb)\s*(?:bu[ổo]i\s*)?)(\d{1,2})(?![\d/h])/giu;
const CELL_DATE = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/gu;

/**
 * The block of the week that starts on `monday`, copied from the last normal week before it: the week number and the session
 * numbers go on, the dates are the real ones. A lesson called off, before or in the new week, does not use its number; past the
 * last session of the course a new stage starts at week 1, session 1. Undefined when no earlier week can be copied.
 */
export function nextWeekOf(weeks: PlanWeek[], monday: string, o: NextWeekOptions): NextWeek | undefined {
  const before = weeks.filter((w) => w.monday < monday).sort((a, b) => b.monday.localeCompare(a.monday));
  const from = before.find((w) => isNormal(w, o));
  if (!from) return undefined;
  let lastN: number | undefined;
  for (const w of before) {
    const n = [...w.days].reverse().filter((d) => !o.cancelled(d.date)).flatMap((d) => [...d.lessons].reverse()).find((l) => l.n !== undefined)?.n;
    if (n !== undefined) {
      lastN = n;
      break;
    }
  }
  const newStage = lastN !== undefined && lastN >= o.cycleLength;
  const numbers = new Map<number, number>();
  let n = newStage ? 0 : lastN;
  const shift = Math.round((Date.parse(monday) - Date.parse(from.monday)) / 86_400_000);
  for (const d of from.days) {
    if (o.off(addDays(d.date, shift)) !== undefined || o.cancelled(addDays(d.date, shift))) continue;
    for (const l of d.lessons) if (l.n !== undefined && n !== undefined) numbers.set(l.n, ++n);
  }
  const first = [...numbers.entries()][0];
  const delta = first === undefined ? undefined : first[1] - first[0];
  const renumber = (_: string, head: string, no: string): string => {
    const was = Number(no);
    const now = numbers.get(was) ?? (delta === undefined ? was : was + delta);
    return `${head}${now >= 1 ? now : was}`;
  };
  const cell = (d: PlanDay): string => {
    const off = o.off(addDays(d.date, shift));
    if (off !== undefined) return off === "" ? "Nghỉ học" : `Nghỉ học (${off})`;
    if (d.under) return "";
    return d.text
      .replace(BUOI, renumber)
      .replace(WB, (all: string, head: string, no: string) => (numbers.has(Number(no)) ? renumber(all, head, no) : all))
      .replace(CELL_DATE, (all: string, a: string, b: string) => {
        const date = `${from.monday.slice(0, 4)}-${pad(Number(b))}-${pad(Number(a))}`;
        return date >= from.monday && date <= addDays(from.monday, 6) ? ddmm(addDays(date, shift)) : all;
      });
  };

  const latest = before.find((w) => w.number !== undefined);
  const weekNo = newStage ? 1 : latest?.number === undefined ? undefined : latest.number + Math.round((Date.parse(monday) - Date.parse(latest.monday)) / (7 * 86_400_000));
  return { header: headerFor(newStage ? nextStage(from.header) : from.header, monday, weekNo), rows: [...from.intro.map((r) => (newStage ? r.map(nextStage) : r)), ...from.days.map((d) => [d.label, cell(d)])], dates: [...from.intro.map(() => undefined), ...from.days.map((d) => addDays(d.date, shift))], newStage, from };
}

/** "Đợt học thứ 2" becomes "Đợt học thứ 3" when a new stage starts. */
const nextStage = (s: string): string => s.replace(/((?:đợt|giai đoạn)\s*(?:học\s*)?(?:thứ\s*)?)(\d{1,2})/iu, (_, head: string, no: string) => `${head}${Number(no) + 1}`);

/** The header written as the class writes it, with the new number and dates. */
function headerFor(header: string, monday: string, weekNo: number | undefined): string {
  const days = [monday, addDays(monday, 6)];
  const found = [...header.matchAll(/(?<![\d/.])(\d{1,2})\s*\/\s*(\d{1,2})(\s*\/\s*(?:\d{4}|\d{2}))?(?![\d/])/gu)];
  const short = found.some((m) => /^[1-9]$/u.test(m[1] as string) || /^[1-9]$/u.test(m[2] as string));
  let i = 0;
  const out = header.replace(/(?<![\d/.])(\d{1,2})\s*\/\s*(\d{1,2})(\s*\/\s*(?:\d{4}|\d{2}))?(?![\d/])/gu, (all: string, _d: string, _m: string, y?: string) => {
    const date = days[i++];
    if (date === undefined) return all;
    const [yy, mm, dd] = date.split("-") as [string, string, string];
    return `${short ? `${Number(dd)}/${Number(mm)}` : `${dd}/${mm}`}${y === undefined ? "" : `/${yy}`}`;
  });
  const dated = found.length >= 2 ? out : `KẾ HOẠCH TUẦN ${weekNo ?? ""} (${weekSpan(monday)})`.replace("  ", " ");
  return weekNo === undefined ? dated : dated.replace(/(tu[ầâa]n\s*(?:số\s*|thứ\s*)?)(\d{1,2})(?![\d/]|\s*\/)/iu, (_, head: string) => `${head}${weekNo}`);
}

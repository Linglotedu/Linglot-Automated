import { biMessage, biText, foldVi, leadingName, normalizeVi, vnDate, type ActionCtx, type ActionResult, type Bi, type FeatureCtx, type Mode, type PipelineSettings, type Requester, type VnWeekday } from "@linglot/core";
import { z } from "zod";
import { addDays, assertDate, vnDay, weekdayOf } from "../../src/domain/calendar.js";
import { decides, notDone, saidBy, unknownClass } from "../../src/coping.js";
import { isPossibleClass, levelOf, type Slot } from "../../src/domain/classes.js";
import { zoomUrlIn } from "../../src/domain/text.js";
import { plainTimes, readClock, readDate, TOMORROW } from "../../src/domain/when.js";
import { correctPlan, planTexts } from "../../src/plan-file.js";
import { tellTeachers } from "../../src/teachers.js";
import { pickStaff, staffCandidates, type StaffFound } from "../../src/staff-person.js";
import type { LinglotServices } from "../../src/services.js";
import type { TimetableSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "classes-timetable";
export const PROMPT_ID = "timetable-parse";
const SHEETS_COPIED_KEY = "registry_sheets_copied";

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
export const settingsOf = (ctx: Ctx): TimetableSettings => ctx.settings.get<TimetableSettings>();
export const todayOf = (ctx: Ctx): string => vnDay(ctx.clock.now());

export const needCtx = (c: { feature?: unknown }): Ctx => {
  if (!c.feature) throw new Error("The action ran without its feature context");
  return c.feature as Ctx;
};

// --- argument schemas shared by the actions and the AI ------------------------------------------------------------------

export const zHm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "HH:mm");
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "yyyy-mm-dd").refine((d) => {
  try {
    assertDate(d);
    return true;
  } catch {
    return false;
  }
}, "not a calendar day");
export const zSlot = z.object({ weekday: z.number().int().min(1).max(7), start: zHm, durationMin: z.number().int().min(15).max(300) });

// --- words in both languages -----------------------------------------------------------------------------------------

const VI_DAYS = ["", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật"];
const EN_DAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function slotText(s: Slot): Bi {
  return { vi: `${VI_DAYS[s.weekday]} ${s.start} (${s.durationMin} phút)`, en: `${EN_DAYS[s.weekday]} ${s.start} (${s.durationMin} min)` };
}

export function slotsText(slots: Slot[]): Bi {
  if (slots.length === 0) return { vi: "chưa có", en: "none" };
  const sorted = [...slots].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
  return { vi: sorted.map((s) => slotText(s).vi).join(", "), en: sorted.map((s) => slotText(s).en).join(", ") };
}

/** "Thứ 5 24/12/2026" / "Thu 24/12/2026". */
export function dateText(date: string): Bi {
  const [y, m, d] = date.split("-");
  const w = weekdayOf(date);
  return { vi: `${VI_DAYS[w]} ${d}/${m}/${y}`, en: `${EN_DAYS[w]} ${d}/${m}/${y}` };
}

/** How people say each kind of change, in both languages: for the guide and the commands' own patterns. */
export const EXAMPLES = {
  slots: { vi: "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau", en: "B1.7 moves to Tue, Thu at 19:30 from next week" },
  cancel: { vi: "B1.7 nghỉ thứ 5 tuần này", en: "B1.7 no class this Thursday" },
  move: { vi: "B1.7 buổi thứ 3 tuần này chuyển sang thứ 4 lúc 19h30", en: "B1.7 the Tuesday lesson moves to Wednesday at 19:30" },
  break: { vi: "lớp B2.2 nghỉ từ 24/12 đến 31/12", en: "B2.2 break from 24/12 to 31/12" },
  start: { vi: "lớp B2.2 bắt đầu từ 4/1, khóa 20 buổi", en: "B2.2 starts on 4/1, 20-session course" },
  length: { vi: "lớp IE8 mỗi khóa 28 buổi", en: "IE8 has 28 sessions per course" },
  gv: { vi: "Lớp B1.7: GV chính cô Lan, trợ giảng cô Mai", en: "B1.7 teacher is Ms Lan, assistant is Ms Mai" },
  ta: { vi: "lớp B2.2 trợ giảng là Vinh", en: "B2.2 assistant is Vinh" },
  zoom: { vi: "lớp B2.2 link phòng học https://zoom.us/j/…", en: "B2.2 lesson link https://zoom.us/j/…" },
  sheet: { vi: "lớp B2.2 bảng tính <link bảng tính>", en: "B2.2 sheet <spreadsheet link>" },
  show: { vi: "lịch lớp B2.2", en: "timetable B2.2" },
} as const satisfies Record<string, Bi>;

export type Op = "slots" | "cancel" | "move" | "break" | "start" | "length" | "gv" | "ta" | "zoom" | "sheet";
export const OPS: readonly Op[] = ["slots", "cancel", "move", "break", "start", "length", "gv", "ta", "zoom", "sheet"];

/** What he still has to know for each kind of change, asked as a person would. */
const ASK: Record<Op, { reply: Bi; need: string }> = {
  slots: { reply: { vi: "Lớp học những thứ nào, mấy giờ ạ?", en: "Which days and what time does the class meet?" }, need: "thứ và giờ học" },
  cancel: { reply: { vi: "Lớp nghỉ hôm nào ạ?", en: "Which day is the class off?" }, need: "ngày nghỉ" },
  move: { reply: { vi: "Buổi nào chuyển, sang hôm nào, mấy giờ ạ?", en: "Which lesson moves, to which day and what time?" }, need: "buổi được chuyển, ngày và giờ mới" },
  break: { reply: { vi: "Lớp nghỉ từ hôm nào đến hôm nào ạ?", en: "From which day to which day is the class off?" }, need: "ngày đầu và ngày cuối của đợt nghỉ" },
  start: { reply: { vi: "Lớp bắt đầu hôm nào ạ?", en: "Which day does the class start?" }, need: "ngày bắt đầu" },
  length: { reply: { vi: "Mỗi khóa của lớp có bao nhiêu buổi ạ?", en: "How many sessions does a course of this class have?" }, need: "số buổi của một khóa" },
  gv: { reply: { vi: "Lớp này ai dạy ạ?", en: "Who teaches this class?" }, need: "tên giáo viên" },
  ta: { reply: { vi: "Lớp này ai trợ giảng ạ?", en: "Who is the assistant of this class?" }, need: "tên trợ giảng" },
  zoom: { reply: { vi: "{{You}} gửi {{me}} link phòng học của lớp nhé.", en: "Please send me the class's lesson link." }, need: "link Zoom hoặc Google Meet" },
  sheet: { reply: { vi: "{{You}} gửi {{me}} link bảng tính của lớp nhé.", en: "Please send me the link of the class's spreadsheet." }, need: "link bảng tính" },
};

/** Asks for the one thing a change still lacks. */
export const askFor = (op: Op): ActionResult => notDone(ASK[op].reply, { why: "chưa đủ thông tin", need: ASK[op].need });

/** He could not tell what is to change at all. */
const askWhat = (why: string): ActionResult =>
  notDone({ vi: "{{Me}} chưa rõ {{you}} muốn đổi gì của lớp ạ: lịch học, buổi nghỉ, giáo viên hay link phòng học?", en: "I am not sure what to change for the class: its timetable, a day off, the teacher or the lesson link?" }, { why, need: "thay đổi gì của lớp" });

export const REFUSAL: Bi = {
  vi: "Việc đổi lịch học, GV hay TA của lớp chỉ ban quản lý làm được. Bạn nhờ một anh chị trong ban quản lý giúp nhé.",
  en: "Only the management can change a class's timetable, teacher or TA. Please ask someone in the management team.",
};

export const zoomRefusal = (classId: string): Bi => ({
  vi: `Bạn chỉ đổi được link phòng học của lớp mình dạy. Link của lớp ${classId} do GV lớp đó hoặc ban quản lý đổi; bạn nhờ ban quản lý giúp nhé.`,
  en: `You can only change the lesson link of a class you teach. The link of class ${classId} is changed by its GV or the management; please ask the management.`,
});

// --- reading a request -------------------------------------------------------------------------------------------------

/** A change a person asked for, before it is checked against the data. */
export type Request =
  | { op: "slots"; classId: string; slots: Slot[]; fromDate: string }
  | { op: "cancel"; classId: string; date: string; reason: string }
  /** One lesson on another day or at another hour (`start` absent: the hour it has). */
  | { op: "move"; classId: string; date: string; to: string; start?: string }
  | { op: "break"; classId: string; from: string; to: string; reason: string }
  | { op: "start"; classId: string; startDate: string; cycleOffset?: number; cycleLength?: number }
  /** How many sessions a course has ("IE8 có 28 buổi"). */
  | { op: "length"; classId: string; cycleLength: number }
  /** Who teaches the class: the main teacher, the assistant, or both in one sentence. */
  | { op: "gv" | "ta"; classId: string; gv?: string; ta?: string }
  | { op: "zoom"; classId: string; url: string }
  | { op: "sheet"; classId: string; sheetId: string };

const VI_DAY_WORDS: Record<string, VnWeekday> = { hai: 1, ba: 2, tu: 3, nam: 4, sau: 5, bay: 6 };
/**
 * After a digit: not the start of a time ("20:00", "7pm", "7 pm", "7h30", "7g"), so the English "Thu 20:00" is not read as
 * "thứ 2" followed by "0:00".
 */
const NOT_TIME = String.raw`(?!\d|\s*(?::|(?:h|g|gio|am|pm)(?![a-z])))`;
const EN_DAY = new RegExp(
  String.raw`\b(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b(?!\s*[2-7]\b${NOT_TIME})`,
  "g",
);
const EN_INDEX: Record<string, VnWeekday> = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };
/** "thứ 3, 5", "thứ 3 và thứ 5", "t3/t5", "thứ năm". */
const VI_DAY = new RegExp(
  String.raw`\b(?:thu\s*([2-7])${NOT_TIME}((?:\s*(?:,|va|and|&|\/|-)\s*(?:thu\s*|t)?[2-7]\b${NOT_TIME})*)|t([2-7])\b|thu (hai|ba|tu|nam|sau|bay)\b|chu nhat\b|cn\b)`,
  "g",
);

/** The weekdays a text names, and the text with them blanked out (so "thứ tư" is not read as "từ"). */
export function readWeekdays(folded: string): { days: VnWeekday[]; rest: string } {
  const days = new Set<VnWeekday>();
  const rest = folded.replace(VI_DAY, (whole: string, n?: string, more?: string, t?: string, word?: string) => {
    if (n !== undefined) {
      days.add((Number(n) - 1) as VnWeekday);
      for (const d of (more ?? "").match(/[2-7]/g) ?? []) days.add((Number(d) - 1) as VnWeekday);
    } else if (t !== undefined) days.add((Number(t) - 1) as VnWeekday);
    else if (word !== undefined) days.add(VI_DAY_WORDS[word] as VnWeekday);
    else days.add(7);
    return " ".repeat(whole.length);
  });
  const rest2 = rest.replace(EN_DAY, (whole: string, w: string) => {
    days.add(EN_INDEX[w.slice(0, 3)] as VnWeekday);
    return " ".repeat(whole.length);
  });
  return { days: [...days].sort((a, b) => a - b), rest: rest2 };
}

/** The lesson times a text names ("19h30", "19:30", "7h30 tối", "lúc 8h tối", "8pm"), each once, in the order written. */
export function readTimes(folded: string): string[] {
  const found = new Set<string>();
  const spoken = plainTimes(folded);
  for (const m of spoken.matchAll(/\b(\d{1,2})\s*(?:(?:h|g|gio)(?![a-z])|:)\s*(\d{2})?(?!\d)|\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/g)) {
    let h = Number(m[1] ?? m[3]);
    const min = Number(m[2] ?? m[4] ?? "0");
    if (h > 23 || min > 59) continue;
    // "tối" / "chiều" right next to the time ("7h30 tối", "tối 7h30"); "tới" in "tuần tới" folds the same, so only a
    // neighbouring word counts.
    const next = spoken.slice((m.index ?? 0) + m[0].length).trimStart().split(/[^a-z]+/)[0] ?? "";
    const prev = spoken.slice(0, m.index).trimEnd().split(/\s+/).pop() ?? "";
    const evening = m[5] === "pm" || ["toi", "chieu"].includes(next) || ["toi", "chieu"].includes(prev);
    if (evening && h < 12) h += 12;
    if (m[5] === "am" && h === 12) h = 0;
    found.add(`${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`);
  }
  return [...found];
}

export function readDuration(folded: string): number | undefined {
  const m = /\b(\d{2,3})\s*(?:phut|p|min|mins|minute|minutes)\b/.exec(folded);
  return m ? Number(m[1]) : undefined;
}

/** dd/mm or dd/mm/yyyy. Without a year: this year, or next year when the day is more than 60 days past. */
export function dayOf(d: number, m: number, y: number | undefined, today: string): string | undefined {
  const year = y === undefined ? Number(today.slice(0, 4)) : y < 100 ? 2000 + y : y;
  const date = `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  try {
    assertDate(date);
  } catch {
    return undefined;
  }
  if (y === undefined && date < addDays(today, -60)) return dayOf(d, m, year + 1, today);
  return date;
}

const DM = String.raw`(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?`;
const mondayOf = (date: string): string => addDays(date, 1 - weekdayOf(date));

/** "từ tuần sau", "from 4/1", "từ hôm nay"… The day a change starts (`date` absent when none is named); `bad` when unreadable. */
export function readFrom(folded: string, today: string): { date?: string; bad: boolean } {
  const m = new RegExp(String.raw`\b(?:tu|from|starting|ap dung tu)\s+(?:ngay\s+)?(?:(tuan sau|tuan toi|next week)|(hom nay|today)|(mai|tomorrow)|${DM})`).exec(folded);
  if (m) {
    if (m[1]) return { date: addDays(mondayOf(today), 7), bad: false };
    if (m[2]) return { date: today, bad: false };
    if (m[3]) return { date: addDays(today, 1), bad: false };
    const date = dayOf(Number(m[4]), Number(m[5]), m[6] === undefined ? undefined : Number(m[6]), today);
    return date === undefined ? { bad: true } : { date, bad: false };
  }
  return { bad: /\b(?:tu|from)\b/.test(folded) };
}

/** One day: "thứ 5 tuần này", "this Thursday", "hôm nay", "mai", "24/12". */
export function readDay(folded: string, today: string): string | undefined {
  const dm = new RegExp(`\\b${DM}`).exec(folded);
  if (dm) return dayOf(Number(dm[1]), Number(dm[2]), dm[3] === undefined ? undefined : Number(dm[3]), today);
  const { days } = readWeekdays(folded);
  if (days.length === 1) {
    const wd = days[0] as VnWeekday;
    if (/\b(?:tuan sau|tuan toi|next week|next)\b/.test(folded)) return addDays(mondayOf(today), 7 + wd - 1);
    if (/\b(?:tuan nay|this week|this)\b/.test(folded)) return addDays(mondayOf(today), wd - 1);
    // No week named: the next such day, today included.
    return addDays(today, (wd - weekdayOf(today) + 7) % 7);
  }
  if (days.length > 1) return undefined;
  if (/\b(?:hom nay|today)\b/.test(folded)) return today;
  if (TOMORROW.test(folded)) return addDays(today, 1);
  return undefined;
}

/** "tuần sau", "tuần này" with no day named: the whole week. */
const WHOLE_WEEK = /\b(?:tuan (?:sau|toi|nay)|next week|this week)\b/u;

/** From one day to another, as people say it ("từ mai đến chủ nhật"), or a whole week ("tuần sau"). */
function readSpan(folded: string, today: string): { from: string; to: string } | undefined {
  const m = /\b(?:tu|from)\s+(.+?)\s+(?:den|(?<!tuan )toi|to|until)\s+(.+)$/u.exec(folded);
  const first = readDate(m?.[1] ?? "", today);
  const last = first === undefined ? undefined : readDate(m?.[2] ?? "", first > today ? first : today, { end: true });
  if (first !== undefined && last !== undefined) return { from: first, to: last };
  if (m !== null || !WHOLE_WEEK.test(folded) || readWeekdays(folded).days.length > 0 || /\d{1,2}\/\d{1,2}/u.test(folded)) return undefined;
  const [from, to] = [readDate(folded, today), readDate(folded, today, { end: true })];
  return from === undefined || to === undefined ? undefined : { from, to };
}

const LENGTH = /\b(\d{1,3})\s*buoi\b|\b(\d{1,3})[\s-]*(?:session|lesson)s?\b/u;

/** What the conversation understood of a change, in the person's words ("thứ 3 19h30", "mai", "tuần sau"). */
export type Given = { days?: string[] | undefined; date?: string | undefined; to?: string | undefined; sessions?: number | undefined; session?: number | undefined; time?: string | undefined; teacher?: string | undefined; assistant?: string | undefined; reason?: string | undefined };

/** A change from what the conversation gave; undefined when that is not enough (the words themselves are then read). */
export function fromGiven(op: Op, classId: string, original: string, g: Given, today: string, defaultDurationMin: number): Request | undefined {
  const date = g.date === undefined ? undefined : readDate(g.date, today);
  switch (op) {
    case "slots": {
      const slots: Slot[] = [];
      for (const d of g.days ?? []) {
        const { days, rest } = readWeekdays(foldVi(d));
        const times = readTimes(rest);
        const time = times[0] ?? readClock(rest);
        if (days.length === 0 || time === undefined || times.length > 1) return undefined;
        const durationMin = readDuration(rest) ?? readDuration(foldVi(original)) ?? defaultDurationMin;
        slots.push(...days.map((weekday) => ({ weekday, start: time, durationMin })));
      }
      if (slots.length === 0 || (g.date !== undefined && date === undefined)) return undefined;
      return { op, classId, slots, fromDate: date ?? today };
    }
    case "cancel":
    case "break": {
      if (g.date === undefined || date === undefined) return undefined;
      const to = readDate(g.to ?? g.date, g.to !== undefined && date > today ? date : today, { end: true });
      if (to === undefined) return undefined;
      const reason = g.reason?.trim() ?? reasonOf(original);
      return to === date ? { op: "cancel", classId, date, reason } : { op: "break", classId, from: date, to, reason };
    }
    case "move": {
      if (g.date === undefined || date === undefined) return undefined;
      const to = g.to === undefined ? date : readDate(g.to, today);
      const said = g.time === undefined ? undefined : (readTimes(foldVi(g.time))[0] ?? readClock(foldVi(g.time)));
      if (to === undefined || (g.time !== undefined && said === undefined) || (to === date && said === undefined)) return undefined;
      return { op, classId, date, to, ...(said === undefined ? {} : { start: said }) };
    }
    case "start":
      if (date !== undefined) return { op, classId, startDate: date, ...(g.session !== undefined ? { cycleOffset: g.session - 1 } : {}), ...(g.sessions !== undefined ? { cycleLength: g.sessions } : {}) };
      return g.sessions !== undefined ? { op: "length", classId, cycleLength: g.sessions } : undefined;
    case "length":
      return g.sessions !== undefined ? { op, classId, cycleLength: g.sessions } : undefined;
    case "gv":
    case "ta":
      return g.teacher !== undefined || g.assistant !== undefined ? { op, classId, ...(g.teacher !== undefined ? { gv: g.teacher.trim() } : {}), ...(g.assistant !== undefined ? { ta: g.assistant.trim() } : {}) } : undefined;
    default:
      return undefined;
  }
}

/** What a sentence says besides its main change ("học thứ 3 với thứ 6 lúc 8h tối, cô Mai dạy, trợ giảng cô Lan"): the rest is done too. */
export function alsoSaid(main: Request, original: string, g: Given): Request[] {
  const out: Request[] = [];
  if (main.op !== "gv" && main.op !== "ta") {
    const typed = main.op === "slots" || main.op === "start" || main.op === "length" ? readTeachers(original) : undefined;
    const [gv, ta] = [g.teacher ?? typed?.gv, g.assistant ?? typed?.ta];
    if (gv !== undefined || ta !== undefined) out.push({ op: "gv", classId: main.classId, ...(gv !== undefined ? { gv: gv.trim() } : {}), ...(ta !== undefined ? { ta: ta.trim() } : {}) });
  }
  const sessions = g.sessions ?? (main.op === "slots" ? Number(LENGTH.exec(foldVi(original))?.[1] ?? NaN) : NaN);
  if (main.op !== "start" && main.op !== "length" && sessions >= 1 && sessions <= 200) out.push({ op: "length", classId: main.classId, cycleLength: sessions });
  return out;
}

/** Words after "vì" / "because" / "lý do", cut from the person's own text. */
function reasonOf(original: string): string {
  const folded = foldVi(original);
  const m = /\b(?:vi|ly do|because|reason)\b[:\s]*/.exec(folded);
  if (!m) return "";
  return cutFolded(original, m.index + m[0].length, folded.length);
}

/** Folds one character the way foldVi folds a whole text (without its trimming). */
const foldChar = (c: string): string => c.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d");

/** The part of `original` whose folded form spans [start, end) of `foldVi(original)`, with its diacritics. */
export function cutFolded(original: string, start: number, end: number): string {
  const text = normalizeVi(original);
  const offsets: number[] = [];
  let pos = 0;
  for (const ch of text) {
    for (let k = 0; k < foldChar(ch).length; k++) offsets.push(pos);
    pos += ch.length;
  }
  offsets.push(text.length);
  return text.slice(offsets[start] ?? text.length, offsets[end] ?? text.length).trim();
}

/**
 * Reads a rule-matched command (the text after the class code) into a request. `undefined` when the rules cannot read it
 * (the caller may then ask the AI or show the exact command).
 */
export function readRule(op: Op, classId: string, original: string, today: string, defaultDurationMin: number): Request | undefined {
  const folded = foldVi(original);
  // Everything after the class code.
  const code = /(?:[abc][12]\.\d+|ie\s?\d+)\s*/.exec(folded);
  if (!code) return undefined;
  const at = code.index + code[0].length;
  const tail = folded.slice(at);
  const after = (m: RegExpExecArray): string => cutFolded(original, at + m.index + m[0].length, folded.length);
  switch (op) {
    case "slots": {
      const { days, rest } = readWeekdays(tail);
      const times = readTimes(rest);
      const from = readFrom(rest, today);
      // One time for every day named; two different times go to the AI (or the exact command).
      const time = times[0];
      if (days.length === 0 || time === undefined || times.length > 1 || from.bad) return undefined;
      const durationMin = readDuration(rest) ?? defaultDurationMin;
      return { op, classId, slots: days.map((weekday) => ({ weekday, start: time, durationMin })), fromDate: from.date ?? today };
    }
    case "cancel": {
      const reasonAt = /\b(?:vi|ly do|because|reason)\b/.exec(tail);
      const when = reasonAt ? tail.slice(0, reasonAt.index) : tail;
      const span = readSpan(when, today);
      if (span) return { op: "break", classId, ...span, reason: reasonOf(original) };
      // "nghỉ từ 24/12 tới hết 31/12" is a break the break rule missed, never a one-day cancel.
      if (/\b(?:tu|from)\b/.test(readWeekdays(when).rest) || (when.match(/\d{1,2}\/\d{1,2}/g) ?? []).length > 1) return undefined;
      const date = readDay(when, today) ?? (readWeekdays(when).days.length > 1 ? undefined : readDate(when, today));
      return date === undefined ? undefined : { op, classId, date, reason: reasonOf(original) };
    }
    case "move": {
      // "buổi thứ 3 tuần này chuyển sang thứ 4 lúc 19h30": before the verb the lesson, after it where it goes.
      const v = /\b(?:chuyen|doi|doi lich|doi buoi|doi sang|don|lui|day|moves?|moved)\b(?:\s+(?:sang|qua|thanh|len|xuong|toi|den|to))?/u.exec(tail);
      if (!v) return undefined;
      const [head, rest] = [tail.slice(0, v.index), tail.slice(v.index + v[0].length)];
      const date = readDay(head, today) ?? readDate(head, today);
      if (date === undefined) return undefined;
      const times = readTimes(readWeekdays(rest).rest);
      if (times.length > 1) return undefined;
      const to = readDay(rest, date) ?? readDate(rest, date) ?? date;
      const start = times[0];
      return to === date && start === undefined ? undefined : { op, classId, date, to, ...(start === undefined ? {} : { start }) };
    }
    case "break": {
      const m = new RegExp(String.raw`\b(?:tu|from)\s+(?:ngay\s+)?${DM}\s*(?:den|toi|to|until|-)\s*(?:ngay\s+)?${DM}`).exec(tail);
      if (!m) {
        const span = readSpan(tail.replace(/\b(?:vi|ly do|because|reason)\b.*$/u, ""), today);
        return span && { op, classId, ...span, reason: reasonOf(original) };
      }
      const from = dayOf(Number(m[1]), Number(m[2]), m[3] === undefined ? undefined : Number(m[3]), today);
      let to = dayOf(Number(m[4]), Number(m[5]), m[6] === undefined ? undefined : Number(m[6]), today);
      if (from === undefined || to === undefined) return undefined;
      if (to < from && m[6] === undefined) to = dayOf(Number(m[4]), Number(m[5]), Number(from.slice(0, 4)) + 1, today);
      if (to === undefined) return undefined;
      // "nghỉ Tết từ…": the words between the verb and "từ" are the reason, unless "vì …" gives one.
      const named = reasonOf(original);
      const verb = /^(?:nghi|break|holiday|off)\s+/.exec(tail);
      const between = verb && m.index > verb[0].length ? cutFolded(original, at + verb[0].length, at + m.index) : "";
      return { op, classId, from, to, reason: named !== "" ? named : between };
    }
    case "start": {
      const m = new RegExp(DM).exec(tail);
      const startDate = m ? dayOf(Number(m[1]), Number(m[2]), m[3] === undefined ? undefined : Number(m[3]), today) : readDate(tail, today);
      // "IE8 có 28 buổi": no day named, only how long a course is.
      if (startDate === undefined) return m ? undefined : readRule("length", classId, original, today, defaultDurationMin);
      const n = /\b(?:buoi|session|lesson)\s+(\d{1,3})\b/.exec(tail);
      // "khóa 20 buổi" / "20-session course": the class's own cycle length.
      const len = /\b(?:khoa|dot)\s+(?:hoc\s+)?(\d{1,3})\s*buoi\b|\b(\d{1,3})[\s-]*(?:session|lesson)s?\s+course\b|\bcourse\s+of\s+(\d{1,3})\s+(?:session|lesson)s\b/.exec(tail);
      const cycleLength = len ? Number(len[1] ?? len[2] ?? len[3]) : undefined;
      if (cycleLength !== undefined && (cycleLength < 1 || cycleLength > 200)) return undefined;
      return { op, classId, startDate, ...(n ? { cycleOffset: Math.max(0, Number(n[1]) - 1) } : {}), ...(cycleLength !== undefined ? { cycleLength } : {}) };
    }
    case "length": {
      const m = LENGTH.exec(tail);
      const n = Number(m?.[1] ?? m?.[2]);
      return n >= 1 && n <= 200 ? { op, classId, cycleLength: n } : undefined;
    }
    case "gv":
    case "ta": {
      const said = readTeachers(cutFolded(original, at, folded.length));
      return said === undefined ? undefined : { op, classId, ...said };
    }
    case "zoom": {
      const url = zoomUrlIn(original);
      return url === undefined ? undefined : { op, classId, url };
    }
    case "sheet": {
      const m = /^(?:bang tinh|trang tinh|sheet|spreadsheet)\s*(?:la|is|:)?\s*/.exec(tail);
      const id = m ? sheetIdIn(after(m)) : undefined;
      return id === undefined ? undefined : { op, classId, sheetId: id };
    }
  }
}

const GV_WORD = String.raw`(?:gv|giao vien|teacher)(?:\s+chinh)?|main teacher`;
const TA_WORD = String.raw`ta|tro giang|assistant`;
const ROLE = new RegExp(String.raw`(?:^|[\s,;.:])(?:(?<gv>${GV_WORD})|(?<ta>${TA_WORD}))\s*(?:moi\s+)?(?:la|is|:|=)?\s+`, "g");

/**
 * "GV chính cô Lan, trợ giảng cô Mai" (either part alone too): the names as typed, with their "cô" or "thầy". Undefined when
 * no name follows a role.
 */
export function readTeachers(text: string): { gv?: string; ta?: string } | undefined {
  const folded = foldVi(text);
  const found = [...folded.matchAll(ROLE)];
  const out: { gv?: string; ta?: string } = {};
  found.forEach((m, i) => {
    const name = cutFolded(text, m.index + m[0].length, found[i + 1]?.index ?? folded.length)
      .replace(/^[\s,;.:]+|[\s,;.:!]+$/gu, "")
      .replace(/\s+(?:và|and)$/iu, "")
      .replace(/\s+(?:nhé|ạ|em nhé|nha)$/iu, "")
      .trim();
    if (name !== "") out[m.groups?.gv !== undefined ? "gv" : "ta"] ??= name;
  });
  // "cô Mai dạy" (never "dạy thay", "dạy bù": somebody else's lesson).
  const teaches = /(?<!\p{L})((?:cô|thầy|anh|chị)\s+\p{L}+(?:\s+\p{L}+){0,3}?)\s+(?:dạy|phụ trách|đứng lớp)(?!\s+(?:thay|bù|hộ|giúp))(?!\p{L})/iu.exec(text.normalize("NFC"))?.[1];
  if (teaches !== undefined) out.gv ??= teaches;
  return out.gv === undefined && out.ta === undefined ? undefined : out;
}

/** A Google spreadsheet id from a link or the id itself. */
export function sheetIdIn(text: string): string | undefined {
  const t = text.trim();
  const link = /\/spreadsheets\/d\/([A-Za-z0-9_-]+)/.exec(t);
  if (link) return link[1];
  return /^[A-Za-z0-9_-]{3,200}$/.test(t) ? t : undefined;
}

// --- the AI ------------------------------------------------------------------------------------------------------------

/** What the fast tier returns for a free-form request (prompt `timetable-parse`). */
export const aiRequestSchema = z.object({
  action: z.enum(["setSlots", "cancelSession", "addBreak", "setStartDate", "setGv", "setTa", "setZoomLink", "setSheet", "none"]),
  classId: z.string().optional(),
  slots: z.array(z.object({ weekday: z.number().int().min(1).max(7), start: zHm, durationMin: z.number().int().min(15).max(300).optional() })).optional(),
  fromDate: zDate.optional(),
  date: zDate.optional(),
  from: zDate.optional(),
  to: zDate.optional(),
  startDate: zDate.optional(),
  cycleOffset: z.number().int().min(0).max(199).optional(),
  cycleLength: z.number().int().min(1).max(200).optional(),
  reason: z.string().max(200).optional(),
  name: z.string().max(100).optional(),
  url: z.string().max(500).optional(),
  sheetId: z.string().max(300).optional(),
});
export type AiRequest = z.infer<typeof aiRequestSchema>;

/** The AI's answer as a request, or undefined when it misses something the action needs. */
export function requestFromAi(a: AiRequest, today: string, defaultDurationMin: number): Request | undefined {
  const classId = a.classId?.toUpperCase().replace(/\s+/g, "");
  if (classId === undefined || !isPossibleClass(classId)) return undefined;
  switch (a.action) {
    case "setSlots":
      return a.slots && a.slots.length > 0
        ? { op: "slots", classId, slots: a.slots.map((s) => ({ weekday: s.weekday as VnWeekday, start: s.start, durationMin: s.durationMin ?? defaultDurationMin })), fromDate: a.fromDate ?? today }
        : undefined;
    case "cancelSession":
      return a.date ? { op: "cancel", classId, date: a.date, reason: a.reason ?? "" } : undefined;
    case "addBreak":
      return a.from && a.to ? { op: "break", classId, from: a.from, to: a.to, reason: a.reason ?? "" } : undefined;
    case "setStartDate":
      return a.startDate
        ? { op: "start", classId, startDate: a.startDate, ...(a.cycleOffset !== undefined ? { cycleOffset: a.cycleOffset } : {}), ...(a.cycleLength !== undefined ? { cycleLength: a.cycleLength } : {}) }
        : a.cycleLength !== undefined
          ? { op: "length", classId, cycleLength: a.cycleLength }
          : undefined;
    case "setGv":
      return a.name ? { op: "gv", classId, gv: a.name.trim() } : undefined;
    case "setTa":
      return a.name ? { op: "ta", classId, ta: a.name.trim() } : undefined;
    case "setZoomLink": {
      const url = a.url ? zoomUrlIn(a.url) : undefined;
      return url ? { op: "zoom", classId, url } : undefined;
    }
    case "setSheet": {
      const id = a.sheetId ? sheetIdIn(a.sheetId) : undefined;
      return id ? { op: "sheet", classId, sheetId: id } : undefined;
    }
    case "none":
      return undefined;
  }
}

// --- checking a request against the data ---------------------------------------------------------------------------------

export type Prepared = { ok: true; action: string; args: Record<string, unknown> } | { ok: false; result: ActionResult };

/** Who may ask for this change: BQL and admin for everything, the class's GV for its lesson link and for one lesson (off, or moved). */
export function mayAsk(ctx: Ctx, r: Requester, req: Pick<Request, "op" | "classId">): Bi | undefined {
  if (r.kind !== "person") return undefined;
  if (ctx.directory.hasRole(r.zaloId, "bql") || ctx.directory.hasRole(r.zaloId, "admin")) return undefined;
  if (req.op === "zoom") return ctx.directory.hasRole(r.zaloId, "gv", req.classId) ? undefined : zoomRefusal(req.classId);
  if ((req.op === "cancel" || req.op === "move") && ctx.directory.hasRole(r.zaloId, "gv", req.classId)) return undefined;
  return REFUSAL;
}

/** Turns a request into the action and arguments to run, or the reason it cannot be (what to do instead). */
export function prepare(ctx: Ctx, req: Request): Prepared {
  const today = todayOf(ctx);
  const c = ctx.pack.classes.get(req.classId);
  if (!c && !isPossibleClass(req.classId)) return { ok: false, result: unknownClass(ctx, req.classId) };
  switch (req.op) {
    case "slots": {
      if (req.fromDate < today) return { ok: false, result: pastDay(req.fromDate) };
      const before = c ? currentSlots(ctx, c.id, req.fromDate) : [];
      return { ok: true, action: "class.setSlots", args: { classId: req.classId, slots: req.slots, fromDate: req.fromDate, before } };
    }
    case "cancel": {
      if (req.date < today) return { ok: false, result: pastDay(req.date) };
      const slots = currentSlots(ctx, req.classId, req.date);
      // No timetable yet: the day off is kept, and no lesson is made on it once the timetable is there.
      if (slots.length === 0) return { ok: true, action: "class.addBreak", args: { classId: req.classId, from: req.date, to: req.date, reason: req.reason } };
      if (ctx.pack.classes.slotsOn(req.classId, req.date).length === 0) {
        const [s, d] = [slotsText(slots), dateText(req.date)];
        return {
          ok: false,
          result: notDone(
            { vi: `${d.vi} lớp ${req.classId} không có lịch học ạ, lịch của lớp là ${s.vi}. {{You}} nói buổi nào nghỉ ạ?`, en: `${req.classId} has no lesson on ${d.en}; it meets ${s.en}. Which lesson is off?` },
            { why: "hôm đó lớp không có lịch học", need: "đúng buổi được nghỉ", facts: { classId: req.classId, date: req.date, timetable: s.vi } },
          ),
        };
      }
      return { ok: true, action: "class.cancelSession", args: { classId: req.classId, date: req.date, reason: req.reason } };
    }
    case "move": {
      if (req.date < today) return { ok: false, result: pastDay(req.date) };
      if (req.to < today) return { ok: false, result: pastDay(req.to) };
      const own = lessonsOn(ctx, req.classId, req.date);
      if (own.length !== 1) {
        const [d, s] = [dateText(req.date), slotsText(currentSlots(ctx, req.classId, req.date))];
        return {
          ok: false,
          result: notDone(
            own.length === 0
              ? { vi: `${d.vi} lớp ${req.classId} không có buổi học nào ạ, lịch của lớp là ${s.vi}. {{You}} chuyển buổi nào ạ?`, en: `${req.classId} has no lesson on ${d.en}; it meets ${s.en}. Which lesson moves?` }
              : { vi: `${d.vi} lớp ${req.classId} có ${own.length} buổi ạ. {{You}} chuyển buổi mấy giờ ạ?`, en: `${req.classId} has ${own.length} lessons on ${d.en}. Which one moves?` },
            { why: "chưa rõ buổi nào được chuyển", need: "đúng buổi được chuyển", facts: { classId: req.classId, date: req.date, timetable: s.vi } },
          ),
        };
      }
      return { ok: true, action: "class.moveSession", args: { classId: req.classId, date: req.date, to: req.to, start: req.start ?? (own[0] as string), was: own[0] as string } };
    }
    case "break": {
      if (req.to < req.from) {
        const [f, t] = [dateText(req.from), dateText(req.to)];
        return { ok: false, result: notDone({ vi: `Ngày cuối (${t.vi}) đứng trước ngày đầu (${f.vi}) ạ. Lớp nghỉ đến hôm nào ạ?`, en: `The last day (${t.en}) is before the first (${f.en}). Until when is the class off?` }, { why: "ngày cuối đợt nghỉ đứng trước ngày đầu", need: "ngày cuối của đợt nghỉ" }) };
      }
      if (req.to < today) return { ok: false, result: pastDay(req.to) };
      return { ok: true, action: "class.addBreak", args: { classId: req.classId, from: req.from, to: req.to, reason: req.reason } };
    }
    case "length":
      return { ok: true, action: "class.setCourse", args: { classId: req.classId, cycleLength: req.cycleLength } };
    case "start": {
      // cô Hà, 21/12/2026: a stage has 24 sessions, 26 for a class that starts from 01/12/2026; IELTS follows neither.
      const s = settingsOf(ctx);
      const byDate = levelOf(req.classId) === "IELTS" ? undefined : req.startDate >= s.newCycleFrom ? s.newCycleLength : undefined;
      const length = req.cycleLength ?? byDate;
      return {
        ok: true,
        action: "class.setStartDate",
        args: { classId: req.classId, startDate: req.startDate, ...(req.cycleOffset !== undefined ? { cycleOffset: req.cycleOffset } : {}), ...(length !== undefined ? { cycleLength: length } : {}) },
      };
    }
    case "gv":
    case "ta": {
      return { ok: true, action: "class.assign", args: { classId: req.classId, ...(req.gv !== undefined ? { gv: req.gv } : {}), ...(req.ta !== undefined ? { ta: req.ta } : {}) } };
    }
    case "zoom":
      return { ok: true, action: "class.setZoomLink", args: { classId: req.classId, url: req.url } };
    case "sheet":
      return { ok: true, action: "class.setSheet", args: { classId: req.classId, sheetId: req.sheetId } };
  }
}

/** The hours of the lessons the class has on a day: as planned, or as its timetable says beyond the days made so far. */
export function lessonsOn(ctx: Ctx, classId: string, date: string): string[] {
  const made = sessionsOn(ctx, classId, date).filter((s) => s.status === "planned" || s.status === "held");
  if (made.length > 0) return made.map((s) => `${s.id.slice(-4, -2)}:${s.id.slice(-2)}`);
  return sessionsOn(ctx, classId, date).length > 0 ? [] : ctx.pack.classes.slotsOn(classId, date).map((s) => s.start);
}

const pastDay = (date: string): ActionResult =>
  notDone({ vi: `${dateText(date).vi} đã qua rồi ạ. {{You}} nói ngày nào ạ?`, en: `${dateText(date).en} is already past. Which day do you mean?` }, { why: "ngày này đã qua", need: "ngày đúng", facts: { date } });

/** The slots in force on the week of `date` (each weekday read on its own day). */
export function currentSlots(ctx: Ctx, classId: string, date: string): Slot[] {
  const out: Slot[] = [];
  for (let i = 0; i < 7; i++) out.push(...ctx.pack.classes.slotsOn(classId, addDays(date, i)));
  return out.sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
}

/** A staff member by name: the pack's one resolver (the staff, control and class teacher groups, and staff-role holders in the class's groups). */
export async function findStaff(ctx: Ctx, classId: string, name: string): Promise<StaffFound> {
  return pickStaff(await staffCandidates(ctx, classId), name, {
    vi: `nhóm GV ${classId}, nhóm giáo viên chung và nhóm điều hành`,
    en: `the group GV ${classId}, the centre-wide staff group and the control group`,
  });
}

// --- who teaches, by a name nobody on Zalo has yet ----------------------------------------------------------------------------

export type RoleOfClass = "gv" | "ta";
/** "cô Lan" → the title and the name; "Lan" → no title. */
const TITLE = /^(cô|thầy|anh|chị)\s+(.+)$/iu;

/** The person teaches (or assists) the class from now on, called as the management calls them. A name kept for the role is settled. */
export function setTeacher(ctx: Ctx, classId: string, role: RoleOfClass, zaloId: string, typed: string, by: string): void {
  ctx.pack.classes.ensure(classId, by);
  ctx.pack.classes.upsert(classId, role === "gv" ? { gvId: zaloId } : { ta: zaloId }, by);
  const t = TITLE.exec(typed.normalize("NFC"));
  ctx.pack.people.setName(zaloId, t?.[2] ?? typed, t?.[1]?.toLocaleLowerCase("vi"), by);
  dropName(ctx, classId, role);
}

export const dropName = (ctx: Ctx, classId: string, role: RoleOfClass): void => void ctx.db.prepare("DELETE FROM f_classes_timetable_names WHERE class_id = ? AND role = ?").run(classId, role);

/** Keeps the name as said: the person is looked for every hour of the day, and matched once they are in a staff group. */
export function keepName(ctx: Ctx, classId: string, role: RoleOfClass, typed: string, by: string): void {
  ctx.pack.classes.ensure(classId, by);
  ctx.db
    .prepare("INSERT INTO f_classes_timetable_names (class_id, role, typed, by_id, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (class_id, role) DO UPDATE SET typed = excluded.typed, by_id = excluded.by_id, at = excluded.at")
    .run(classId, role, typed, by, ctx.clock.now().toISOString());
}

export const keptNames = (ctx: Ctx, classId?: string): { classId: string; role: RoleOfClass; typed: string; by: string }[] =>
  (ctx.db.prepare("SELECT class_id, role, typed, by_id FROM f_classes_timetable_names WHERE ? IS NULL OR class_id = ? ORDER BY class_id, role").all(classId ?? null, classId ?? null) as { class_id: string; role: RoleOfClass; typed: string; by_id: string }[]).map(
    (r) => ({ classId: r.class_id, role: r.role, typed: r.typed, by: r.by_id }),
  );

/** Matches the kept names that now fit exactly one person, and tells the control group which Zalo account was taken. Two people fitting is left for a person. */
export async function matchNames(ctx: Ctx): Promise<number> {
  const said: Bi[] = [];
  for (const n of keptNames(ctx)) {
    const who = await findStaff(ctx, n.classId, n.typed);
    if (!who.ok) continue;
    setTeacher(ctx, n.classId, n.role, who.id, n.typed, n.by);
    const role: Bi = n.role === "gv" ? { vi: "GV chính", en: "main teacher" } : { vi: "trợ giảng", en: "assistant" };
    said.push({ vi: `${n.typed} (Zalo “${who.name}”) là ${role.vi} lớp ${n.classId}`, en: `${n.typed} (Zalo “${who.name}”) is the ${role.en} of ${n.classId}` });
  }
  const control = ctx.pack.pinned().controlGroupId;
  if (said.length > 0 && control !== undefined) {
    const text: Bi = { vi: `{{Me}} nhận ra rồi ạ: ${said.map((x) => x.vi).join("; ")}. Không đúng người thì {{you}} bảo {{me}} nhé.`, en: `I have recognised: ${said.map((x) => x.en).join("; ")}. Tell me if that is the wrong person.` };
    ctx.send({ threadId: control, threadKind: "group", ...biText(text) }, { idempotencyKey: `${FEATURE_ID}:names:${said.map((x) => x.en).join("|")}`, priority: 2 });
  }
  return said.length;
}

// --- previews and replies -------------------------------------------------------------------------------------------------

export type ChangeAction = "class.setSlots" | "class.cancelSession" | "class.moveSession" | "class.addBreak" | "class.setStartDate" | "class.setCourse" | "class.setZoomLink" | "class.setSheet";

/** `note`: what the approver should know besides the change itself. */
export type Described = { title: Bi; lines: Bi[]; note?: Bi };

/** The title and the lines of a change, from the action's own arguments (so the approval shows what will run). */
export function describeChange(action: ChangeAction, a: Record<string, unknown>): Described {
  const cls = String(a.classId);
  switch (action) {
    case "class.setSlots": {
      const from = dateText(String(a.fromDate));
      const before = slotsText((a.before as Slot[] | undefined) ?? []);
      const after = slotsText(a.slots as Slot[]);
      return {
        title: { vi: `Đổi lịch học lớp ${cls} từ ${from.vi}`, en: `New timetable for class ${cls} from ${from.en}` },
        lines: [
          { vi: `Lịch cũ: ${before.vi}`, en: `Old: ${before.en}` },
          { vi: `Lịch mới: ${after.vi}`, en: `New: ${after.en}` },
        ],
        note: { vi: "Các buổi từ ngày đó theo lịch cũ được thay bằng buổi theo lịch mới; các buổi trước đó giữ nguyên.", en: "Sessions from that day on follow the new timetable; earlier sessions stay as they are." },
      };
    }
    case "class.cancelSession": {
      const d = dateText(String(a.date));
      const reason = typeof a.reason === "string" ? a.reason : "";
      return {
        title: { vi: `Hủy buổi học lớp ${cls} ngày ${d.vi}`, en: `Cancel the lesson of class ${cls} on ${d.en}` },
        lines: reason !== "" ? [{ vi: `Lý do: ${reason}`, en: `Reason: ${reason}` }] : [],
        note: { vi: "Buổi bị hủy không tính vào số buổi của đợt; các buổi khác giữ nguyên giờ.", en: "A cancelled session does not count in the cycle; other sessions keep their times." },
      };
    }
    case "class.moveSession": {
      const [from, to] = [dateText(String(a.date)), dateText(String(a.to))];
      return {
        title: { vi: `Buổi học lớp ${cls} ${from.vi} lúc ${String(a.was)} chuyển sang ${a.to === a.date ? "" : `${to.vi} `}lúc ${String(a.start)}`, en: `The lesson of class ${cls} on ${from.en} at ${String(a.was)} moves to ${a.to === a.date ? "" : `${to.en} at `}${String(a.start)}` },
        lines: [],
      };
    }
    case "class.addBreak": {
      const f = dateText(String(a.from));
      const t = dateText(String(a.to));
      const reason = typeof a.reason === "string" ? a.reason : "";
      return {
        title: a.from === a.to ? { vi: `Lớp ${cls} nghỉ ${f.vi}`, en: `Class ${cls} is off on ${f.en}` } : { vi: `Lớp ${cls} nghỉ từ ${f.vi} đến ${t.vi}`, en: `Class ${cls} has a break from ${f.en} to ${t.en}` },
        lines: reason !== "" ? [{ vi: `Lý do: ${reason}`, en: `Reason: ${reason}` }] : [],
        note: { vi: "Các buổi trong đợt nghỉ bị hủy; các buổi khác giữ nguyên.", en: "Sessions in the break are cancelled; all others stay as they are." },
      };
    }
    case "class.setStartDate": {
      const d = dateText(String(a.startDate));
      const offset = typeof a.cycleOffset === "number" ? a.cycleOffset : undefined;
      const length = typeof a.cycleLength === "number" ? a.cycleLength : undefined;
      return {
        title: { vi: `Ngày bắt đầu lớp ${cls}: ${d.vi}`, en: `Start date of class ${cls}: ${d.en}` },
        lines: [
          ...(length !== undefined ? [{ vi: `Mỗi khóa (đợt) ${length} buổi.`, en: `${length} sessions per course (cycle).` }] : []),
          ...(offset !== undefined ? [{ vi: `Đếm buổi bắt đầu từ buổi ${offset + 1} của đợt.`, en: `Sessions are counted from session ${offset + 1} of the cycle.` }] : []),
        ],
      };
    }
    case "class.setCourse":
      return { title: { vi: `Lớp ${cls}: mỗi khóa (đợt) ${String(a.cycleLength)} buổi`, en: `Class ${cls}: ${String(a.cycleLength)} sessions per course (cycle)` }, lines: [] };
    case "class.setZoomLink":
      return { title: { vi: `Link phòng học lớp ${cls}: ${String(a.url)}`, en: `Lesson link of class ${cls}: ${String(a.url)}` }, lines: [] };
    case "class.setSheet":
      return { title: { vi: `Bảng tính lớp ${cls}: ${String(a.sheetId)}`, en: `Spreadsheet of class ${cls}: ${String(a.sheetId)}` }, lines: [] };
  }
}

const trimmed = (b: Bi): Bi => ({ vi: b.vi.trim(), en: b.en.trim() });

/** The preview of a change: for the approval (`ask`) or as the trial-mode reply (`trial`). */
export function previewOf(templates: { both(name: string, data: Record<string, unknown>): Bi }, action: ChangeAction, a: Record<string, unknown>, how: "ask" | "trial"): Bi {
  const d = describeChange(action, a);
  return trimmed(templates.both("timetable-preview", { title: d.title, lines: [...d.lines, ...(d.note ? [d.note] : [])], ask: how === "ask", trial: how === "trial" }));
}

/** What a change did, said in the control room and where it was asked. */
export function tellApplied(ctx: Ctx, actx: ActionCtx, action: ChangeAction, a: Record<string, unknown>, extra: Bi[]): ActionResult {
  const d = describeChange(action, a);
  const text = trimmed(ctx.templates.both("timetable-applied", { title: d.title, lines: actx.approvedBy === undefined ? [...d.lines, ...extra] : extra }));
  const control = ctx.pack.pinned().controlGroupId;
  const r = actx.requester;
  // Done on the person's own word: they hear it from the answer itself, the control group when it was said elsewhere.
  const direct = actx.approvedBy === undefined;
  if (control !== undefined && !(direct && r.kind === "person" && r.threadId === control)) actx.send({ threadId: control, threadKind: "group", ...biText(text) });
  if (!direct && r.kind === "person" && r.threadId !== control) actx.send({ threadId: r.threadId, threadKind: r.threadId === r.zaloId ? "user" : "group", ...biText(text) });
  return direct ? biMessage({ vi: `${text.vi}\nCần đổi lại thì {{you}} bảo {{me}} ạ.`, en: `${text.en}\nTell me to change it back.` }) : biMessage(text);
}

/** Runs the change action (it asks for its approval) and says what happened. */
export async function submit(ctx: Ctx, actx: ActionCtx, p: { action: string; args: Record<string, unknown> }, nonce: string): Promise<ActionResult> {
  const out = await ctx.pack.run({ action: p.action, args: { ...p.args, nonce }, requester: actx.requester, agreed: decides(ctx, actx.requester), reason: actx.reason });
  if (out.status === "awaiting_confirmation") {
    const code = out.askCode ?? "#A";
    return {
      ...biMessage({ vi: `{{Me}} đã đưa bản xem trước vào nhóm điều hành, chờ ban quản lý duyệt (${code}).`, en: `I have put the preview in the control group, waiting for the management's approval (${code}).` }),
      data: { askCode: out.askCode },
    };
  }
  if (out.messageVi !== undefined) return saidBy(out);
  return notDone({ vi: "{{Me}} chưa làm được việc này ạ.", en: "I could not do this." }, { why: `lệnh không chạy (${out.status})` });
}

// --- the free-form path --------------------------------------------------------------------------------------------------

/**
 * True when the message behind this command was addressed to the bot: a direct message, or a message that starts with
 * one of the bot's names. Read from the archive (the command reason names the message); anything else counts as not
 * addressed, so ordinary chat in the control room never reaches the AI.
 */
export function wasAddressed(ctx: Ctx, actx: ActionCtx): boolean {
  const r = actx.requester;
  if (r.kind !== "person") return false;
  if (r.threadId === r.zaloId) return true;
  // The conversation read the message and asked for this, or the person said yes to it.
  if (/^(?:conversation|confirmed by)\b/u.test(actx.reason)) return true;
  const msgId = /^message ([^\s,]+)/u.exec(actx.reason)?.[1];
  if (msgId === undefined) return false;
  const row = ctx.db.prepare("SELECT text FROM messages WHERE msg_id = ? AND thread_id = ?").get(msgId, r.threadId) as { text: string | null } | undefined;
  if (!row?.text) return false;
  let names = ["linglot", "bot"];
  try {
    names = ctx.pack.settings.effective<PipelineSettings>("pipeline").names;
  } catch {
    // The pipeline scope is always registered by the bot; the defaults stand in for a partial test wiring.
  }
  return leadingName(row.text, names) !== undefined;
}

/** The AI reads a free-form request; when it cannot, `op` (when known) says what to ask for. */
export async function readWithAi(ctx: Ctx, text: string, op?: Op): Promise<{ ok: true; req: Request } | { ok: false; result: ActionResult }> {
  const today = todayOf(ctx);
  const s = settingsOf(ctx);
  let answer: AiRequest;
  try {
    answer = await ctx.ai.extract(aiRequestSchema, {
      text,
      system: `Hôm nay / today: ${today} (${dateText(today).en}). Thời lượng mặc định / default duration: ${s.defaultDurationMin} phút.`,
    }, { tier: "fast", feature: FEATURE_ID, prompt: PROMPT_ID });
  } catch (err) {
    ctx.log.warn({ err: err instanceof Error ? err.message : String(err) }, "timetable request not read by the AI");
    return { ok: false, result: op !== undefined ? askFor(op) : askWhat("phần đọc câu tự do đang không trả lời") };
  }
  const req = requestFromAi(answer, today, s.defaultDurationMin);
  if (!req) return { ok: false, result: op !== undefined ? askFor(op) : askWhat("chưa hiểu muốn đổi gì") };
  return { ok: true, req };
}

// --- the change in the class's file ---------------------------------------------------------------------------------------------

/**
 * Keeps what was said about these days, so it counts over the plan in the class's file, and corrects the plan himself where he can
 * write. `lessons(date)`: how the day goes from now on. Returns what to say about the file: that it was corrected, or not yet; nothing when it needed no change.
 */
export async function sayDays(ctx: Ctx, actx: ActionCtx, classId: string, dates: string[], lessons: (date: string) => { start: string; n?: number }[], reason: (date: string) => string = () => ""): Promise<Bi[]> {
  if (dates.length === 0) return [];
  const by = byOf(actx.requester);
  const file = (ctx.pack.classes.get(classId)?.sheetId ?? "") === "" ? new Map<string, string>() : await planTexts(ctx, classId);
  for (const date of dates) {
    const text = file.get(date);
    ctx.pack.calendar.says(classId, { date, lessons: lessons(date), texts: text === undefined ? [] : [text], reason: reason(date), by });
  }
  const done = await correctPlan(ctx, classId);
  const later: Bi[] = done.waiting.length > 0 || done.unread === true ? [{ vi: "{{Me}} nhớ lịch mới rồi, còn file lớp thì {{me}} chưa sửa.", en: "I keep to the new timetable; the class's file is not changed yet." }] : [];
  if (done.days.length === 0) return later;
  const days = (list: string[]): Bi => ({ vi: list.map((d) => dateText(d).vi).join(", "), en: list.map((d) => dateText(d).en).join(", ") });
  const all = days(done.days);
  if (done.person.length > 0) await tellOwners(ctx, actx, classId, days(done.person), done.tab);
  return [{ vi: `{{Me}} sửa luôn ô ${all.vi} trong tab ${done.tab} của file lớp rồi ạ.`, en: `I corrected ${all.en} in the tab ${done.tab} of the class's file too.` }, ...later];
}

/** The teachers typed that cell: they hear who changed the lesson, unless it was said in their own group. */
function tellOwners(ctx: Ctx, actx: ActionCtx, classId: string, days: Bi, tab: string): Promise<void> {
  const r = actx.requester;
  const to = ctx.pack.classes.teacherGroupOf(classId);
  if (r.kind !== "person" || !to.ok || to.groupId === r.threadId || to.groupId === r.zaloId) return Promise.resolve();
  const who = ctx.pack.people.callOf(r.zaloId);
  tellTeachers(ctx, {
    key: `${FEATURE_ID}:plan-cell:${classId}:${actx.correlationId}`, classId, tag: false,
    text: { vi: `Thầy cô ơi, ${who} vừa đổi lịch nên {{me}} sửa ô ${days.vi} trong tab ${tab} cho khớp rồi ạ.`, en: `${who} just changed the timetable, so I corrected ${days.en} in the tab ${tab}.` },
  });
  return Promise.resolve();
}

// --- applying a change ----------------------------------------------------------------------------------------------------

export const byOf = (r: Requester): string => (r.kind === "person" ? r.zaloId : r.kind);

/** Brings the class's sessions in line with its timetable for the coming days. */
export function regenerate(ctx: Ctx, classId: string): { added: number; superseded: number } {
  return ctx.pack.calendar.generate(classId, todayOf(ctx), settingsOf(ctx).horizonDays);
}

/** The sessions of a class from one Vietnam day to another (both included). */
export function sessionsBetweenDays(ctx: Ctx, classId: string, from: string, to: string): ReturnType<LinglotServices["calendar"]["list"]> {
  const [y, m, d] = from.split("-").map(Number) as [number, number, number];
  const [y2, m2, d2] = to.split("-").map(Number) as [number, number, number];
  return ctx.pack.calendar.list(classId, vnDate(y, m, d), vnDate(y2, m2, d2 + 1));
}

/** The sessions of a class on one Vietnam day. */
export function sessionsOn(ctx: Ctx, classId: string, date: string): ReturnType<LinglotServices["calendar"]["list"]> {
  return sessionsBetweenDays(ctx, classId, date, date);
}

/** The daily job: the class sheets of the registry once, then every active class's sessions for the coming days. */
export function generateAll(ctx: Ctx): { classes: number; added: number; superseded: number } {
  copyRegistrySheetsOnce(ctx);
  let added = 0;
  let superseded = 0;
  const classes = ctx.pack.classes.list({ status: "active" });
  for (const c of classes) {
    try {
      const r = regenerate(ctx, c.id);
      added += r.added;
      superseded += r.superseded;
    } catch (err) {
      ctx.log.error({ err: err instanceof Error ? err.message : String(err), classId: c.id }, "sessions not generated");
    }
  }
  return { classes: classes.length, added, superseded };
}

/**
 * Phase 0 kept the class spreadsheets in the setting `group-registry.sheets`. They are copied once into the class table
 * (only where a class has none), so the registry reads them from there; the setting stays as it was (a rollback still
 * finds it).
 */
export function copyRegistrySheetsOnce(ctx: Ctx): number {
  if (ctx.db.prepare("SELECT 1 FROM f_classes_timetable_state WHERE key = ?").get(SHEETS_COPIED_KEY)) return 0;
  let sheets: { classId: string; sheetId: string }[] = [];
  try {
    sheets = ctx.pack.settings.effective<{ sheets: { classId: string; sheetId: string }[] }>("group-registry").sheets;
  } catch {
    // The registry is not loaded: nothing to copy.
  }
  let copied = 0;
  for (const s of sheets) {
    const c = ctx.pack.classes.get(s.classId);
    if (c?.sheetId !== undefined) continue;
    if (!c && !isPossibleClass(s.classId)) {
      ctx.log.warn({ classId: s.classId }, "class sheet not copied: unknown level");
      continue;
    }
    ctx.pack.classes.upsert(s.classId, { sheetId: s.sheetId, ...(c ? {} : { cycleLength: settingsOf(ctx).cycleLength }) }, FEATURE_ID);
    copied++;
  }
  ctx.db.prepare("INSERT OR IGNORE INTO f_classes_timetable_state (key, value) VALUES (?, ?)").run(SHEETS_COPIED_KEY, ctx.clock.now().toISOString());
  if (copied > 0) ctx.log.info({ copied }, "class sheets copied from the group registry");
  return copied;
}

// --- showing a timetable ---------------------------------------------------------------------------------------------------

const SHOW_SESSIONS = 6;

export function showText(ctx: Ctx, classId?: string): Bi {
  const today = todayOf(ctx);
  const list = classId !== undefined ? [ctx.pack.classes.view(classId)] : ctx.pack.classes.list({ status: "active" });
  const now = ctx.clock.now();
  const until = new Date(now.getTime() + settingsOf(ctx).horizonDays * 86_400_000);
  const classes = list.map((c) => {
    const lines: Bi[] = [];
    const slots = slotsText(currentSlots(ctx, c.id, today));
    lines.push({ vi: `Lịch: ${slots.vi}`, en: `Timetable: ${slots.en}` });
    if (c.startDate !== undefined) lines.push({ vi: `Bắt đầu: ${dateText(c.startDate).vi}`, en: `Started: ${dateText(c.startDate).en}` });
    lines.push({ vi: `Mỗi khóa: ${c.cycleLength} buổi`, en: `Course length: ${c.cycleLength} sessions` });
    const kept = keptNames(ctx, c.id);
    const [gv, ta] = [kept.find((k) => k.role === "gv")?.typed, kept.find((k) => k.role === "ta")?.typed];
    lines.push(gv !== undefined ? { vi: `GV: ${gv} (chưa thấy trên Zalo)`, en: `Teacher: ${gv} (not seen on Zalo yet)` } : c.gvId !== undefined ? { vi: `GV: ${ctx.pack.people.callOf(c.gvId)}`, en: `Teacher: ${ctx.pack.people.callOf(c.gvId)}` } : { vi: "GV: chưa có", en: "Teacher: not set" });
    lines.push(ta !== undefined ? { vi: `Trợ giảng: ${ta} (chưa thấy trên Zalo)`, en: `Assistant: ${ta} (not seen on Zalo yet)` } : c.ta === "bot" ? { vi: "Trợ giảng: {{me}}", en: "Assistant: me" } : { vi: `Trợ giảng: ${ctx.pack.people.callOf(c.ta)}`, en: `Assistant: ${ctx.pack.people.callOf(c.ta)}` });
    lines.push(c.zoomLink !== undefined ? { vi: `Link phòng học: ${c.zoomLink}`, en: `Lesson link: ${c.zoomLink}` } : { vi: "Link phòng học: chưa có", en: "Lesson link: not set" });
    for (const b of ctx.pack.classes.breaksOf(c.id).filter((x) => x.to >= today)) {
      lines.push({ vi: `Nghỉ: ${dateText(b.from).vi} – ${dateText(b.to).vi}${b.reason ? ` (${b.reason})` : ""}`, en: `Break: ${dateText(b.from).en} – ${dateText(b.to).en}${b.reason ? ` (${b.reason})` : ""}` });
    }
    const sessions = ctx.pack.calendar.list(c.id, now, until, { status: ["planned", "cancelled"] }).slice(0, SHOW_SESSIONS);
    for (const s of sessions) {
      const d = dateText(s.date);
      const hm = s.id.slice(-4);
      const at = `${hm.slice(0, 2)}:${hm.slice(2)}`;
      lines.push(
        s.status === "cancelled"
          ? { vi: `${d.vi} ${at}: nghỉ${s.cancelReason ? ` (${s.cancelReason})` : ""}`, en: `${d.en} ${at}: cancelled${s.cancelReason ? ` (${s.cancelReason})` : ""}` }
          : { vi: `${d.vi} ${at}${s.n !== undefined ? `: buổi ${s.n}` : ""}`, en: `${d.en} ${at}${s.n !== undefined ? `: session ${s.n}` : ""}` },
      );
    }
    return { id: c.id, lines };
  });
  return trimmed(ctx.templates.both("timetable-show", { classes }));
}

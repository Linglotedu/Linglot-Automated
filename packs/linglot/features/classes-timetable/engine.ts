import { biMessage, biText, foldVi, vnDate, type ActionCtx, type ActionResult, type Bi, type FeatureCtx, type Mode, type Requester, type VnWeekday } from "@linglot/core";
import { z } from "zod";
import { EVERY_CLASS, normalClassId } from "../../src/class-id.js";
import { byOf } from "../../src/common.js";
import { addDays, assertDate, vnDay, weekdayOf } from "../../src/domain/calendar.js";
import { decides, notDone, saidBy, unknownClass } from "../../src/coping.js";
import { isPossibleClass, levelOf, type Slot } from "../../src/domain/classes.js";
import { zoomUrlIn } from "../../src/domain/text.js";
import { plainTimes, readClock, readDate, } from "../../src/domain/when.js";
import { correctPlan, planTexts } from "../../src/plan-file.js";
import { readCell } from "../../src/sheets/plan-tab.js";
import { saysHours } from "../../src/sheets/plan-words.js";
import { tellTeachers } from "../../src/teachers.js";
import { pickStaff, staffCandidates, type StaffFound } from "../../src/staff-person.js";
import type { LinglotServices } from "../../src/services.js";
import type { TimetableSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "classes-timetable";
const PROMPT_ID = "timetable-parse";
const SHEETS_COPIED_KEY = "registry_sheets_copied";

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
export const settingsOf = (ctx: Ctx): TimetableSettings => ctx.settings.get<TimetableSettings>();
export const todayOf = (ctx: Ctx): string => vnDay(ctx.clock.now());

// --- argument schemas shared by the actions and the AI ------------------------------------------------------------------

const zHm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "HH:mm");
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

function slotText(s: Slot): Bi {
  return { vi: `${VI_DAYS[s.weekday]} ${s.start} (${s.durationMin} phút)`, en: `${EN_DAYS[s.weekday]} ${s.start} (${s.durationMin} min)` };
}

function slotsText(slots: Slot[]): Bi {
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

export type Op = "slots" | "cancel" | "move" | "break" | "opening" | "length" | "gv" | "ta" | "zoom" | "sheet";
export const OPS: readonly Op[] = ["slots", "cancel", "move", "break", "opening", "length", "gv", "ta", "zoom", "sheet"];

/** What he still has to know for each kind of change, asked as a person would. */
const ASK: Record<Op, { reply: Bi; need: string }> = {
  slots: { reply: { vi: "Lớp học những thứ nào, mấy giờ ạ?", en: "Which days and what time does the class meet?" }, need: "thứ và giờ học" },
  cancel: { reply: { vi: "Lớp nghỉ hôm nào ạ?", en: "Which day is the class off?" }, need: "ngày nghỉ" },
  move: { reply: { vi: "Buổi nào chuyển, sang hôm nào, mấy giờ ạ?", en: "Which lesson moves, to which day and what time?" }, need: "buổi được chuyển, ngày và giờ mới" },
  break: { reply: { vi: "Lớp nghỉ từ hôm nào đến hôm nào ạ?", en: "From which day to which day is the class off?" }, need: "ngày đầu và ngày cuối của đợt nghỉ" },
  opening: { reply: { vi: "Lớp khai giảng hôm nào ạ?", en: "Which day does the course begin?" }, need: "ngày khai giảng" },
  length: { reply: { vi: "Mỗi khóa của lớp có bao nhiêu buổi ạ?", en: "How many sessions does a course of this class have?" }, need: "số buổi của một khóa" },
  gv: { reply: { vi: "Lớp này ai dạy ạ?", en: "Who teaches this class?" }, need: "tên giáo viên" },
  ta: { reply: { vi: "Lớp này ai trợ giảng ạ?", en: "Who is the assistant of this class?" }, need: "tên trợ giảng" },
  zoom: { reply: { vi: "{{You}} gửi {{me}} link phòng học của lớp nhé.", en: "Please send me the class's lesson link." }, need: "link Zoom hoặc Google Meet" },
  sheet: { reply: { vi: "{{You}} gửi {{me}} link bảng tính của lớp nhé.", en: "Please send me the link of the class's spreadsheet." }, need: "link bảng tính" },
};

const ASK_BACK: { reply: Bi; need: string } = { reply: { vi: "Hôm nào lớp học lại như thường ạ?", en: "Which day does the class meet after all?" }, need: "ngày lớp không nghỉ nữa" };

/** Asks for the one thing a change still lacks. */
export const askFor = (op: Op, remove = false): ActionResult => {
  const ask = remove ? ASK_BACK : ASK[op];
  return notDone(ask.reply, { why: "chưa đủ thông tin", need: ask.need });
};

export const REFUSAL: Bi = {
  vi: "Việc đổi lịch học, GV hay TA của lớp chỉ ban quản lý làm được. Bạn nhờ một anh chị trong ban quản lý giúp nhé.",
  en: "Only the management can change a class's timetable, teacher or TA. Please ask someone in the management team.",
};

const zoomRefusal = (classId: string): Bi => ({
  vi: `Bạn chỉ đổi được link phòng học của lớp mình dạy. Link của lớp ${classId} do GV lớp đó hoặc ban quản lý đổi; bạn nhờ ban quản lý giúp nhé.`,
  en: `You can only change the lesson link of a class you teach. The link of class ${classId} is changed by its GV or the management; please ask the management.`,
});

// --- reading a request -------------------------------------------------------------------------------------------------

/** A change a person asked for, before it is checked against the data. */
export type Request =
  | { op: "slots"; classId: string; slots: Slot[]; fromDate: string }
  /** `remove`: that day is not off after all; so for a break. */
  | { op: "cancel"; classId: string; date: string; reason: string; remove?: true }
  /** One lesson on another day or at another hour (`start` absent: the hour it has). */
  | { op: "move"; classId: string; date: string; to: string; start?: string }
  | { op: "break"; classId: string; from: string; to: string; reason: string; remove?: true }
  | { op: "opening"; classId: string; startDate: string; cycleOffset?: number; cycleLength?: number }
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

function readDuration(folded: string): number | undefined {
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

/** What the conversation understood of a change, in the person's words ("thứ 3 19h30", "mai", "tuần sau"). */
export type Given = { days?: string[] | undefined; date?: string | undefined; to?: string | undefined; sessions?: number | undefined; session?: number | undefined; time?: string | undefined; teacher?: string | undefined; assistant?: string | undefined; reason?: string | undefined; link?: string | undefined; remove?: boolean | undefined };

/** A change from what the conversation gave; undefined when that is not enough (the AI then reads the sentence once more). */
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
      const rest = { classId, reason: g.reason?.trim() ?? "", ...(g.remove === true ? { remove: true as const } : {}) };
      return to === date ? { op: "cancel", date, ...rest } : { op: "break", from: date, to, ...rest };
    }
    case "move": {
      if (g.date === undefined || date === undefined) return undefined;
      const to = g.to === undefined ? date : readDate(g.to, today);
      const said = g.time === undefined ? undefined : (readTimes(foldVi(g.time))[0] ?? readClock(foldVi(g.time)));
      if (to === undefined || (g.time !== undefined && said === undefined) || (to === date && said === undefined)) return undefined;
      return { op, classId, date, to, ...(said === undefined ? {} : { start: said }) };
    }
    case "opening":
      if (date !== undefined) return { op, classId, startDate: date, ...(g.session !== undefined ? { cycleOffset: g.session - 1 } : {}), ...(g.sessions !== undefined ? { cycleLength: g.sessions } : {}) };
      return g.sessions !== undefined ? { op: "length", classId, cycleLength: g.sessions } : undefined;
    case "length":
      return g.sessions !== undefined ? { op, classId, cycleLength: g.sessions } : undefined;
    case "gv":
    case "ta":
      return g.teacher !== undefined || g.assistant !== undefined ? { op, classId, ...(g.teacher !== undefined ? { gv: g.teacher.trim() } : {}), ...(g.assistant !== undefined ? { ta: g.assistant.trim() } : {}) } : undefined;
    case "zoom": {
      const url = zoomUrlIn(g.link ?? "") ?? zoomUrlIn(original);
      return url === undefined ? undefined : { op, classId, url };
    }
    case "sheet": {
      const sheetId = linkedSheet(g.link ?? "") ?? linkedSheet(original);
      return sheetId === undefined ? undefined : { op, classId, sheetId };
    }
  }
}

/** What a sentence says besides its main change ("học thứ 3 với thứ 6 lúc 8h tối, cô Mai dạy, trợ giảng cô Lan"): the rest is done too. */
export function alsoSaid(main: Request, g: Given): Request[] {
  const out: Request[] = [];
  if (main.op !== "gv" && main.op !== "ta" && (g.teacher !== undefined || g.assistant !== undefined)) {
    out.push({ op: "gv", classId: main.classId, ...(g.teacher !== undefined ? { gv: g.teacher.trim() } : {}), ...(g.assistant !== undefined ? { ta: g.assistant.trim() } : {}) });
  }
  if (main.op !== "opening" && main.op !== "length" && g.sessions !== undefined && g.sessions >= 1 && g.sessions <= 200) out.push({ op: "length", classId: main.classId, cycleLength: g.sessions });
  return out;
}

/** The id in a Google Sheets address, also one copied from a browser with several accounts ("/spreadsheets/u/0/d/…"). */
const linkedSheet = (text: string): string | undefined => /\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{3,})/u.exec(text)?.[1];

/** A Google spreadsheet id from a link or the id itself. */
function sheetIdIn(text: string): string | undefined {
  const t = text.trim();
  const link = linkedSheet(t);
  if (link !== undefined) return link;
  return /^[A-Za-z0-9_-]{3,200}$/.test(t) ? t : undefined;
}

// --- the AI ------------------------------------------------------------------------------------------------------------

/** What the fast tier returns for a free-form request (prompt `timetable-parse`). */
const aiRequestSchema = z.object({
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
type AiRequest = z.infer<typeof aiRequestSchema>;

/** The AI's answer as a request, or undefined when it misses something the action needs. */
function requestFromAi(ctx: Ctx, a: AiRequest, today: string, defaultDurationMin: number): Request | undefined {
  const classId = a.classId === undefined ? undefined : ctx.pack.classes.named(normalClassId(a.classId));
  if (classId === undefined || !ctx.pack.classes.possible(classId)) return undefined;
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
        ? { op: "opening", classId, startDate: a.startDate, ...(a.cycleOffset !== undefined ? { cycleOffset: a.cycleOffset } : {}), ...(a.cycleLength !== undefined ? { cycleLength: a.cycleLength } : {}) }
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
  const every = req.classId === EVERY_CLASS;
  if (!every && !ctx.pack.classes.possible(req.classId)) return { ok: false, result: unknownClass(ctx, req.classId) };
  switch (req.op) {
    case "slots": {
      if (req.fromDate < today) return { ok: false, result: pastDay(req.fromDate) };
      const before = c ? currentSlots(ctx, c.id, req.fromDate) : [];
      return { ok: true, action: "class.setSlots", args: { classId: req.classId, slots: req.slots, fromDate: req.fromDate, before } };
    }
    case "cancel": {
      if (req.date < today) return { ok: false, result: pastDay(req.date) };
      const day = { classId: req.classId, from: req.date, to: req.date };
      if (req.remove === true) return { ok: true, action: "class.endBreak", args: day };
      // The centre has no lesson to call off: it is closed that day.
      if (every) return { ok: true, action: "class.addBreak", args: { ...day, reason: req.reason } };
      const slots = currentSlots(ctx, req.classId, req.date);
      const week = slots.length > 0 ? slots : ctx.pack.calendar.usual(req.classId);
      if (week.length > 0 && !week.some((s) => s.weekday === weekdayOf(req.date)) && lessonsOn(ctx, req.classId, req.date).length === 0) {
        const [s, d] = [slotsText(week), dateText(req.date)];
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
      return { ok: true, action: "class.moveSession", args: { classId: req.classId, date: req.date, to: req.to, start: req.start ?? (own[0]), was: own[0] } };
    }
    case "break": {
      if (req.to < req.from) {
        const [f, t] = [dateText(req.from), dateText(req.to)];
        return { ok: false, result: notDone({ vi: `Ngày cuối (${t.vi}) đứng trước ngày đầu (${f.vi}) ạ. Lớp nghỉ đến hôm nào ạ?`, en: `The last day (${t.en}) is before the first (${f.en}). Until when is the class off?` }, { why: "ngày cuối đợt nghỉ đứng trước ngày đầu", need: "ngày cuối của đợt nghỉ" }) };
      }
      if (req.to < today) return { ok: false, result: pastDay(req.to) };
      const days = { classId: req.classId, from: req.from, to: req.to };
      return req.remove === true ? { ok: true, action: "class.endBreak", args: days } : { ok: true, action: "class.addBreak", args: { ...days, reason: req.reason } };
    }
    case "length":
      return { ok: true, action: "class.setCourse", args: { classId: req.classId, cycleLength: req.cycleLength } };
    case "opening": {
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
    case "ta":
      return { ok: true, action: "class.assign", args: { classId: req.classId, ...(req.gv !== undefined ? { gv: req.gv } : {}), ...(req.ta !== undefined ? { ta: req.ta } : {}) } };
    case "zoom":
      return { ok: true, action: "class.setZoomLink", args: { classId: req.classId, url: req.url } };
    case "sheet":
      return { ok: true, action: "class.setSheet", args: { classId: req.classId, sheetId: req.sheetId } };
  }
}

/** The hours of the lessons the class has on a day: as planned, or as its timetable says beyond the days made so far. */
export function lessonsOn(ctx: Ctx, classId: string, date: string): string[] {
  const all = sessionsOn(ctx, classId, date);
  if (all.length === 0) return ctx.pack.classes.slotsOn(classId, date).map((s) => s.start);
  return all.filter((s) => s.status === "planned" || s.status === "held").map((s) => timeOfSession(s.id));
}

/** "19:30" from a session id ending in "-1930". */
export const timeOfSession = (sessionId: string): string => `${sessionId.slice(-4, -2)}:${sessionId.slice(-2)}`;

const pastDay = (date: string): ActionResult =>
  notDone({ vi: `${dateText(date).vi} đã qua rồi ạ. {{You}} nói ngày nào ạ?`, en: `${dateText(date).en} is already past. Which day do you mean?` }, { why: "ngày này đã qua", need: "ngày đúng", facts: { date } });

/** The slots in force on the week of `date` (each weekday read on its own day). */
function currentSlots(ctx: Ctx, classId: string, date: string): Slot[] {
  const out: Slot[] = [];
  for (let i = 0; i < 7; i++) out.push(...ctx.pack.classes.slotsOn(classId, addDays(date, i)));
  return out.sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
}

/**
 * Told what the timetable says already ("B1.7 học tối thứ 3 mà em"): the answer that says so, and nothing is changed. The hour and the length count
 * only when they are named, and a change that is still to come makes it a change.
 */
export function asRecorded(ctx: Ctx, classId: string, text: string, days: string[] | undefined): ActionResult | undefined {
  const asked = (days ?? [text]).flatMap((said) => {
    const { days: on, rest } = readWeekdays(foldVi(said));
    return on.map((weekday) => ({ weekday, start: readTimes(rest)[0] ?? readClock(rest) }));
  });
  const length = readDuration(foldVi([text, ...(days ?? [])].join(" ")));
  const fits = (slots: Slot[]): boolean =>
    slots.length === asked.length && slots.every((s) => (length ?? s.durationMin) === s.durationMin && asked.some((x) => x.weekday === s.weekday && (x.start ?? s.start) === s.start));
  const now = currentSlots(ctx, classId, todayOf(ctx));
  if (now.length === 0 || !fits(now) || !fits(currentSlots(ctx, classId, addDays(todayOf(ctx), 60)))) return undefined;
  const s = slotsText(now);
  return {
    ...biMessage({ vi: `Lịch lớp ${classId} {{me}} vẫn ghi đúng như vậy ạ: ${s.vi}.`, en: `The timetable of ${classId} says so already: ${s.en}.` }),
    data: { ok: true, unchanged: "lịch đã ghi đúng như vậy từ trước, KHÔNG có gì vừa đổi", timetable: s.vi },
  };
}

/** A staff member by name: the pack's one resolver (the staff, control and class teacher groups, and staff-role holders in the class's groups). */
export async function findStaff(ctx: Ctx, classId: string, name: string): Promise<StaffFound> {
  return pickStaff(await staffCandidates(ctx, classId), name, {
    vi: `nhóm GV ${classId}, nhóm giáo viên chung và nhóm điều hành`,
    en: `the group GV ${classId}, the centre-wide staff group and the control group`,
  });
}

// --- who teaches, by a name nobody on Zalo has yet ----------------------------------------------------------------------------

type RoleOfClass = "gv" | "ta";
/** "cô Lan" → the title and the name; "Lan" → no title. */
const TITLE = /^(cô|thầy|anh|chị)\s+(.+)$/iu;

/** Writes to a class, setting it up first when nobody has yet. */
export function upsertClass(ctx: Ctx, classId: string, patch: Parameters<LinglotServices["classes"]["upsert"]>[1], by: string): void {
  ctx.pack.classes.ensure(classId, by);
  ctx.pack.classes.upsert(classId, patch, by);
}

/**
 * The person teaches (or assists) the class from now on, called as the management calls them. A name kept for the role is settled.
 * `by` this feature: he worked it out himself, so it stands only while nobody has said otherwise.
 */
export function setTeacher(ctx: Ctx, classId: string, role: RoleOfClass, zaloId: string, typed: string, by: string): void {
  if (by === FEATURE_ID) {
    ctx.pack.classes.ensure(classId, by);
    ctx.pack.classes.workOut(classId, role === "gv" ? "gvId" : "ta", zaloId, by);
    dropName(ctx, classId, role);
    return;
  }
  upsertClass(ctx, classId, role === "gv" ? { gvId: zaloId } : { ta: zaloId }, by);
  const t = TITLE.exec(typed.normalize("NFC"));
  const title = t?.[1]?.toLocaleLowerCase("vi");
  ctx.pack.people.setName(zaloId, t?.[2] ?? typed, title, by);
  if (title !== undefined) ctx.pack.notebook.titled(zaloId, title, by);
  dropName(ctx, classId, role);
}

export const dropName = (ctx: Ctx, classId: string, role: RoleOfClass): void => void ctx.db.prepare("DELETE FROM f_classes_timetable_names WHERE class_id = ? AND role = ?").run(classId, role);

/** Keeps the name as said: the person is looked for every hour of the day, and matched once they are in a staff group. */
export function keepName(ctx: Ctx, classId: string, role: RoleOfClass, typed: string, by: string): void {
  ctx.pack.classes.ensure(classId, by);
  // Whoever he took for it himself is not the one who was just named.
  ctx.pack.classes.forgetWorkedOut(classId, by, [role === "gv" ? "gvId" : "ta"]);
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

export type ChangeAction = "class.setSlots" | "class.cancelSession" | "class.moveSession" | "class.addBreak" | "class.endBreak" | "class.setStartDate" | "class.setCourse" | "class.setZoomLink" | "class.setSheet";

/** `note`: what the approver should know besides the change itself. */
type Described = { title: Bi; lines: Bi[]; note?: Bi };

const reasonLines = (reason: unknown): Bi[] => (typeof reason === "string" && reason !== "" ? [{ vi: `Lý do: ${reason}`, en: `Reason: ${reason}` }] : []);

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
      return {
        title: { vi: `Hủy buổi học lớp ${cls} ngày ${d.vi}`, en: `Cancel the lesson of class ${cls} on ${d.en}` },
        lines: reasonLines(a.reason),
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
    case "class.addBreak":
    case "class.endBreak": {
      const who: Bi = cls === EVERY_CLASS ? { vi: "Cả trung tâm", en: "The whole centre" } : { vi: `Lớp ${cls}`, en: `Class ${cls}` };
      const [f, t] = [dateText(String(a.from)), dateText(String(a.to))];
      const when: Bi = a.from === a.to ? { vi: f.vi, en: `on ${f.en}` } : { vi: `từ ${f.vi} đến ${t.vi}`, en: `from ${f.en} to ${t.en}` };
      return action === "class.addBreak"
        ? { title: { vi: `${who.vi} nghỉ ${when.vi}`, en: `${who.en} is off ${when.en}` }, lines: reasonLines(a.reason), note: { vi: "Các buổi trong đợt nghỉ bị hủy; các buổi khác giữ nguyên.", en: "Sessions in the break are cancelled; all others stay as they are." } }
        : { title: { vi: `${who.vi} không nghỉ ${when.vi} nữa`, en: `${who.en} is not off ${when.en} after all` }, lines: [] };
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

/** The AI reads a free-form request; when it cannot, `op` says what to ask for. */
export async function readWithAi(ctx: Ctx, text: string, op: Op): Promise<{ ok: true; req: Request } | { ok: false; result: ActionResult }> {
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
    return { ok: false, result: askFor(op) };
  }
  const req = requestFromAi(ctx, answer, today, s.defaultDurationMin);
  return req ? { ok: true, req } : { ok: false, result: askFor(op) };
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
  const before = new Map(ctx.pack.calendar.words(classId, [...dates].sort()[0] as string).map((w) => [w.date, w.texts]));
  for (const date of dates) {
    const text = file.get(date);
    const now = lessons(date);
    // A day that goes again as its cell once said gets that very text back, and the number the lesson had there.
    const former = now.length === 0 ? [] : (before.get(date) ?? []).filter((t) => t !== text && saysHours(t, now.map((l) => l.start)));
    const had = former[0] === undefined ? [] : readCell(former[0]).lessons;
    ctx.pack.calendar.says(classId, { date, lessons: now.map((l, i) => ({ ...(had[i]?.n === undefined ? {} : { n: had[i].n }), ...l })), texts: text === undefined ? [] : [text, ...former], reason: reason(date), by });
  }
  const done = await correctPlan(ctx, classId);
  const later: Bi[] = done.waiting.length > 0 || done.unread === true ? [{ vi: "{{Me}} nhớ lịch mới rồi, còn file lớp thì {{me}} chưa sửa.", en: "I keep to the new timetable; the class's file is not changed yet." }] : [];
  if (done.days.length === 0) return later;
  const days = (list: string[]): Bi => ({ vi: list.map((d) => dateText(d).vi).join(", "), en: list.map((d) => dateText(d).en).join(", ") });
  const all = days(done.days);
  if (done.person.length > 0) tellOwners(ctx, actx, classId, days(done.person), done.tab);
  return [{ vi: `{{Me}} sửa luôn ô ${all.vi} trong tab ${done.tab} của file lớp rồi ạ.`, en: `I corrected ${all.en} in the tab ${done.tab} of the class's file too.` }, ...later];
}

/** The teachers typed that cell: they hear who changed the lesson, unless it was said in their own group. */
function tellOwners(ctx: Ctx, actx: ActionCtx, classId: string, days: Bi, tab: string): void {
  const r = actx.requester;
  const to = ctx.pack.classes.teacherGroupOf(classId);
  if (r.kind !== "person" || !to.ok || to.groupId === r.threadId || to.groupId === r.zaloId) return;
  const who = ctx.pack.people.nameOf(r.zaloId);
  tellTeachers(ctx, {
    key: `${FEATURE_ID}:plan-cell:${classId}:${actx.correlationId}`, classId, tag: false,
    text: { vi: `Thầy cô ơi, ${who || "có người"} vừa đổi lịch nên {{me}} sửa ô ${days.vi} trong tab ${tab} cho khớp rồi ạ.`, en: `${who || "somebody"} just changed the timetable, so I corrected ${days.en} in the tab ${tab}.` },
  });
}

// --- applying a change ----------------------------------------------------------------------------------------------------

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
 * An earlier version kept the class spreadsheets in the setting `group-registry.sheets`. They are copied once into the class table
 * (only where a class has none), so the registry reads them from there; the setting stays as it was (a rollback still
 * finds it).
 */
function copyRegistrySheetsOnce(ctx: Ctx): number {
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
    const slots = slotsText(ctx.pack.calendar.usual(c.id));
    lines.push({ vi: `Lịch: ${slots.vi}`, en: `Timetable: ${slots.en}` });
    if (c.startDate !== undefined) lines.push({ vi: `Bắt đầu: ${dateText(c.startDate).vi}`, en: `Started: ${dateText(c.startDate).en}` });
    lines.push({ vi: `Mỗi khóa: ${c.cycleLength} buổi`, en: `Course length: ${c.cycleLength} sessions` });
    const kept = keptNames(ctx, c.id);
    for (const [role, label, id] of [["gv", { vi: "GV", en: "Teacher" }, c.gvId], ["ta", { vi: "Trợ giảng", en: "Assistant" }, c.ta]] as const) {
      const typed = kept.find((k) => k.role === role)?.typed;
      let who: Bi;
      if (typed !== undefined) who = { vi: `${typed} (chưa thấy trên Zalo)`, en: `${typed} (not seen on Zalo yet)` };
      else if (id === undefined) who = { vi: "chưa có", en: "not set" };
      else if (id === "bot") who = { vi: "{{me}}", en: "me" };
      else who = { vi: ctx.pack.people.nameOf(id) || "chưa rõ tên", en: ctx.pack.people.nameOf(id) || "name not known" };
      lines.push({ vi: `${label.vi}: ${who.vi}`, en: `${label.en}: ${who.en}` });
    }
    lines.push(c.zoomLink !== undefined ? { vi: `Link phòng học: ${c.zoomLink}`, en: `Lesson link: ${c.zoomLink}` } : { vi: "Link phòng học: chưa có", en: "Lesson link: not set" });
    for (const b of ctx.pack.classes.breaksOf(c.id).filter((x) => x.to >= today)) {
      lines.push({ vi: `Nghỉ: ${dateText(b.from).vi} – ${dateText(b.to).vi}${b.reason ? ` (${b.reason})` : ""}`, en: `Break: ${dateText(b.from).en} – ${dateText(b.to).en}${b.reason ? ` (${b.reason})` : ""}` });
    }
    const sessions = ctx.pack.calendar.list(c.id, now, until, { status: ["planned", "cancelled"] }).slice(0, SHOW_SESSIONS);
    for (const s of sessions) {
      const d = dateText(s.date);
      const at = timeOfSession(s.id);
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

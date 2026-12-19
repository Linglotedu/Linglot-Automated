import { biMessage, biText, foldVi, leadingName, normalizeVi, vnDate, type ActionCtx, type ActionResult, type Bi, type FeatureCtx, type Mode, type PipelineSettings, type Requester, type VnWeekday } from "@linglot/core";
import { z } from "zod";
import { addDays, assertDate, vnDay, weekdayOf } from "../../src/domain/calendar.js";
import type { ClassRecord, Slot } from "../../src/domain/classes.js";
import { zoomUrlIn } from "../../src/domain/text.js";
import { matchStudent, DEFAULT_THRESHOLDS } from "../../src/matching.js";
import type { LinglotServices } from "../../src/services.js";
import type { TimetableSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "classes-timetable";
export const PROMPT_ID = "timetable-parse";
const SHEETS_COPIED_KEY = "registry_sheets_copied";

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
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

/** The exact command to type for each kind of change, in both languages. */
export const EXAMPLES = {
  slots: { vi: "B1.7 chuyển sang thứ 3, 5 lúc 19h30 từ tuần sau", en: "B1.7 moves to Tue, Thu at 19:30 from next week" },
  cancel: { vi: "B1.7 nghỉ thứ 5 tuần này", en: "B1.7 no class this Thursday" },
  break: { vi: "lớp B2.2 nghỉ từ 24/12 đến 31/12", en: "B2.2 break from 24/12 to 31/12" },
  start: { vi: "lớp B2.2 bắt đầu từ 4/1", en: "B2.2 starts on 4/1" },
  gv: { vi: "lớp B2.2 GV là cô Lan", en: "B2.2 teacher is Ms Lan" },
  ta: { vi: "lớp B2.2 TA là bot", en: "B2.2 TA is bot" },
  zoom: { vi: "lớp B2.2 link Zoom https://zoom.us/j/…", en: "B2.2 Zoom link https://zoom.us/j/…" },
  sheet: { vi: "lớp B2.2 bảng tính <link bảng tính>", en: "B2.2 sheet <spreadsheet link>" },
  show: { vi: "lịch lớp B2.2", en: "timetable B2.2" },
} as const satisfies Record<string, Bi>;

export type Op = "slots" | "cancel" | "break" | "start" | "gv" | "ta" | "zoom" | "sheet";
export const OPS: readonly Op[] = ["slots", "cancel", "break", "start", "gv", "ta", "zoom", "sheet"];

/** "Bạn gõ đúng lệnh này nhé: …" for one kind of change. */
export function typeThis(op: Op, why?: Bi): Bi {
  const ex = EXAMPLES[op];
  return {
    vi: `${why ? `${why.vi} ` : ""}Bạn gõ đúng theo mẫu này nhé: “${ex.vi}”.`,
    en: `${why ? `${why.en} ` : ""}Please type it like this: “${ex.en}”.`,
  };
}

/** The commands to type when the bot could not read a request at all. */
export function typeOneOf(why: Bi): Bi {
  const ops: Op[] = ["slots", "cancel", "break", "gv"];
  return {
    vi: `${why.vi} Bạn gõ đúng một trong các mẫu sau nhé:\n${ops.map((o) => `- ${EXAMPLES[o].vi}`).join("\n")}`,
    en: `${why.en} Please type one of these:\n${ops.map((o) => `- ${EXAMPLES[o].en}`).join("\n")}`,
  };
}

export const REFUSAL: Bi = {
  vi: "Việc đổi lịch học, GV hay TA của lớp chỉ ban quản lý làm được. Bạn nhờ một anh chị trong ban quản lý giúp nhé.",
  en: "Only the management can change a class's timetable, teacher or TA. Please ask someone in the management team.",
};

export const zoomRefusal = (classId: string): Bi => ({
  vi: `Bạn chỉ đổi được link Zoom của lớp mình dạy. Link của lớp ${classId} do GV lớp đó hoặc ban quản lý đổi; bạn nhờ ban quản lý giúp nhé.`,
  en: `You can only change the Zoom link of a class you teach. The link of class ${classId} is changed by its GV or the management; please ask the management.`,
});

// --- reading a request -------------------------------------------------------------------------------------------------

/** A change a person asked for, before it is checked against the data. */
export type Request =
  | { op: "slots"; classId: string; slots: Slot[]; fromDate: string }
  | { op: "cancel"; classId: string; date: string; reason: string }
  | { op: "break"; classId: string; from: string; to: string; reason: string }
  | { op: "start"; classId: string; startDate: string; cycleOffset?: number }
  | { op: "gv"; classId: string; name: string }
  | { op: "ta"; classId: string; name: string }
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
  for (const m of folded.matchAll(/\b(\d{1,2})\s*(?:(?:h|g|gio)(?![a-z])|:)\s*(\d{2})?(?!\d)|\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/g)) {
    let h = Number(m[1] ?? m[3]);
    const min = Number(m[2] ?? m[4] ?? "0");
    if (h > 23 || min > 59) continue;
    // "tối" / "chiều" right next to the time ("7h30 tối", "tối 7h30"); "tới" in "tuần tới" folds the same, so only a
    // neighbouring word counts.
    const next = folded.slice((m.index ?? 0) + m[0].length).trimStart().split(/\s+/)[0] ?? "";
    const prev = folded.slice(0, m.index).trimEnd().split(/\s+/).pop() ?? "";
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
  if (/\b(?:ngay mai|mai|tomorrow)\b/.test(folded)) return addDays(today, 1);
  return undefined;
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

const HONORIFIC = /^(?:cô|co|thầy|thay|anh|chị|chi|bạn|ban|ms\.?|mr\.?|mrs\.?|miss|teacher)\s+/iu;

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
      // "nghỉ từ 24/12 tới hết 31/12" is a break the break rule missed, never a one-day cancel.
      if (/\b(?:tu|from)\b/.test(readWeekdays(when).rest) || (when.match(/\d{1,2}\/\d{1,2}/g) ?? []).length > 1) return undefined;
      const date = readDay(when, today);
      return date === undefined ? undefined : { op, classId, date, reason: reasonOf(original) };
    }
    case "break": {
      const m = new RegExp(String.raw`\b(?:tu|from)\s+(?:ngay\s+)?${DM}\s*(?:den|toi|to|until|-)\s*(?:ngay\s+)?${DM}`).exec(tail);
      if (!m) return undefined;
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
      if (!m) return undefined;
      const startDate = dayOf(Number(m[1]), Number(m[2]), m[3] === undefined ? undefined : Number(m[3]), today);
      if (startDate === undefined) return undefined;
      const n = /\b(?:buoi|session|lesson)\s+(\d{1,3})\b/.exec(tail);
      return { op, classId, startDate, ...(n ? { cycleOffset: Math.max(0, Number(n[1]) - 1) } : {}) };
    }
    case "gv":
    case "ta": {
      const m = /^(?:gv|giao vien|teacher|ta|tro giang)\s*(?:moi\s+)?(?:la|is|:|=)?\s*/.exec(tail);
      if (!m) return undefined;
      const name = after(m).replace(HONORIFIC, "").trim();
      return name === "" ? undefined : { op, classId, name };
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
  reason: z.string().max(200).optional(),
  name: z.string().max(100).optional(),
  url: z.string().max(500).optional(),
  sheetId: z.string().max(300).optional(),
});
export type AiRequest = z.infer<typeof aiRequestSchema>;

/** The AI's answer as a request, or undefined when it misses something the action needs. */
export function requestFromAi(a: AiRequest, today: string, defaultDurationMin: number): Request | undefined {
  const classId = a.classId?.toUpperCase().replace(/\s+/g, "");
  if (classId === undefined || !/^(?:[ABC][12]\.\d+|IE\d+)$/.test(classId)) return undefined;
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
      return a.startDate ? { op: "start", classId, startDate: a.startDate, ...(a.cycleOffset !== undefined ? { cycleOffset: a.cycleOffset } : {}) } : undefined;
    case "setGv":
      return a.name ? { op: "gv", classId, name: a.name.replace(HONORIFIC, "").trim() } : undefined;
    case "setTa":
      return a.name ? { op: "ta", classId, name: a.name.replace(HONORIFIC, "").trim() } : undefined;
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

export type Prepared = { ok: true; action: string; args: Record<string, unknown> } | { ok: false; reply: Bi };

const KNOWN_LEVEL = /^(?:(?:A2|B1|B2|C1)\.\d+|IE\d+)$/;

/** Who may ask for this change: BQL and admin for everything, the class's GV for its Zoom link. */
export function mayAsk(ctx: Ctx, r: Requester, req: Pick<Request, "op" | "classId">): Bi | undefined {
  if (r.kind !== "person") return undefined;
  if (ctx.directory.hasRole(r.zaloId, "bql") || ctx.directory.hasRole(r.zaloId, "admin")) return undefined;
  if (req.op === "zoom") return ctx.directory.hasRole(r.zaloId, "gv", req.classId) ? undefined : zoomRefusal(req.classId);
  return REFUSAL;
}

/** Turns a request into the action and arguments to run, or the reason it cannot be (what to do instead). */
export async function prepare(ctx: Ctx, req: Request): Promise<Prepared> {
  const today = todayOf(ctx);
  const c = ctx.pack.classes.get(req.classId);
  if (!c && !KNOWN_LEVEL.test(req.classId)) {
    return { ok: false, reply: { vi: `{{Me}} không biết trình độ của lớp ${req.classId}. Mã lớp có dạng A2.1, B1.7, B2.2, C1.3 hoặc IE9.`, en: `I do not know the level of class ${req.classId}. Class codes look like A2.1, B1.7, B2.2, C1.3 or IE9.` } };
  }
  const noClass: Bi = {
    vi: `Chưa có lớp ${req.classId} trong lịch. Nhập lịch học của lớp trước, ví dụ “${EXAMPLES.slots.vi.replace("B1.7", req.classId)}”.`,
    en: `Class ${req.classId} has no timetable yet. Enter its timetable first, for example “${EXAMPLES.slots.en.replace("B1.7", req.classId)}”.`,
  };
  switch (req.op) {
    case "slots": {
      if (req.fromDate < today) return { ok: false, reply: pastDay(req.fromDate) };
      const before = c ? currentSlots(ctx, c.id, req.fromDate) : [];
      return { ok: true, action: "class.setSlots", args: { classId: req.classId, slots: req.slots, fromDate: req.fromDate, before } };
    }
    case "cancel": {
      if (!c) return { ok: false, reply: noClass };
      if (req.date < today) return { ok: false, reply: pastDay(req.date) };
      if (ctx.pack.classes.slotsOn(c.id, req.date).length === 0) {
        return {
          ok: false,
          reply: {
            vi: `Theo lịch, lớp ${c.id} không học ngày ${dateText(req.date).vi}, nên không có buổi nào để hủy. Gõ “lịch lớp ${c.id}” để xem lịch.`,
            en: `By its timetable, class ${c.id} has no lesson on ${dateText(req.date).en}, so there is nothing to cancel. Type “timetable ${c.id}” to see it.`,
          },
        };
      }
      return { ok: true, action: "class.cancelSession", args: { classId: c.id, date: req.date, reason: req.reason } };
    }
    case "break": {
      if (!c) return { ok: false, reply: noClass };
      if (req.to < req.from) return { ok: false, reply: { vi: "Ngày kết thúc đợt nghỉ đứng trước ngày bắt đầu.", en: "The break ends before it starts." } };
      if (req.to < today) return { ok: false, reply: pastDay(req.to) };
      return { ok: true, action: "class.addBreak", args: { classId: c.id, from: req.from, to: req.to, reason: req.reason } };
    }
    case "start":
      return { ok: true, action: "class.setStartDate", args: { classId: req.classId, startDate: req.startDate, ...(req.cycleOffset !== undefined ? { cycleOffset: req.cycleOffset } : {}) } };
    case "gv":
    case "ta": {
      if (req.op === "ta" && foldVi(req.name) === "bot") return { ok: true, action: "class.setTa", args: { classId: req.classId, ta: "bot" } };
      const who = await findStaff(ctx, req.classId, req.name);
      if (!who.ok) return { ok: false, reply: who.reply };
      return req.op === "gv"
        ? { ok: true, action: "class.setGv", args: { classId: req.classId, zaloId: who.id, name: who.name } }
        : { ok: true, action: "class.setTa", args: { classId: req.classId, ta: who.id, name: who.name } };
    }
    case "zoom":
      return { ok: true, action: "class.setZoomLink", args: { classId: req.classId, url: req.url } };
    case "sheet":
      return { ok: true, action: "class.setSheet", args: { classId: req.classId, sheetId: req.sheetId } };
  }
}

const pastDay = (date: string): Bi => ({
  vi: `Ngày ${dateText(date).vi} đã qua, nên {{me}} không đổi được. Bạn kiểm tra lại ngày nhé.`,
  en: `${dateText(date).en} is already past, so I cannot change it. Please check the date.`,
});

/** The slots in force on the week of `date` (each weekday read on its own day). */
export function currentSlots(ctx: Ctx, classId: string, date: string): Slot[] {
  const out: Slot[] = [];
  for (let i = 0; i < 7; i++) out.push(...ctx.pack.classes.slotsOn(classId, addDays(date, i)));
  return out.sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
}

/**
 * A staff member by name among the members of the class's main group and the staff groups. Only a sure match is taken;
 * otherwise the reply lists the candidates and asks for the exact name.
 */
async function findStaff(ctx: Ctx, classId: string, name: string): Promise<{ ok: true; id: string; name: string } | { ok: false; reply: Bi }> {
  const groups = [
    ...ctx.directory.groupsOfClass(classId).filter((g) => g.active && (g.kind === "main" || g.kind === "one_to_one")),
    ...ctx.directory.activeGroups().filter((g) => g.kind === "staff"),
  ];
  const people = new Map<string, string>();
  for (const g of groups) {
    try {
      for (const m of await ctx.pack.channel.groupMembers(g.zaloId)) if (!m.isSelf && m.displayName.trim() !== "") people.set(m.id, m.displayName);
    } catch (err) {
      ctx.log.warn({ err: err instanceof Error ? err.message : String(err), groupId: g.zaloId }, "members not readable");
    }
  }
  const roster = [...people].map(([id, n]) => ({ id, name: n }));
  const match = matchStudent(name, roster, DEFAULT_THRESHOLDS);
  if (match.id !== undefined && match.score >= DEFAULT_THRESHOLDS.apply) return { ok: true, id: match.id, name: people.get(match.id) ?? name };
  const candidates = [match.id, ...match.alternatives.map((a) => a.id)].filter((x): x is string => x !== undefined).map((id) => people.get(id) ?? id);
  if (candidates.length > 0) {
    const list = candidates.map((n) => `“${n}”`).join(", ");
    return {
      ok: false,
      reply: {
        vi: `{{Me}} chưa chắc “${name}” là ai. Có thể là: ${list}. Bạn gõ lại lệnh với đúng tên trong nhóm nhé.`,
        en: `I am not sure who “${name}” is. It may be: ${list}. Please type the command again with the exact name shown in the group.`,
      },
    };
  }
  return {
    ok: false,
    reply: {
      vi: `{{Me}} không tìm thấy “${name}” trong nhóm chính của lớp ${classId} hay nhóm giáo viên. Người đó cần ở trong một trong hai nhóm; bạn gõ lại với đúng tên trong nhóm nhé.`,
      en: `I could not find “${name}” in the main group of class ${classId} or the staff group. The person must be in one of them; please type the command again with the exact name shown in the group.`,
    },
  };
}

// --- previews and replies -------------------------------------------------------------------------------------------------

export type ChangeAction = "class.setSlots" | "class.cancelSession" | "class.addBreak" | "class.setStartDate" | "class.setGv" | "class.setTa" | "class.setZoomLink" | "class.setSheet";

/** The title and the lines of a change, from the action's own arguments (so the approval shows what will run). */
export function describeChange(action: ChangeAction, a: Record<string, unknown>): { title: Bi; lines: Bi[] } {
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
          { vi: "Các buổi từ ngày đó theo lịch cũ được thay bằng buổi theo lịch mới; các buổi trước đó giữ nguyên.", en: "Sessions from that day on follow the new timetable; earlier sessions stay as they are." },
        ],
      };
    }
    case "class.cancelSession": {
      const d = dateText(String(a.date));
      const reason = typeof a.reason === "string" ? a.reason : "";
      return {
        title: { vi: `Hủy buổi học lớp ${cls} ngày ${d.vi}`, en: `Cancel the lesson of class ${cls} on ${d.en}` },
        lines: [
          ...(reason !== "" ? [{ vi: `Lý do: ${reason}`, en: `Reason: ${reason}` }] : []),
          { vi: "Buổi bị hủy không tính vào số buổi của đợt; các buổi khác giữ nguyên giờ.", en: "A cancelled session does not count in the cycle; other sessions keep their times." },
        ],
      };
    }
    case "class.addBreak": {
      const f = dateText(String(a.from));
      const t = dateText(String(a.to));
      const reason = typeof a.reason === "string" ? a.reason : "";
      return {
        title: { vi: `Lớp ${cls} nghỉ từ ${f.vi} đến ${t.vi}`, en: `Class ${cls} has a break from ${f.en} to ${t.en}` },
        lines: [
          ...(reason !== "" ? [{ vi: `Lý do: ${reason}`, en: `Reason: ${reason}` }] : []),
          { vi: "Các buổi trong đợt nghỉ bị hủy; các buổi khác giữ nguyên.", en: "Sessions in the break are cancelled; all others stay as they are." },
        ],
      };
    }
    case "class.setStartDate": {
      const d = dateText(String(a.startDate));
      const offset = typeof a.cycleOffset === "number" ? a.cycleOffset : undefined;
      return {
        title: { vi: `Ngày bắt đầu lớp ${cls}: ${d.vi}`, en: `Start date of class ${cls}: ${d.en}` },
        lines: offset !== undefined ? [{ vi: `Đếm buổi bắt đầu từ buổi ${offset + 1} của đợt.`, en: `Sessions are counted from session ${offset + 1} of the cycle.` }] : [],
      };
    }
    case "class.setGv":
      return { title: { vi: `GV lớp ${cls}: ${String(a.name ?? a.zaloId)}`, en: `Teacher of class ${cls}: ${String(a.name ?? a.zaloId)}` }, lines: [] };
    case "class.setTa":
      return a.ta === "bot"
        ? { title: { vi: `TA lớp ${cls}: bot`, en: `TA of class ${cls}: the bot` }, lines: [] }
        : { title: { vi: `TA lớp ${cls}: ${String(a.name ?? a.ta)}`, en: `TA of class ${cls}: ${String(a.name ?? a.ta)}` }, lines: [] };
    case "class.setZoomLink":
      return { title: { vi: `Link Zoom lớp ${cls}: ${String(a.url)}`, en: `Zoom link of class ${cls}: ${String(a.url)}` }, lines: [] };
    case "class.setSheet":
      return { title: { vi: `Bảng tính lớp ${cls}: ${String(a.sheetId)}`, en: `Spreadsheet of class ${cls}: ${String(a.sheetId)}` }, lines: [] };
  }
}

const trimmed = (b: Bi): Bi => ({ vi: b.vi.trim(), en: b.en.trim() });

/** The preview of a change: for the approval (`ask`) or as the trial-mode reply (`trial`). */
export function previewOf(templates: { both(name: string, data: Record<string, unknown>): Bi }, action: ChangeAction, a: Record<string, unknown>, how: "ask" | "trial"): Bi {
  const d = describeChange(action, a);
  return trimmed(templates.both("timetable-preview", { title: d.title, lines: d.lines, ask: how === "ask", trial: how === "trial" }));
}

/** What a change did, said in the control room and where it was asked. */
export function tellApplied(ctx: Ctx, actx: ActionCtx, action: ChangeAction, a: Record<string, unknown>, extra: Bi[]): ActionResult {
  const d = describeChange(action, a);
  const text = trimmed(ctx.templates.both("timetable-applied", { title: d.title, lines: extra }));
  const control = ctx.pack.pinned().controlGroupId;
  const r = actx.requester;
  if (control !== undefined) actx.send({ threadId: control, threadKind: "group", ...biText(text) });
  if (r.kind === "person" && r.threadId !== control) actx.send({ threadId: r.threadId, threadKind: r.threadId === r.zaloId ? "user" : "group", ...biText(text) });
  return biMessage(text);
}

/** Runs the change action (it asks for its approval) and says what happened. */
export async function submit(ctx: Ctx, actx: ActionCtx, p: { action: string; args: Record<string, unknown> }, nonce: string): Promise<ActionResult> {
  const out = await ctx.pack.run({ action: p.action, args: { ...p.args, nonce }, requester: actx.requester, reason: actx.reason });
  if (out.status === "awaiting_confirmation") {
    const code = out.askCode ?? "#A";
    return {
      ...biMessage({ vi: `{{Me}} đã đưa bản xem trước vào nhóm điều hành, chờ ban quản lý duyệt (${code}).`, en: `I have put the preview in the control group, waiting for the management's approval (${code}).` }),
      data: { askCode: out.askCode },
    };
  }
  if (out.messageVi !== undefined) return { messageVi: out.messageVi, ...(out.messageEn !== undefined ? { messageEn: out.messageEn } : {}) };
  return biMessage({ vi: "{{Me}} chưa làm được việc này; đã ghi lại để kiểm tra.", en: "I could not do this; it has been logged for checking." });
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
  const msgId = /^message (\S+)$/.exec(actx.reason)?.[1];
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

/** The AI reads a free-form request; any failure becomes a reply with the exact commands to type. */
export async function readWithAi(ctx: Ctx, text: string): Promise<{ ok: true; req: Request } | { ok: false; reply: Bi }> {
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
    return { ok: false, reply: typeOneOf({ vi: "{{Me}} chưa đọc được yêu cầu này (phần đọc câu tự do đang không trả lời).", en: "I could not read this request (the free-text reader is not answering)." }) };
  }
  const req = requestFromAi(answer, today, s.defaultDurationMin);
  if (!req) return { ok: false, reply: typeOneOf({ vi: "{{Me}} chưa hiểu yêu cầu này.", en: "I did not understand this request." }) };
  return { ok: true, req };
}

// --- applying a change ----------------------------------------------------------------------------------------------------

export const byOf = (r: Requester): string => (r.kind === "person" ? r.zaloId : r.kind);

/** The class, created with the feature's cycle length when it is new. */
export function ensureClass(ctx: Ctx, classId: string, by: string): ClassRecord {
  return ctx.pack.classes.get(classId) ?? ctx.pack.classes.upsert(classId, { cycleLength: settingsOf(ctx).cycleLength }, by);
}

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
    if (!c && !KNOWN_LEVEL.test(s.classId)) {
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
  const list = classId !== undefined ? [ctx.pack.classes.get(classId)].filter((c): c is ClassRecord => c !== undefined) : ctx.pack.classes.list({ status: "active" });
  if (list.length === 0) {
    return classId !== undefined
      ? { vi: `Chưa có lớp ${classId} trong lịch. Nhập lịch bằng lệnh như “${EXAMPLES.slots.vi}”.`, en: `Class ${classId} has no timetable yet. Enter one with a command like “${EXAMPLES.slots.en}”.` }
      : { vi: `Chưa có lớp nào trong lịch. Nhập lịch bằng lệnh như “${EXAMPLES.slots.vi}”.`, en: `No class has a timetable yet. Enter one with a command like “${EXAMPLES.slots.en}”.` };
  }
  const now = ctx.clock.now();
  const until = new Date(now.getTime() + settingsOf(ctx).horizonDays * 86_400_000);
  const classes = list.map((c) => {
    const lines: Bi[] = [];
    const slots = slotsText(currentSlots(ctx, c.id, today));
    lines.push({ vi: `Lịch: ${slots.vi}`, en: `Timetable: ${slots.en}` });
    if (c.startDate !== undefined) lines.push({ vi: `Bắt đầu: ${dateText(c.startDate).vi}`, en: `Started: ${dateText(c.startDate).en}` });
    lines.push(c.gvId !== undefined ? { vi: "GV: đã có", en: "Teacher: set" } : { vi: "GV: chưa có", en: "Teacher: not set" });
    lines.push(c.ta === "bot" ? { vi: "TA: bot", en: "TA: the bot" } : { vi: "TA: người", en: "TA: a person" });
    lines.push(c.zoomLink !== undefined ? { vi: `Link Zoom: ${c.zoomLink}`, en: `Zoom link: ${c.zoomLink}` } : { vi: "Link Zoom: chưa có", en: "Zoom link: not set" });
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

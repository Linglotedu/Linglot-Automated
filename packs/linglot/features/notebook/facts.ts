import { foldVi, vnDate, vnParts, type Bi } from "@linglot/core";
import { audienceFor, type Note, type NoteAudience, type NoteScope } from "../../src/domain/notes.js";
import { DAY, dayMonth } from "./model.js";

/**
 * Facts: what is so at the centre, for a level or for a class ("lớp B2 nghỉ Tết từ 25/1 đến 5/2"), kept by `NoteStore`. Here: where one holds,
 * until when, who may hear it, and how it is said.
 */

const two = (n: number): string => String(n).padStart(2, "0");

// --- scope: a class, a level or every class ---------------------------------------------------------------------------------

/** The classes a text names ("b2.2", "IE 9"), as their codes; never part of a longer token. */
export const classesIn = (text: string): string[] =>
  [...new Set([...foldVi(text).matchAll(/(?<![\p{L}\p{N}.])([abc][12]\.\d+|ie\s?\d+)(?![\p{L}\p{N}])/gu)].map((m) => (m[1] as string).replace(/\s+/gu, "").toUpperCase()))];

/** Whether two facts can be about the same thing: the newer one holds everywhere the older one does. */
export const covers = (now: NoteScope, before: NoteScope): boolean =>
  now.classId !== undefined ? before.classId === now.classId : now.level === undefined || before.level === now.level;

// --- the end date ------------------------------------------------------------------------------------------------------------

/** A date "25/1", "05-02", "5/2/2027" (not part of a class code or a longer number). */
const DATE_RE = /(?<![\p{L}\p{N}./-])(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?(?![\p{N}/-])/gu;

/** Only a date right after these words ends a note ("đến 5/2", "trước 10/1"). Any other date is part of what is said ("khai giảng 5/11", "áp dụng từ 1/12"). */
const ENDS = /(?:^|\s|\d)(?:đến|den|tới|toi|hết|het|trước|truoc|until|till|to|by|before|-|–)(?:\s+(?:hết|het|ngày|ngay|the end of))*\s*$/iu;

/**
 * When a fact stops being used, from its own words: the start of the day after the latest date they name ("từ 25/1 đến 5/2" → 06/02 at
 * 00:00), a date without a year being its next occurrence from today. Undefined when it names no date; `past` when the
 * latest date is already over (a year written out in the past).
 */
export function endInWords(text: string, now: Date): { at?: Date; past: boolean } {
  const today = vnParts(now);
  let latest: Date | undefined;
  for (const m of text.matchAll(DATE_RE)) {
    if (!ENDS.test(text.slice(0, m.index).normalize("NFC"))) continue;
    const d = Number(m[1]);
    const mo = Number(m[2]);
    if (d < 1 || d > 31 || mo < 1 || mo > 12) continue;
    let y: number;
    if (m[3] !== undefined) y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    else y = mo < today.m || (mo === today.m && d < today.d) ? today.y + 1 : today.y;
    const noon = vnParts(vnDate(y, mo, d, 12, 0));
    // 31/2 and the like are not dates.
    if (noon.d !== d || noon.m !== mo) continue;
    const end = vnDate(y, mo, d + 1, 0, 0);
    if (latest === undefined || end.getTime() > latest.getTime()) latest = end;
  }
  if (latest === undefined) return { past: false };
  return latest.getTime() <= now.getTime() ? { at: latest, past: true } : { at: latest, past: false };
}

/** dd/mm/yyyy of the last day a note is used (the day before it ends). */
export function lastDay(expiresAt: Date): string {
  const p = vnParts(new Date(expiresAt.getTime() - 1));
  return `${two(p.d)}/${two(p.m)}/${p.y}`;
}

/** The end of a note kept from an answer: `days` days from now, at the start of that day. */
export function endAfterDays(now: Date, days: number): Date {
  const p = vnParts(new Date(now.getTime() + days * DAY));
  return vnDate(p.y, p.m, p.d + 1, 0, 0);
}

// --- the audience ------------------------------------------------------------------------------------------------------------

/** Words that keep a note for the staff even when nothing forces it ("nội bộ", "chỉ cho giáo viên", "staff only"). */
const STAFF_WORDS = /\b(?:noi bo|chi (?:cho )?(?:nhan vien|giao vien|thay co|tro giang)|staff only|internal|teachers only)\b/u;

/**
 * Who may hear a fact and why: `staff` when its words are about fees, refunds, staff or complaints (always, whatever was
 * asked), when they say so, or when it is `internal` for another reason; `family` otherwise.
 */
export function audienceOf(text: string, o: { internal: boolean }): { audience: NoteAudience; forced: boolean } {
  if (audienceFor(text) === "staff") return { audience: "staff", forced: true };
  if (o.internal || STAFF_WORDS.test(foldVi(text))) return { audience: "staff", forced: false };
  return { audience: "family", forced: false };
}

// --- texts -------------------------------------------------------------------------------------------------------------------

export function scopeText(s: NoteScope): Bi {
  if (s.classId !== undefined) return { vi: `lớp ${s.classId}`, en: `class ${s.classId}` };
  if (s.level !== undefined) return { vi: `khối ${s.level}`, en: `${s.level} classes` };
  return { vi: "mọi lớp", en: "every class" };
}

export function audienceText(a: NoteAudience, forced = false): Bi {
  if (a === "family") return { vi: "trả lời được cả phụ huynh, học viên", en: "may answer parents and students" };
  return forced
    ? { vi: "chỉ nội bộ (có nhắc đến học phí, hoàn tiền, nhân sự hoặc khiếu nại, nên không bao giờ nói với gia đình)", en: "staff only (it mentions fees, refunds, staff or complaints, so it is never told to families)" }
    : { vi: "chỉ nội bộ", en: "staff only" };
}

export function untilText(expiresAt: Date | undefined): Bi {
  if (expiresAt === undefined) return { vi: "dùng đến khi có người bảo bỏ", en: "no end date, used until forgotten" };
  const d = lastDay(expiresAt);
  return { vi: `dùng đến hết ${d}`, en: `used until the end of ${d}` };
}

/** A fact's words, with the class or level it holds for when they do not say. */
export function placed(n: Note): string {
  const about = n.scope.classId ?? n.scope.level;
  return about === undefined || n.text.toUpperCase().includes(about) ? n.text : `${scopeText(n.scope).vi}: ${n.text}`;
}

/** One fact on one line: for colleagues only or not, when it was said (“tuần sau” counts from there) and until when it holds. */
export function factLine(n: Note, said = "dặn"): string {
  const rest = [...(n.audience === "staff" ? ["chỉ nội bộ"] : []), `${said} ${dayMonth(n.createdAt)}`, ...(n.expiresAt !== undefined ? [`đến hết ${lastDay(n.expiresAt)}`] : [])];
  return `${placed(n)} (${rest.join(", ")})`;
}

import { foldVi, vnDate, vnParts, type Bi, type FeatureCtx, type Requester } from "@linglot/core";
import { levelOf } from "../../src/domain/classes.js";
import { audienceFor, type Note, type NoteAudience, type NoteScope } from "../../src/domain/notes.js";
import type { LinglotServices } from "../../src/services.js";
import { seesAllClasses, visibleClasses } from "../../src/visible-classes.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "knowledge-notes";

const DAY = 86_400_000;
const two = (n: number): string => String(n).padStart(2, "0");

// --- scope: a class, a level or every class, read from the words ------------------------------------------------------------

/** A class code on folded text ("b2.2", "ie 9"), not inside a longer token. */
const CLASS_RE = /(?<![\p{L}\p{N}.])([abc][12]\.\d+|ie\s?\d+)(?![\p{L}\p{N}])/gu;
/** A level named as a group of classes ("lớp B2", "khối B2", "B2 classes"), never a class code ("B2.2"). */
const LEVEL_RE = [
  /\b(?:lop|khoi|cac lop|trinh do|level)\s+(a2|b1|b2|c1|ielts)(?!\.\d)(?![\p{L}\p{N}])/gu,
  /\b(a2|b1|b2|c1|ielts)\s+(?:classes|class|level)\b/gu,
];

export type ScopeRead = { ok: true; scope: NoteScope } | { ok: false; reply: Bi };

/**
 * Where a note holds, from its words and the class or level the model named (taken from the same words): one class, one
 * level, or every class. Two classes or two levels are asked back, never guessed; an unknown class is said so.
 */
export function scopeOf(ctx: Ctx, text: string, given: { classId?: string | undefined; level?: string | undefined }): ScopeRead {
  const t = foldVi(text);
  const classes = new Set([...t.matchAll(CLASS_RE)].map((m) => (m[1] as string).replace(/\s+/gu, "").toUpperCase()));
  if (given.classId !== undefined) classes.add(given.classId.toUpperCase());
  if (classes.size > 1) {
    const list = [...classes].join(", ");
    return {
      ok: false,
      reply: {
        vi: `Điều này nhắc đến nhiều lớp (${list}). {{You}} ghi mỗi lớp một điều, hoặc ghi cho cả khối, ví dụ “ghi nhớ: khối B2 nghỉ Tết từ 25/1 đến 5/2”, giúp {{me}} nhé. {{Me}} chưa lưu gì.`,
        en: `This names several classes (${list}). Please save one note per class, or one for the whole level, e.g. “remember: B2 classes are off for Tết from 25/1 to 5/2”. Nothing was saved.`,
      },
    };
  }
  const classId = [...classes][0];
  if (classId !== undefined) {
    if (!ctx.pack.classes.get(classId)) {
      return { ok: false, reply: { vi: `{{Me}} không thấy lớp ${classId}. {{You}} kiểm tra lại mã lớp giúp {{me}} nhé; {{me}} chưa lưu gì.`, en: `I cannot find class ${classId}. Please check the class code; nothing was saved.` } };
    }
    return { ok: true, scope: { classId } };
  }
  const levels = new Set(LEVEL_RE.flatMap((re) => [...t.matchAll(re)].map((m) => (m[1] as string).toUpperCase())));
  if (given.level !== undefined) levels.add(given.level.toUpperCase());
  if (levels.size > 1) {
    return {
      ok: false,
      reply: {
        vi: `Điều này nhắc đến nhiều khối (${[...levels].join(", ")}). {{You}} ghi mỗi khối một điều giúp {{me}} nhé; {{me}} chưa lưu gì.`,
        en: `This names several levels (${[...levels].join(", ")}). Please save one note per level; nothing was saved.`,
      },
    };
  }
  const level = [...levels][0];
  return { ok: true, scope: level !== undefined ? { level } : {} };
}

// --- the end date ------------------------------------------------------------------------------------------------------------

/** A date "25/1", "05-02", "5/2/2027" (not part of a class code or a longer number). */
const DATE_RE = /(?<![\p{L}\p{N}./-])(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?(?![\p{N}/-])/gu;

/** A date right after these words is when something starts, not when it ends ("áp dụng từ 1/12"). */
const STARTS = /(?:^|\s)(?:từ|tu|kể từ|ke tu|bắt đầu|bat dau|from|since|starting)(?:\s+(?:ngày|ngay))?\s*$/iu;

/**
 * When a note stops being used: the start of the day after the latest date its words name ("từ 25/1 đến 5/2" → 06/02 at
 * 00:00), a date without a year being its next occurrence from today. Undefined when it names no date; `past` when the
 * latest date is already over (a year written out in the past).
 */
export function endOf(text: string, now: Date): { at?: Date; past: boolean } {
  const today = vnParts(now);
  let latest: Date | undefined;
  for (const m of text.matchAll(DATE_RE)) {
    if (STARTS.test(text.slice(0, m.index).normalize("NFC"))) continue;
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
 * Who a note may answer and why: `staff` when its words are about fees, refunds, staff or complaints (always, whatever was
 * asked), when they say so, or when chuyên môn saved it (a teaching note); `family` otherwise.
 */
export function audienceOf(text: string, o: { teachingOnly: boolean }): { audience: NoteAudience; forced: boolean } {
  if (audienceFor(text) === "staff") return { audience: "staff", forced: true };
  if (o.teachingOnly || STAFF_WORDS.test(foldVi(text))) return { audience: "staff", forced: false };
  return { audience: "family", forced: false };
}

/** True when the person saves notes as chuyên môn only (no BQL or admin role): their notes stay with the staff. */
export function teachingOnly(ctx: Ctx, r: Requester): boolean {
  if (r.kind !== "person") return false;
  const roles = ctx.directory.rolesOf(r.zaloId).map((x) => x.role);
  return !roles.some((x) => x === "bql" || x === "admin");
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
  if (expiresAt === undefined) return { vi: "không có hạn, dùng đến khi bỏ", en: "no end date, used until forgotten" };
  const d = lastDay(expiresAt);
  return { vi: `dùng đến hết ${d}`, en: `used until the end of ${d}` };
}

/** One line of the list: number, scope, audience, end, and the words. */
export function noteLine(n: Note): Bi {
  const s = scopeText(n.scope);
  const a = audienceText(n.audience);
  const u = untilText(n.expiresAt);
  return { vi: `- Số ${n.id} (${s.vi}; ${a.vi}; ${u.vi}): “${n.text}”`, en: `- No. ${n.id} (${s.en}; ${a.en}; ${u.en}): “${n.text}”` };
}

// --- which notes a person may read -------------------------------------------------------------------------------------------

/**
 * The notes in use that a staff member may read: all of them for the management and chuyên môn; for a GV or TA, those of
 * their classes, their classes' levels and the whole centre.
 */
export function notesFor(ctx: Ctx, r: Requester, at: Date): Note[] {
  const active = ctx.pack.notes.active(at);
  if (seesAllClasses(ctx, r)) return active;
  const mine = visibleClasses(ctx, r);
  const levels = new Set<string>(
    mine.flatMap((c) => {
      const l = ctx.pack.classes.get(c)?.level ?? levelOf(c);
      return l === undefined ? [] : [l];
    }),
  );
  return active.filter((n) => (n.scope.classId !== undefined ? mine.includes(n.scope.classId) : n.scope.level !== undefined ? levels.has(n.scope.level) : true));
}

import { biText, foldVi, type Bi, type IncomingEvent } from "@linglot/core";
import { givenName, talksWithFamilies } from "../../src/common.js";
import { familySendAt } from "../../src/conversation/handoff.js";
import type { GradedPage } from "../../src/domain/gradings.js";
import { normalizeAnswer, normalizeLabel } from "../../src/domain/scoring.js";
import type { Submission } from "../../src/domain/submissions.js";
import { FEATURE_ID, isStaff, modeOf, reopen, selfToStudent, settingsOf, settled, type Ctx } from "./engine.js";
import { tellLateAnswer } from "./flow.js";
import { kindName, labelOf, nameOf } from "./work.js";

/**
 * What Vinh asks the student about their own work (BS-1 §8): an answer he cannot read ("câu 2 em viết 1999 hay 1995?"), or a
 * new photo of a blurred page. One question per piece of work, in the private group, and only in a class where he answers families. The
 * answer starts the 30 minutes again; with none after `childAnswerHours` the page goes to the teachers as he marked it.
 */

/** At most this many unclear answers are asked about; of the others only the teachers hear. */
const MAX_ASKED = 3;

type Label = { page?: number; exercise: string; item: string };
export type Asked = Label & { answer: string; other?: string };
export type Said = Label & { answer: string };
type Row = { submission_id: string; thread_id: string; photo: number; items_json: string; answers_json: string; asked_at: string; closed_at: string | null; told_at: string | null };

const rowOf = (ctx: Ctx, submissionId: string): Row | undefined => ctx.db.prepare("SELECT * FROM f_grading_questions WHERE submission_id = ?").get(submissionId) as Row | undefined;

/** What the student said about this work so far. */
export const saidOf = (ctx: Ctx, submissionId: string): Said[] => JSON.parse(rowOf(ctx, submissionId)?.answers_json ?? "[]") as Said[];

/** Until when the work waits for the student; undefined when nothing is asked, or everything was answered. */
export function waitsUntil(ctx: Ctx, submissionId: string, classId: string): Date | undefined {
  const r = rowOf(ctx, submissionId);
  return r === undefined || r.closed_at !== null ? undefined : new Date(Date.parse(r.asked_at) + settingsOf(ctx, classId).childAnswerHours * 3_600_000);
}

/** The page went to the teachers: what the student says from now on changes nothing by itself. */
export function closeQuestion(ctx: Ctx, submissionId: string): void {
  ctx.db.prepare("UPDATE f_grading_questions SET closed_at = ? WHERE submission_id = ? AND closed_at IS NULL").run(ctx.clock.now().toISOString(), submissionId);
}

/** Once a minute: a question nobody answered in `childAnswerHours` is closed. */
export function closeExpired(ctx: Ctx): void {
  const open = ctx.db.prepare("SELECT q.submission_id, s.class_id FROM f_grading_questions q JOIN p_linglot_submissions s ON s.id = q.submission_id WHERE q.closed_at IS NULL").all() as { submission_id: string; class_id: string }[];
  const now = ctx.clock.now().getTime();
  for (const r of open) if ((waitsUntil(ctx, r.submission_id, r.class_id)?.getTime() ?? Infinity) <= now) closeQuestion(ctx, r.submission_id);
}

/** The new photo carries the question on: what was answered stays, an open question is asked again about the whole work. */
export function moveQuestion(ctx: Ctx, from: string, to: string): void {
  const r = rowOf(ctx, from);
  if (r !== undefined && r.answers_json !== "[]" && r.closed_at !== null && rowOf(ctx, to) === undefined) ctx.db.prepare("UPDATE f_grading_questions SET submission_id = ? WHERE submission_id = ?").run(to, from);
  else ctx.db.prepare("DELETE FROM f_grading_questions WHERE submission_id = ?").run(from);
}

/** The student's private group, when Vinh may write there (any confirmed one in trial mode: the message is a draft). */
function familyThread(ctx: Ctx, studentId: string): string | undefined {
  const f = ctx.pack.families.familyOf(studentId);
  return f !== undefined && (modeOf(ctx) === "shadow" || ctx.pack.families.isOn(studentId)) ? f.threadId : undefined;
}

/** True when the student was asked (now or before); in trial mode the question is a draft and counts as asked. */
function ask(ctx: Ctx, sub: Submission, b: Bi, o: { photo: boolean; items: Asked[] }): boolean {
  const threadId = familyThread(ctx, sub.studentId);
  if (threadId === undefined) return false;
  if (rowOf(ctx, sub.id) !== undefined) return true;
  const now = ctx.clock.now();
  const at = familySendAt(ctx, now);
  const key = `${FEATURE_ID}:${o.photo ? "photo" : "ask"}:${sub.classId}:${sub.id}`;
  const sent = ctx.send({ threadId, threadKind: "group", ...biText(b) }, { idempotencyKey: key, priority: 1, ...(at ? { notBefore: at } : {}) });
  // A draft asked nobody, so nothing waits for an answer.
  if (sent.dropped || modeOf(ctx, sub.classId) === "shadow") return !sent.dropped;
  ctx.db
    .prepare("INSERT OR IGNORE INTO f_grading_questions (submission_id, thread_id, photo, items_json, send_key, asked_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(sub.id, threadId, o.photo ? 1 : 0, JSON.stringify(o.items), key, (at ?? now).toISOString());
  return true;
}

/** A photo that cannot be read: the student is asked to take it again. False when they could not be asked, or he answers no family: the teachers hear of it. */
export function askPhoto(ctx: Ctx, sub: Submission, problems: Bi[]): boolean {
  return problems.length > 0 && talksWithFamilies(ctx.pack, sub.classId) && ask(ctx, sub, ctx.templates.both("page-problem", { self: selfToStudent(ctx), name: givenName(nameOf(ctx, sub.studentId)), lines: problems }), { photo: true, items: [] });
}

/** Two readings stand in alphabetical order: `answer` is the right one when either is, and coming first would tell. */
const questionText = (a: Asked): Bi => {
  const l = labelOf(a);
  const [one, two] = [a.answer, a.other ?? ""].filter((x) => x.trim() !== "").sort();
  if (two !== undefined) return { vi: `${l.vi} em viết “${one}” hay “${two}”?`, en: `${l.en}: did you write “${one}” or “${two}”?` };
  if (one !== undefined) return { vi: `${l.vi} có phải em viết “${one}” không?`, en: `${l.en}: did you write “${one}”?` };
  return { vi: `${l.vi} em viết gì vậy?`, en: `${l.en}: what did you write?` };
};

/** Answers read unclearly: the student is asked about them. */
export function askUnclear(ctx: Ctx, sub: Submission, pages: readonly GradedPage[], kind: "workbook" | "supplementary"): void {
  const items = pages
    .flatMap((p) => (p.page === undefined ? [] : p.items.filter((i) => i.unclear === true).map((i): Asked => ({ page: p.page as number, exercise: i.exercise, item: i.item, answer: i.answer, ...(i.other !== undefined ? { other: i.other } : {}) }))))
    .slice(0, MAX_ASKED);
  if (items.length === 0 || !talksWithFamilies(ctx.pack, sub.classId)) return;
  const b = ctx.templates.both("ask-item", { self: selfToStudent(ctx), name: givenName(nameOf(ctx, sub.studentId)), kind: kindName(kind), one: items.length === 1, many: items.length > 1, questions: items.map(questionText) });
  ask(ctx, sub, b, { photo: false, items });
}

// --- the student's answer ---------------------------------------------------------------------------------------------------

const YES_RE = /^(?:(?:da|vang|dung|phai|uh?|ok|yes|yep|roi|a|thay|co|em|the)[\s,.!]*)+$/u;
const BLANK_RE = /\b(?:bo trong|de trong|chua lam|khong lam|chua viet|left it blank|blank)\b/u;
/** "em viết là X", "đáp án X", "câu 2 là X", "X ạ" after a label: the words that say what was written. */
const WROTE_RE = /(?:^|\s)(?:viet|ghi|chon|dien|khoanh|wrote|la|is|:)\s*(?:la\s+)?["“'‘]?(\S.{0,60}?)["”'’]?(?:\s+(?:a|nhe|nha|thay|co|do|day))*[\s.!]*$/u;
const LABEL_RE = /(?:\b(?:bai|exercise|ex)\.?\s*(\d{1,3}[a-h]?)\W{0,3})?\b(?:cau|item|question|q)\.?\s*(\d{1,3}[a-h]?)\b/gu;

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
/** The reading stands in the text as whole words. */
const holds = (text: string, reading: string): boolean => {
  const r = normalizeAnswer(reading);
  return r !== "" && new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped(r)}(?:$|[^\\p{L}\\p{N}])`, "u").test(text);
};

/** What one stretch of the student's words says about one item; undefined when it does not say it plainly. */
function readOne(words: string, a: Asked, sure: boolean): string | undefined {
  const text = normalizeAnswer(words);
  const folded = foldVi(words).trim();
  const options = [a.answer, ...(a.other !== undefined ? [a.other] : [])].filter((x) => x.trim() !== "");
  const hits = options.filter((x) => holds(text, x));
  // "went" inside "went there": the longer reading is the one written.
  const [one, two] = hits;
  const hit = hits.length === 1 ? one : one === undefined || two === undefined ? undefined : holds(normalizeAnswer(one), two) ? one : holds(normalizeAnswer(two), one) ? two : undefined;
  if (hit !== undefined) return /\b(?:khong phai|not)\b/u.test(folded) ? undefined : hit;
  if (hits.length > 1) return undefined;
  if (BLANK_RE.test(folded)) return "";
  if (options.length === 1 && a.other === undefined && YES_RE.test(folded)) return options[0];
  if (!sure || words.includes("?")) return undefined;
  const m = WROTE_RE.exec(folded);
  if (!m?.[1]) return undefined;
  // Cut from the words as typed: folding keeps one character per character after NFC.
  const nfc = words.normalize("NFC").trim();
  if (nfc.length !== folded.length) return undefined;
  const start = folded.lastIndexOf(m[1]);
  return nfc.slice(start, start + m[1].length).trim();
}

/** The answers a message gives to the open questions. `quoted`: it replies to Vinh's question. */
export function readAnswers(words: string, asked: readonly Asked[], quoted: boolean): Said[] {
  const nfc = words.normalize("NFC");
  const folded = foldVi(nfc);
  const marks = nfc.length === folded.length ? [...folded.matchAll(LABEL_RE)] : [];
  const out: Said[] = [];
  for (const a of asked) {
    const at = marks.findIndex((m) => normalizeLabel(m[2] ?? "") === normalizeLabel(a.item) && (m[1] === undefined || normalizeLabel(m[1]) === normalizeLabel(a.exercise)));
    if (marks.length > 0 && at === -1) continue;
    const from = at === -1 ? 0 : (marks[at]?.index ?? 0) + (marks[at]?.[0].length ?? 0);
    const part = at === -1 ? nfc : nfc.slice(from, marks[at + 1]?.index ?? nfc.length);
    // Without a label, words count for one question only when they can be about no other.
    const others = asked.filter((x) => x !== a);
    if (at === -1 && others.some((x) => readOne(part, x, false) !== undefined && readOne(part, a, false) !== undefined && [a.answer, a.other].some((r) => r !== undefined && [x.answer, x.other].includes(r)))) continue;
    const said = readOne(part, a, at !== -1 || (quoted && asked.length === 1) || (asked.length === 1 && /\b(?:viet|ghi|chon|dien|khoanh)\b/u.test(foldVi(part))));
    if (said !== undefined) out.push({ ...(a.page !== undefined ? { page: a.page } : {}), exercise: a.exercise, item: a.item, answer: said });
  }
  return out;
}

const same = (a: Label, b: Label): boolean => a.page === b.page && a.exercise === b.exercise && a.item === b.item;

/** An answer this long after the question is ordinary talk. */
const LATE_MS = 7 * 86_400_000;

/**
 * A message in a private group about a question of Vinh's. While it is open, what it answers is kept; once every answer is there the
 * work is marked again. Once it is closed, or when a teacher changed the marking meanwhile, the marking stays as it is and the
 * teachers are told the student's words, once.
 */
export function onFamilyWords(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off" || e.text === undefined || e.text.length > 500 || e.fromSelf === true) return;
  const rows = ctx.db.prepare("SELECT * FROM f_grading_questions WHERE thread_id = ? AND photo = 0 AND told_at IS NULL AND asked_at >= ? ORDER BY closed_at IS NOT NULL, asked_at").all(e.threadId, new Date(e.at.getTime() - LATE_MS).toISOString()) as Row[];
  if (rows.length === 0) return;
  const classId = ctx.pack.families.childOf(e.threadId)?.classId;
  if (classId === undefined || isStaff(ctx, e.senderId, classId)) return;
  for (const r of rows) {
    const asked = JSON.parse(r.items_json) as Asked[];
    const before = JSON.parse(r.answers_json) as Said[];
    const open = asked.filter((a) => !before.some((s) => same(s, a)));
    const now = readAnswers(e.text, open, e.quote !== undefined);
    if (now.length === 0) continue;
    const said = [...before, ...now];
    const all = asked.every((a) => said.some((s) => same(s, a)));
    const at = ctx.clock.now().toISOString();
    const g = ctx.pack.gradings.forSubmission(r.submission_id);
    if (r.closed_at !== null || (g !== undefined && settled(g))) {
      // Not kept as an answer: a later marking (a fixed key) must not use it without a teacher's word.
      ctx.db.prepare("UPDATE f_grading_questions SET told_at = ?, closed_at = COALESCE(closed_at, ?) WHERE submission_id = ?").run(at, at, r.submission_id);
      if (g) tellLateAnswer(ctx, g, now, e.text);
      return;
    }
    ctx.db.prepare("UPDATE f_grading_questions SET answers_json = ?, closed_at = ? WHERE submission_id = ?").run(JSON.stringify(said), all ? at : null, r.submission_id);
    if (all) reopen(ctx, r.submission_id);
    return;
  }
}

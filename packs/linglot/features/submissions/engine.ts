import { isPage, pagesOf } from "../../src/media/pages.js";
import { z } from "zod";
import {
  biText,
  fillPersona,
  foldVi,
  isoWeekVn,
  MediaError,
  personaOf,
  vnDate,
  type AttachmentRef,
  type Bi,
  type FeatureCtx,
  type IncomingEvent,
  type Mode,
} from "@linglot/core";
import { addDays } from "../../src/domain/calendar.js";
import type { AssignmentKind } from "../../src/domain/events.js";
import { BOOK_KINDS } from "../../src/domain/submissions.js";
import { mondayOfIsoWeek, type Assignment } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import type { SubmissionsSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "submissions";
export const CLASSIFY_PROMPT = "submission-classify";

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const MIN = 60_000;
/** A child's answer to "which book is it?" is read for this long. */
const BOOK_ANSWER_MS = 24 * 60 * MIN;

/** Roles that make a person staff wherever they write: their photos are never a student's homework. */
const STAFF_ROLES = new Set(["admin", "bql", "chuyen_mon", "gv", "ta", "staff"]);
/** Family threads: the student's private group and a 1-1 class group. */
const FAMILY_KINDS = new Set(["private", "one_to_one"]);
/** Kinds handed in as a result screenshot (scores-capture reads the score); the others are pages. */
export const SCREEN_KINDS: readonly AssignmentKind[] = ["k12", "shadowing"];
/** Kinds handed in as pages, in the order the rules prefer when two are equally near ("workbook photos on/after the session"). */
export const PAGE_KINDS: readonly AssignmentKind[] = ["workbook", "notebook", "workbook_fix", "writing_fix", "summary", "supplementary", "test"];
const KIND_ORDER: readonly AssignmentKind[] = [...PAGE_KINDS, ...SCREEN_KINDS];

/** How sure the rules are, by what they saw. Below `minConfidence` (0.7) the vision tier decides when there is a choice. */
const SURE = { named: 0.9, onlyOne: 0.8, nearestOfItsKind: 0.75, unsure: 0.6, screenshot: 0.5, nothing: 0.5 } as const;

// --- who handed the work in ------------------------------------------------------------------------------------------------

/**
 * The student a message's photos are from, and what the bot may do about it:
 * - a family group (private or 1-1) a person confirmed: its student, whoever of the family sent it (a parent's phone counts
 *   for the child); 👍 and, when a page cannot be read, one line there;
 * - a family group not confirmed yet: its automatic match, recorded for internal tracking only (no reaction, no text: M23);
 * - a class main group: the student of the one confirmed family group of that class the sender belongs to; 👍, no text.
 * Staff (any staff role, or the class's GV or TA) and the account itself never hand in homework.
 */
export type Source = { studentId: string; classId: string; react: boolean; mayWrite: boolean };

export function sourceOf(ctx: Ctx, e: IncomingEvent): Source | undefined {
  if (e.kind !== "message" || e.threadKind !== "group" || e.fromSelf === true || filesOf(e).length === 0) return undefined;
  const g = ctx.directory.group(e.threadId);
  if (!g?.active || g.classId === undefined) return undefined;
  if (ctx.directory.rolesOf(e.senderId).some((r) => STAFF_ROLES.has(r.role)) || ctx.pack.people.isStaffOf(e.senderId, g.classId)) return undefined;
  if (FAMILY_KINDS.has(g.kind)) {
    const child = ctx.pack.families.childOf(e.threadId);
    if (child) return { ...child, react: true, mayWrite: true };
    return g.subjectId === undefined ? undefined : { studentId: g.subjectId, classId: g.classId, react: false, mayWrite: false };
  }
  if (g.kind !== "main") return undefined;
  const classId = g.classId;
  const children = ctx.directory
    .groupsOfClass(classId)
    .filter((f) => f.active && FAMILY_KINDS.has(f.kind) && ctx.directory.memberRole(f.zaloId, e.senderId) !== null)
    .flatMap((f) => {
      const c = ctx.pack.families.childOf(f.zaloId);
      return c?.classId === classId ? [c.studentId] : [];
    });
  const unique = [...new Set(children)];
  return unique.length === 1 ? { studentId: unique[0] as string, classId, react: true, mayWrite: false } : undefined;
}

/** The photos and files of a message (links, videos and voice notes are not homework pages). */
export const filesOf = (e: Pick<IncomingEvent, "attachments">): AttachmentRef[] => e.attachments.filter((a) => a.kind === "photo" || a.kind === "file");

// --- what the work is ------------------------------------------------------------------------------------------------------

/**
 * "Vở chữa …", the books corrections are copied into. Read with its accents, for without them "chữa" is also "chưa" (not yet);
 * a text typed without any counts only in the fixed forms "vo chua", "chep chua".
 */
function correctionsSaid(text: string): boolean {
  const t = text.normalize("NFC").toLowerCase();
  return /chữa/u.test(t) || (foldVi(t) === t && /\b(?:vo (?:chep )?chua|chep chua)\b/u.test(t));
}

/** Every kind a text names: "K12", "TAK12", "shadowing", "vở ghi", "workbook", "tóm tắt", "vở chữa Workbook", "vở chữa bài viết". */
export function kindsIn(text: string | undefined): AssignmentKind[] {
  if (!text) return [];
  const f = foldVi(text);
  const out: AssignmentKind[] = [];
  const fix = correctionsSaid(text);
  if (/\b(?:ta\s?)?k\s?12\b/u.test(f)) out.push("k12");
  if (/\bshadow(?:ing)?\b/u.test(f)) out.push("shadowing");
  if (/\bvo ghi\b|\bnotebook\b|\bghi chep\b/u.test(f) || (!fix && /\b(?:anh|chup|trang) vo\b/u.test(f))) out.push("notebook");
  if (/\btom tat\b|\bsummary\b/u.test(f) && !fix) out.push("summary");
  if (/\bworkbook\b|\bwb\b|\bsach bai tap\b/u.test(f)) out.push(fix ? "workbook_fix" : "workbook");
  if (fix && /\bbai viet\b|\bwriting\b|\btom tat\b|\bsummary\b/u.test(f)) out.push("writing_fix");
  return out;
}

/** The kind a caption names. */
export const captionKind = (text: string | undefined): AssignmentKind | undefined => kindsIn(text)[0];

/** "Vở chữa ạ": a corrections book, and the caption does not say which. */
const unclearBook = (text: string | undefined): boolean => text !== undefined && correctionsSaid(text) && kindsIn(text).length === 0;

/** A phone screenshot rather than a photo of paper, by its file name ("Screenshot_…", "ảnh chụp màn hình"). */
export function looksLikeScreenshot(atts: AttachmentRef[]): boolean {
  return atts.some((a) => a.name !== undefined && /screen\s?shot|chup man hinh|^scr[_-]/u.test(foldVi(a.name)));
}

/** The ISO week before `isoWeek`. */
function previousIsoWeek(isoWeek: string): string {
  const [y, m, d] = addDays(mondayOfIsoWeek(isoWeek), -7).split("-").map(Number) as [number, number, number];
  return isoWeekVn(vnDate(y, m, d, 12));
}

/**
 * The class's assignments that work received at `at` is for: those of the week it is sent in (work after Sunday's close
 * stays in that week and counts as not done, it does not move on). Work never goes to a closed week by guesswork.
 * `earlier`: also last week's, for the vision tier alone, which may see that the pages are plainly that week's; such work
 * counts as late and never makes that week done.
 */
export function openAssignments(ctx: Ctx, classId: string, at: Date, o: { earlier?: boolean } = {}): Assignment[] {
  const now = isoWeekVn(at);
  const weeks = o.earlier === true ? [previousIsoWeek(now), now] : [now];
  return weeks.flatMap((w) => ctx.pack.weeks.assignments(classId, w));
}

/** Nearest due time first; equally near, the kind order (workbook first). */
function nearest(list: Assignment[], at: Date): Assignment[] {
  const t = at.getTime();
  return [...list].sort((a, b) => Math.abs(a.dueAt.getTime() - t) - Math.abs(b.dueAt.getTime() - t) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
}

/**
 * `mayBeScreen`: no caption and no screenshot-style file name, while a TAK12 or shadowing result is still open for the
 * student. The photo could be that screenshot as easily as a page, so the vision tier decides whatever the confidence.
 */
export type Guess = { kind?: AssignmentKind; kindNamed: boolean; assignment?: Assignment; confidence: number; options: Assignment[]; mayBeScreen?: boolean };

/**
 * The rules' reading (feature design §4.1, cheapest first): a caption naming the kind (a TAK12 or shadowing result, "vở",
 * "workbook") picks the nearest assignment of that kind; a screenshot without a caption is left to the vision tier; pages
 * go to the nearest page assignment by due date and kind order, but while a TAK12 or shadowing result is still open the
 * page reading stays below `minConfidence` and the vision tier decides (an uncaptioned screenshot is not a workbook page).
 * Assignments the student already handed something in for are passed over while another is open. `options` are what the
 * vision tier may choose from.
 */
export function guess(ctx: Ctx, src: Source, text: string | undefined, atts: AttachmentRef[], at: Date): Guess {
  const all = openAssignments(ctx, src.classId, at);
  const done = new Set(
    ctx.pack.submissions
      .forWeek(src.classId, isoWeekVn(at))
      .filter((s) => s.studentId === src.studentId && s.assignmentId !== undefined)
      .map((s) => s.assignmentId as string),
  );
  const open = (list: Assignment[]): Assignment[] => {
    const left = list.filter((a) => !done.has(a.id));
    return left.length > 0 ? left : list;
  };
  const named = captionKind(text);
  if (named !== undefined) {
    const pick = nearest(open(all.filter((a) => a.kind === named)), at)[0];
    return { kind: named, kindNamed: true, ...(pick ? { assignment: pick } : {}), confidence: SURE.named, options: all };
  }
  if (unclearBook(text)) {
    const books = open(all.filter((a) => a.kind === "workbook_fix" || a.kind === "writing_fix"));
    const kinds = new Set(books.map((a) => a.kind));
    const pick = nearest(books, at)[0];
    // One corrections book set this week: it is that one. Two: the vision tier looks, and the child is asked when it cannot tell.
    if (pick) return { kind: pick.kind, kindNamed: kinds.size === 1, assignment: pick, confidence: kinds.size === 1 ? SURE.onlyOne : SURE.unsure, options: all };
  }
  if (looksLikeScreenshot(atts)) return { kindNamed: false, confidence: SURE.screenshot, options: all };
  const pages = nearest(open(all.filter((a) => PAGE_KINDS.includes(a.kind))), at);
  const top = pages[0];
  if (!top) return { kindNamed: false, confidence: SURE.nothing, options: all };
  // A page of one book looks like a page of another.
  const books = BOOK_KINDS.includes(top.kind) && new Set(pages.filter((a) => BOOK_KINDS.includes(a.kind)).map((a) => a.kind)).size > 1;
  const byPages = books ? SURE.unsure : pages.length === 1 ? SURE.onlyOne : pages.filter((a) => a.kind === top.kind).length === 1 ? SURE.nearestOfItsKind : SURE.unsure;
  const screenOpen = all.some((a) => SCREEN_KINDS.includes(a.kind) && !done.has(a.id));
  if (screenOpen) return { kind: top.kind, kindNamed: false, assignment: top, confidence: Math.min(byPages, SURE.unsure), options: all, mayBeScreen: true };
  return { kind: top.kind, kindNamed: false, assignment: top, confidence: byPages, options: all };
}

// --- the observer ----------------------------------------------------------------------------------------------------------

type BurstRow = {
  submission_id: string;
  student_id: string;
  class_id: string;
  thread_id: string;
  first_msg_id: string;
  kind: string | null;
  kind_named: number;
  needs_vision: number;
  may_write: number;
  last_at: string;
  state: string;
  outcome: string | null;
};

const settingsOf = (ctx: Ctx, classId: string): SubmissionsSettings => ctx.settings.get<SubmissionsSettings>(classId);

/**
 * Photos or files from a student's side during an active class: one submission per burst (photos within `burstMinutes`
 * of the last one), recorded at once with the rules' reading, and 👍 on the first message where the family may see it.
 * The burst is finished by the tick once it has been quiet (vision tier when unsure, the screenshot hand-off). Every
 * mode but off records; in shadow the reaction is a draft.
 */
export function onMedia(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off") return;
  const src = sourceOf(ctx, e);
  if (!src) return;
  const cls = ctx.pack.classes.get(src.classId);
  if (cls?.status !== "active") return;
  if (ctx.db.prepare("SELECT 1 FROM f_submissions_media WHERE msg_id = ?").get(e.msgId) !== undefined) return;
  const atts = filesOf(e);
  const set = settingsOf(ctx, src.classId);
  const named = captionKind(e.text);
  const burst = ctx.db
    .prepare("SELECT * FROM f_submissions_bursts WHERE student_id = ? AND thread_id = ? AND last_at >= ? ORDER BY last_at DESC LIMIT 1")
    .get(src.studentId, e.threadId, new Date(e.at.getTime() - set.burstMinutes * MIN).toISOString()) as BurstRow | undefined;
  const joins = burst !== undefined && (named === undefined || burst.kind_named === 0 || burst.kind === named);
  if (burst && joins) {
    ctx.pack.submissions.addMedia(burst.submission_id, atts.map((a) => a.refId));
    ctx.db.prepare("INSERT INTO f_submissions_media (msg_id, submission_id, attachments_json, at) VALUES (?, ?, ?, ?)").run(e.msgId, burst.submission_id, JSON.stringify(atts), e.at.toISOString());
    // A caption on a later photo of the burst ("K12 đây ạ") still tells what the burst is: the submission moves to the
    // nearest assignment of that kind, and the vision tier is no longer needed.
    if (named !== undefined && burst.kind_named === 0) {
      const g = guess(ctx, src, e.text, atts, e.at);
      if (g.assignment) ctx.pack.submissions.reclassify(burst.submission_id, { assignmentId: g.assignment.id, isoWeek: g.assignment.isoWeek, classifiedBy: "rule", confidence: g.confidence });
      ctx.db.prepare("UPDATE f_submissions_bursts SET last_at = ?, kind = ?, kind_named = 1, needs_vision = 0 WHERE submission_id = ?").run(e.at.toISOString(), named, burst.submission_id);
    } else {
      ctx.db.prepare("UPDATE f_submissions_bursts SET last_at = ? WHERE submission_id = ?").run(e.at.toISOString(), burst.submission_id);
    }
    return;
  }
  const g = guess(ctx, src, e.text, atts, e.at);
  const sub = ctx.pack.submissions.record({
    studentId: src.studentId,
    classId: src.classId,
    isoWeek: g.assignment?.isoWeek ?? isoWeekVn(e.at),
    ...(g.assignment ? { assignmentId: g.assignment.id } : {}),
    mediaIds: atts.map((a) => a.refId),
    receivedAt: e.at,
    sourceMsgId: e.msgId,
    classifiedBy: "rule",
    confidence: g.confidence,
  });
  const needsVision = (g.confidence < set.minConfidence || g.mayBeScreen === true) && g.options.length > 0;
  ctx.db
    .prepare(
      "INSERT INTO f_submissions_bursts (submission_id, student_id, class_id, thread_id, first_msg_id, kind, kind_named, needs_vision, may_write, last_at, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')",
    )
    .run(sub.id, src.studentId, src.classId, e.threadId, e.msgId, g.kind ?? null, g.kindNamed ? 1 : 0, needsVision ? 1 : 0, src.mayWrite ? 1 : 0, e.at.toISOString());
  ctx.db.prepare("INSERT INTO f_submissions_media (msg_id, submission_id, attachments_json, at) VALUES (?, ?, ?, ?)").run(e.msgId, sub.id, JSON.stringify(atts), e.at.toISOString());
  if (src.react) ctx.react(e.ref, "👍", { idempotencyKey: `${FEATURE_ID}:react:${src.classId}:${e.msgId}` });
}

// --- the tick: finishing a burst -------------------------------------------------------------------------------------------

const attachmentsOf = (ctx: Ctx, submissionId: string): AttachmentRef[] =>
  (ctx.db.prepare("SELECT attachments_json FROM f_submissions_media WHERE submission_id = ? ORDER BY at, rowid").all(submissionId) as { attachments_json: string }[]).flatMap(
    (r) => JSON.parse(r.attachments_json) as AttachmentRef[],
  );

/** dd/mm of a Vietnam instant. */
function ddmm(d: Date): string {
  const v = new Date(d.getTime() + 7 * 3_600_000);
  return `${String(v.getUTCDate()).padStart(2, "0")}/${String(v.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** One line in the family's thread asking for clearer pages (or the files again); never in a main group, once per submission. */
function askAgain(ctx: Ctx, row: BurstRow): void {
  if (row.may_write !== 1) return;
  const b = ctx.templates.both("unreadable", {});
  ctx.send({ threadId: row.thread_id, threadKind: "group", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:unreadable:${row.class_id}:${row.submission_id}` });
}

type Vision = { outcome: string; kind?: AssignmentKind; neat?: boolean };

const zLook = (choices: string[]) => z.object({ choice: z.enum(choices as [string, ...string[]]), confidence: z.number().min(0).max(1), neat: z.boolean().nullish() });

/**
 * The vision tier looks at the first `visionPages` photos with the class's open assignments as the only options (plus
 * "which-book", "unreadable" and "none"), and says whether a notebook is neat. A sure choice sets the assignment
 * (`classifiedBy: "ai"`); "unreadable" asks the family once for clearer pages; a download that fails asks for the files
 * again. Anything else keeps the rules' reading. `place: false`: the caption said what it is, only the neatness is read.
 * Never throws.
 */
async function vision(ctx: Ctx, row: BurstRow, o: { place: boolean }): Promise<Vision> {
  const sub = ctx.pack.submissions.get(row.submission_id);
  if (!sub) return { outcome: "gone" };
  const set = settingsOf(ctx, row.class_id);
  const options = openAssignments(ctx, row.class_id, sub.receivedAt, { earlier: true });
  if (options.length === 0) return { outcome: "no-options" };
  const images: string[] = [];
  let failed = 0;
  for (const a of attachmentsOf(ctx, row.submission_id).slice(0, set.visionPages)) {
    try {
      const f = await ctx.media.get(a);
      if (f.mime.startsWith("image/")) images.push(f.path);
      else images.push(...(await pagesOf([f], { maxPdfPages: 1 })).filter(isPage).map((p) => p.path));
    } catch (err) {
      if (!(err instanceof MediaError)) throw err;
      failed++;
    }
  }
  if (images.length === 0) {
    if (failed > 0 && o.place) {
      askAgain(ctx, row);
      return { outcome: "download-failed" };
    }
    return { outcome: "no-images" };
  }
  const labels = options.map((_, i) => `a${i + 1}`);
  const books = new Set(options.filter((a) => BOOK_KINDS.includes(a.kind)).map((a) => a.kind)).size > 1;
  const system = [
    "Bài tập đang mở / open assignments:",
    ...options.map((a, i) => `a${i + 1}: ${a.title} (${a.kind}, hạn / due ${ddmm(a.dueAt)})`),
    ...(books ? ["which-book: một quyển vở, không rõ là quyển nào / a notebook page, unclear which book"] : []),
  ].join("\n");
  let reply: { choice: string; confidence: number; neat?: boolean | null | undefined };
  try {
    reply = await ctx.ai.extract(zLook([...labels, ...(books ? ["which-book"] : []), "unreadable", "none"]), { images, system }, { tier: "vision", feature: FEATURE_ID, prompt: CLASSIFY_PROMPT });
  } catch (err) {
    ctx.log.warn({ err: msgOf(err), submission: row.submission_id }, "submission not read by the vision tier; the rules' reading stays");
    return { outcome: "ai-failed" };
  }
  const neat = reply.neat === true && reply.confidence >= set.neatConfidence;
  if (!o.place) return { outcome: "rule", neat };
  if (reply.choice === "which-book" && reply.confidence >= set.minConfidence) return { outcome: "which-book", neat };
  if (reply.confidence < set.minConfidence || reply.choice === "none") return { outcome: "ai-unsure" };
  if (reply.choice === "unreadable") {
    askAgain(ctx, row);
    return { outcome: "unreadable" };
  }
  const chosen = options[labels.indexOf(reply.choice)];
  if (!chosen) return { outcome: "ai-unsure" };
  ctx.pack.submissions.reclassify(sub.id, { assignmentId: chosen.id, isoWeek: chosen.isoWeek, classifiedBy: "ai", confidence: reply.confidence });
  return { outcome: "ai", kind: chosen.kind, neat };
}

// --- the three books ---------------------------------------------------------------------------------------------------------

/** How a book is named to the child. */
const BOOK_NAMES: Partial<Record<AssignmentKind, Bi>> = {
  notebook: { vi: "vở ghi", en: "your notebook" },
  workbook_fix: { vi: "vở chữa Workbook", en: "your Workbook corrections" },
  writing_fix: { vi: "vở chữa bài viết", en: "your writing corrections" },
};

/**
 * One line to the student, in their own confirmed private group only, whatever group the photo came to: he is "thầy" there
 * whoever of the family reads along. Returns whether a real message was queued (a draft, or a family switched off, is not).
 */
function tellStudent(ctx: Ctx, studentId: string, template: string, data: Record<string, unknown>, key: string): boolean {
  const family = ctx.pack.families.familyOf(studentId);
  if (!family) return false;
  const shadow = modeOf(ctx) === "shadow";
  if (!shadow && !ctx.pack.families.isOn(studentId)) return false;
  const persona = personaOf(ctx.pack.settings);
  const b = ctx.templates.both(template, { name: (ctx.pack.students.get(studentId)?.name ?? "").trim().split(/\s+/u).at(-1) ?? "", ...data });
  const out = ctx.send({ threadId: family.threadId, threadKind: "group", text: fillPersona(b.vi, persona, "vi", "student"), textEn: fillPersona(b.en, persona, "en", "student") }, { idempotencyKey: key });
  return !shadow && !out.dropped && !out.duplicate;
}

/** Nobody can tell which book it is: the child is asked, once for this photo, and the next words naming one book are the answer. */
function askWhichBook(ctx: Ctx, row: BurstRow, at: Date): void {
  const kinds = BOOK_KINDS.filter((k) => openAssignments(ctx, row.class_id, at).some((a) => a.kind === k));
  if (kinds.length < 2) return;
  const names = kinds.map((k) => BOOK_NAMES[k] as Bi);
  const or = (xs: string[], word: string): string => `${xs.slice(0, -1).join(", ")} ${word} ${xs.at(-1) ?? ""}`;
  const asked = tellStudent(ctx, row.student_id, "which-book", { books: { vi: or(names.map((n) => n.vi), "hay"), en: or(names.map((n) => n.en), "or") } }, `${FEATURE_ID}:which-book:${row.class_id}:${row.submission_id}`);
  if (!asked) return;
  const family = ctx.pack.families.familyOf(row.student_id);
  ctx.db
    .prepare("INSERT OR IGNORE INTO f_submissions_book_questions (submission_id, thread_id, asked_at, state) VALUES (?, ?, ?, 'open')")
    .run(row.submission_id, family?.threadId ?? row.thread_id, ctx.clock.now().toISOString());
}

/** The answer to "which book is it?": a message of the family naming exactly one of the books files the photo there. */
export function onBookAnswer(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off" || e.fromSelf === true) return;
  const q = ctx.db
    .prepare("SELECT submission_id FROM f_submissions_book_questions WHERE thread_id = ? AND state = 'open' AND asked_at >= ? ORDER BY asked_at DESC LIMIT 1")
    .get(e.threadId, new Date(e.at.getTime() - BOOK_ANSWER_MS).toISOString()) as { submission_id: string } | undefined;
  if (!q) return;
  const sub = ctx.pack.submissions.get(q.submission_id);
  if (!sub || ctx.directory.rolesOf(e.senderId).some((r) => STAFF_ROLES.has(r.role)) || ctx.pack.people.isStaffOf(e.senderId, sub.classId)) return;
  const named = [...new Set(kindsIn(e.text).filter((k) => BOOK_KINDS.includes(k)))];
  const kind = named[0];
  if (kind === undefined || named.length > 1) return;
  const pick = nearest(openAssignments(ctx, sub.classId, sub.receivedAt).filter((a) => a.kind === kind), sub.receivedAt)[0];
  if (!pick) return;
  if (ctx.db.prepare("UPDATE f_submissions_book_questions SET state = 'answered', answer = ? WHERE submission_id = ? AND state = 'open'").run(kind, q.submission_id).changes === 0) return;
  ctx.pack.submissions.reclassify(sub.id, { assignmentId: pick.id, isoWeek: pick.isoWeek, classifiedBy: "rule", confidence: SURE.named });
  ctx.db.prepare("UPDATE f_submissions_bursts SET kind = ? WHERE submission_id = ?").run(kind, sub.id);
  ctx.react(e.ref, "👍", { idempotencyKey: `${FEATURE_ID}:react:${sub.classId}:${e.msgId}` });
}

/** A neat book gets one kind line in the child's private group, once a week per book. The two sentences take turns by week. */
function praiseNeat(ctx: Ctx, row: BurstRow, kind: AssignmentKind, week: string): void {
  const template = Number(week.slice(-2)) % 2 === 0 ? "neat-clear" : "neat-good";
  tellStudent(ctx, row.student_id, template, {}, `${FEATURE_ID}:neat:${row.class_id}:${week}:${row.student_id}:${kind}`);
}

/**
 * Finishes one quiet burst. It is marked done first, so a crash in the middle never repeats the vision call, the line to
 * the family or the hand-off (prefer loss over a duplicate). A TAK12 or shadowing result goes to scores-capture through
 * `screenshot.received`.
 */
async function finish(ctx: Ctx, row: BurstRow): Promise<void> {
  const claimed = ctx.db.prepare("UPDATE f_submissions_bursts SET state = 'done' WHERE submission_id = ? AND state = 'open'").run(row.submission_id).changes;
  if (claimed === 0) return;
  let kind = row.kind as AssignmentKind | null;
  let outcome = "rule";
  let neat = false;
  // A caption that named the kind is not second-guessed.
  if (row.needs_vision === 1 && row.kind_named === 0) {
    const v = await vision(ctx, row, { place: true });
    outcome = v.outcome;
    neat = v.neat === true;
    if (v.kind !== undefined) kind = v.kind;
  } else if (kind !== null && BOOK_KINDS.includes(kind) && settingsOf(ctx, row.class_id).praiseNeat) {
    neat = (await vision(ctx, row, { place: false })).neat === true;
  }
  ctx.db.prepare("UPDATE f_submissions_bursts SET kind = ?, outcome = ? WHERE submission_id = ?").run(kind, outcome, row.submission_id);
  const sub = ctx.pack.submissions.get(row.submission_id);
  // Work that came after its week closed counts as not done: no mark is read from it, nothing is said about it.
  if (!sub || sub.closed) return;
  if (outcome === "which-book" || (outcome === "ai-unsure" && kind !== null && BOOK_KINDS.includes(kind))) askWhichBook(ctx, row, sub.receivedAt);
  else if (neat && kind !== null && BOOK_KINDS.includes(kind) && settingsOf(ctx, row.class_id).praiseNeat) praiseNeat(ctx, row, kind, sub.isoWeek);
  if (kind === "k12" || kind === "shadowing") {
    ctx.pack.emit("screenshot.received", {
      submissionId: sub.id,
      studentId: sub.studentId,
      classId: sub.classId,
      isoWeek: sub.isoWeek,
      kind,
      ...(sub.assignmentId === undefined ? {} : { assignmentId: sub.assignmentId }),
      threadId: row.thread_id,
      attachments: attachmentsOf(ctx, row.submission_id),
      at: sub.receivedAt,
    });
  }
}

/** Every minute: the bursts quiet for `burstMinutes` are finished, oldest first. */
export async function tick(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now().getTime();
  const open = ctx.db.prepare("SELECT * FROM f_submissions_bursts WHERE state = 'open' ORDER BY last_at").all() as BurstRow[];
  for (const row of open) {
    if (new Date(row.last_at).getTime() + settingsOf(ctx, row.class_id).burstMinutes * MIN > now) continue;
    try {
      await finish(ctx, row);
    } catch (err) {
      ctx.log.error({ err: msgOf(err), submission: row.submission_id }, "submission not finished");
    }
  }
}

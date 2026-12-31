import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isPage, pagesOf } from "../../src/media/pages.js";
import { z } from "zod";
import {
  aiIsAway,
  biText,
  cameByLink,
  fillPersona,
  foldVi,
  isoWeekVn,
  linksIn,
  MediaError,
  personaOf,
  vnParts,
  type AttachmentRef,
  type Bi,
  type FeatureCtx,
  type IncomingEvent,
  type Mode,
  type OldMessagesPage,
} from "@linglot/core";
import { msgOf, talksWithFamilies } from "../../src/common.js";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import type { AssignmentKind } from "../../src/domain/events.js";
import { namesOf, type StatKind } from "../../src/domain/stats-table.js";
import { BOOK_KINDS, seesSince } from "../../src/domain/submissions.js";
import { mondayOfIsoWeek, type Assignment } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import { STAFF_TYPE_ROLES } from "../../src/staff-person.js";
import { ddmmOf, redIn, showsResults, spanOf } from "../../src/stats.js";
import { tellTeachers } from "../../src/teachers.js";
import type { SubmissionsSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "submissions";
export const CLASSIFY_PROMPT = "submission-classify";

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
const MIN = 60_000;
/** A child's answer to "which book is it?" is read for this long. */
const BOOK_ANSWER_MS = 24 * 60 * MIN;
/** Photos nobody could look at because the AI is away wait for it this long; after that the rules' reading stays. */
const WAIT_FOR_AI_MS = 3 * 24 * 60 * MIN;
const AWAY = "ai-away";

/** Family threads: the student's private group and a 1-1 class group. */
const FAMILY_KINDS = new Set(["private", "one_to_one"]);
/** Kinds handed in as a result screenshot (scores-capture reads the score); the others are pages. */
const SCREEN_KINDS: readonly AssignmentKind[] = ["k12", "shadowing"];
/** Kinds handed in as pages, in the order the rules prefer when two are equally near ("workbook photos on/after the session"). */
const PAGE_KINDS: readonly AssignmentKind[] = ["workbook", "notebook", "workbook_fix", "writing_fix", "summary", "supplementary", "test"];
const KIND_ORDER: readonly AssignmentKind[] = [...PAGE_KINDS, ...SCREEN_KINDS];

/** dd/mm of a Vietnam instant. */
export const ddmmAt = (d: Date): string => ddmmOf(vnDay(d));
/** The ISO week a week before `at` (Vietnam has no daylight saving), and the one after. */
export const weekBefore = (at: Date): string => isoWeekVn(new Date(at.getTime() - 7 * 24 * 60 * MIN));
const weekAfter = (at: Date): string => isoWeekVn(new Date(at.getTime() + 7 * 24 * 60 * MIN));

/** Staff (any staff role, or the class's GV or TA): their photos and words are never a student's. */
const isStaff = (ctx: Ctx, zaloId: string, classId: string): boolean =>
  ctx.directory.rolesOf(zaloId).some((r) => STAFF_TYPE_ROLES.includes(r.role)) || ctx.pack.people.isStaffOf(zaloId, classId);

/** How sure the rules are, by what they saw. Below `minConfidence` (0.7) the look tier decides when there is a choice. */
const SURE = { named: 0.9, onlyOne: 0.8, unsure: 0.6, screenshot: 0.5, nothing: 0.5 } as const;

// --- who handed the work in ------------------------------------------------------------------------------------------------

/**
 * The student a message's photos are from, and what the bot may do about it:
 * - a family group (private or 1-1) a person confirmed: its student, whoever of the family sent it (a parent's phone counts
 *   for the child); 👍 and, when a page cannot be read, one line there;
 * - a family group not confirmed yet: its automatic match, recorded for internal tracking only (no reaction, no text);
 * - a class main group: the student of the one confirmed family group of that class the sender belongs to; 👍, no text. A link
 *   alone is not homework there: people share all sorts of links in it.
 * Staff (any staff role, or the class's GV or TA) and the account itself never hand in homework.
 */
export type Source = { studentId: string; classId: string; react: boolean; mayWrite: boolean };

export function sourceOf(ctx: Ctx, e: IncomingEvent): Source | undefined {
  if (e.kind !== "message" || e.threadKind !== "group" || e.fromSelf === true) return undefined;
  const atts = filesOf(e);
  if (atts.length === 0) return undefined;
  const g = ctx.directory.group(e.threadId);
  if (!g?.active || g.classId === undefined) return undefined;
  if (isStaff(ctx, e.senderId, g.classId)) return undefined;
  if (FAMILY_KINDS.has(g.kind)) {
    const child = ctx.pack.families.childOf(e.threadId);
    if (child) return { ...child, react: true, mayWrite: true };
    return g.subjectId === undefined ? undefined : { studentId: g.subjectId, classId: g.classId, react: false, mayWrite: false };
  }
  if (g.kind !== "main" || atts.every(cameByLink)) return undefined;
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

/**
 * The management may be the parent: a photo or file that one of them who does not teach the class puts into a student's own group is that
 * student's work, as if the family had sent it. What the class's teachers put there never is.
 */
function givenBy(ctx: Ctx, e: IncomingEvent): Child | undefined {
  if (e.fromSelf === true || !e.attachments.some((a) => a.kind === "photo" || a.kind === "file")) return undefined;
  const child = ctx.pack.families.childOf(e.threadId);
  return child !== undefined && ctx.pack.people.onlyManages(e.senderId, child.classId) ? child : undefined;
}

/** Where families keep a file they hand in as a link, scanner apps included. The centre's own spreadsheets and forms are not work handed in. */
const FILE_LINK = /^https?:\/\/(?:docs\.google\.com\/(?!(?:\S*\/)?(?:spreadsheets|forms)\b)|(?:drive\.google\.com|photos\.app\.goo\.gl|photos\.google\.com|1drv\.ms|onedrive\.live\.com|(?:www\.)?dropbox\.com|(?:[\w-]+\.)*camscanner\.com|(?:acrobat|documentcloud)\.adobe\.com|(?:www\.|share\.)?icloud\.com)\/)/iu;
/** A link only a person can open; one he can open is a file like any other. */
const isLink = (a: AttachmentRef): boolean => a.kind === "link";

/** What a message hands in: its photos and files, and the links to a file (a link card, or a link in the words). Videos and voice notes are not homework pages. */
export const filesOf = (e: Pick<IncomingEvent, "attachments" | "text" | "msgId">): AttachmentRef[] => [
  ...e.attachments.filter((a) => a.kind === "photo" || a.kind === "file"),
  ...linksIn(e).filter((a) => FILE_LINK.test(a.url ?? "")),
];

/** The words of a message, without the addresses in it. */
const wordsOf = (e: Pick<IncomingEvent, "text">): string => (e.text ?? "").replace(/https?:\/\/\S+/gu, " ").replace(/\s+/gu, " ").trim();

// --- what the work is ------------------------------------------------------------------------------------------------------

/**
 * "Vở chữa …", the books corrections are copied into. Read with its accents, for without them "chữa" is also "chưa" (not yet);
 * a text typed without any counts only in the fixed forms "vo chua", "chep chua".
 */
function correctionsSaid(text: string): boolean {
  const t = text.normalize("NFC").toLowerCase();
  return /chữa/u.test(t) || (foldVi(t) === t && /\b(?:vo (?:chep )?chua|chep chua)\b/u.test(t));
}

const WRITING = /\b(?:bai viet|writing|tom tat|summary|essay|letter)\b/u;

/** Corrected work copied into a book, said without "chữa": "vở chép bài viết". "Vở chép" alone is what was copied down in the lesson. */
const COPIED_WORK = /\bvo chep (?:bai )?(?:viet|writing|tom tat|essay|letter|workbook|wb)\b/u;

/** Every kind a text names: "K12", "TAK12", "shadowing", "vở ghi", "vở chép", "workbook", "bài viết", "tóm tắt", "vở chữa Workbook", "vở chữa bài viết". */
export function kindsIn(text: string | undefined): AssignmentKind[] {
  if (!text) return [];
  const f = foldVi(text);
  const out: AssignmentKind[] = [];
  const fix = correctionsSaid(text) || COPIED_WORK.test(f);
  if (/\b(?:ta\s?)?k\s?12\b/u.test(f)) out.push("k12");
  if (/\bshadow(?:ing)?\b/u.test(f)) out.push("shadowing");
  if (/\bvo ghi\b|\bnotebook\b|\bghi chep\b/u.test(f) || (!fix && /\b(?:anh|chup|trang) vo\b|\bvo chep\b/u.test(f))) out.push("notebook");
  if (WRITING.test(f) && !fix) out.push("summary");
  if (/\bworkbook\b|\bwb\b|\bsach bai tap\b/u.test(f)) out.push(fix ? "workbook_fix" : "workbook");
  if (fix && WRITING.test(f)) out.push("writing_fix");
  return out;
}

/** The kind a caption names. */
export const captionKind = (text: string | undefined): AssignmentKind | undefined => kindsIn(text)[0];

/** "Vở chữa ạ": a corrections book, and the caption does not say which. */
const unclearBook = (text: string | undefined): boolean => text !== undefined && correctionsSaid(text) && kindsIn(text).length === 0;

/** A phone screenshot rather than a photo of paper, by its file name ("Screenshot_…", "ảnh chụp màn hình"). */
function looksLikeScreenshot(atts: AttachmentRef[]): boolean {
  return atts.some((a) => a.name !== undefined && /screen\s?shot|chup man hinh|^scr[_-]/u.test(foldVi(a.name)));
}

type Child = Pick<Source, "studentId" | "classId">;

/** What a page may be: homework of the plan, or a Workbook page in a week whose plan asks for none (`UNPLANNED`), which is kept as one until it does. */
type Work = Pick<Assignment, "id" | "isoWeek" | "kind" | "title"> & { dueAt?: Date };
const UNPLANNED = "unplanned";
/** So long after a lesson in the evening nobody has its Workbook done yet. */
const NIGHT_MS = 10 * 60 * MIN;
const isPlanned = (a: Work): boolean => a.id !== UNPLANNED;
const placeOf = (a: Work): { isoWeek: string; assignmentId?: string } => ({ isoWeek: a.isoWeek, ...(isPlanned(a) ? { assignmentId: a.id } : {}) });

/**
 * What work of a student received at `at` may be: the class's homework of the week it is sent in (work after Sunday's close stays in that
 * week and counts as not done, it does not move on), and older ones this student still has more time for. Work never goes to a closed week by
 * guesswork, but where the calendar knows the lesson the Workbook or the notes come from, that lesson decides: before it begins they are the
 * last lesson's, so last week's, late; once it has ended (on a Sunday evening), what comes from who has handed this week's in is next week's,
 * and so is what is due the day after.
 * `earlier`: also the rest of last week's, for the look tier alone, which may see that the pages are plainly that week's; such work counts
 * as late and never makes that week done. `except`: the submissions being looked at.
 */
function openWork(ctx: Ctx, child: Child, at: Date, o: { earlier?: boolean; except?: readonly string[] } = {}): Work[] {
  const { calendar, submissions } = ctx.pack;
  const [last, now, next] = [weekBefore(at), isoWeekVn(at), weekAfter(at)].map((w) => ctx.pack.weeks.assignments(child.classId, w)) as [Assignment[], Assignment[], Assignment[]];
  const isOut = (a: Assignment): boolean => (calendar.lessonOf(a)?.startAt ?? at) <= at;
  /** No lesson has begun since the one last week's work of this kind comes from, so nothing newer can be meant. */
  const stillLast = (kind: AssignmentKind): boolean => {
    const [mine, before] = [now.filter((a) => a.kind === kind), last.find((a) => a.kind === kind)];
    const lesson = before && calendar.lessonOf(before);
    return mine.length > 0 ? !mine.some(isOut) : lesson !== undefined && calendar.lessonsIn(child.classId, lesson.startAt, at).length <= 1;
  };
  /** In by then: a colleague's word given after these photos is about them, not about something before them. */
  const handed = new Set(submissions.forWeek(child.classId, isoWeekVn(at), { closed: true }).flatMap((s) => (s.studentId === child.studentId && s.receivedAt < at && o.except?.includes(s.id) !== true ? [s.assignmentId] : [])));
  // A Workbook sent in the night after the lesson that sets the next one is the older one, where the plan of that week is not known: nobody does it in an hour.
  const tooSoon = (a: Assignment, end: Date): boolean => a.kind === "workbook" && !now.some((b) => b.kind === "workbook") && at.getTime() - end.getTime() < NIGHT_MS;
  const given = next.filter((a) => {
    const lesson = calendar.lessonOf(a);
    // No lesson says when a book of corrections may come: the evening before it is due.
    const isOn = lesson === undefined ? vnDay(a.dueAt) === addDays(vnDay(at), 1) : lesson.endAt <= at && !tooSoon(a, lesson.endAt);
    return isOn && now.every((b) => b.kind !== a.kind || handed.has(b.id));
  });
  const moved = (a: Assignment): boolean => given.some((b) => b.kind === a.kind);
  const extended = submissions.runningExtensions(child.studentId, at);
  const work = [
    ...[...new Set(extended.map((x) => x.isoWeek))].flatMap((w) => ctx.pack.weeks.assignments(child.classId, w).filter((a) => extended.some((x) => x.assignmentId === a.id))),
    ...last.filter((a) => stillLast(a.kind) || (o.earlier === true && !moved(a))),
    ...now.filter((a) => !moved(a)),
    ...given,
  ].filter(isOut);
  const once: Work[] = work.filter((a, i) => work.findIndex((b) => b.id === a.id) === i).sort((a, b) => a.isoWeek.localeCompare(b.isoWeek));
  const early = stillLast("workbook");
  if ((early ? last : [...now, ...given]).some((a) => a.kind === "workbook")) return once;
  return [...once, { id: UNPLANNED, isoWeek: early ? weekBefore(at) : isoWeekVn(at), kind: "workbook", title: "Workbook" }];
}

/** Those of them the student handed something in for; `except`: submissions not counted (the ones being looked at). */
function handedIn(ctx: Ctx, child: Child, list: Work[], except: readonly string[] = []): Set<string> {
  const subs = [...new Set(list.map((a) => a.isoWeek))].flatMap((w) => ctx.pack.submissions.forWeek(child.classId, w));
  return new Set(subs.flatMap((s) => (s.studentId === child.studentId && s.assignmentId !== undefined && !except.includes(s.id) ? [s.assignmentId] : [])));
}

/** Nearest due time first (the student's own extension counts), work without one last; equally near, the kind order (workbook first). */
function nearest(ctx: Ctx, child: Child, list: Work[], at: Date): Work[] {
  const far = (a: Work): number => Math.abs((ctx.pack.submissions.extensionOf(child.studentId, a.id)?.dueAt ?? a.dueAt ?? new Date(8.64e15)).getTime() - at.getTime());
  return [...list].sort((a, b) => far(a) - far(b) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
}

/**
 * `mayBeScreen`: no caption and no screenshot-style file name, while a TAK12 or shadowing result is still open for the
 * student. The photo could be that screenshot as easily as a page, so the look tier decides whatever the confidence.
 */
type Guess = { kind?: AssignmentKind; kindNamed: boolean; assignment?: Work; confidence: number; options: Work[]; mayBeScreen?: boolean };

/**
 * The rules' reading, kept when the look tier is not needed or cannot answer. Cheapest first: a caption naming the kind (a TAK12 or shadowing result, "vở",
 * "workbook") picks the nearest assignment of that kind; a screenshot without a caption is left to the look tier; pages
 * go to the nearest page assignment by due date and kind order, but while a TAK12 or shadowing result is still open the
 * page reading stays below `minConfidence` and the look tier decides (an uncaptioned screenshot is not a workbook page).
 * Assignments the student already handed something in for are passed over while another is open. `options` are what the
 * look tier may choose from. `except`: the submission the photo is added to.
 */
export function guess(ctx: Ctx, src: Child, text: string | undefined, atts: AttachmentRef[], at: Date, except: readonly string[] = []): Guess {
  const all = openWork(ctx, src, at, { except });
  const done = handedIn(ctx, src, all);
  const open = (list: Work[]): Work[] => {
    const left = list.filter((a) => !done.has(a.id));
    return left.length > 0 ? left : list;
  };
  const named = captionKind(text);
  if (named !== undefined) {
    const pick = nearest(ctx, src, open(all.filter((a) => a.kind === named)), at)[0];
    return { kind: named, kindNamed: true, ...(pick ? { assignment: pick } : {}), confidence: SURE.named, options: all };
  }
  if (unclearBook(text)) {
    const books = open(all.filter((a) => a.kind === "workbook_fix" || a.kind === "writing_fix"));
    const kinds = new Set(books.map((a) => a.kind));
    const pick = nearest(ctx, src, books, at)[0];
    // One corrections book set this week: it is that one. Two: the look tier looks, and the child is asked when it cannot tell.
    if (pick) return { kind: pick.kind, kindNamed: kinds.size === 1, assignment: pick, confidence: kinds.size === 1 ? SURE.onlyOne : SURE.unsure, options: all };
  }
  // An address says nothing about the work.
  if (atts.every(cameByLink)) return { kindNamed: false, confidence: SURE.nothing, options: all };
  if (looksLikeScreenshot(atts)) return { kindNamed: false, confidence: SURE.screenshot, options: all };
  // Only its words, or a look at it, make a page a Workbook the plan does not ask for. While it may be one, or last week's work, the only page homework is not sure either.
  const pages = nearest(ctx, src, open(all.filter((a) => isPlanned(a) && PAGE_KINDS.includes(a.kind))), at);
  const top = pages[0];
  if (!top) return { kindNamed: false, confidence: SURE.nothing, options: all };
  const byPages = pages.length === 1 && all.every(isPlanned) && top.isoWeek >= isoWeekVn(at) ? SURE.onlyOne : SURE.unsure;
  const screenOpen = all.some((a) => SCREEN_KINDS.includes(a.kind) && !done.has(a.id));
  if (screenOpen) return { kind: top.kind, kindNamed: false, assignment: top, confidence: Math.min(byPages, SURE.unsure), options: all, mayBeScreen: true };
  return { kind: top.kind, kindNamed: false, assignment: top, confidence: byPages, options: all };
}

// --- the words around the photos -------------------------------------------------------------------------------------------

/** Words this long before the first photo may still be about it. */
const WORDS_BEFORE_MS = 5 * MIN;
const WORDS_KEPT_MS = 30 * MIN;
type Said = { msgId: string; senderId: string; at: Date; words: string; files: boolean; /** The message they answer. */ about?: string; /** What they say of that photo was taken in. */ heard?: true };

/** What families wrote in the last minutes. No text of a private group is stored, so neither is this: memory only, lost on a restart. */
const saidBy = new WeakMap<LinglotServices, Map<string, Said[]>>();
const saidIn = (ctx: Ctx, threadId: string): Said[] => saidBy.get(ctx.pack)?.get(threadId) ?? [];

function remember(ctx: Ctx, e: IncomingEvent, given = false): void {
  const g = ctx.directory.group(e.threadId);
  if (g?.classId === undefined || (!given && isStaff(ctx, e.senderId, g.classId))) return;
  const threads = saidBy.get(ctx.pack) ?? new Map<string, Said[]>();
  saidBy.set(ctx.pack, threads);
  const recent = saidIn(ctx, e.threadId).filter((s) => s.msgId !== e.msgId && e.at.getTime() - s.at.getTime() < WORDS_KEPT_MS);
  threads.set(e.threadId, [...recent, { msgId: e.msgId, senderId: e.senderId, at: e.at, words: wordsOf(e).slice(0, 500), files: filesOf(e).length > 0, ...(e.quote === undefined ? {} : { about: e.quote.msgId }) }]);
}

/** A message with pages of several assignments is kept once for each: "m1", "m1#2". */
const messageOf = (p: Piece): string => p.msgId.replace(/#\d+$/u, "");
/** Words written in answer to one of these photos, whenever that was. */
const answers = (s: Said, pieces: readonly Piece[]): boolean => s.about !== undefined && pieces.some((p) => messageOf(p) === s.about);

/** The words sent apart from the photos, from a few minutes before them until now, and any that answer one of them; in a class group only those of who sent the photos. */
function wordsAround(ctx: Ctx, pieces: Piece[]): Said[] {
  const [first, last] = [pieces[0], pieces.at(-1)];
  if (!first || !last) return [];
  const all = saidIn(ctx, first.row.thread_id).filter((s) => !s.files && s.words !== "");
  const senders = new Set(saidIn(ctx, first.row.thread_id).filter((s) => pieces.some((p) => p.msgId === s.msgId)).map((s) => s.senderId));
  const near = (s: Said): boolean => s.at.getTime() >= Date.parse(first.at) - WORDS_BEFORE_MS && s.at.getTime() <= Date.parse(last.at) + WORDS_KEPT_MS;
  return all.filter((s) => (near(s) || answers(s, pieces)) && (first.row.may_write === 1 || senders.has(s.senderId)));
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
  looked_at: string | null;
};
const childOf = (r: BurstRow): Child => ({ studentId: r.student_id, classId: r.class_id });

const settingsOf = (ctx: Ctx, classId: string): SubmissionsSettings => ctx.settings.get<SubmissionsSettings>(classId);

function openBurst(ctx: Ctx, r: Omit<BurstRow, "state" | "outcome" | "looked_at">): void {
  ctx.db
    .prepare(
      "INSERT INTO f_submissions_bursts (submission_id, student_id, class_id, thread_id, first_msg_id, kind, kind_named, needs_vision, may_write, last_at, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')",
    )
    .run(r.submission_id, r.student_id, r.class_id, r.thread_id, r.first_msg_id, r.kind, r.kind_named, r.needs_vision, r.may_write, r.last_at);
}

/**
 * Photos, files or links to a file from a student's side during an active class. They are recorded at once with the rules'
 * reading (photos within `burstMinutes` of the last one are one submission, unless a caption names another kind), with 👍 on the
 * first message where the family may see it. Once the burst has been quiet the tick looks at all of it together and files each
 * page under its own assignment. Every mode but off records; in shadow the reaction is a draft. What the management put there (`givenBy`)
 * gets looked at unless its words say what it is. `later`: read again days after (`readBack`), so not liked, and the management's pictures are
 * left out: among old ones there may be marked work that was passed on.
 */
export function onMedia(ctx: Ctx, e: IncomingEvent, o: { later?: boolean } = {}): void {
  if (modeOf(ctx) === "off") return;
  const given = o.later === true ? undefined : givenBy(ctx, e);
  remember(ctx, e, given !== undefined);
  const src = given === undefined ? sourceOf(ctx, e) : { ...given, react: true, mayWrite: true };
  if (!src) return;
  const cls = ctx.pack.classes.get(src.classId);
  if (cls?.status !== "active") return;
  if (ctx.db.prepare("SELECT 1 FROM f_submissions_media WHERE msg_id = ?").get(e.msgId) !== undefined) return;
  const atts = filesOf(e);
  const words = wordsOf(e);
  const set = settingsOf(ctx, src.classId);
  const named = captionKind(words);
  const namesOne = kindsIn(words).length === 1;
  const burst = ctx.db
    .prepare("SELECT * FROM f_submissions_bursts WHERE student_id = ? AND thread_id = ? AND state = 'open' AND last_at >= ? ORDER BY last_at DESC LIMIT 1")
    .get(src.studentId, e.threadId, new Date(e.at.getTime() - set.burstMinutes * MIN).toISOString()) as BurstRow | undefined;
  const g = guess(ctx, src, words, atts, e.at, burst ? [burst.submission_id] : []);
  if (burst && (named === undefined || burst.kind_named === 0 || burst.kind === named)) {
    ctx.pack.submissions.addMedia(burst.submission_id, atts.map((a) => a.refId));
    keepMedia(ctx, e.msgId, burst.submission_id, atts, e.at.toISOString());
    // A caption on a later photo ("K12 đây ạ") is the rules' reading of the whole burst.
    const nowNamed = named !== undefined && burst.kind_named === 0;
    if (nowNamed && g.assignment) ctx.pack.submissions.reclassify(burst.submission_id, { ...placeOf(g.assignment), classifiedBy: "rule", confidence: g.confidence });
    // A photo captioned otherwise than the ones before it: the pages may be of several assignments.
    const alike = burst.kind_named === 1 ? namesOne : words === "";
    ctx.db
      .prepare("UPDATE f_submissions_bursts SET last_at = ?, kind = ?, kind_named = ?, needs_vision = ? WHERE submission_id = ?")
      .run(e.at.toISOString(), nowNamed ? named : burst.kind, nowNamed ? 1 : burst.kind_named, alike ? burst.needs_vision : 1, burst.submission_id);
    return;
  }
  const sub = ctx.pack.submissions.record({
    studentId: src.studentId,
    classId: src.classId,
    ...(g.assignment ? placeOf(g.assignment) : { isoWeek: isoWeekVn(e.at) }),
    mediaIds: atts.map((a) => a.refId),
    receivedAt: e.at,
    sourceMsgId: e.msgId,
    classifiedBy: "rule",
    confidence: g.confidence,
  });
  const settled = g.kindNamed ? namesOne && g.assignment !== undefined : words === "" && given === undefined && (atts.every(isLink) || (g.confidence >= set.minConfidence && g.mayBeScreen !== true));
  openBurst(ctx, {
    submission_id: sub.id, student_id: src.studentId, class_id: src.classId, thread_id: e.threadId, first_msg_id: e.msgId,
    kind: g.kind ?? null, kind_named: g.kindNamed ? 1 : 0, needs_vision: settled ? 0 : 1, may_write: src.mayWrite ? 1 : 0, last_at: e.at.toISOString(),
  });
  keepMedia(ctx, e.msgId, sub.id, atts, e.at.toISOString());
  if (src.react && o.later !== true) ctx.react(e.ref, "👍", { idempotencyKey: `${FEATURE_ID}:react:${src.classId}:${e.msgId}` });
}

const keepMedia = (ctx: Ctx, msgId: string, submissionId: string, atts: AttachmentRef[], at: string): void =>
  void ctx.db.prepare("INSERT INTO f_submissions_media (msg_id, submission_id, attachments_json, at) VALUES (?, ?, ?, ?)").run(msgId, submissionId, JSON.stringify(atts), at);

// --- the tick: looking at a burst ------------------------------------------------------------------------------------------

/** One photo, file or link of a burst, and the submission the rules put it in. */
type Piece = { msgId: string; at: string; att: AttachmentRef; row: BurstRow };

const piecesOf = (ctx: Ctx, rows: BurstRow[]): Piece[] =>
  (
    ctx.db
      .prepare(`SELECT msg_id, submission_id, attachments_json, at FROM f_submissions_media WHERE submission_id IN (${rows.map(() => "?").join(", ")}) ORDER BY at, rowid`)
      .all(...rows.map((r) => r.submission_id)) as { msg_id: string; submission_id: string; attachments_json: string; at: string }[]
  ).flatMap((m) => {
    const row = rows.find((r) => r.submission_id === m.submission_id) as BurstRow;
    return (JSON.parse(m.attachments_json) as AttachmentRef[]).map((att) => ({ msgId: m.msg_id, at: m.at, att, row }));
  });

/** The addresses a submission was handed in as. */
export const linksOf = (ctx: Ctx, submissionId: string): string[] => {
  const rows = ctx.db.prepare("SELECT attachments_json FROM f_submissions_media WHERE submission_id = ? ORDER BY at, rowid").all(submissionId) as { attachments_json: string }[];
  return rows.flatMap((r) => (JSON.parse(r.attachments_json) as AttachmentRef[]).filter(isLink).map((a) => a.url ?? ""));
};

/** Nobody is asked or praised about photos of hours ago (read again later, or after a stop). */
const isFresh = (ctx: Ctx, row: Pick<BurstRow, "last_at">): boolean => ctx.clock.now().getTime() - Date.parse(row.last_at) < 60 * MIN;

/**
 * One line in the family's thread asking for clearer pages (or the files again); never in a main group, once per submission.
 * Where he answers no family, the class's teachers are asked to do it.
 */
function askAgain(ctx: Ctx, row: BurstRow): void {
  if (!isFresh(ctx, row)) return;
  if (!talksWithFamilies(ctx.pack, row.class_id)) {
    const at = new Date(row.last_at);
    const text = ctx.templates.both("unreadable-teachers", { name: ctx.pack.students.get(row.student_id)?.name ?? "", classId: row.class_id, at: `${hhmm(at)} ${ddmmAt(at)}` });
    tellTeachers(ctx, { key: `${FEATURE_ID}:unreadable:${row.class_id}:${row.submission_id}`, classId: row.class_id, text, tag: "gv" });
    return;
  }
  if (row.may_write !== 1) return;
  const b = ctx.templates.both("unreadable", {});
  ctx.send({ threadId: row.thread_id, threadKind: "group", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:unreadable:${row.class_id}:${row.submission_id}` });
}

/** A picture of the table this old, looked at only now, is no news to anybody. */
const OBJECTS_MS = 24 * 60 * MIN;

/**
 * A family says the week's table is wrong about their child: they sent it back, or say that they did hand in work it has in red (`kinds`).
 * That is the teachers' to settle, so they hear it at once, once a day; the family hears nothing. The table before them is that of the week
 * that ended, or from Friday on maybe the running week's. False when neither has anything in red that they could mean.
 */
export function objects(ctx: Ctx, o: Child & { at: Date; words: string; picture: boolean; kinds?: readonly AssignmentKind[] }): boolean {
  const weeks = [...(vnParts(o.at).weekday >= 5 ? [isoWeekVn(o.at)] : []), weekBefore(o.at)];
  const redOf = (week: string): StatKind[] => redIn(ctx, o.classId, week).get(o.studentId) ?? [];
  const week = weeks.find((w) => redOf(w).some((k) => o.kinds?.includes(k) ?? true));
  if (week === undefined || ctx.clock.now().getTime() - o.at.getTime() > OBJECTS_MS) return false;
  const text = ctx.templates.both("table-wrong", {
    name: ctx.pack.students.get(o.studentId)?.name ?? "", classId: o.classId, ...spanOf(week), at: `${hhmm(o.at)} ${ddmmAt(o.at)}`,
    picture: o.picture, noPicture: !o.picture, words: o.words !== "", noWords: o.words === "", said: o.words, red: namesOf(redOf(week)),
  });
  tellTeachers(ctx, { key: `${FEATURE_ID}:table-wrong:${o.classId}:${week}:${o.studentId}:${vnDay(o.at)}`, classId: o.classId, text, tag: "gv" });
  return true;
}

/** What the look tier says of one page: its assignment, or why it has none; `unsure` when it is not sure enough. */
type Reading = { is: Work | "which-book" | "unreadable" | "stats" | "none" | "unsure"; confidence: number; neat: boolean };
type Look = { outcome: string; read: Map<Piece, Reading[]> };

const zLook = (choices: string[]) =>
  z.object({ groups: z.array(z.object({ choice: z.enum(choices as [string, ...string[]]), pages: z.array(z.number().int()).max(200), confidence: z.number().min(0).max(1), neat: z.boolean().nullish() })).max(40) });

export const hhmm = (d: Date): string => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
/** How large a page is that is only looked at: enough to tell a notebook from a Workbook. */
const LOOK_SIDE = 1200;

/** A link that showed him nothing is one for a person to open, and is told as that from now on. */
function leaveToPerson(ctx: Ctx, piece: Piece): void {
  piece.att = { ...piece.att, kind: "link" };
  const row = ctx.db.prepare("SELECT attachments_json FROM f_submissions_media WHERE msg_id = ?").get(piece.msgId) as { attachments_json: string } | undefined;
  if (!row) return;
  const atts = (JSON.parse(row.attachments_json) as AttachmentRef[]).map((a) => (a.refId === piece.att.refId ? piece.att : a));
  ctx.db.prepare("UPDATE f_submissions_media SET attachments_json = ? WHERE msg_id = ?").run(JSON.stringify(atts), piece.msgId);
}

/** Every photo and page of the burst as pictures, at most `most`; `made` are files to delete afterwards. */
async function picturesOf(ctx: Ctx, pieces: Piece[], most: number): Promise<{ seen: { piece: Piece; path: string }[]; failed: number; made: string[] }> {
  const seen: { piece: Piece; path: string }[] = [];
  const made: string[] = [];
  let failed = 0;
  for (const piece of pieces.filter((p) => !isLink(p.att))) {
    const left = most - seen.length;
    if (left <= 0) break;
    let paths: string[] = [];
    try {
      const f = await ctx.media.get(piece.att);
      const pages = (await pagesOf([f], { outDir: join(dirname(f.path), "look"), maxPdfPages: left, maxSide: LOOK_SIDE })).filter(isPage).map((p) => p.path);
      made.push(...pages);
      paths = pages.length > 0 ? pages : f.mime.startsWith("image/") ? [f.path] : [];
    } catch (err) {
      if (!(err instanceof MediaError)) throw err;
      if (!cameByLink(piece.att)) failed++;
    }
    if (paths.length === 0 && cameByLink(piece.att)) leaveToPerson(ctx, piece);
    seen.push(...paths.slice(0, left).map((path) => ({ piece, path })));
  }
  return { seen, failed, made };
}

/** The lesson that notes or a Workbook come from, as far as he knows it: its day, its number and what was taught. That stands on the pages too, and tells one week's from another's. */
function lessonLine(ctx: Ctx, classId: string, a: Work): string {
  const lesson = a.dueAt === undefined ? undefined : ctx.pack.calendar.lessonOf({ classId, kind: a.kind, dueAt: a.dueAt });
  if (lesson === undefined) return "";
  const held = ctx.pack.calendar.list(classId, lesson.startAt, new Date(lesson.startAt.getTime() + 1))[0];
  const taught = held === undefined ? undefined : ctx.pack.calendar.reportOf(held.id)?.fields.content;
  return `, của buổi / from the lesson of ${ddmmAt(lesson.startAt)}${held?.n === undefined ? "" : ` (buổi ${held.n})`}${typeof taught === "string" && taught !== "" ? `: “${taught.slice(0, 200)}”` : ""}`;
}

/**
 * The look tier looks at a whole burst once: every page, what the family wrote around it, and the assignments that are open
 * for this student as the only choices (plus "which-book", "unreadable" and "none"). It says for each page which one it is, and
 * whether a book is neat. Anything short of an answer leaves the rules' reading. Never throws.
 */
async function look(ctx: Ctx, rows: BurstRow[], pieces: Piece[], words: Said[]): Promise<Look> {
  const read: Look["read"] = new Map();
  const [row, first] = [rows[0], pieces[0]];
  if (!row || !first) return { outcome: "gone", read };
  const child = childOf(row);
  const set = settingsOf(ctx, row.class_id);
  const own = rows.map((r) => r.submission_id);
  const options = openWork(ctx, child, new Date(first.at), { earlier: true, except: own });
  const { seen, failed, made } = await picturesOf(ctx, pieces, set.visionPages);
  try {
    const links = pieces.filter((p) => isLink(p.att));
    if (seen.length + links.length === 0) {
      const unnamed = rows.find((r) => r.kind_named === 0);
      if (failed > 0 && unnamed) askAgain(ctx, unnamed);
      return { outcome: failed > 0 ? "download-failed" : "no-images", read };
    }
    // The pictures are numbered in the order they are given, the links after them.
    const numbered = [...seen.map((s) => s.piece), ...links];
    const numbersOf = (p: Piece): string => numbered.flatMap((x, i) => (x === p ? [i + 1] : [])).join(", ");
    const caption = new Map(saidIn(ctx, row.thread_id).map((s) => [s.msgId, s.words]));
    const lines = [
      ...words.map((s) => {
        const about = pieces.filter((p) => messageOf(p) === s.about).map(numbersOf).filter((n) => n !== "").join(", ");
        return { at: s.at.toISOString(), line: `“${s.words}”${about === "" ? "" : ` (trả lời vào ảnh ${about} / in reply to picture ${about})`}` };
      }),
      ...[...new Set(pieces.map((p) => p.msgId))].map((id) => {
        const own = pieces.filter((p) => p.msgId === id);
        const what = own.map((p) => (isLink(p.att) ? `link ${numbersOf(p)} (${p.att.name ?? ""} ${p.att.url ?? ""})` : numbersOf(p) === "" ? "một ảnh không mở được / a file that did not open" : `ảnh / picture ${numbersOf(p)}`));
        return { at: own[0]?.at ?? "", line: `${what.join("; ")}${caption.get(id) ? ` “${caption.get(id) ?? ""}”` : ""}` };
      }),
    ].sort((a, b) => a.at.localeCompare(b.at));
    const labels = options.map((_, i) => `a${i + 1}`);
    const books = new Set(options.filter((a) => BOOK_KINDS.includes(a.kind)).map((a) => a.kind)).size > 1;
    const done = handedIn(ctx, child, options, own);
    // Writing is done on the website (BS-1 §14). Where its corrections have a book of their own, a whole piece by hand is that book, whatever it looks like.
    const both = (["summary", "writing_fix"] as const).every((k) => options.some((a) => a.kind === k));
    const how = (k: AssignmentKind): string => (!both ? "" : k === "summary" ? ", đánh máy hoặc màn hình web / typed or the website's screen, never handwritten" : k === "writing_fix" ? ", bài viết chép tay / any piece of writing by hand" : "");
    const week = isoWeekVn(new Date(first.at));
    const system = [
      `Gửi ngày / sent on ${ddmmAt(new Date(first.at))}. Bài tập đang mở / open assignments:`,
      ...options.map((a, i) => {
        const more = ctx.pack.submissions.extensionOf(child.studentId, a.id);
        const due = a.dueAt === undefined ? "kế hoạch không ghi hạn / no due day in the plan" : `hạn / due ${ddmmAt(a.dueAt)}`;
        return `a${i + 1}: ${a.title} (${a.kind}${how(a.kind)}, ${a.isoWeek < week ? "TUẦN TRƯỚC / LAST WEEK'S, " : ""}${due}${lessonLine(ctx, child.classId, a)}${more ? `, được gia hạn đến / extended to ${ddmmAt(more.dueAt)}` : ""}${done.has(a.id) ? ", đã nộp trước đó / something was handed in before" : ""})`;
      }),
      ...(books ? ["which-book: một quyển vở, không rõ là quyển nào / a notebook page, unclear which book"] : []),
      "stats: ảnh chụp bảng thống kê bài tập của cả lớp, mỗi dòng một bạn / the homework table of the whole class, one row per student",
      "",
      "Tin của gia đình, theo thứ tự / the family's messages, in order:",
      ...lines.map((l) => `${hhmm(new Date(l.at))}${ddmmAt(new Date(l.at)) === ddmmAt(new Date(first.at)) ? "" : ` ${ddmmAt(new Date(l.at))}`} ${l.line}`),
    ].join("\n");
    let reply: z.infer<ReturnType<typeof zLook>>;
    try {
      reply = await ctx.ai.extract(zLook([...labels, ...(books ? ["which-book"] : []), "stats", "unreadable", "none"]), { ...(seen.length > 0 ? { images: seen.map((s) => s.path) } : {}), system }, { tier: "look", feature: FEATURE_ID, prompt: CLASSIFY_PROMPT, effort: "none", maxTokens: 1024 });
    } catch (err) {
      const away = aiIsAway(err);
      if (!away || row.outcome !== AWAY) ctx.log.warn({ err: msgOf(err), submission: row.submission_id }, away ? "the AI is away: the photos wait for it" : "burst not read by the look tier; the rules' reading stays");
      return { outcome: away ? AWAY : "ai-failed", read };
    }
    for (const g of reply.groups) {
      const is = g.confidence < set.minConfidence ? "unsure" : (options[labels.indexOf(g.choice)] ?? (g.choice as "which-book" | "unreadable" | "stats" | "none"));
      for (const piece of new Set(g.pages.flatMap((n) => numbered[n - 1] ?? []))) {
        read.set(piece, [...(read.get(piece) ?? []), { is, confidence: g.confidence, neat: g.neat === true && g.confidence >= set.neatConfidence }]);
      }
    }
    return { outcome: "ai-unsure", read };
  } finally {
    await Promise.all(made.map((p) => rm(p, { force: true })));
  }
}

/** A submission of the burst once its pages are filed. */
type Filed = { row: BurstRow; kind: AssignmentKind | null; outcome: string; neat: boolean };

/**
 * Files each page where the look tier saw it: one submission per assignment, those the rules made first. A page that is none
 * of the open work is kept unplaced. One it could not tell stays where its caption put it, or where the rules did when no page was placed; else it is kept unplaced, for a person.
 * A page that had its place before moves to a better one, and never loses it: the words of that day are gone by now.
 */
function file(ctx: Ctx, rows: BurstRow[], pieces: Piece[], seen: Look): Filed[] {
  const store = ctx.pack.submissions;
  const placed = [...seen.read.values()].flat().filter((r) => typeof r.is === "object");
  const again = (r: BurstRow): boolean => r.looked_at !== null;
  const assignmentOf = (r: BurstRow): string => store.get(r.submission_id)?.assignmentId ?? (r.kind === "workbook" && (r.kind_named === 1 || again(r)) ? UNPLANNED : "");
  /** The assignments a page belongs under; "" for none. */
  const keysOf = (p: Piece): string[] => {
    const readings = seen.read.get(p) ?? [];
    const sure = readings.flatMap((r) => (typeof r.is === "object" ? [r.is.id] : []));
    if (sure.length > 0) return [...new Set(sure)];
    if (readings.some((r) => r.is === "stats") || (readings.some((r) => r.is === "none") && !again(p.row))) return [""];
    return [p.row.kind_named === 1 || placed.length === 0 || again(p.row) ? assignmentOf(p.row) : ""];
  };
  const keyed = pieces.map((piece) => ({ piece, keys: keysOf(piece) }));
  // Each submission of the rules keeps one assignment: its own when a page of it is there, else the first of its pages.
  const target = new Map<string, { key: string; row: BurstRow }>();
  for (const row of rows) {
    const keys = keyed.filter((k) => k.piece.row === row).flatMap((k) => k.keys);
    const own = assignmentOf(row);
    target.set(row.submission_id, { row, key: keys.includes(own) ? own : (keys.find((k) => k !== "") ?? "") });
  }
  const byKey = (key: string, from: BurstRow): BurstRow | undefined => (target.get(from.submission_id)?.key === key ? from : [...target.values()].find((t) => t.key === key)?.row);
  const content = new Map<string, Piece[]>(rows.map((r) => [r.submission_id, []]));
  const weekOf = new Map(placed.flatMap((r) => (typeof r.is === "object" ? [[r.is.id, r.is] as const] : [])));
  for (const { piece, keys } of keyed) {
    for (const key of keys) {
      let row = byKey(key, piece.row);
      if (!row) {
        let source = piece.msgId;
        for (let n = 2; store.bySource(source); n++) source = `${piece.msgId}#${n}`;
        const at = new Date(piece.at);
        const work = weekOf.get(key);
        const sub = store.record({
          studentId: piece.row.student_id, classId: piece.row.class_id, ...(work === undefined ? { isoWeek: isoWeekVn(at) } : placeOf(work)),
          mediaIds: [], receivedAt: at, sourceMsgId: source, classifiedBy: "ai", confidence: SURE.nothing,
        });
        row = { ...piece.row, submission_id: sub.id, first_msg_id: piece.msgId, kind: null, kind_named: 0, needs_vision: 0 };
        openBurst(ctx, row);
        target.set(sub.id, { key, row });
        content.set(sub.id, []);
      }
      content.get(row.submission_id)?.push(piece);
    }
  }
  // The pages move to their submissions; a message with pages of several is kept once for each.
  const copies = new Map<string, number>();
  for (const id of new Set(pieces.map((p) => p.msgId))) ctx.db.prepare("DELETE FROM f_submissions_media WHERE msg_id = ?").run(id);
  return [...target.entries()].map(([id, { key, row }]) => {
    const own = content.get(id) ?? [];
    for (const msgId of new Set(own.map((p) => p.msgId))) {
      const n = (copies.get(msgId) ?? 0) + 1;
      copies.set(msgId, n);
      const of = own.filter((p) => p.msgId === msgId);
      keepMedia(ctx, n === 1 ? msgId : `${msgId}#${n}`, id, of.map((p) => p.att), of[0]?.at ?? "");
    }
    store.setMedia(id, own.map((p) => p.att.refId));
    const readings = own.flatMap((p) => seen.read.get(p) ?? []).filter((r) => typeof r.is !== "object" || r.is.id === key);
    const sure = readings.filter((r) => typeof r.is === "object");
    const chosen = weekOf.get(key);
    const was = store.get(id);
    if (chosen && sure.length > 0) store.reclassify(id, { ...placeOf(chosen), classifiedBy: "ai", confidence: Math.min(...sure.map((r) => r.confidence)) });
    else if (was && key === "" && was.assignmentId !== undefined) store.reclassify(id, { isoWeek: isoWeekVn(was.receivedAt), classifiedBy: "ai", confidence: SURE.nothing });
    const table = readings.some((r) => r.is === "stats") && readings.every((r) => r.is === "stats" || r.is === "none");
    const outcome = sure.length > 0 ? "ai" : again(row) && key !== "" ? (row.outcome ?? "ai") : row.kind_named === 1 && key !== "" ? "rule" : table ? "stats" : (["which-book", "unreadable", "none"].find((o) => readings.some((r) => r.is === o)) ?? seen.outcome);
    return { row, outcome, neat: readings.some((r) => r.neat), kind: chosen && sure.length > 0 ? chosen.kind : key === "" && (placed.length > 0 || outcome === "none" || outcome === "stats") ? null : (row.kind as AssignmentKind | null) };
  });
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
  const kinds = BOOK_KINDS.filter((k) => openWork(ctx, childOf(row), at).some((a) => a.kind === k));
  if (kinds.length < 2 || !isFresh(ctx, row) || !talksWithFamilies(ctx.pack, row.class_id)) return;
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
  remember(ctx, e);
  const q = ctx.db
    .prepare("SELECT submission_id FROM f_submissions_book_questions WHERE thread_id = ? AND state = 'open' AND asked_at >= ? ORDER BY asked_at DESC LIMIT 1")
    .get(e.threadId, new Date(e.at.getTime() - BOOK_ANSWER_MS).toISOString()) as { submission_id: string } | undefined;
  if (!q) return;
  const sub = ctx.pack.submissions.get(q.submission_id);
  if (!sub || isStaff(ctx, e.senderId, sub.classId)) return;
  const named = [...new Set(kindsIn(e.text).filter((k) => BOOK_KINDS.includes(k)))];
  const kind = named[0];
  if (kind === undefined || named.length > 1) return;
  const pick = nearest(ctx, sub, openWork(ctx, sub, sub.receivedAt).filter((a) => a.kind === kind), sub.receivedAt)[0];
  if (!pick) return;
  if (ctx.db.prepare("UPDATE f_submissions_book_questions SET state = 'answered', answer = ? WHERE submission_id = ? AND state = 'open'").run(kind, q.submission_id).changes === 0) return;
  ctx.pack.submissions.reclassify(sub.id, { ...placeOf(pick), classifiedBy: "rule", confidence: SURE.named });
  ctx.db.prepare("UPDATE f_submissions_bursts SET kind = ? WHERE submission_id = ?").run(kind, sub.id);
  ctx.react(e.ref, "👍", { idempotencyKey: `${FEATURE_ID}:react:${sub.classId}:${e.msgId}` });
}

/** A neat book gets one kind line in the child's private group, once a week per book. The two sentences take turns by week. */
function praiseNeat(ctx: Ctx, row: BurstRow, kind: AssignmentKind, week: string): void {
  if (!isFresh(ctx, row) || !talksWithFamilies(ctx.pack, row.class_id)) return;
  const template = Number(week.slice(-2)) % 2 === 0 ? "neat-clear" : "neat-good";
  tellStudent(ctx, row.student_id, template, {}, `${FEATURE_ID}:neat:${row.class_id}:${week}:${row.student_id}:${kind}`);
}

/**
 * Finishes the quiet photos of one student in one thread, together. They are marked as being read first, so a crash in the
 * middle never repeats the call, the line to the family or the hand-off (prefer loss over a duplicate). The look tier
 * looks once (again at the next tick when it did not answer), unless each photo's caption, or the week's list, settles it and
 * nobody wrote anything else. While the AI is `away` the photos wait; the result is whether it still is. A TAK12 or shadowing result goes to
 * scores-capture through `screenshot.received`.
 */
async function finish(ctx: Ctx, rows: BurstRow[], away: boolean): Promise<boolean> {
  const setState = ctx.db.prepare("UPDATE f_submissions_bursts SET state = 'reading' WHERE submission_id = ?");
  for (const r of rows) setState.run(r.submission_id);
  const pieces = piecesOf(ctx, rows);
  const words = wordsAround(ctx, pieces);
  const book = (k: string | null): boolean => k !== null && BOOK_KINDS.includes(k as AssignmentKind);
  const praise = settingsOf(ctx, rows[0]?.class_id ?? "").praiseNeat;
  const needed = words.length > 0 || rows.some((r) => r.needs_vision === 1 || (praise && book(r.kind)));
  const mayWait = ctx.clock.now().getTime() - Date.parse(rows.at(-1)?.last_at ?? "") < WAIT_FOR_AI_MS;
  const seen: Look = !needed ? { outcome: "rule", read: new Map() } : away && mayWait ? { outcome: AWAY, read: new Map() } : await look(ctx, rows, pieces, words);
  if (seen.outcome === AWAY ? mayWait : seen.outcome === "ai-failed" && rows.every((r) => r.outcome !== "ai-failed")) {
    for (const r of rows) ctx.db.prepare("UPDATE f_submissions_bursts SET state = 'open', outcome = ? WHERE submission_id = ?").run(seen.outcome, r.submission_id);
    return seen.outcome === AWAY;
  }
  const filed = ctx.db.transaction(() => {
    const all = seen.read.size > 0 ? file(ctx, rows, pieces, seen) : rows.map((row): Filed => ({ row, kind: row.kind as AssignmentKind | null, outcome: seen.outcome, neat: false }));
    for (const f of all) ctx.db.prepare("UPDATE f_submissions_bursts SET state = 'done', kind = ?, outcome = ?, looked_at = ? WHERE submission_id = ?").run(f.kind, f.outcome, ctx.clock.now().toISOString(), f.row.submission_id);
    return all;
  })();
  const blurred = pieces.find((p) => p.row.kind_named === 0 && seen.read.get(p)?.some((r) => r.is === "unreadable"));
  if (blurred) askAgain(ctx, blurred.row);
  for (const { row, kind, outcome, neat } of filed) {
    const sub = ctx.pack.submissions.get(row.submission_id);
    // Their class's own table is nothing they hand in; the names in it say whether it is that. If not, it stays a picture without a place.
    if (sub && outcome === "stats") {
      if ((await showsResults(ctx, row.class_id, piecesOf(ctx, [row]).map((p) => p.att))) !== true) continue;
      const said = saidIn(ctx, row.thread_id).filter((s) => s.words !== "" && (words.includes(s) || pieces.some((p) => messageOf(p) === s.msgId)));
      if (row.may_write === 1) objects(ctx, { ...childOf(row), at: sub.receivedAt, words: said.map((s) => s.words).join("\n"), picture: true });
      ctx.pack.submissions.drop(sub.id);
      continue;
    }
    // Work that came after its week closed counts as not done: no mark is read from it, nothing is said about it.
    if (!sub || sub.closed) continue;
    if (outcome === "which-book" || (outcome === "ai-unsure" && row.kind_named === 0 && book(kind))) askWhichBook(ctx, row, sub.receivedAt);
    else if (neat && praise && kind !== null && book(kind)) praiseNeat(ctx, row, kind, sub.isoWeek);
    const attachments = piecesOf(ctx, [row]).map((p) => p.att).filter((a) => !isLink(a));
    if ((kind === "k12" || kind === "shadowing") && attachments.length > 0) {
      ctx.pack.emit("screenshot.received", {
        submissionId: sub.id,
        studentId: sub.studentId,
        classId: sub.classId,
        isoWeek: sub.isoWeek,
        kind,
        ...(sub.assignmentId === undefined ? {} : { assignmentId: sub.assignmentId }),
        threadId: row.thread_id,
        attachments,
        at: sub.receivedAt,
      });
    }
  }
  return needed ? seen.outcome === AWAY : away;
}

/** Every minute: what families sent is looked at, then groups he came to in the middle of the week are read back. */
export async function tick(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  // Cut off by a stop: the rules' reading stays.
  ctx.db.prepare("UPDATE f_submissions_bursts SET state = 'done', outcome = 'interrupted', looked_at = ? WHERE state = 'reading'").run(ctx.clock.now().toISOString());
  await finishQuiet(ctx);
  await hearAnswers(ctx);
  await readBack(ctx);
  placeAgain(ctx);
  await lookOnceMore(ctx);
}

/** So many bursts are sorted once more in a minute, of work sent in the last two weeks. */
const ONCE_MORE = 5;
const ONCE_MORE_DAYS = 14;

/** What a child writes by hand in a book: one is easily filed as another, when that other is not in the plan. */
const BY_HAND = [...BOOK_KINDS, "summary"].map((k) => `'${k}'`).join(", ");

/** Photos that are sorted already are sorted once more. False while the AI is away: they have their turn when it is back. */
async function sortAgain(ctx: Ctx, rows: BurstRow[]): Promise<boolean> {
  try {
    for (const row of rows) ctx.db.prepare("UPDATE f_submissions_bursts SET needs_vision = 1 WHERE submission_id = ?").run(row.submission_id);
    if (!(await finish(ctx, rows.map((row) => ({ ...row, needs_vision: 1 })), false))) return true;
    for (const row of rows) ctx.db.prepare("UPDATE f_submissions_bursts SET looked_at = ? WHERE submission_id = ?").run(row.looked_at, row.submission_id);
    return false;
  } catch (err) {
    ctx.log.error({ err: msgOf(err), submission: rows[0]?.submission_id }, "work not sorted once more");
    return true;
  }
}

/**
 * Words in answer to a photo of theirs that is sorted already ("trang này là vở chữa ạ", days later too) say what it is: it is looked at once
 * more, with them. What a person filed stays where it is. While the AI is away the photo waits for it like a new one.
 */
async function hearAnswers(ctx: Ctx): Promise<void> {
  const since = new Date(ctx.clock.now().getTime() - ONCE_MORE_DAYS * 24 * 60 * MIN).toISOString();
  for (const [threadId, said] of saidBy.get(ctx.pack) ?? []) {
    for (const s of said.filter((x) => x.about !== undefined && x.heard !== true && !x.files && x.words !== "")) {
      s.heard = true;
      const rows = ctx.db
        .prepare(
          `SELECT DISTINCT b.* FROM f_submissions_bursts b JOIN f_submissions_media m ON m.submission_id = b.submission_id JOIN p_linglot_submissions s ON s.id = b.submission_id
           WHERE b.thread_id = ? AND (m.msg_id = ? OR m.msg_id LIKE ? || '#%') AND b.state = 'done' AND s.classified_by <> 'person' AND b.last_at > ?`,
        )
        .all(threadId, s.about, s.about, since) as BurstRow[];
      if (rows.length > 0 && wordsAround(ctx, piecesOf(ctx, rows)).includes(s)) await sortAgain(ctx, rows);
    }
  }
}

/**
 * What fitted no homework is sorted once more when the homework of its week has changed since: the plan was written, or understood, only
 * afterwards. So is what he filed himself as one kind of writing by hand when another came into that week only later: a corrected piece of
 * writing was "the writing" as long as the plan named no book for it. Photos that came together are looked at together, and the oldest first,
 * for whether a page is this lesson's or the next one's depends on what the student had already handed in. Nobody is told anything of it.
 */
async function lookOnceMore(ctx: Ctx): Promise<void> {
  const since = new Date(ctx.clock.now().getTime() - ONCE_MORE_DAYS * 24 * 60 * MIN).toISOString();
  const rows = ctx.db
    .prepare(
      `SELECT b.* FROM f_submissions_bursts b JOIN p_linglot_submissions s ON s.id = b.submission_id
       WHERE b.state = 'done' AND s.classified_by <> 'person' AND b.last_at > ?
         AND EXISTS (
           SELECT 1 FROM p_linglot_assignments a WHERE a.class_id = s.class_id AND a.iso_week = s.iso_week AND a.created_at > b.looked_at
             AND ((s.assignment_id IS NULL AND COALESCE(b.kind, '') <> 'workbook') OR (b.kind IN (${BY_HAND}) AND a.kind IN (${BY_HAND}) AND a.kind <> b.kind)))
       ORDER BY b.last_at, b.rowid`,
    )
    .all(since) as BurstRow[];
  const bursts: BurstRow[][] = [];
  for (const row of rows) {
    const near = bursts.find(([b]) => b?.student_id === row.student_id && b.thread_id === row.thread_id && Date.parse(row.last_at) - Date.parse(b.last_at) <= settingsOf(ctx, row.class_id).burstMinutes * MIN);
    if (near) near.push(row);
    else bursts.push([row]);
  }
  for (const burst of bursts.slice(0, ONCE_MORE)) if (!(await sortAgain(ctx, burst))) return;
}

/**
 * Homework taken out of the plan leaves its work without a place. Set again later, it is new homework, and what he had seen to be of that kind
 * goes to it; homework that stood beside it all along gets none of it, and with two of the kind in the week nobody can say which. Nor does
 * homework of a lesson that began after the work was sent. What was filed late although it came from the next week's lesson (its plan was
 * written after it) goes there too. Work a person said is none of this homework stays out of it.
 */
function placeAgain(ctx: Ctx): void {
  const found = ctx.db
    .prepare(
      `SELECT s.id, s.class_id AS classId, s.received_at AS receivedAt, s.iso_week AS isoWeek, s.classified_by AS classifiedBy, s.confidence, MIN(a.id) AS assignmentId FROM p_linglot_submissions s
       JOIN f_submissions_bursts b ON b.submission_id = s.id AND b.state = 'done' AND b.outcome IN ('ai', 'rule')
       JOIN p_linglot_assignments a ON a.class_id = s.class_id AND a.iso_week = s.iso_week AND a.kind = b.kind
       WHERE s.assignment_id IS NULL AND s.classified_by <> 'person' GROUP BY s.id HAVING COUNT(*) = 1 AND MIN(a.created_at) > s.received_at`,
    )
    .all() as { id: string; classId: string; receivedAt: string; isoWeek: string; classifiedBy: "rule" | "ai"; confidence: number; assignmentId: string }[];
  for (const { id, classId, receivedAt, ...place } of found) {
    const homework = ctx.pack.weeks.assignments(classId, place.isoWeek).find((a) => a.id === place.assignmentId);
    const lesson = homework && ctx.pack.calendar.lessonOf(homework);
    if (lesson === undefined || lesson.startAt.getTime() <= Date.parse(receivedAt)) ctx.pack.submissions.reclassify(id, place);
  }
  const late = ctx.db
    .prepare(
      `SELECT s.id, s.student_id AS studentId, s.class_id AS classId, s.iso_week AS isoWeek, s.received_at AS receivedAt, s.classified_by AS classifiedBy, s.confidence, a.kind FROM p_linglot_submissions s
       JOIN p_linglot_assignments a ON a.id = s.assignment_id AND a.kind IN ('workbook', 'notebook', 'workbook_fix', 'writing_fix')
       WHERE s.late = 1 AND s.on_time_by IS NULL AND s.classified_by <> 'person' AND s.received_at > ?`,
    )
    .all(new Date(ctx.clock.now().getTime() - 7 * 24 * 60 * MIN).toISOString()) as (Child & { id: string; isoWeek: string; receivedAt: string; classifiedBy: "rule" | "ai"; confidence: number; kind: AssignmentKind })[];
  for (const s of late) {
    const at = new Date(s.receivedAt);
    const next = s.isoWeek === isoWeekVn(at) ? openWork(ctx, s, at, { except: [s.id] }).find((a) => a.kind === s.kind && a.isoWeek === weekAfter(at)) : undefined;
    if (next) ctx.pack.submissions.reclassify(s.id, { ...placeOf(next), classifiedBy: s.classifiedBy, confidence: s.confidence });
  }
  // Work filed for the week after the one it came in, which it cannot be: it is that week's.
  const early = ctx.db
    .prepare(
      `SELECT s.id, s.student_id AS studentId, s.class_id AS classId, s.assignment_id AS assignmentId, a.iso_week AS isoWeek, s.received_at AS receivedAt, s.classified_by AS classifiedBy, s.confidence, a.kind FROM p_linglot_submissions s
       JOIN p_linglot_assignments a ON a.id = s.assignment_id AND a.kind IN ('workbook', 'workbook_fix', 'writing_fix') WHERE s.classified_by <> 'person' AND s.received_at > ?`,
    )
    .all(new Date(ctx.clock.now().getTime() - ONCE_MORE_DAYS * 24 * 60 * MIN).toISOString()) as (Child & { id: string; assignmentId: string; isoWeek: string; receivedAt: string; classifiedBy: "rule" | "ai"; confidence: number; kind: AssignmentKind })[];
  for (const s of early) {
    const at = new Date(s.receivedAt);
    if (s.isoWeek <= isoWeekVn(at)) continue;
    const open = openWork(ctx, s, at, { except: [s.id] });
    const own = open.find((a) => a.kind === s.kind);
    if (!open.some((a) => a.id === s.assignmentId)) ctx.pack.submissions.reclassify(s.id, { ...(own ? placeOf(own) : { isoWeek: isoWeekVn(at) }), classifiedBy: s.classifiedBy, confidence: s.confidence });
  }
}

/** The photos of a student that have been quiet for `burstMinutes` are finished, oldest first; `threadId`: only those of one group. */
async function finishQuiet(ctx: Ctx, threadId: string | null = null): Promise<void> {
  const now = ctx.clock.now().getTime();
  const bursts = new Map<string, BurstRow[]>();
  for (const row of ctx.db.prepare("SELECT * FROM f_submissions_bursts WHERE state = 'open' AND (? IS NULL OR thread_id = ?) ORDER BY last_at").all(threadId, threadId) as BurstRow[]) {
    const key = `${row.student_id} ${row.thread_id}`;
    bursts.set(key, [...(bursts.get(key) ?? []), row]);
  }
  let away = false;
  for (const rows of bursts.values()) {
    const last = rows.at(-1);
    if (!last || Date.parse(last.last_at) + settingsOf(ctx, last.class_id).burstMinutes * MIN > now) continue;
    try {
      away = await finish(ctx, rows, away);
    } catch (err) {
      ctx.log.error({ err: msgOf(err), submission: last.submission_id }, "submission not finished");
    }
  }
}

// --- work that came before he could take it ----------------------------------------------------------------------------------

/** Groups read back in one minute, and pages of one group: as slow as a person opening one chat after the other. */
const BACK_GROUPS = 4;
const BACK_PAGES = 10;
/** A group Zalo did not give is asked for again after this long, three times in all. */
const BACK_AGAIN_MS = 30 * MIN;
const BACK_TRIES = 3;

/**
 * In the week he takes a class on, or joins a family's group, work goes by that he cannot record: he has no student list or no plan yet.
 * He then asked students for what they had sent that same morning (25/12). Once he has both, the messages of each such child's group since the
 * lesson before that week are read again from Zalo, once, and what was handed in is filed as if it had just come: no like, no word to anybody.
 * A group of last week that was read only from its Monday on is read once more: lesson notes are sent right after a lesson on Sunday evening.
 */
async function readBack(ctx: Ctx): Promise<void> {
  if (!ctx.pack.channel.oldMessages || !ctx.pack.channel.status().connected) return;
  const now = ctx.clock.now();
  const thisWeek = isoWeekVn(now);
  const waits = (threadId: string, week: string): boolean => {
    const r = ctx.db.prepare("SELECT tries, at, done, from_at FROM f_submissions_read_back WHERE thread_id = ? AND iso_week = ?").get(threadId, week) as { tries: number; at: string; done: number; from_at: string | null } | undefined;
    if (r === undefined) return week === thisWeek;
    return (r.done === 0 || r.from_at === null) && r.tries < BACK_TRIES && now.getTime() - Date.parse(r.at) >= BACK_AGAIN_MS;
  };
  const due = ctx.pack.classes.list({ status: "active" }).flatMap(({ id }) =>
    modeOf(ctx, id) === "off"
      ? []
      : [weekBefore(now), thisWeek].flatMap((week) => {
          if (ctx.pack.weeks.assignments(id, week).length === 0) return [];
          const open = ctx.pack.students.list(id).flatMap((st) => {
            const [family, since] = [ctx.pack.families.familyOf(st.id), seesSince(ctx.pack, id, st.id)];
            return family === undefined || since === undefined || !waits(family.threadId, week) ? [] : [{ classId: id, threadId: family.threadId, week, since }];
          });
          if (open.length === 0) return [];
          const monday = new Date(`${mondayOfIsoWeek(week)}T00:00:00+07:00`);
          const from = ctx.pack.calendar.lessonsIn(id, new Date(monday.getTime() - 7 * 24 * 60 * MIN), new Date(monday.getTime() - 1)).at(-1)?.startAt ?? monday;
          return open.filter((g) => g.since > from).map((g) => ({ ...g, from }));
        }),
  );
  for (const g of due.slice(0, BACK_GROUPS)) {
    ctx.db
      .prepare("INSERT INTO f_submissions_read_back (thread_id, iso_week, tries, at) VALUES (?, ?, 1, ?) ON CONFLICT (thread_id, iso_week) DO UPDATE SET tries = tries + 1, at = excluded.at")
      .run(g.threadId, g.week, now.toISOString());
    try {
      const { sent, whole } = await writtenSince(ctx, g.threadId, g.from);
      // As they came: photos close together are looked at together, with the words said around them.
      const gap = settingsOf(ctx, g.classId).burstMinutes * MIN;
      for (const [i, e] of sent.entries()) {
        if (filesOf(e).length > 0) onMedia(ctx, e, { later: true });
        else remember(ctx, e);
        const next = sent[i + 1];
        if (next === undefined || next.at.getTime() - e.at.getTime() > gap) await finishQuiet(ctx, g.threadId);
      }
      if (whole) ctx.db.prepare("UPDATE f_submissions_read_back SET done = 1, from_at = ? WHERE thread_id = ? AND iso_week = ?").run(g.from.toISOString(), g.threadId, g.week);
    } catch (err) {
      ctx.log.warn({ err: msgOf(err), groupId: g.threadId }, "a group's messages could not be read back");
    }
  }
}

/** What others wrote in a group since then, oldest first, from Zalo's own history; `whole`: he got back as far as that. */
async function writtenSince(ctx: Ctx, groupId: string, since: Date): Promise<{ sent: IncomingEvent[]; whole: boolean }> {
  const found = new Map<string, IncomingEvent>();
  let next: OldMessagesPage["next"];
  let whole = false;
  for (let i = 0; i < BACK_PAGES; i++) {
    const page = await ctx.pack.channel.oldMessages?.(groupId, next);
    if (page === undefined) break;
    for (const e of page.messages) if (e.fromSelf !== true && e.at.getTime() >= since.getTime()) found.set(e.msgId, e);
    next = page.next;
    whole = next === undefined || page.messages.some((e) => e.at.getTime() < since.getTime());
    if (whole) break;
  }
  return { sent: [...found.values()].sort((a, b) => a.at.getTime() - b.at.getTime()), whole };
}

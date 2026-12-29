import { existsSync } from "node:fs";
import { z } from "zod";
import { isoWeekVn, type Bi, type IncomingEvent } from "@linglot/core";
import { givenName, msgOf } from "../../src/common.js";
import { vnDay } from "../../src/domain/calendar.js";
import type { Graded, Grading } from "../../src/domain/gradings.js";
import { formatScore } from "../../src/domain/scoring.js";
import { isPage, pagesOf } from "../../src/media/pages.js";
import type { LinglotServices } from "../../src/services.js";
import { ddmmOf } from "../../src/stats.js";
import { addressOf, awakeSince, calmNow, tellTeachers, type ToldTeachers } from "../../src/teachers.js";
import { backoff, blankExercises, drawGrading, FEATURE_ID, isBlank, isPhotoOrFile, isStaff, labelKey, MAX_ATTEMPTS, modeOf, noteFailure, rowsOf, settingsOf, unreadPages, type Ctx } from "./engine.js";
import { answersLine, lacksLine, solvedKeysOf, untoldKeys } from "./solve.js";
import { closeExpired, closeQuestion, waitsUntil } from "./questions.js";
import { assignmentOf, doubtsLine, itemsLine, kindName, nameOf, placesLine, recordScore, slipsLine, spellingLine, workOf } from "./work.js";

/**
 * From a marked page to the student (BS-1 §8). 30 minutes after the last photo, answer of the student or answer key, the marked
 * pages go to the class's teacher group with one line, without approval, and the mark is recorded. A teacher passes them on to
 * the student's private group; Vinh never does. A picture of it from staff there counts as passed on, and only then may the family
 * hear the mark. After 2 hours without one, the teachers are reminded once, with the names; `teacher-watch` follows that up.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const FAMILY_KINDS = new Set(["private", "one_to_one"]);

// --- the words ---------------------------------------------------------------------------------------------------------------

/** What he had nothing to decide by, page by page; an exercise nobody did is told as one, and a page he did not find as a page. */
const undecided = (g: Grading): { page: number; items: Graded[] }[] => {
  const blank = new Set(blankExercises(g).map((b) => `${b.page}|${b.exercise}`));
  return g.pages.flatMap((p) => (p.page === undefined ? [] : [{ page: p.page, items: p.items.filter((i) => i.verdict === "unsure" && !blank.has(`${p.page}|${i.exercise}`)) }]));
};

/** What a template needs to say about a marked piece of work. */
export function markedData(ctx: Ctx, g: Grading): Record<string, unknown> {
  const full = nameOf(ctx, g.studentId);
  // Pages the teachers have no key of, solved by Vinh: said plainly, with what a page lacked.
  const own = solvedKeysOf(ctx, g);
  const same = (a: { exercise: string; item: string }, b: { exercise: string; item: string }): boolean => labelKey(a) === labelKey(b);
  const lacking = own.flatMap((k) => k.items.filter((i) => i.lacks !== undefined && g.pages.some((p) => p.page === k.page && p.items.some((x) => x.verdict === "unsure" && same(x, i)))));
  const unsure = placesLine(undecided(g).map((p) => ({ ...p, items: p.items.filter((i) => !lacking.some((l) => same(l, i))) })));
  const doubts = doubtsLine(g.pages);
  const slips = slipsLine(g.pages);
  const spelling = spellingLine(g.pages);
  const blank = [...new Set(blankExercises(g).map((b) => b.exercise))].join(", ");
  const said = g.pages.flatMap((p) => p.items).filter((i) => i.said === true);
  const unknown = g.pages.filter((p) => p.page === undefined).length;
  const book = ctx.pack.books.of(g.classId);
  const lost = unreadPages(ctx, g.submissionId);
  return {
    name: full,
    short: givenName(full),
    classId: g.classId,
    kind: kindName(workOf(ctx, g).kind),
    late: g.late,
    hasScore: g.score !== undefined,
    noScore: g.score === undefined,
    score: g.score === undefined ? "" : { vi: formatScore(g.score, "vi"), en: formatScore(g.score, "en") },
    hasSolved: own.length > 0,
    solved: own.map((k) => k.page).join(", "),
    hasLacks: lacking.length > 0,
    lacks: lacksLine(lacking),
    hasDoubts: doubts.vi !== "",
    doubts,
    hasSlips: slips.vi !== "",
    slips,
    hasSpelling: spelling.vi !== "",
    spelling,
    hasUnsure: unsure.vi !== "",
    unsure,
    hasBlank: blank !== "",
    blank,
    hasSaid: said.length > 0,
    said: {
      vi: said.map((i) => `bài ${i.exercise} câu ${i.item} ${i.answer.trim() === "" ? "bỏ trống" : `là “${i.answer}”`}`).join("; "),
      en: said.map((i) => `exercise ${i.exercise} item ${i.item}: ${i.answer.trim() === "" ? "left blank" : `“${i.answer}”`}`).join("; "),
    },
    hasUnknown: unknown > 0,
    unknown,
    book: { vi: book ?? "sách của lớp", en: book ?? "the class's book" },
    hasLost: lost > 0,
    lost,
  };
}

// --- to the teacher group ------------------------------------------------------------------------------------------------------

/**
 * Draws the marked pages and puts them in the class's teacher group under `text`. The message is remembered, so a reply to it is
 * about this student. Throws when the pages cannot be drawn. Used for every send of marked pages to teachers.
 */
export async function sendMarked(ctx: Ctx, g: Grading, key: string, text: Bi, o: { pages?: number[]; tag?: string } = {}): Promise<ToldTeachers> {
  const files = await drawGrading(ctx, g);
  if (files.length === 0) throw new Error(`grading ${g.id}: its pages are gone`);
  const some = o.pages !== undefined && files.length === g.pages.length ? files.filter((_, i) => o.pages?.includes(i) === true) : files;
  const told = tellTeachers(ctx, { key, classId: g.classId, text, images: some.length > 0 ? some : files, tag: o.tag ?? false });
  if (told.ok && !told.send.dropped) rememberPages(ctx, key, g.id);
  return told;
}

export function rememberPages(ctx: Ctx, key: string, gradingId: string): void {
  ctx.db.prepare("INSERT OR IGNORE INTO f_grading_page_msgs (send_key, grading_id, at) VALUES (?, ?, ?)").run(key, gradingId, ctx.clock.now().toISOString());
}

/** The class has nobody Vinh can write to: the operations group hears it, once a day per class. */
function nobody(ctx: Ctx, classId: string, reason: Bi): void {
  ctx.pack.askOperations({ key: `${FEATURE_ID}:nobody:${classId}:${vnDay(ctx.clock.now())}`, feature: FEATURE_ID, classId, text: reason });
}

/** The marked pages are with the teachers: the mark is recorded, and passing them on is waited for (again, after a correction). */
export function noteSent(ctx: Ctx, g: Grading): void {
  closeReturn(ctx, g);
  closeQuestion(ctx, g.submissionId);
  recordScore(ctx, ctx.pack.gradings.markSent(g.id));
}

/** The student has the marked work: its mark counts, and nobody is reminded to pass it on. */
export function noteReturned(ctx: Ctx, gradingId: string, at: Date): void {
  const g = ctx.pack.gradings.get(gradingId);
  if (g?.state === "draft" && modeOf(ctx, g.classId) === "auto") noteSent(ctx, g);
  // Corrected, or passed on already, meanwhile.
  if (ctx.pack.gradings.get(gradingId)?.state !== "sent") return;
  const back = ctx.pack.gradings.markReturned(gradingId, at);
  recordScore(ctx, back);
  closeReturn(ctx, back);
}

/** The send that takes a marked piece to its family when somebody told him to. */
export const passedKey = (gradingId: string | undefined, nonce: string): string => `${FEATURE_ID}:passed:${gradingId ?? ""}:${nonce}`;

/** The sends of marked work to its family since `from` that the family does not have: failed for good, or taken back whole (a picture still there keeps it). */
function undelivered(ctx: Ctx, from: string): { k: string; made: string; at: string }[] {
  const failed = ctx.db.prepare("SELECT idempotency_key AS k, created_at AS made, updated_at AS at FROM outbox WHERE state = 'failed' AND idempotency_key LIKE ? AND updated_at > ?").all(`${FEATURE_ID}:passed:%`, from) as { k: string; made: string; at: string }[];
  const unsent = rowsOf<{ k: string; made: string; at: string }>(
    ctx,
    `SELECT o.idempotency_key AS k, o.created_at AS made, MAX(t.at) AS at FROM outbox o JOIN messages m ON m.outbox_id = o.id LEFT JOIN f_class_insight_taken_back t ON t.msg_id = m.msg_id
     WHERE o.state = 'sent' AND o.idempotency_key LIKE ? AND o.updated_at > ? GROUP BY o.id HAVING COUNT(m.id) = COUNT(t.msg_id)`,
    `${FEATURE_ID}:passed:%`,
    from,
  );
  return [...failed, ...unsent];
}

/** A marked piece on its way to its family counts as given back; when the family does not have it after all, it is waited for again. */
export function takeBackUndelivered(ctx: Ctx): void {
  const gone = undelivered(ctx, new Date(ctx.clock.now().getTime() - 24 * HOUR).toISOString());
  const sends = ctx.db.prepare("SELECT idempotency_key AS k FROM outbox WHERE idempotency_key LIKE ? AND state NOT IN ('skipped', 'cancelled')");
  let ever: Set<string> | undefined;
  for (const { k, made, at } of gone) {
    const g = ctx.pack.gradings.get(k.split(":")[2] ?? "");
    const given = g?.returnedAt?.getTime() ?? 0;
    // Passed on by a teacher before or after, or sent again since: that one counts.
    if (g?.state !== "returned" || given < Date.parse(made) || given > Date.parse(at)) continue;
    // An earlier send that failed or was taken back long ago is no more with them than this one.
    const lost = (ever ??= new Set(undelivered(ctx, "").map((x) => x.k)));
    if ((sends.all(`${FEATURE_ID}:passed:${g.id}:%`) as { k: string }[]).some((s) => !lost.has(s.k))) continue;
    recordScore(ctx, ctx.pack.gradings.markNotReturned(g.id));
  }
}

/** The marked pieces this class's teachers got in the last while. */
const lately = (ctx: Ctx, classId: string, ms: number): Grading[] =>
  (ctx.db.prepare("SELECT grading_id AS id FROM f_grading_page_msgs WHERE send_key LIKE ? AND at >= ?").all(`${FEATURE_ID}:marked:${classId}:%`, new Date(ctx.clock.now().getTime() - ms).toISOString()) as { id: string }[])
    .flatMap((r) => ctx.pack.gradings.get(r.id) ?? []);

/**
 * What is said of the exercises a child left out: one that nobody has done is told once and asked about, of one that others did every child
 * who left it out is named.
 */
function leftOut(before: readonly Grading[], g: Grading): { hasBlank: boolean; blank: string; askBlank: boolean } {
  const key = (b: { page: number; exercise: string }): string => `${b.page}|${b.exercise}`;
  const told = new Set(before.flatMap((x) => blankExercises(x).map(key)));
  const done = new Set(before.flatMap((x) => x.pages.flatMap((p) => (p.page === undefined ? [] : p.items.filter((i) => !isBlank(i)).map((i) => key({ page: p.page as number, exercise: i.exercise }))))));
  const say = blankExercises(g).filter((b) => done.has(key(b)) || !told.has(key(b)));
  return { hasBlank: say.length > 0, blank: [...new Set(say.map((b) => b.exercise))].join(", "), askBlank: say.some((b) => !done.has(key(b))) };
}

/**
 * The marked pages of one piece go to its class's teachers, and the mark is recorded; throws when they did not go. Pieces come one
 * after another: what is asked of the teachers is said with the first.
 */
export async function toTeachers(ctx: Ctx, g: Grading): Promise<void> {
  // The first time his own answers to a page are used in a class, its teachers see them.
  const shown = untoldKeys(ctx, g);
  const text = ctx.templates.both("marked", {
    ...markedData(ctx, g), hasAnswers: shown.length > 0, answers: answersLine(shown), ...leftOut(lately(ctx, g.classId, 7 * 24 * HOUR), g),
    askPass: g.score !== undefined && lately(ctx, g.classId, 12 * HOUR).length === 0,
  });
  const told = await sendMarked(ctx, g, `${FEATURE_ID}:marked:${g.classId}:${g.id}`, text);
  if (!told.ok) throw new Error(told.reason.en);
  if (told.send.dropped) throw new Error(`refused: ${told.send.refused ?? "dropped"}`);
  if (modeOf(ctx, g.classId) === "shadow") {
    ctx.db.prepare("INSERT OR IGNORE INTO f_grading_kept (grading_id, reason, at) VALUES (?, 'shadow', ?)").run(g.id, ctx.clock.now().toISOString());
    return;
  }
  noteSent(ctx, g);
  for (const k of shown) ctx.pack.solved.tell(g.classId, k.bookId, k.page);
}

type DueRow = { submission_id: string; grading_id: string; kept: number; attempts: number; clock_at: string | null; wanted_at: string | null; updated_at: string; last_at: string | null; received_at: string };

/** When the marked pages go: `sendAfterMin` after the last photo, answer or key, at once when they were asked for since; not while a question to the student is open. */
function dueAt(ctx: Ctx, r: DueRow, classId: string): Date {
  const from = Math.max(...[r.last_at ?? r.received_at, r.clock_at].flatMap((x) => (x === null ? [] : [Date.parse(x)])));
  const due = r.wanted_at !== null && Date.parse(r.wanted_at) >= from ? from : from + settingsOf(ctx, classId).sendAfterMin * MIN;
  return new Date(Math.max(due, waitsUntil(ctx, r.submission_id, classId)?.getTime() ?? 0));
}

/**
 * Once a minute, after the marking: every marked piece whose time came goes to its teachers, who check every page before a family
 * sees it. In trial mode, or for a class he has not started with, the message is a draft and the work stays one. Once he works there for
 * real, what he marked on trial of this and last week goes to them as well: Monday's table would ask them to mark it.
 */
export async function sendDue(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  closeExpired(ctx);
  const now = ctx.clock.now().getTime();
  const lastWeek = isoWeekVn(new Date(now - 7 * 24 * HOUR));
  const rows = ctx.db
    .prepare(
      `SELECT q.submission_id, q.grading_id, EXISTS (SELECT 1 FROM f_grading_kept k WHERE k.grading_id = g.id) AS kept, q.attempts, q.clock_at, q.wanted_at, q.updated_at, s.received_at,
              (SELECT MAX(m.at) FROM f_submissions_media m WHERE m.submission_id = q.submission_id) AS last_at
       FROM f_grading_queue q JOIN p_linglot_gradings g ON g.id = q.grading_id JOIN p_linglot_submissions s ON s.id = q.submission_id
       WHERE q.state = 'graded' AND g.state = 'draft' ORDER BY q.created_at, q.rowid`,
    )
    .all() as DueRow[];
  for (const r of rows) {
    const g = ctx.pack.gradings.get(r.grading_id);
    if (g === undefined || ctx.pack.classes.get(g.classId)?.status !== "active" || dueAt(ctx, r, g.classId).getTime() > now) continue;
    if (r.kept === 1 && (modeOf(ctx, g.classId) === "shadow" || g.isoWeek < lastWeek)) continue;
    if (r.attempts > 0 && now - Date.parse(r.updated_at) < backoff(r.attempts)) continue;
    const to = ctx.pack.classes.teacherGroupOf(g.classId);
    if (!to.ok) {
      nobody(ctx, g.classId, to.reason);
      continue;
    }
    try {
      await toTeachers(ctx, g);
    } catch (err) {
      failed(ctx, r, g, err);
    }
  }
}

/** Tried again later; given up after `MAX_ATTEMPTS`, when the management is told that a teacher has to mark it. */
function failed(ctx: Ctx, r: DueRow, g: Grading, err: unknown): void {
  const attempts = r.attempts + 1;
  ctx.log.warn({ grading: g.id, attempts, err: msgOf(err) }, "marked pages not sent to the teachers");
  noteFailure(ctx, r.submission_id, attempts, "graded");
  if (attempts < MAX_ATTEMPTS) return;
  const name = nameOf(ctx, g.studentId);
  ctx.pack.alert({
    level: "warn",
    key: `grading-not-sent:${g.id}`,
    titleVi: `Chưa gửi được bài đã chấm của ${name} (${g.classId})`,
    detailVi: `Vinh đã chấm bài của ${name} lớp ${g.classId} nhưng không gửi được ảnh vào nhóm giáo viên (thử ${attempts} lần), điểm chưa được ghi. Nhờ thầy cô chấm bài này, hoặc báo Tri kiểm tra máy.`,
    titleEn: `Could not send ${name}'s marked work (${g.classId})`,
    detailEn: `Vinh marked ${name}'s work in ${g.classId} but could not send the pages to the teacher group (${attempts} tries); the mark is not recorded. Please have the teacher mark it, or ask Tri to check the machine.`,
  });
}

/** Work of which no photo could be read, when the student cannot be asked for a new one: the teachers are told, once. */
export function tellUnread(ctx: Ctx, sub: { id: string; classId: string; studentId: string; receivedAt: Date }): void {
  const text = ctx.templates.both("unread", { name: nameOf(ctx, sub.studentId), classId: sub.classId, sent: ddmmOf(vnDay(sub.receivedAt)) });
  const told = tellTeachers(ctx, { key: `${FEATURE_ID}:unread:${sub.classId}:${sub.id}`, classId: sub.classId, text, tag: ctx.pack.people.route("homework", sub.classId)[0] ?? false });
  if (!told.ok) nobody(ctx, sub.classId, told.reason);
}

/** One short line to the teachers about marking that stays as it is; a reply to it is about this student's work. */
function tellLate(ctx: Ctx, g: Grading, key: string, o: { words: string; item?: Bi }): void {
  const told = tellTeachers(ctx, {
    key,
    classId: g.classId,
    tag: false,
    text: ctx.templates.both("late-words", {
      name: nameOf(ctx, g.studentId),
      kind: kindName(workOf(ctx, g).kind),
      answered: o.item !== undefined,
      item: o.item ?? { vi: "", en: "" },
      photo: o.item === undefined,
      hasWords: o.words !== "",
      words: o.words.slice(0, 300),
      mayRemark: o.item === undefined && g.state !== "returned",
    }),
  });
  if (!told.ok) return nobody(ctx, g.classId, told.reason);
  if (!told.send.dropped) rememberPages(ctx, key, g.id);
}

/** The student answered Vinh's question when the teachers had the page already, or had changed its marking. */
export const tellLateAnswer = (ctx: Ctx, g: Grading, items: readonly { exercise: string; item: string }[], words: string): void =>
  tellLate(ctx, g, `${FEATURE_ID}:late-answer:${g.classId}:${g.submissionId}`, { words: words.trim(), item: itemsLine(items) });

/** What families wrote under their last photos. The archive keeps no text of private groups, so neither does this: memory only, lost on a restart. */
const captions = new Map<string, string>();
const MAX_CAPTIONS = 500;

export function noteCaption(ctx: Ctx, e: IncomingEvent): void {
  if (!e.text || !e.attachments.some(isPhotoOrFile) || ctx.pack.families.childOf(e.threadId) === undefined) return;
  captions.set(e.msgId, e.text.trim());
  const oldest = captions.keys().next().value;
  if (captions.size > MAX_CAPTIONS && oldest !== undefined) captions.delete(oldest);
}

/** A photo for homework the teachers have the marking of: told once per piece of work, with what was written under it. */
export function tellLatePhoto(ctx: Ctx, g: Grading, submissionId: string): void {
  const said = ctx.db.prepare("SELECT msg_id FROM f_submissions_media WHERE submission_id = ? ORDER BY at").all(submissionId) as { msg_id: string }[];
  tellLate(ctx, g, `${FEATURE_ID}:late-photo:${g.classId}:${g.submissionId}`, { words: said.flatMap((m) => captions.get(m.msg_id.replace(/#\d+$/u, "")) ?? []).join(" ") });
}

// --- passed on, or not yet -----------------------------------------------------------------------------------------------------

/** The teachers were asked to pass this piece on, and nobody has yet. */
export const askedToPassOn = (ctx: Ctx, g: Pick<Grading, "id">): boolean => ctx.db.prepare("SELECT 1 FROM f_grading_reminded WHERE grading_id = ?").get(g.id) !== undefined;

/** Nothing waits for this work any more: its reminder task is done. */
function closeReturn(ctx: Ctx, g: Pick<Grading, "id">): void {
  const r = ctx.db.prepare("SELECT task_key FROM f_grading_reminded WHERE grading_id = ?").get(g.id) as { task_key: string } | undefined;
  if (!r) return;
  ctx.pack.teacherTasks.done(r.task_key);
  ctx.db.prepare("DELETE FROM f_grading_reminded WHERE grading_id = ?").run(g.id);
}

const RETURNED_PROMPT = "returned-work";
/** The last look at a picture still going on in each group. */
const looking = new WeakMap<LinglotServices, Map<string, Promise<void>>>();

/** Pictures sent this close to marked work being passed on go with it. */
const PASSED_MS = 5 * MIN;

/** The management may be the parent: what they put into a student's own group is that student's work, unless it goes with marked work passed on. */
export const handsIn = (ctx: Ctx, e: Pick<IncomingEvent, "senderId" | "at">, child: { studentId: string; classId: string }): boolean =>
  ctx.pack.people.onlyManages(e.senderId, child.classId) &&
  !ctx.pack.gradings.ofStudent(child.classId, child.studentId).some((g) => g.returnedAt !== undefined && Math.abs(g.returnedAt.getTime() - e.at.getTime()) < PASSED_MS);

/** Pictures of what a teacher sent, and of each waiting piece, that are compared. */
const SENT_PAGES = 4;
const WORK_PAGES = 3;

/**
 * A picture from staff in a student's private group may be the marked work passed on, or something else: which waiting pieces it
 * shows is for the vision tier to see. A forwarded picture arrives as a new one, so when nobody can look any picture counts.
 * One that shows none of them may be the child's own work (`handsIn`). Pictures in one group are looked at one after another: the second
 * page of marked work must find the first one settled.
 */
export async function onStaffPicture(ctx: Ctx, e: IncomingEvent): Promise<void> {
  if (modeOf(ctx) === "off" || e.fromSelf === true || !e.attachments.some(isPhotoOrFile)) return;
  const child = ctx.pack.families.childOf(e.threadId);
  if (!child || !FAMILY_KINDS.has(ctx.directory.group(e.threadId)?.kind ?? "") || !isStaff(ctx, e.senderId, child.classId)) return;
  const threads = looking.get(ctx.pack) ?? new Map<string, Promise<void>>();
  looking.set(ctx.pack, threads);
  const turn = (threads.get(e.threadId) ?? Promise.resolve()).then(async () => {
    const waiting = ctx.pack.gradings.waiting(child.classId).filter((g) => g.studentId === child.studentId && (g.sentAt?.getTime() ?? Infinity) <= e.at.getTime());
    const shown = waiting.length === 0 ? [] : await shownIn(ctx, e, waiting);
    for (const g of shown) noteReturned(ctx, g.id, e.at);
    if (shown.length === 0 && handsIn(ctx, e, child)) ctx.pack.emit("work.given", { ...child, event: e });
  });
  const over = turn.catch(() => undefined);
  threads.set(e.threadId, over);
  await turn.finally(() => {
    if (threads.get(e.threadId) === over) threads.delete(e.threadId);
  });
}

async function shownIn(ctx: Ctx, e: IncomingEvent, waiting: Grading[]): Promise<Grading[]> {
  try {
    const images: string[] = [];
    for (const a of e.attachments.filter(isPhotoOrFile)) {
      const f = await ctx.media.get(a);
      images.push(...(f.mime.startsWith("image/") ? [f.path] : (await pagesOf([f], { maxPdfPages: SENT_PAGES })).filter(isPage).map((p) => p.path)));
    }
    images.splice(SENT_PAGES);
    if (images.length === 0) return waiting;
    const lines = [`Giáo viên gửi / the teacher sent: ảnh / pictures 1-${images.length}${e.text ? `, “${e.text.slice(0, 300)}”` : ""}`, "Bài đã chấm đang chờ chuyển / marked work waiting to be passed on:"];
    waiting.forEach((g, i) => {
      const paths = [...new Set(g.pages.map((p) => p.path))].filter((p) => existsSync(p)).slice(0, WORK_PAGES);
      const from = images.length + 1;
      images.push(...paths);
      const sub = ctx.pack.submissions.get(g.submissionId);
      const title = (sub ? assignmentOf(ctx, sub)?.title : undefined) ?? kindName(workOf(ctx, g).kind).vi;
      const pages = g.pages.flatMap((p) => p.page ?? []).join(", ");
      lines.push(`w${i + 1}: ${title}${pages !== "" ? `, trang sách / book pages ${pages}` : ""}${g.score !== undefined ? `, ${formatScore(g.score, "vi")} điểm / points` : ""}: ${paths.length === 0 ? "không còn ảnh / no picture left" : `ảnh / pictures ${from}-${images.length}`}`);
    });
    const { works } = await ctx.ai.extract(z.object({ works: z.array(z.string()) }), { images, system: lines.join("\n") }, { tier: "look", feature: FEATURE_ID, prompt: RETURNED_PROMPT, effort: "none", maxTokens: 256 });
    return waiting.filter((_, i) => works.includes(`w${i + 1}`));
  } catch (err) {
    ctx.log.warn({ err: msgOf(err), thread: e.threadId }, "a teacher's picture was not looked at; it counts as the marked work passed on");
    return waiting;
  }
}

/** The same homework was handed in once more and that is marked: the newer one is what the child gets. */
function overtaken(ctx: Ctx, g: Grading): boolean {
  const work = (x: Grading) => ctx.pack.submissions.get(x.submissionId);
  const old = work(g);
  return old?.assignmentId !== undefined && ctx.pack.gradings.ofStudent(g.classId, g.studentId).some((x) => {
    const w = work(x);
    return (x.state === "sent" || x.state === "returned") && w !== undefined && w.assignmentId === old.assignmentId && w.receivedAt > old.receivedAt;
  });
}

/** Work marked again, handed in again or taken over by a teacher since the reminder: nobody is asked to pass it on. */
function closeStale(ctx: Ctx): void {
  for (const r of ctx.db.prepare("SELECT grading_id FROM f_grading_reminded").all() as { grading_id: string }[]) {
    const g = ctx.pack.gradings.get(r.grading_id);
    if (g?.state !== "sent" || overtaken(ctx, g)) closeReturn(ctx, { id: r.grading_id });
  }
}

/**
 * Once a minute: a class with marked work that nobody passed on for 2 hours gets one reminder naming every student who waits; each
 * is named in one reminder only, and the next follow-ups are the teacher tasks'. The teachers' night does not count: work marked at
 * one in the morning is asked about at nine. A student with no confirmed private group is left out: Vinh cannot see whether they got
 * theirs.
 */
export function remindReturns(ctx: Ctx): void {
  const mode = modeOf(ctx);
  if (mode === "off" || mode === "shadow") return;
  closeStale(ctx);
  const now = ctx.clock.now().getTime();
  const asked = new Set((ctx.db.prepare("SELECT grading_id FROM f_grading_reminded").all() as { grading_id: string }[]).map((r) => r.grading_id));
  const byClass = new Map<string, Grading[]>();
  for (const g of ctx.pack.gradings.waiting()) {
    // What he could not mark is the teachers' to mark, not a marked piece to pass on.
    if (g.score === undefined || asked.has(g.id) || overtaken(ctx, g) || ctx.pack.families.familyOf(g.studentId) === undefined || ctx.pack.classes.get(g.classId)?.status !== "active") continue;
    byClass.set(g.classId, [...(byClass.get(g.classId) ?? []), g]);
  }
  for (const [classId, list] of byClass) {
    const after = settingsOf(ctx, classId).returnReminderAfterMin * MIN;
    const oldest = list[0];
    // From when they got it, or last did something about it: work they had taken back from a family is not asked about at once.
    if (oldest === undefined || !calmNow(ctx, classId) || now - Math.max(oldest.sentAt?.getTime() ?? now, oldest.updatedAt.getTime(), awakeSince(ctx, classId).getTime()) < after) continue;
    const marker = ctx.pack.people.route("homework", classId)[0];
    const names = [...new Set(list.map((g) => nameOf(ctx, g.studentId)))].join(", ");
    const told = tellTeachers(ctx, {
      key: `${FEATURE_ID}:waiting:${classId}:${oldest.id}:${oldest.sentAt?.toISOString() ?? ""}`,
      classId,
      tag: marker ?? false,
      text: ctx.templates.both("return-reminder", { ...addressOf(ctx, marker), classId, names }),
    });
    if (!told.ok) {
      nobody(ctx, classId, told.reason);
      continue;
    }
    if (told.send.dropped) continue;
    for (const g of list) {
      const key = `${FEATURE_ID}:return:${classId}:${g.id}:${g.sentAt?.toISOString() ?? ""}`;
      const name = nameOf(ctx, g.studentId);
      ctx.pack.teacherTasks.open({
        key,
        classId,
        text: { vi: `chuyển bài ${kindName(workOf(ctx, g).kind).vi} đã chấm cho ${name} lớp ${classId}`, en: `pass the marked ${kindName(workOf(ctx, g).kind).en} on to ${name} in ${classId}` },
        outboxId: told.send.id,
        ...(marker !== undefined ? { personId: marker } : {}),
      });
      // One message, several tasks: a heart or a reply from the teacher in the group covers them all.
      ctx.db.prepare("INSERT OR IGNORE INTO f_grading_reminded (grading_id, task_key, at) VALUES (?, ?, ?)").run(g.id, key, ctx.clock.now().toISOString());
    }
  }
}

import { foldVi, isoWeekVn, type Bi } from "@linglot/core";
import { givenName } from "../../src/common.js";
import { vnDay } from "../../src/domain/calendar.js";
import type { LinglotEvents } from "../../src/domain/events.js";
import type { Grading } from "../../src/domain/gradings.js";
import { formatScore } from "../../src/domain/scoring.js";
import { ddmmOf } from "../../src/stats.js";
import { commentShown, FEATURE_ID, modeOf, settingsOf, type Ctx } from "./engine.js";
import { sendMarked } from "./flow.js";
import { assignmentOf, itemsAt, kindName, labelOf, nameOf, weekWords, workOf } from "./work.js";

/**
 * Families and returned work: `grading.mine` answers a student or parent about the child's own
 * returned work, the child always from the family group a person confirmed (never from the words); and a family's dispute
 * of returned work (`family.notice`, kind dispute) shows the teachers the page it is about. A mark is told only once a teacher
 * passed the pages on.
 */

/** A dispute or a question about work returned in the last weeks is about that work. */
const RECENT_MS = 21 * 86_400_000;

// --- what a family's words name ---------------------------------------------------------------------------------------------

/** An item a family names ("câu 5", "bài 2 câu 3", "item 5"), on folded text; the first one. */
const ITEM_RE = /(?:\b(?:bai|exercise|ex)\.?\s*(\d{1,3}[a-h]?)\W{0,3}\s*)?\b(?:cau|item|question|q)\.?\s*(\d{1,3}[a-h]?)\b/u;

function itemNamed(text: string): { exercise?: string; item: string } | undefined {
  const m = ITEM_RE.exec(foldVi(text.slice(0, 1000)));
  if (!m?.[2]) return undefined;
  return m[1] === undefined ? { item: m[2] } : { exercise: m[1], item: m[2] };
}

const weekBefore = (now: Date): string => isoWeekVn(new Date(now.getTime() - 7 * 86_400_000));

/** "tuần trước" / "last week" → the week before; "tuần này" / "this week" → this week; else undefined (the latest work). */
function weekNamed(text: string, now: Date): string | undefined {
  const t = foldVi(text.slice(0, 1000));
  if (/\b(?:tuan truoc|last week)\b/u.test(t)) return weekBefore(now);
  return /\b(?:tuan nay|this week)\b/u.test(t) ? isoWeekVn(now) : undefined;
}

// --- a dispute ---------------------------------------------------------------------------------------------------------------

/** Words that make a dispute one about grading ("chấm", "điểm", "sai", "nhầm", "mark", "graded"), on folded text. */
const GRADING_WORDS_RE = /\b(?:cham|diem|sai|nham|marks?|marked|marking|graded?|grading|scores?|scored|wrong)\b/u;

/**
 * True when a family's dispute is about grading: it names an item ("câu 3") or uses grading words. The same notice kind
 * also carries "cháu nộp bài rồi mà báo thiếu" (work marked missing), which is not about the returned work.
 */
function aboutGrading(text: string): boolean {
  const t = text.slice(0, 1000);
  return itemNamed(t) !== undefined || GRADING_WORDS_RE.test(foldVi(t));
}

/**
 * A family disputes returned work (`notice.added`, kind dispute, from the family's own group): the student's latest work
 * returned in the last weeks is the work it is about; the item it names (if any) is recorded with it, and that page goes to
 * the class's teacher group (a reply to it corrects it). A dispute that names no item and uses no
 * grading words (work handed in but marked missing), or one with no returned work, is left to the handoff alone, even when
 * the student has returned work as well.
 */
export async function onDispute(ctx: Ctx, e: LinglotEvents["notice.added"]): Promise<void> {
  if (e.kind !== "dispute" || e.studentId === undefined || e.classId === undefined || modeOf(ctx) === "off") return;
  const notice = ctx.pack.notices.get(e.id);
  if (!notice || !aboutGrading(notice.text)) return;
  const since = ctx.clock.now().getTime() - RECENT_MS;
  const g = ctx.pack.gradings.ofStudent(e.classId, e.studentId).find((x) => x.state === "returned" && (x.returnedAt?.getTime() ?? 0) >= since);
  if (!g) return;
  const named = itemNamed(notice.text);
  const hits = named ? itemsAt(g, named.exercise, named.item) : [];
  const hit = hits.length === 1 ? hits[0] : undefined;
  const inserted = ctx.db
    .prepare("INSERT OR IGNORE INTO f_grading_disputes (notice_id, grading_id, exercise, item, at) VALUES (?, ?, ?, ?, ?)")
    .run(e.id, g.id, hit?.item.exercise ?? named?.exercise ?? null, hit?.item.item ?? named?.item ?? null, ctx.clock.now().toISOString()).changes;
  if (inserted === 0) return;
  const what = hit ? labelOf(hit.item) : named ? labelOf({ exercise: named.exercise ?? "", item: named.item }) : undefined;
  const text = ctx.templates.both("dispute", {
    name: nameOf(ctx, g.studentId),
    classId: e.classId,
    kind: kindName(workOf(ctx, g).kind),
    hasItem: what !== undefined,
    item: what ?? { vi: "", en: "" },
    text: notice.text.slice(0, 500),
    example: `${what?.vi ?? "câu 5"} đúng`,
  });
  const marker = ctx.pack.people.route("homework", e.classId)[0];
  await sendMarked(ctx, g, `${FEATURE_ID}:dispute:${e.classId}:${g.isoWeek}:${g.studentId}:${e.id}`, text, { ...(hit ? { pages: [hit.pageIndex] } : {}), ...(marker !== undefined ? { tag: marker } : {}) });
}

// --- grading.mine ------------------------------------------------------------------------------------------------------------

/** What the answer knows (for the conversation), and the templates that say it when nobody else can. */
type MineAnswer = { parts: { template: string; data: Record<string, unknown> }[]; facts: Record<string, unknown> };

/** A piece of the child's work: marked (`g`), or received and not marked yet. */
type Piece = { g?: Grading; kind: Bi; title?: string; week: string; at: Date };
/** As many pieces as one answer is about. */
const MOST_PIECES = 5;

/** The child's pieces of Workbook and supplementary work, newest first: those of `week`, else those of the last weeks (or the last one there is). */
function piecesOf(ctx: Ctx, classId: string, studentId: string, week: string | undefined): Piece[] {
  const marked = ctx.pack.gradings.ofStudent(classId, studentId);
  const queued = ctx.db.prepare("SELECT submission_id AS id FROM f_grading_queue WHERE class_id = ? AND student_id = ? AND state IN ('pending', 'waiting')").all(classId, studentId) as { id: string }[];
  const pieces = [
    ...marked.map((g) => ({ g, sub: ctx.pack.submissions.get(g.submissionId) })),
    ...queued.filter((q) => !marked.some((g) => g.submissionId === q.id)).map((q) => ({ g: undefined, sub: ctx.pack.submissions.get(q.id) })),
  ].flatMap(({ g, sub }): Piece[] => {
    const a = sub ? assignmentOf(ctx, sub) : undefined;
    // Not marked by Vinh: it only waits to be put aside.
    if (g === undefined && (sub === undefined || (a !== undefined && a.kind !== "workbook" && a.kind !== "supplementary"))) return [];
    const kind = kindName(a?.kind === "supplementary" ? "supplementary" : "workbook");
    return [{ ...(g ? { g } : {}), kind, ...(a ? { title: a.title } : {}), week: sub?.forWeek ?? g?.isoWeek ?? "", at: sub?.receivedAt ?? g?.createdAt ?? new Date(0) }];
  });
  pieces.sort((x, y) => y.at.getTime() - x.at.getTime());
  if (week !== undefined) return pieces.filter((p) => p.week === week || p.g?.isoWeek === week).slice(0, MOST_PIECES);
  const since = ctx.clock.now().getTime() - RECENT_MS;
  return pieces.filter((p, i) => i === 0 || p.at.getTime() >= since).slice(0, MOST_PIECES);
}

/**
 * The child's own marked work as a family may hear it: the recent pieces (or those of the week named), each with its state; the
 * mark, the comment and the items not right yet only of what a teacher passed on. For an item asked about, the child's answer
 * in the latest piece passed on and, only when that item is wrong, the answer key. Never a mark or a key of anything else.
 */
export function mineAnswer(ctx: Ctx, child: { studentId: string; classId: string }, o: { question?: string | undefined; week?: "this" | "last" | undefined; item?: string | undefined }): MineAnswer {
  const now = ctx.clock.now();
  const q = o.question ?? "";
  const week = o.week === "this" ? isoWeekVn(now) : o.week === "last" ? weekBefore(now) : weekNamed(q, now);
  const pieces = piecesOf(ctx, child.classId, child.studentId, week);
  const full = ctx.pack.students.get(child.studentId)?.name ?? "";
  const name = full === "" ? "" : givenName(full);
  // The class teacher's title as families hear it ("cô", "thầy"); "thầy cô" while nobody said which.
  const title: Bi = { vi: ctx.pack.people.titleOf(ctx.pack.people.gvOf(child.classId) ?? "") ?? "thầy cô", en: "your teacher" };
  const dataOf = (p?: Piece): Record<string, unknown> => {
    const w = p?.week ?? week;
    const when: Bi = w === undefined || w === "" ? { vi: "", en: "" } : weekWords(ctx, w);
    return { name, kind: p?.kind ?? kindName("workbook"), when, hasWhen: when.vi !== "", title };
  };
  const returned = (p: Piece): boolean => p.g?.state === "returned";
  const wrongOf = (g: Grading): Bi[] => g.pages.flatMap((p) => p.items).filter((i) => i.verdict === "wrong").map(labelOf);
  const framed = (g: Grading): boolean => g.commentBy !== undefined || settingsOf(ctx, g.classId).commentVoice === "teacher";
  const facts: Record<string, unknown> = {
    student: name,
    classId: child.classId,
    pieces: pieces.map((p) => {
      const what = { homework: p.kind.en, ...(p.title !== undefined ? { title: p.title } : {}), week: weekWords(ctx, p.week).en, handedIn: ddmmOf(vnDay(p.at)) };
      if (!p.g || !returned(p)) return { ...what, state: "still with the teacher, who sends it to this group when it is checked; no mark to tell yet" };
      return {
        ...what,
        state: "sent back",
        ...(p.g.score !== undefined ? { scoreOutOf10: formatScore(p.g.score, "vi") } : { mark: "none was given" }),
        itemsNotRight: wrongOf(p.g).map((w) => w.vi),
        ...(commentShown(ctx, p.g).vi.trim() !== "" ? { comment: p.g.comment.vi, commentBy: framed(p.g) ? title.vi : "Vinh" } : {}),
      };
    }),
  };

  const back = pieces.find(returned);
  // The item asked about: the argument ("5", "bài 2 câu 3"), else the question's words.
  const arg = o.item?.trim() ?? "";
  const askedItem = arg !== "" ? itemNamed(/^\d/u.test(arg) ? `câu ${arg}` : arg) : itemNamed(q);
  if (askedItem && back?.g) {
    const hits = itemsAt(back.g, askedItem.exercise, askedItem.item);
    const label = labelOf({ exercise: askedItem.exercise ?? "", item: askedItem.item });
    if (hits.length === 0) return { parts: [{ template: "mine-noitem", data: { ...dataOf(back), label } }], facts: { ...facts, item: label.vi, onTheWork: false } };
    const lines = hits.map(({ item }) => {
      const l = labelOf(item);
      const answer = item.answer.trim() === "" ? "…" : item.answer.trim();
      // The key only for the child's own returned item that is wrong.
      if (item.verdict === "wrong" && item.key !== undefined) return { vi: `${l.vi}: ${name} ghi “${answer}”, đáp án là “${item.key}”`, en: `${l.en}: ${name} wrote “${answer}”, the answer is “${item.key}”` };
      if (item.verdict === "right") return { vi: `${l.vi}: ${name} ghi “${answer}”, câu này đúng rồi`, en: `${l.en}: ${name} wrote “${answer}”, which is right` };
      return { vi: `${l.vi}: câu này không tính điểm`, en: `${l.en}: this item is not scored` };
    });
    const items = { vi: lines.map((x) => x.vi).join("; "), en: lines.map((x) => x.en).join("; ") };
    return {
      parts: [{ template: "mine-item", data: { ...dataOf(back), items } }],
      facts: {
        ...facts,
        itemsAskedAbout: hits.map(({ item }) => ({
          homework: back.title ?? back.kind.en,
          item: labelOf(item).vi,
          studentAnswer: item.answer,
          result: item.verdict === "wrong" ? "wrong" : item.verdict === "right" ? "right" : "not scored",
          ...(item.verdict === "wrong" && item.key !== undefined ? { answerKey: item.key } : {}),
        })),
      },
    };
  }

  const parts: MineAnswer["parts"] = [];
  const g = back?.g;
  if (g?.score !== undefined) {
    const wrong = wrongOf(g);
    const comment: Bi = framed(g) ? { vi: `Nhận xét của ${title.vi}: ${g.comment.vi}`, en: `Comment from ${title.en}: ${g.comment.en}` } : g.comment;
    parts.push({
      template: "mine-score",
      data: {
        ...dataOf(back), score: { vi: formatScore(g.score, "vi"), en: formatScore(g.score, "en") }, hasWrong: wrong.length > 0,
        wrong: { vi: wrong.map((w) => w.vi).join(", "), en: wrong.map((w) => w.en).join(", ") }, hasComment: commentShown(ctx, g).vi.trim() !== "", comment,
      },
    });
  }
  // What came after it, or all there is, is still with the teacher.
  const pending = pieces.find((p) => !returned(p));
  if (pending && (!back || pieces.indexOf(pending) < pieces.indexOf(back))) parts.push({ template: "mine-waiting", data: dataOf(pending) });
  if (parts.length === 0) parts.push({ template: "mine-none", data: dataOf(back) });
  return { parts, facts };
}

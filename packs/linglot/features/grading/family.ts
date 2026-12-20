import { biText, foldVi, isoWeekVn, vnDate, type Bi, type ToneAudience } from "@linglot/core";
import { addDays } from "../../src/domain/calendar.js";
import type { LinglotEvents } from "../../src/domain/events.js";
import type { Graded, Grading } from "../../src/domain/gradings.js";
import { formatScore, normalizeLabel } from "../../src/domain/scoring.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { FEATURE_ID, modeOf, type Ctx } from "./engine.js";
import { kindName, returnRowOf, teacherOf, weekWords, workOf } from "./returns.js";
import { nameOf, sendPages } from "./review.js";
import type { GradingSettings } from "./settings.js";

/**
 * Families and returned work (Phase 3 plan, Task 8): `grading.mine` answers a student or parent about the child's own
 * returned work, the child always from the family group a person confirmed (never from the words); and a family's dispute
 * of returned work (`family.notice`, kind dispute) shows the GV the page it is about.
 */

/** A dispute or a question about work returned in the last weeks is about that work. */
const RECENT_MS = 21 * 86_400_000;

// --- what a family's words name ---------------------------------------------------------------------------------------------

/** An item a family names ("câu 5", "bài 2 câu 3", "item 5"), on folded text; the first one. */
const ITEM_RE = /(?:\b(?:bai|exercise|ex)\.?\s*(\d{1,3}[a-h]?)\W{0,3}\s*)?\b(?:cau|item|question|q)\.?\s*(\d{1,3}[a-h]?)\b/u;

export function itemNamed(text: string): { exercise?: string; item: string } | undefined {
  const m = ITEM_RE.exec(foldVi(text.slice(0, 1000)));
  if (!m?.[2]) return undefined;
  return m[1] === undefined ? { item: m[2] } : { exercise: m[1], item: m[2] };
}

/** "tuần trước" / "last week" → the week before; "tuần này" / "this week" → this week; else undefined (the latest work). */
export function weekNamed(text: string, now: Date): string | undefined {
  const t = foldVi(text.slice(0, 1000));
  const thisWeek = isoWeekVn(now);
  if (/\b(?:tuan truoc|last week)\b/u.test(t)) {
    const [y, m, d] = addDays(mondayOfIsoWeek(thisWeek), -7).split("-").map(Number) as [number, number, number];
    return isoWeekVn(vnDate(y, m, d, 12));
  }
  if (/\b(?:tuan nay|this week)\b/u.test(t)) return thisWeek;
  return undefined;
}

/** The items of a grading a label names, with the page index each is on. */
function itemsAt(g: Grading, want: { exercise?: string; item: string }): { pageIndex: number; item: Graded }[] {
  const it = normalizeLabel(want.item);
  const ex = want.exercise === undefined ? undefined : normalizeLabel(want.exercise);
  return g.pages.flatMap((p, pageIndex) =>
    p.items.filter((x) => normalizeLabel(x.item) === it && (ex === undefined || normalizeLabel(x.exercise) === ex)).map((item) => ({ pageIndex, item })),
  );
}

const labelOf = (x: { exercise: string; item: string }): Bi =>
  x.exercise === "" ? { vi: `câu ${x.item}`, en: `item ${x.item}` } : { vi: `bài ${x.exercise} câu ${x.item}`, en: `exercise ${x.exercise} item ${x.item}` };

// --- a dispute ---------------------------------------------------------------------------------------------------------------

/** Words that make a dispute one about grading ("chấm", "điểm", "sai", "nhầm", "mark", "graded"), on folded text. */
const GRADING_WORDS_RE = /\b(?:cham|diem|sai|nham|marks?|marked|marking|graded?|grading|scores?|scored|wrong)\b/u;

/**
 * True when a family's dispute is about grading: it names an item ("câu 3") or uses grading words. The same notice kind
 * also carries "cháu nộp bài rồi mà báo thiếu" (work marked missing), which is not about the returned work.
 */
export function aboutGrading(text: string): boolean {
  const t = text.slice(0, 1000);
  return itemNamed(t) !== undefined || GRADING_WORDS_RE.test(foldVi(t));
}

/**
 * A family disputes returned work (`notice.added`, kind dispute, from the family's own group): the student's latest work
 * returned in the last weeks is the work it is about; the item it names (if any) is recorded with it, and the class's GV
 * gets that page by direct message (a reply to it corrects it, read back first). A dispute that names no item and uses no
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
  const hits = named ? itemsAt(g, named) : [];
  const hit = hits.length === 1 ? hits[0] : undefined;
  const inserted = ctx.db
    .prepare("INSERT OR IGNORE INTO f_grading_disputes (notice_id, grading_id, exercise, item, at) VALUES (?, ?, ?, ?, ?)")
    .run(e.id, g.id, hit?.item.exercise ?? named?.exercise ?? null, hit?.item.item ?? named?.item ?? null, ctx.clock.now().toISOString()).changes;
  if (inserted === 0) return;
  const gv = ctx.pack.people.gvOf(e.classId);
  if (gv === undefined) return; // the handoff told the management that the class has no GV
  const name = nameOf(ctx, g.studentId);
  const what = hit ? labelOf(hit.item) : named ? labelOf({ exercise: named.exercise ?? "", item: named.item }) : undefined;
  const text = notice.text.slice(0, 500);
  const how = hit ? `${what?.vi ?? ""} đúng` : "câu 5 đúng";
  const b: Bi = {
    vi: `Gia đình ${name} (${e.classId}) không đồng ý với bài chấm đã gửi${what ? ` (${what.vi})` : ""}: “${text}”. Bài ở tin sau; {{you}} sửa thì trả lời vào ảnh, ví dụ “${how}”, {{me}} đọc lại rồi gửi lại cho gia đình.`,
    en: `${name}'s family (${e.classId}) disagrees with the returned grading${what ? ` (${what.en})` : ""}: “${text}”. The page follows; to correct it, reply to the page, e.g. “${how}”; I read it back and then send it to the family again.`,
  };
  ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { priority: 1, idempotencyKey: `${FEATURE_ID}:dispute:${e.classId}:${g.isoWeek}:${g.studentId}:${e.id}` });
  await sendPages(ctx, g, gv, `${FEATURE_ID}:dispute-pages:${e.classId}:${g.isoWeek}:${g.studentId}:${e.id}`, hit ? { pages: [hit.pageIndex] } : {});
}

// --- grading.mine ------------------------------------------------------------------------------------------------------------

/** What the answer knows (for the composer) and its template with the same facts. */
export type MineAnswer = {
  template: string;
  facts: Record<string, unknown>;
  data: Record<string, unknown>;
  /** Approved work Vinh will not send (no family group when it was approved, or pages not drawn): the GV is told. */
  unsent?: { grading: Grading; reason: "no-family" | "failed" };
};

const givenName = (full: string): string => full.trim().split(/\s+/u).at(-1) ?? full;

/** Work of the student received and not graded yet (waiting for its photos, a key or the budget). */
function gradingPending(ctx: Ctx, classId: string, studentId: string, after?: Date): boolean {
  const rows = ctx.db
    .prepare("SELECT created_at FROM f_grading_queue WHERE class_id = ? AND student_id = ? AND state IN ('pending', 'waiting')")
    .all(classId, studentId) as { created_at: string }[];
  return rows.some((r) => after === undefined || new Date(r.created_at).getTime() > after.getTime());
}

/**
 * The child's own graded work as a family may hear it: the latest returned grading (or that of the week named) with its
 * score, comment and the items not right yet; for an item asked about, the child's answer and, only when that returned
 * item is wrong, the answer key (decision 8). Work not returned yet is "being graded": never a score, never a key.
 */
export function mineAnswer(ctx: Ctx, child: { studentId: string; classId: string }, o: { question?: string; week?: "this" | "last"; item?: string }): MineAnswer {
  const now = ctx.clock.now();
  const q = o.question ?? "";
  const week = o.week === "this" ? isoWeekVn(now) : o.week === "last" ? weekNamed("tuần trước", now) : weekNamed(q, now);
  const all = ctx.pack.gradings.ofStudent(child.classId, child.studentId).filter((g) => g.state !== "superseded");
  const inScope = week === undefined ? all : all.filter((g) => workOf(ctx, g).week === week || g.isoWeek === week);
  const latest = inScope[0];
  const full = ctx.pack.students.get(child.studentId)?.name ?? "";
  const name = full === "" ? "" : givenName(full);
  const title = teacherOf(ctx, child.classId);
  const when: Bi = latest ? weekWords(ctx, workOf(ctx, latest).week) : week !== undefined ? weekWords(ctx, week) : { vi: "", en: "" };
  const kind = latest ? kindName(workOf(ctx, latest).kind) : kindName("workbook");
  const base = { name, kind, when, hasWhen: when.vi !== "", title };
  const facts: Record<string, unknown> = { student: name, classId: child.classId, homework: kind.en, week: when.en };

  const pendingAfter = latest !== undefined && gradingPending(ctx, child.classId, child.studentId, latest.createdAt);
  // Approved work whose return was recorded as no family group or failed is never sent later: never "being graded".
  const row = latest?.state === "approved" && !pendingAfter ? returnRowOf(ctx, latest.id) : undefined;
  if (latest !== undefined && (row?.state === "no-family" || row?.state === "failed")) {
    return {
      template: "mine-unsent",
      data: base,
      facts: { ...facts, status: "graded and approved, but Vinh did not send it to this family and will not; the teacher has been told and will pass it on" },
      unsent: { grading: latest, reason: row.state },
    };
  }
  const waiting = latest !== undefined ? latest.state !== "returned" || pendingAfter : gradingPending(ctx, child.classId, child.studentId);
  if (latest === undefined && !waiting) return { template: "mine-none", data: base, facts: { ...facts, status: "no graded work" } };
  if (waiting || latest === undefined) return { template: "mine-waiting", data: base, facts: { ...facts, status: "being graded by the teacher; Vinh sends it when it is done" } };

  const g = latest;
  const score = g.score ?? 0;
  const scoreBi = { vi: formatScore(score, "vi"), en: formatScore(score, "en") };
  // The item asked about: the argument ("5", "bài 2 câu 3"), else the question's words.
  const arg = o.item?.trim() ?? "";
  const askedItem = arg !== "" ? itemNamed(/^\d/u.test(arg) ? `câu ${arg}` : arg) : itemNamed(q);
  if (askedItem) {
    const hits = itemsAt(g, askedItem);
    const label = labelOf({ exercise: askedItem.exercise ?? "", item: askedItem.item });
    if (hits.length === 0) return { template: "mine-noitem", data: { ...base, label }, facts: { ...facts, item: label.vi, onTheWork: false } };
    const lines = hits.map(({ item }) => {
      const l = labelOf(item);
      const answer = item.answer.trim() === "" ? "…" : item.answer.trim();
      // The key only for the child's own returned item that is wrong (decision 8).
      if (item.verdict === "wrong" && item.key !== undefined) return { vi: `${l.vi}: ${name} ghi “${answer}”, đáp án là “${item.key}”`, en: `${l.en}: ${name} wrote “${answer}”, the answer is “${item.key}”` };
      if (item.verdict === "right") return { vi: `${l.vi}: ${name} ghi “${answer}”, câu này đúng rồi`, en: `${l.en}: ${name} wrote “${answer}”, which is right` };
      return { vi: `${l.vi}: câu này không tính điểm`, en: `${l.en}: this item is not scored` };
    });
    const items = { vi: lines.map((x) => x.vi).join("; "), en: lines.map((x) => x.en).join("; ") };
    return {
      template: "mine-item",
      data: { ...base, items },
      facts: {
        ...facts,
        items: hits.map(({ item }) => ({
          item: labelOf(item).vi,
          studentAnswer: item.answer,
          result: item.verdict === "wrong" ? "wrong" : item.verdict === "right" ? "right" : "not scored",
          ...(item.verdict === "wrong" && item.key !== undefined ? { answerKey: item.key } : {}),
        })),
      },
    };
  }
  const wrong = g.pages.flatMap((p) => p.items).filter((i) => i.verdict === "wrong").map(labelOf);
  const framed = g.commentBy !== undefined || ctx.settings.get<GradingSettings>(g.classId).commentVoice === "teacher";
  const comment: Bi = framed ? { vi: `Nhận xét của ${title.vi}: ${g.comment.vi}`, en: `Comment from ${title.en}: ${g.comment.en}` } : g.comment;
  return {
    template: "mine-score",
    data: { ...base, score: scoreBi, hasWrong: wrong.length > 0, wrong: { vi: wrong.map((w) => w.vi).join(", "), en: wrong.map((w) => w.en).join(", ") }, hasComment: g.comment.vi.trim() !== "", comment },
    facts: { ...facts, scoreOutOf10: scoreBi.vi, itemsNotRight: wrong.map((w) => w.vi), comment: g.comment.vi, commentBy: framed ? title.vi : "Vinh" },
  };
}

/** Who reads the answer in the family group: the student (role hs) or a parent. */
export const audienceOf = (ctx: Ctx, threadId: string, zaloId: string): ToneAudience => (ctx.directory.memberRole(threadId, zaloId)?.role === "hs" ? "student" : "parent");

/**
 * A family asked about approved work Vinh will not send: the class's GV is told once per grading, by direct message, to
 * pass it on (no promise that Vinh sends it).
 */
export function tellGvUnsent(ctx: Ctx, u: NonNullable<MineAnswer["unsent"]>): void {
  const g = u.grading;
  const gv = ctx.pack.people.gvOf(g.classId);
  if (gv === undefined) return;
  const name = nameOf(ctx, g.studentId);
  const w = workOf(ctx, g);
  const kind = kindName(w.kind);
  const when = weekWords(ctx, w.week);
  const why: Bi =
    u.reason === "no-family"
      ? { vi: "lúc duyệt chưa có nhóm gia đình đã xác nhận nên {{me}} chỉ ghi điểm", en: "there was no confirmed family group when it was approved, so I only recorded the score" }
      : { vi: "{{me}} không vẽ được trang bài nên chưa gửi", en: "I could not draw the pages, so it was not sent" };
  const b: Bi = {
    vi: `Gia đình ${name} (${g.classId}) hỏi về bài ${kind.vi} ${when.vi} đã chấm. Bài đã duyệt nhưng ${why.vi}; nhờ {{you}} gửi bài cho gia đình.`,
    en: `${name}'s family (${g.classId}) asked about the graded ${kind.en} work ${when.en}. It was approved, but ${why.en}; please pass it on to the family.`,
  };
  ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { priority: 2, idempotencyKey: `${FEATURE_ID}:unsent-asked:${g.classId}:${g.isoWeek}:${g.studentId}:${g.id}` });
}

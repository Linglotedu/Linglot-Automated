import { biText, isoWeekVn, PERSONA_SCOPE, type Bi, type LanguageSettings, type PersonaSettings } from "@linglot/core";
import { familySendAt } from "../../src/conversation/handoff.js";
import { addDays } from "../../src/domain/calendar.js";
import type { AssignmentKind } from "../../src/domain/events.js";
import type { Grading } from "../../src/domain/gradings.js";
import { formatScore } from "../../src/domain/scoring.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { gvTitleOf } from "./comment.js";
import { drawGrading, FEATURE_ID, modeOf, msgOf, type Ctx } from "./engine.js";
import type { GradingSettings } from "./settings.js";

/**
 * Returns (Phase 3 plan, Task 8; feature design §5.1 "Returns"). Once a batch is approved, each approved grading goes to
 * the student's one confirmed family group (`families.familyOf`): the return copy of the marked pages with Vinh's line
 * ("{{Me}} gửi bài Workbook tuần này cô đã chấm nhé: 8,5/10.") and the comment framed as the teacher's. The score is
 * recorded through `scores.record` (source "bot", reviewed by the approver) so the Monday stats and `scores.mine` read it,
 * and `grading.returned` is emitted. A student with no confirmed family group: the score is recorded and nothing is sent.
 * Nothing is ever sent from a grading that is not approved, and a return started by Vinh waits for the end of quiet hours.
 */

/** Pages that cannot be drawn are tried again each minute this many times; then BQL is told and the return is given up. */
const MAX_DRAW_ATTEMPTS = 5;

type ReturnRow = { grading_id: string; state: string; thread_id: string | null; score: number | null; attempts: number };

export const returnRowOf = (ctx: Pick<Ctx, "db">, gradingId: string): ReturnRow | undefined =>
  ctx.db.prepare("SELECT grading_id, state, thread_id, score, attempts FROM f_grading_returns WHERE grading_id = ?").get(gradingId) as ReturnRow | undefined;

function setReturn(ctx: Ctx, g: Grading, state: "sent" | "no-family" | "failed" | "pending", o: { threadId?: string; attempts?: number } = {}): void {
  ctx.db
    .prepare(
      `INSERT INTO f_grading_returns (grading_id, class_id, student_id, state, thread_id, score, attempts, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (grading_id) DO UPDATE SET state = excluded.state, thread_id = excluded.thread_id, score = excluded.score,
         attempts = excluded.attempts, at = excluded.at`,
    )
    .run(g.id, g.classId, g.studentId, state, o.threadId ?? null, g.score ?? null, o.attempts ?? 0, ctx.clock.now().toISOString());
}

// --- words --------------------------------------------------------------------------------------------------------------------

/** The class GV's title as families hear it ("cô", "thầy"; English "your teacher"). */
export function teacherOf(ctx: Ctx, classId: string): { vi: string; en: string } {
  let persona: PersonaSettings | undefined;
  try {
    persona = ctx.pack.settings.effective<PersonaSettings>(PERSONA_SCOPE);
  } catch {
    persona = undefined;
  }
  return { vi: gvTitleOf(persona, ctx.pack.classes.get(classId)?.gvId), en: "your teacher" };
}

/** The language the family's copy of the pages is drawn in (`language.family`): English only when it is set to English. */
function familyLang(ctx: Ctx): "vi" | "en" {
  try {
    return ctx.pack.settings.effective<LanguageSettings>("language").family === "en" ? "en" : "vi";
  } catch {
    return "vi";
  }
}

const KIND: Record<"workbook" | "supplementary", Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  supplementary: { vi: "bổ trợ", en: "supplementary" },
};

/** The kind of homework a grading is (its assignment's: workbook unless it is supplementary work), its assignment and the week it was for. */
export function workOf(ctx: Ctx, g: Grading): { kind: "workbook" | "supplementary"; assignmentId?: string; week: string } {
  const sub = ctx.pack.submissions.get(g.submissionId);
  const week = sub?.forWeek ?? g.isoWeek;
  const assignment = sub?.assignmentId === undefined ? undefined : [week, g.isoWeek].flatMap((w) => ctx.pack.weeks.assignments(g.classId, w)).find((a) => a.id === sub.assignmentId);
  const kind: AssignmentKind | undefined = assignment?.kind;
  return { kind: kind === "supplementary" ? "supplementary" : "workbook", ...(assignment ? { assignmentId: assignment.id } : {}), week };
}

export const kindName = (k: "workbook" | "supplementary"): Bi => KIND[k];

const ddmm = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** "tuần này" / "this week" for the current week, else "tuần 21/12–27/12" / "for 21/12–27/12". */
export function weekWords(ctx: Ctx, isoWeek: string): Bi {
  if (isoWeek === isoWeekVn(ctx.clock.now())) return { vi: "tuần này", en: "this week" };
  const m = mondayOfIsoWeek(isoWeek);
  const span = `${ddmm(m)}–${ddmm(addDays(m, 6))}`;
  return { vi: `tuần ${span}`, en: `for ${span}` };
}

/** True when the comment is the teacher's to the student: the teacher voice, or the GV's own words. */
const framed = (ctx: Ctx, g: Grading): boolean => g.commentBy !== undefined || ctx.settings.get<GradingSettings>(g.classId).commentVoice === "teacher";

// --- the score -----------------------------------------------------------------------------------------------------------------

/** The grading's score as the week's score of that kind (source bot, reviewed by whoever approved it); a person's score stays. */
export function recordScore(ctx: Ctx, g: Grading, returnedAt?: Date): void {
  if (g.score === undefined) return;
  const w = workOf(ctx, g);
  ctx.pack.scores.record({
    classId: g.classId,
    isoWeek: w.week,
    studentId: g.studentId,
    kind: w.kind,
    ...(w.assignmentId !== undefined ? { assignmentId: w.assignmentId } : {}),
    value: g.score,
    source: "bot",
    ...(g.approvedBy !== undefined ? { reviewedBy: g.approvedBy } : {}),
    ...(returnedAt !== undefined ? { returnedAt } : {}),
  });
}

// --- the return ----------------------------------------------------------------------------------------------------------------

/** The message a family gets with the pages: Vinh's line with the score, then the comment (framed as the teacher's). */
function returnText(ctx: Ctx, g: Grading, again?: { items: Bi[]; comment: boolean }): Bi {
  const title = teacherOf(ctx, g.classId);
  const w = workOf(ctx, g);
  const score = g.score ?? 0;
  const data = {
    kind: kindName(w.kind),
    when: weekWords(ctx, w.week),
    title,
    Title: { vi: title.vi.charAt(0).toUpperCase() + title.vi.slice(1), en: "Your teacher" },
    score: { vi: formatScore(score, "vi"), en: formatScore(score, "en") },
    framed: framed(ctx, g),
    comment: g.comment,
  };
  if (!again) return ctx.templates.both("return", data);
  const items = again.items;
  return ctx.templates.both("rereturn", {
    ...data,
    regraded: items.length > 0,
    recommented: items.length === 0 && again.comment,
    rescored: items.length === 0 && !again.comment,
    what: { vi: items.map((i) => i.vi).join(", "), en: items.map((i) => i.en).join(", ") },
  });
}

/**
 * Draws the family's copy and sends it with the line to the family group. Returns false when the pages could not be drawn
 * (nothing sent). The same key sends once, so a restart in the middle never sends twice.
 */
async function sendReturn(ctx: Ctx, g: Grading, threadId: string, key: string, text: Bi): Promise<boolean> {
  let files: string[];
  try {
    files = await drawGrading(ctx, g, "return", familyLang(ctx));
  } catch (err) {
    ctx.log.warn({ grading: g.id, err: msgOf(err) }, "return pages not drawn");
    return false;
  }
  if (files.length === 0) return false;
  const at = familySendAt(ctx, ctx.clock.now());
  ctx.send({ threadId, threadKind: "group", ...biText(text), images: files }, { idempotencyKey: key, priority: 2, ...(at ? { notBefore: at } : {}) });
  return true;
}

/** One approved grading: sent to the family, or only its score recorded when there is no family group; a failed drawing is tried again. */
async function returnOne(ctx: Ctx, g: Grading): Promise<void> {
  if (g.state !== "approved" || g.score === undefined) return;
  const row = returnRowOf(ctx, g.id);
  if (row !== undefined && row.state !== "pending") return;
  const family = ctx.pack.families.familyOf(g.studentId);
  if (!family) {
    recordScore(ctx, g);
    setReturn(ctx, g, "no-family");
    return;
  }
  const ok = await sendReturn(ctx, g, family.threadId, `${FEATURE_ID}:return:${g.classId}:${g.isoWeek}:${g.studentId}:${g.id}`, returnText(ctx, g));
  if (!ok) {
    const attempts = (row?.attempts ?? 0) + 1;
    if (attempts < MAX_DRAW_ATTEMPTS) return setReturn(ctx, g, "pending", { attempts });
    recordScore(ctx, g);
    setReturn(ctx, g, "failed", { attempts });
    const name = ctx.pack.students.get(g.studentId)?.name ?? g.studentId;
    ctx.pack.alert({
      level: "warn",
      key: `grading-return-failed:${g.id}`,
      titleVi: `Không gửi được bài chấm của ${name} (${g.classId})`,
      detailVi: `Bài workbook của ${name} lớp ${g.classId} đã được duyệt nhưng Vinh không vẽ được trang bài để gửi cho gia đình (thử ${attempts} lần). Điểm đã được ghi. Nhờ giáo viên gửi bài cho gia đình, hoặc báo Tri kiểm tra máy.`,
      titleEn: `Could not return ${name}'s graded work (${g.classId})`,
      detailEn: `${name}'s workbook in ${g.classId} was approved, but Vinh could not draw the pages to send to the family (${attempts} tries). The score is recorded. Please have the teacher send the work, or ask Tri to check the machine.`,
    });
    return;
  }
  const now = ctx.clock.now();
  const returned = ctx.pack.gradings.markReturned(g.id, now);
  recordScore(ctx, returned, now);
  setReturn(ctx, returned, "sent", { threadId: family.threadId });
}

/**
 * Once a minute: every approved grading not returned yet goes back to its family. Never in trial mode (no batch is approved
 * there) and never during quiet hours (it waits for the morning, so the time it was returned is the time it went).
 */
export async function returnTick(ctx: Ctx): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off" || mode === "shadow") return;
  if (familySendAt(ctx, ctx.clock.now()) !== undefined) {
    // Quiet hours: nothing goes to families; a student with no family group gets the score recorded now all the same.
    for (const g of approvedWaiting(ctx)) if (ctx.pack.families.familyOf(g.studentId) === undefined) await returnOne(ctx, g);
    return;
  }
  for (const g of approvedWaiting(ctx)) {
    try {
      await returnOne(ctx, g);
    } catch (err) {
      ctx.log.error({ grading: g.id, err: msgOf(err) }, "grading return failed");
    }
  }
}

/** Approved gradings with no return made yet (or one still being tried), oldest first. */
function approvedWaiting(ctx: Ctx): Grading[] {
  const rows = ctx.db
    .prepare(
      `SELECT g.id FROM p_linglot_gradings g LEFT JOIN f_grading_returns r ON r.grading_id = g.id
       WHERE g.state = 'approved' AND (r.grading_id IS NULL OR r.state = 'pending') ORDER BY g.approved_at, g.rowid LIMIT 200`,
    )
    .all() as { id: string }[];
  return rows.map((r) => ctx.pack.gradings.get(r.id)).filter((g): g is Grading => g !== undefined);
}

/** The students of these gradings with no confirmed family group: their score is recorded but nothing is sent. */
export function noFamilyNames(ctx: Ctx, gradings: readonly Grading[]): string[] {
  return [...new Set(gradings.filter((g) => ctx.pack.families.familyOf(g.studentId) === undefined).map((g) => ctx.pack.students.get(g.studentId)?.name ?? g.studentId))];
}

// --- a correction of returned work ----------------------------------------------------------------------------------------------

/**
 * A GV's correction of work already returned: the corrected pages go to the family again, once per correction (`nonce`),
 * with "Cô đã chấm lại câu 5 nhé" and the new score, and the new score is recorded. Work approved but not yet returned needs
 * nothing (its return sends the corrected work); work whose family has no group gets the new score recorded only.
 * Returns what to tell the GV, or undefined when nothing was sent again.
 */
export async function reReturn(ctx: Ctx, g: Grading, changed: { items: Bi[]; comment: boolean }, nonce: string): Promise<Bi | undefined> {
  const name = ctx.pack.students.get(g.studentId)?.name ?? g.studentId;
  if (g.state === "approved") {
    const row = returnRowOf(ctx, g.id);
    if (row?.state === "no-family" || row?.state === "failed") recordScore(ctx, g);
    return undefined;
  }
  if (g.state !== "returned") return undefined;
  const family = ctx.pack.families.familyOf(g.studentId);
  if (!family) {
    recordScore(ctx, g);
    return { vi: `Điểm mới của ${name} đã được ghi; chưa có nhóm gia đình đã xác nhận nên {{me}} không gửi lại bài.`, en: `${name}'s new score is recorded; there is no confirmed family group, so the work was not sent again.` };
  }
  const ok = await sendReturn(ctx, g, family.threadId, `${FEATURE_ID}:rereturn:${g.classId}:${g.isoWeek}:${g.studentId}:${g.id}:${nonce}`, returnText(ctx, g, changed));
  recordScore(ctx, g, ctx.clock.now());
  if (!ok) return { vi: `{{Me}} chưa vẽ được bài đã sửa của ${name} nên chưa gửi lại cho gia đình; điểm mới đã được ghi.`, en: `I could not draw ${name}'s corrected work, so it was not sent to the family again; the new score is recorded.` };
  setReturn(ctx, g, "sent", { threadId: family.threadId });
  return { vi: `{{Me}} đã gửi lại bài đã sửa của ${name} cho gia đình.`, en: `I sent ${name}'s corrected work to the family again.` };
}

import { z } from "zod";
import { aiIsAway, isoWeekVn, MediaError, vnDate, type AttachmentRef, type FeatureCtx, type Mode } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays } from "../../src/domain/calendar.js";
import type { LinglotEvents } from "../../src/domain/events.js";
import type { Score } from "../../src/domain/scores.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import type { ScoresCaptureSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "scores-capture";
export const EXTRACT_PROMPT = "score-extract";

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
/**
 * What the vision tier reads from a result screenshot: a TAK12 result as `{correct, assigned}` ("18/20"), a shadowing
 * app's score as `{score}`, or `unreadable`. A field the screen does not show is left out, never guessed.
 */
const screenScoreSchema = z.object({
  unreadable: z.boolean().optional(),
  correct: z.number().int().min(0).max(1000).optional(),
  assigned: z.number().int().min(1).max(1000).optional(),
  score: z.number().min(0).max(1000).optional(),
});
type ScreenScore = z.infer<typeof screenScoreSchema>;

/** The ISO week before `isoWeek`. */
export function previousIsoWeek(isoWeek: string): string {
  const [y, m, d] = addDays(mondayOfIsoWeek(isoWeek), -7).split("-").map(Number) as [number, number, number];
  return isoWeekVn(vnDate(y, m, d, 12));
}

// --- the observer ----------------------------------------------------------------------------------------------------------

/**
 * A screenshot handed over by the submissions feature is kept for the tick (one row per submission; the same hand-off
 * twice adds nothing). The score counts for the week the work was for.
 */
export function onScreenshot(ctx: Ctx, e: LinglotEvents["screenshot.received"]): void {
  if (modeOf(ctx) === "off") return;
  const forWeek = ctx.pack.submissions.get(e.submissionId)?.forWeek ?? e.isoWeek;
  ctx.db
    .prepare(
      `INSERT OR IGNORE INTO f_scores_capture_reads (submission_id, student_id, class_id, for_week, kind, thread_id, attachments_json, received_at, state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
    )
    .run(e.submissionId, e.studentId, e.classId, forWeek, e.kind, e.threadId, JSON.stringify(e.attachments), e.at.toISOString());
}

// --- the tick: reading a screenshot ----------------------------------------------------------------------------------------

type ReadRow = {
  submission_id: string;
  student_id: string;
  class_id: string;
  for_week: string;
  kind: "k12" | "shadowing";
  thread_id: string;
  attachments_json: string;
  received_at: string;
  state: string;
  outcome: string | null;
};

type Outcome = { outcome: string; result?: unknown };

/** The score a reading gives, or undefined when the screen did not show one clearly (never a guess). */
export function scoreOf(kind: "k12" | "shadowing", r: ScreenScore): Pick<Score, "correct" | "assigned" | "value"> | undefined {
  if (r.unreadable === true) return undefined;
  if (kind === "k12") {
    if (r.correct === undefined || r.assigned === undefined) return undefined;
    // Extra questions may take the count of right answers above the number assigned, but not without bound.
    if (r.correct > r.assigned * 2) return undefined;
    return { correct: r.correct, assigned: r.assigned };
  }
  if (r.score === undefined || r.score > 100) return undefined;
  return { value: r.score };
}

/**
 * Reads one screenshot with the vision tier and records the score (`source: "screenshot"`; a person's score is never
 * replaced). Anything short of a clear reading (the photos cannot be downloaded, the AI fails or is unsure, the numbers
 * are missing) records nothing: the outcome makes a line for the GV in the Monday draft. Never throws for those.
 */
async function read(ctx: Ctx, row: ReadRow): Promise<Outcome> {
  const sub = ctx.pack.submissions.get(row.submission_id);
  if (!sub) return { outcome: "gone" };
  const set = ctx.settings.get<ScoresCaptureSettings>(row.class_id);
  const images: string[] = [];
  let failed = 0;
  for (const a of (JSON.parse(row.attachments_json) as AttachmentRef[]).slice(0, set.visionPages)) {
    try {
      const f = await ctx.media.get(a);
      if (f.mime.startsWith("image/")) images.push(f.path);
    } catch (err) {
      if (!(err instanceof MediaError)) throw err;
      failed++;
    }
  }
  if (images.length === 0) return { outcome: failed > 0 ? "download-failed" : "no-images" };
  const system =
    row.kind === "k12"
      ? "Ảnh kết quả bài TAK12 (K12) / a TAK12 (K12) result screen: give correct and assigned."
      : "Ảnh điểm Shadowing / a shadowing app's score screen: give score.";
  let reply: ScreenScore;
  try {
    reply = await ctx.ai.extract(screenScoreSchema, { images, system }, { tier: "vision", feature: FEATURE_ID, prompt: EXTRACT_PROMPT, effort: "none", maxTokens: 512 });
  } catch (err) {
    if (aiIsAway(err)) return { outcome: AWAY };
    ctx.log.warn({ err: msgOf(err), submission: row.submission_id }, "score screenshot not read by the vision tier; left for the GV");
    return { outcome: "ai-failed" };
  }
  const got = scoreOf(row.kind, reply);
  if (!got) return { outcome: "unreadable", result: reply };
  ctx.pack.scores.record({
    classId: row.class_id,
    isoWeek: sub.forWeek,
    studentId: row.student_id,
    kind: row.kind,
    ...(sub.assignmentId === undefined ? {} : { assignmentId: sub.assignmentId }),
    ...got,
    source: "screenshot",
  });
  return { outcome: "read", result: reply };
}

/** A read still marked `reading` this long after it started was cut off (the bot stopped): it is never read again. */
const INTERRUPTED_AFTER_MS = 10 * 60_000;
/** A screenshot nobody could look at because the AI is away waits for it this long; then it is a line for the GV. */
const WAIT_FOR_AI_MS = 3 * 86_400_000;
const AWAY = "ai-away";

/**
 * Reads one waiting screenshot. Claimed (`reading`) first: a crash in the middle never reads it twice (prefer loss over a
 * duplicate); the tick later closes such a read as `interrupted`, a line for the GV. Returns whether the AI is away: then it goes on waiting.
 */
async function finish(ctx: Ctx, row: ReadRow): Promise<boolean> {
  const claimed = ctx.db
    .prepare("UPDATE f_scores_capture_reads SET state = 'reading', read_at = ? WHERE submission_id = ? AND state = 'open'")
    .run(ctx.clock.now().toISOString(), row.submission_id).changes;
  if (claimed === 0) return false;
  const o = await read(ctx, row);
  if (o.outcome === AWAY && ctx.clock.now().getTime() - Date.parse(row.received_at) < WAIT_FOR_AI_MS) {
    ctx.db.prepare("UPDATE f_scores_capture_reads SET state = 'open', read_at = NULL WHERE submission_id = ?").run(row.submission_id);
    return true;
  }
  ctx.db
    .prepare("UPDATE f_scores_capture_reads SET state = 'done', outcome = ?, result_json = ?, read_at = ? WHERE submission_id = ?")
    .run(o.outcome, o.result === undefined ? null : JSON.stringify(o.result), ctx.clock.now().toISOString(), row.submission_id);
  return false;
}

/** Every minute: the screenshots waiting are read, oldest first. */
export async function tick(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now();
  ctx.db
    .prepare("UPDATE f_scores_capture_reads SET state = 'done', outcome = 'interrupted' WHERE state = 'reading' AND read_at < ?")
    .run(new Date(now.getTime() - INTERRUPTED_AFTER_MS).toISOString());
  const open = ctx.db.prepare("SELECT * FROM f_scores_capture_reads WHERE state = 'open' ORDER BY received_at").all() as ReadRow[];
  for (const row of open) {
    try {
      if (await finish(ctx, row)) return;
    } catch (err) {
      ctx.log.error({ err: msgOf(err), submission: row.submission_id }, "score screenshot not read");
    }
  }
}

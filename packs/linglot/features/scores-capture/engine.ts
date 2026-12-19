import { z } from "zod";
import { isoWeekVn, MediaError, vnDate, type AttachmentRef, type FeatureCtx, type Mode } from "@linglot/core";
import { addDays } from "../../src/domain/calendar.js";
import type { LinglotEvents } from "../../src/domain/events.js";
import type { Score } from "../../src/domain/scores.js";
import { nextIsoWeek } from "../../src/domain/submissions.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import type { ScoresCaptureSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "scores-capture";
export const EXTRACT_PROMPT = "score-extract";

/** The level proposed for notebook pages received (Điều 16.3): the GV decides in the Monday approval; never another remark. */
export const NOTEBOOK_PROPOSAL = "Đầy đủ";

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * What the vision tier reads from a result screenshot: a TAK12 result as `{correct, assigned}` ("18/20"), a shadowing
 * app's score as `{score}`, or `unreadable`. A field the screen does not show is left out, never guessed.
 */
export const screenScoreSchema = z.object({
  unreadable: z.boolean().optional(),
  correct: z.number().int().min(0).max(1000).optional(),
  assigned: z.number().int().min(1).max(1000).optional(),
  score: z.number().min(0).max(1000).optional(),
});
export type ScreenScore = z.infer<typeof screenScoreSchema>;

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
    reply = await ctx.ai.extract(screenScoreSchema, { images, system }, { tier: "vision", feature: FEATURE_ID, prompt: EXTRACT_PROMPT });
  } catch (err) {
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

/**
 * Reads one waiting screenshot. Claimed (`reading`) first: a crash in the middle never reads it twice (prefer loss over a
 * duplicate); the tick later closes such a read as `interrupted`, a line for the GV.
 */
async function finish(ctx: Ctx, row: ReadRow): Promise<void> {
  const claimed = ctx.db
    .prepare("UPDATE f_scores_capture_reads SET state = 'reading', read_at = ? WHERE submission_id = ? AND state = 'open'")
    .run(ctx.clock.now().toISOString(), row.submission_id).changes;
  if (claimed === 0) return;
  const o = await read(ctx, row);
  ctx.db
    .prepare("UPDATE f_scores_capture_reads SET state = 'done', outcome = ?, result_json = ?, read_at = ? WHERE submission_id = ?")
    .run(o.outcome, o.result === undefined ? null : JSON.stringify(o.result), ctx.clock.now().toISOString(), row.submission_id);
}

// --- notebook pages --------------------------------------------------------------------------------------------------------

/**
 * Notebook pages received for this week's or last week's notebook assignment get the proposed level "Đầy đủ"
 * (`source: "bot"`, a proposal the GV confirms or changes in the Monday approval). Nothing else is ever proposed from
 * the pages, and a level a person gave stays.
 */
export function proposeNotebook(ctx: Ctx): number {
  const now = isoWeekVn(ctx.clock.now());
  let n = 0;
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    for (const week of [previousIsoWeek(now), now]) {
      const books = ctx.pack.weeks.assignments(cls.id, week).filter((a) => a.kind === "notebook");
      if (books.length === 0) continue;
      const subs = [...ctx.pack.submissions.forWeek(cls.id, week), ...ctx.pack.submissions.forWeek(cls.id, nextIsoWeek(week))];
      const have = new Set(ctx.pack.scores.forWeek(cls.id, week).filter((s) => s.kind === "notebook").map((s) => `${s.studentId}:${s.assignmentId ?? ""}`));
      for (const a of books) {
        for (const s of subs) {
          if (s.assignmentId !== a.id || have.has(`${s.studentId}:${a.id}`)) continue;
          have.add(`${s.studentId}:${a.id}`);
          ctx.pack.scores.record({ classId: cls.id, isoWeek: week, studentId: s.studentId, kind: "notebook", assignmentId: a.id, level: NOTEBOOK_PROPOSAL, source: "bot" });
          n++;
        }
      }
    }
  }
  return n;
}

/** Every minute: the screenshots waiting are read, oldest first; notebook work received gets its proposal. */
export async function tick(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now();
  ctx.db
    .prepare("UPDATE f_scores_capture_reads SET state = 'done', outcome = 'interrupted' WHERE state = 'reading' AND read_at < ?")
    .run(new Date(now.getTime() - INTERRUPTED_AFTER_MS).toISOString());
  const open = ctx.db.prepare("SELECT * FROM f_scores_capture_reads WHERE state = 'open' ORDER BY received_at").all() as ReadRow[];
  for (const row of open) {
    try {
      await finish(ctx, row);
    } catch (err) {
      ctx.log.error({ err: msgOf(err), submission: row.submission_id }, "score screenshot not read");
    }
  }
  proposeNotebook(ctx);
}

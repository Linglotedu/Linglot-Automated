import { copyFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join } from "node:path";
import { z } from "zod";
import { MediaError, type AttachmentRef } from "@linglot/core";
import { addDays } from "../../src/domain/calendar.js";
import type { StatsTable } from "../../src/domain/stats-table.js";
import { BOOK_KINDS } from "../../src/domain/submissions.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { Ctx, StatsArgs } from "./engine.js";
import type { WeeklyStatsSettings } from "./settings.js";

const NOTEBOOK_PROMPT = "best-notebook";
const lookSchema = z.object({ readable: z.boolean(), complete: z.number().min(0).max(10), neat: z.number().min(0).max(10), personal: z.boolean() });
/** A page is shown to the class only when it is at least this full and this neat. */
const LEAST = 7;

type Best = NonNullable<StatsArgs["best"]>;
type Book = { studentId: string; name: string; kind: Best["kind"]; refs: AttachmentRef[] };

/** The notebooks handed in for the week, one per student: the notebook itself before a book of corrections. */
function booksOf(ctx: Ctx, classId: string, week: string, table: StatsTable): Book[] {
  const kindOf = new Map(ctx.pack.weeks.assignments(classId, week).map((a) => [a.id, a.kind]));
  const out = new Map<string, Book>();
  for (const s of ctx.pack.submissions.forWeek(classId, week)) {
    const kind = s.assignmentId === undefined ? undefined : kindOf.get(s.assignmentId);
    const row = table.rows.find((r) => r.studentId === s.studentId);
    if (kind === undefined || !BOOK_KINDS.includes(kind) || !row) continue;
    const known = out.get(s.studentId);
    if (known && (known.kind === "notebook" || kind !== "notebook")) continue;
    // A teacher wrote that something is missing in it: not a model for the class.
    const cell = row.cells[table.columns.indexOf(kind as Best["kind"])];
    if (cell && cell.state !== "done") continue;
    let refs: AttachmentRef[] = [];
    try {
      refs = (ctx.db.prepare("SELECT attachments_json AS a FROM f_submissions_media WHERE submission_id = ? ORDER BY at").all(s.id) as { a: string }[])
        .flatMap((r) => JSON.parse(r.a) as AttachmentRef[])
        .filter((r) => r.kind === "photo");
    } catch {
      // The submissions feature is not loaded: there are no pictures to choose from.
    }
    if (refs.length > 0) out.set(s.studentId, { studentId: s.studentId, name: row.name, kind: kind as Best["kind"], refs });
  }
  return [...out.values()];
}

/**
 * The week's best notebook: full first, then neat, never one with a face, an address or a phone number in the picture,
 * and not a child chosen in the weeks before. Only a proposal: the approvers see the picture before the class does. Chosen once
 * per class and week; undefined when there is none, or nobody can look (no AI, no picture).
 */
export async function pickBest(ctx: Ctx, classId: string, week: string, set: WeeklyStatsSettings, table: StatsTable): Promise<Best | undefined> {
  const was = ctx.db.prepare("SELECT student_id, kind, path FROM f_weekly_stats_best WHERE class_id = ? AND iso_week = ?").get(classId, week) as { student_id: string; kind: Best["kind"]; path: string } | undefined;
  if (was) {
    const name = table.rows.find((r) => r.studentId === was.student_id)?.name;
    return name !== undefined && existsSync(was.path) ? { studentId: was.student_id, name, kind: was.kind, path: was.path } : undefined;
  }
  const since = addDays(mondayOfIsoWeek(week), -7 * set.notebookRestWeeks);
  const resting = new Set(
    (ctx.db.prepare("SELECT student_id, iso_week FROM f_weekly_stats_best WHERE class_id = ?").all(classId) as { student_id: string; iso_week: string }[])
      .filter((r) => mondayOfIsoWeek(r.iso_week) >= since)
      .map((r) => r.student_id),
  );
  const looked: { book: Book; path: string; complete: number; neat: number }[] = [];
  for (const book of booksOf(ctx, classId, week, table).filter((b) => !resting.has(b.studentId)).slice(0, set.notebookReads)) {
    try {
      const f = await ctx.media.get(book.refs[0] as AttachmentRef);
      if (!f.mime.startsWith("image/")) continue;
      const got = await ctx.ai.extract(lookSchema, { images: [f.path] }, { tier: "vision", feature: ctx.feature, prompt: NOTEBOOK_PROMPT, background: true, effort: "none", maxTokens: 256 });
      if (got.readable && !got.personal && got.complete >= LEAST && got.neat >= LEAST) looked.push({ book, path: f.path, complete: got.complete, neat: got.neat });
    } catch (err) {
      if (err instanceof MediaError) continue;
      ctx.log.warn({ classId, week, err: err instanceof Error ? err.message : String(err) }, "a notebook could not be looked at; it is left out of the choice");
    }
  }
  const first = looked.sort((a, b) => b.complete - a.complete || b.neat - a.neat)[0];
  let path = "";
  if (first) {
    // Kept beside the drawn tables: the downloaded photo itself may go before the post does.
    await mkdir(ctx.pack.drawnDir, { recursive: true });
    path = join(ctx.pack.drawnDir, `vo-dep-${classId}-${week}${extname(first.path)}`.replace(/[^\w.-]+/gu, "_"));
    await copyFile(first.path, path);
  }
  ctx.db
    .prepare("INSERT INTO f_weekly_stats_best (class_id, iso_week, student_id, kind, path) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .run(classId, week, first?.book.studentId ?? "", first?.book.kind ?? "", path);
  return first ? { studentId: first.book.studentId, name: first.book.name, kind: first.book.kind, path } : undefined;
}

import type { Bi } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import type { Submission } from "../../src/domain/submissions.js";
import type { Ctx } from "./engine.js";

/**
 * Workbooks nobody marked although their photos are here (`gradings.unmarked`). Vinh marks them when a teacher asks, whichever way they put
 * it, and when Monday's table waits for them.
 */

/** One homework of a student's that nobody marked: what they handed in last, or the one with these photos. Its pieces in time, or all when every one came after the week closed. */
export function unmarkedHomework(ctx: Ctx, child: { classId: string; studentId: string }, photos?: readonly string[]): Submission[] {
  const all = ctx.pack.gradings.unmarked(child.classId, { studentId: child.studentId }).flatMap((id) => ctx.pack.submissions.get(id) ?? []);
  const one = photos === undefined ? all[0] : all.find((s) => s.mediaIds.some((m) => photos.includes(m)));
  if (one === undefined) return [];
  const pieces = all.filter((s) => s.assignmentId === one.assignmentId);
  const inTime = pieces.filter((s) => !s.closed);
  return inTime.length > 0 ? inTime : pieces;
}

/** Marked at the next tick, also after the week closed or when it was left to the teacher's hand, and with the teachers as soon as it is done. */
export function want(ctx: Ctx, s: { id: string; studentId: string; classId: string }): void {
  const at = ctx.clock.now().toISOString();
  ctx.db
    .prepare(
      `INSERT INTO f_grading_queue (submission_id, student_id, class_id, state, wanted_at, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?, ?)
       ON CONFLICT (submission_id) DO UPDATE SET state = 'pending', reason = NULL, attempts = 0, clock_at = NULL, wanted_at = excluded.wanted_at, updated_at = excluded.updated_at`,
    )
    .run(s.id, s.studentId, s.classId, at, at, at);
}

/** What whoever asked for it hears. */
export function markingNow(work: readonly Submission[], name: string): Bi {
  const late: Bi = work.every((s) => !s.counts)
    ? { vi: " Bài này nộp sau khi chốt tuần nên bảng thống kê vẫn tính là chưa làm; muốn tính thì {{you}} bảo {{me}} nhé.", en: " It came after the week closed, so the table still counts it as not done; tell me if it should count." }
    : { vi: "", en: "" };
  return { vi: `Dạ, {{me}} đọc và chấm bài của ${name} ngay ạ, vài phút nữa xong {{me}} gửi vào nhóm giáo viên.${late.vi}`, en: `I am reading and marking ${name}'s work now; it comes to the teachers' group in a few minutes.${late.en}` };
}

/** What the model hears when a marking has only begun. */
export const BEGUN = { ok: true, state: "mới BẮT ĐẦU đọc và chấm, chưa xong, chưa có điểm: đừng nói là đã chấm. Vài phút nữa ảnh và điểm vào nhóm giáo viên" };

export function onUnmarked(ctx: Ctx, e: LinglotEvents["work.unmarked"]): void {
  for (const id of e.submissionIds) {
    const s = ctx.pack.submissions.get(id);
    if (s !== undefined) want(ctx, s);
  }
}

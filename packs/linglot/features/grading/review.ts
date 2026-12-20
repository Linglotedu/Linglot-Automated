import { biText, isoWeekVn, vnDate, type Bi, type FeatureDb, type Mode } from "@linglot/core";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import type { Batch, Grading } from "../../src/domain/gradings.js";
import { formatScore } from "../../src/domain/scoring.js";
import { StepLedger } from "../../src/domain/steps.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { budgetWaitingLine, drawGrading, FEATURE_ID, modeOf, msgOf, waitingOf, type Ctx } from "./engine.js";
import { isSilent, markSilent, silentNow } from "./gate.js";
import { noFamilyNames } from "./returns.js";
import type { GradingSettings } from "./settings.js";

/**
 * Review by the GV (Phase 3 plan, Task 7; feature design §5.1 "Review"). On Sunday at `batchAt` each class's graded work of
 * the week goes to its GV by direct message: one summary that is the batch's approval (`grading.batch`, #A…), then the
 * marked pages, unsure first. Work graded after that goes as a late batch at `lateBatchAt` on any day. Sunday `reminderAt`:
 * a reminder; Monday `bqlAt`, still open: BQL is told (and may approve with `grading.approve`) and a fact is noted for the
 * GV under Điều 19 b, never an amount. Everything is a draft in trial mode.
 */

export const BATCH_ACTION = "grading.batch";
/** The rule a GV breaks when the week's grading is not approved by Monday 11:00 (feature design §1.7). */
export const REVIEW_RULE = "Điều 19 b";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A step missed in the last day and a half is still recorded as skipped (the morning message names it). */
const SKIP_LOOKBACK_MS = 36 * HOUR;
/** The late batch goes at `lateBatchAt` or within these hours after it; later it waits for the next day. */
const LATE_WINDOW_MS = 4 * HOUR;

const settingsOf = (ctx: Ctx, classId: string): GradingSettings => ctx.settings.get<GradingSettings>(classId);
export const ddmm = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_grading_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

// --- time -----------------------------------------------------------------------------------------------------------------

/** The Vietnam instant of `hm` on `date` (yyyy-mm-dd). */
function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

/** The week's review times: the Sunday batch and reminder, and the Monday report to BQL (never before the reminder). */
export function reviewTimes(set: GradingSettings, isoWeek: string): { batchAt: Date; reminderAt: Date; bqlAt: Date } {
  const monday = mondayOfIsoWeek(isoWeek);
  const sunday = addDays(monday, 6);
  const batchAt = atTime(sunday, set.batchAt);
  const reminderAt = atTime(sunday, set.reminderAt);
  const bqlAt = atTime(addDays(monday, 7), set.bqlAt);
  return { batchAt, reminderAt: reminderAt.getTime() > batchAt.getTime() ? reminderAt : new Date(batchAt.getTime() + HOUR), bqlAt };
}

export const weekSpan = (isoWeek: string): { from: string; to: string } => {
  const monday = mondayOfIsoWeek(isoWeek);
  return { from: ddmm(monday), to: ddmm(addDays(monday, 6)) };
};

// --- rounds ---------------------------------------------------------------------------------------------------------------

/** One send of a batch to the GV: the gradings it showed and the approval it opened (none in trial mode). */
export type Round = {
  batchId: string;
  round: number;
  classId: string;
  isoWeek: string;
  kind: "week" | "late";
  gvId?: string;
  gradingIds: string[];
  askId?: string;
  askCode?: string;
  notesRead: number;
  sentAt: Date;
};

type RoundRow = {
  batch_id: string;
  round: number;
  class_id: string;
  iso_week: string;
  kind: string;
  gv_id: string | null;
  grading_ids_json: string;
  ask_id: string | null;
  ask_code: string | null;
  notes_read: number;
  sent_at: string;
};

function toRound(r: RoundRow): Round {
  return {
    batchId: r.batch_id,
    round: r.round,
    classId: r.class_id,
    isoWeek: r.iso_week,
    kind: r.kind === "late" ? "late" : "week",
    ...(r.gv_id === null ? {} : { gvId: r.gv_id }),
    gradingIds: JSON.parse(r.grading_ids_json) as string[],
    ...(r.ask_id === null ? {} : { askId: r.ask_id }),
    ...(r.ask_code === null ? {} : { askCode: r.ask_code }),
    notesRead: r.notes_read,
    sentAt: new Date(r.sent_at),
  };
}

export const roundsOf = (ctx: Pick<Ctx, "db">, batchId: string): Round[] =>
  (ctx.db.prepare("SELECT * FROM f_grading_rounds WHERE batch_id = ? ORDER BY round").all(batchId) as RoundRow[]).map(toRound);

/**
 * The gradings a batch already showed the GV: in trial mode every round's (drafts too, so the next day does not draft them
 * again); once live only rounds sent for real, so work drafted in trial mode still reaches the GV.
 */
function shownIn(ctx: Ctx, batchId: string): Set<string> {
  const live = modeOf(ctx) !== "shadow";
  return new Set(roundsOf(ctx, batchId).filter((r) => !live || r.askId !== undefined).flatMap((r) => r.gradingIds));
}

/** The rounds whose approval is a real one (not a trial-mode draft), across every open batch. */
export function openRounds(ctx: Ctx): Round[] {
  return ctx.pack.gradings
    .openBatches()
    .map((b) => roundsOf(ctx, b.id).at(-1))
    .filter((r): r is Round => r !== undefined && r.askId !== undefined);
}

export function markNotesRead(ctx: Ctx, r: Round, n: number): void {
  ctx.db.prepare("UPDATE f_grading_rounds SET notes_read = ? WHERE batch_id = ? AND round = ?").run(n, r.batchId, r.round);
}

// --- the summary ----------------------------------------------------------------------------------------------------------

export const nameOf = (ctx: Ctx, studentId: string): string => ctx.pack.students.get(studentId)?.name ?? studentId;
export const scoreText = (score: number | undefined, lang: "vi" | "en"): string =>
  score === undefined ? (lang === "vi" ? "chưa có điểm" : "no score yet") : formatScore(score, lang);

/** One grading as the GV reads it in a summary: name, score, unsure items, unread pages, late. */
export function gradingLine(ctx: Ctx, g: Grading): Bi {
  const name = nameOf(ctx, g.studentId);
  const vi = [`${name}: ${scoreText(g.score, "vi")}`];
  const en = [`${name}: ${scoreText(g.score, "en")}`];
  if (g.unsure > 0) {
    vi.push(`${g.unsure} câu chưa chắc`);
    en.push(`${g.unsure} unsure item${g.unsure > 1 ? "s" : ""}`);
  }
  if (g.pages.some((p) => p.page === undefined)) {
    vi.push("có trang chưa nhận ra là trang nào (trang?)");
    en.push("a page I could not match to the book (page?)");
  }
  if (g.late) {
    vi.push("nộp muộn");
    en.push("late");
  }
  return { vi: vi.join(" · "), en: en.join(" · ") };
}

/** The students of a class whose work waits for a key or the month's budget, in one line; undefined when nobody waits. */
export function waitingLine(ctx: Ctx, classId: string): Bi | undefined {
  const keyIds = [...new Set(waitingOf(ctx, classId).filter((w) => w.reason === "key").map((w) => w.studentId))];
  const parts: Bi[] = [];
  if (keyIds.length > 0) {
    const names = keyIds.map((id) => nameOf(ctx, id)).join(", ");
    parts.push({ vi: `Chưa chấm được vì chờ đáp án: ${names}.`, en: `Not graded yet, waiting for an answer key: ${names}.` });
  }
  const budget = budgetWaitingLine(ctx, classId);
  if (budget) parts.push(budget);
  if (parts.length === 0) return undefined;
  return { vi: parts.map((p) => p.vi).join(" "), en: parts.map((p) => p.en).join(" ") };
}

/** The batch's summary (the text of its approval): each student shown, then who waits, then how to answer. */
export function summaryOf(ctx: Ctx, batch: Pick<Batch, "classId" | "isoWeek">, shown: Grading[], kind: "week" | "late"): Bi {
  const lines = shown.map((g, i) => {
    const l = gradingLine(ctx, g);
    return { vi: `${i + 1}. ${l.vi}`, en: `${i + 1}. ${l.en}` };
  });
  const waiting = waitingLine(ctx, batch.classId);
  const noFamily = noFamilyNames(ctx, shown).join(", ");
  return ctx.templates.both("batch", {
    late: kind === "late",
    onTime: kind === "week",
    classId: batch.classId,
    ...weekSpan(batch.isoWeek),
    count: shown.length,
    lines,
    hasWaiting: waiting !== undefined,
    waiting: waiting ?? { vi: "", en: "" },
    hasUnsure: shown.some((g) => g.unsure > 0),
    hasNoFamily: noFamily !== "",
    noFamily: {
      vi: `Chưa có nhóm gia đình đã xác nhận (duyệt xong {{me}} chỉ ghi điểm, không gửi bài): ${noFamily}.`,
      en: `No confirmed family group (once approved I only record the score and send nothing): ${noFamily}.`,
    },
  });
}

// --- page images ----------------------------------------------------------------------------------------------------------

/**
 * Sends a grading's marked pages (the GV's copy, with "?" beside unsure items) by direct message to `to`: one student per
 * message, at most `imagesPerMessage` images each, captioned with the name and score. Each message is recorded so a reply
 * to it binds the student. When the pages cannot be drawn, one line says so (never a partial set). `pages`: only these
 * pages (indexes), when every page could be drawn.
 */
export async function sendPages(ctx: Ctx, g: Grading, to: string, keyBase: string, o: { pages?: number[] } = {}): Promise<void> {
  const per = settingsOf(ctx, g.classId).imagesPerMessage;
  const line = gradingLine(ctx, g);
  let files: string[];
  try {
    files = await drawGrading(ctx, g, "review");
  } catch (err) {
    ctx.log.warn({ grading: g.id, err: msgOf(err) }, "review pages not drawn");
    files = [];
  }
  // Only some pages (the one a dispute names), when every page was drawn so the files line up with the pages.
  if (o.pages !== undefined && files.length === g.pages.length) {
    const only = files.filter((_, i) => o.pages?.includes(i) === true);
    if (only.length > 0) files = only;
  }
  if (files.length === 0) {
    const name = nameOf(ctx, g.studentId);
    const b: Bi = {
      vi: `${line.vi}. {{Me}} chưa vẽ được trang bài của ${name}; {{you}} nhắn “cho xem bài của ${name}” để {{me}} thử lại.`,
      en: `${line.en}. I could not draw ${name}'s pages; send “cho xem bài của ${name}” and I will try again.`,
    };
    ctx.send({ threadId: to, threadKind: "user", ...biText(b) }, { priority: 1, idempotencyKey: `${keyBase}:0` });
    return;
  }
  const chunks: string[][] = [];
  for (let i = 0; i < files.length; i += per) chunks.push(files.slice(i, i + per));
  chunks.forEach((images, i) => {
    const part = chunks.length > 1 ? ` (${i + 1}/${chunks.length})` : "";
    const key = `${keyBase}:${i + 1}`;
    ctx.send({ threadId: to, threadKind: "user", text: `${line.vi}${part}`, textEn: `${line.en}${part}`, images }, { priority: 1, idempotencyKey: key });
    ctx.db.prepare("INSERT OR IGNORE INTO f_grading_page_msgs (send_key, grading_id, at) VALUES (?, ?, ?)").run(key, g.id, ctx.clock.now().toISOString());
  });
}

// --- a round ------------------------------------------------------------------------------------------------------------

/**
 * The rotation student's work (`rotation.studentOf`, Điều 7.4; filled in Phase 4) is never in the GV's batch: the GV grades
 * it by hand and enters the score (`scores.enter`), which the accuracy loop compares with the bot's. Once live the draft is
 * held (so it is never approved or returned); in trial mode it is only left out.
 */
function rotationHeld(ctx: Ctx, g: Grading): boolean {
  if (ctx.pack.rotation.studentOf(g.classId, g.isoWeek) !== g.studentId) return false;
  if (modeOf(ctx) !== "shadow" && g.state === "draft") ctx.pack.gradings.hold(g.id);
  return true;
}

/**
 * Sends the batch's draft gradings to the class's GV as a new round: the summary is the approval (`grading.batch`, the
 * GV approves; BQL when the class has no GV), then the pages of the gradings not shown before. In trial mode the summary
 * and the pages are drafts and no approval opens. Undefined when the batch has no draft.
 */
export async function sendRound(ctx: Ctx, batch: Batch, kind: "week" | "late"): Promise<Round | undefined> {
  const drafts = batch.gradings.filter((g) => g.state === "draft" && !rotationHeld(ctx, g));
  if (drafts.length === 0) return undefined;
  const before = roundsOf(ctx, batch.id);
  const seen = shownIn(ctx, batch.id);
  const round = (before.at(-1)?.round ?? 0) + 1;
  const gvId = ctx.pack.people.gvOf(batch.classId);
  const now = ctx.clock.now();
  const gradingIds = drafts.map((g) => g.id);
  ctx.db
    .prepare("INSERT OR IGNORE INTO f_grading_rounds (batch_id, round, class_id, iso_week, kind, gv_id, grading_ids_json, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(batch.id, round, batch.classId, batch.isoWeek, kind, gvId ?? null, JSON.stringify(gradingIds), now.toISOString());
  const summary = summaryOf(ctx, batch, drafts, kind);
  const args = { classId: batch.classId, isoWeek: batch.isoWeek, batchId: batch.id, round, gradingIds, ...(gvId !== undefined ? { gvId } : {}), summary };
  const out = await ctx.pack.run({ action: BATCH_ACTION, args, requester: { kind: "scheduler" }, reason: `grading batch ${batch.classId} ${batch.isoWeek} (${round})` });
  if (out.status === "awaiting_confirmation" && out.askId !== undefined) {
    ctx.db.prepare("UPDATE f_grading_rounds SET ask_id = ?, ask_code = ? WHERE batch_id = ? AND round = ?").run(out.askId, out.askCode ?? null, batch.id, round);
  } else if (out.status !== "done" && out.status !== "duplicate") {
    ctx.log.warn({ classId: batch.classId, week: batch.isoWeek, status: out.status, message: out.messageEn }, "grading batch: the approval did not start");
  }
  if (gvId !== undefined) {
    for (const g of drafts.filter((d) => !seen.has(d.id))) await sendPages(ctx, g, gvId, `${FEATURE_ID}:pages:${batch.classId}:${batch.isoWeek}:${g.id}`);
  }
  return roundsOf(ctx, batch.id).find((r) => r.round === round);
}

/** A batch nobody approved is asked about again for at most this long after its Monday report to BQL. */
const REASK_MS = 7 * DAY;

/**
 * A batch's approval expired (approvals stay open `commands.approvalHours`, 24 by default) while the batch still waits: the
 * GV is asked again at once with a new code (the pages are not sent again), so a late "ok" still has something to answer.
 * Only the latest round's approval, and only for a week after the Monday report.
 */
export async function onAskExpired(ctx: Ctx, askId: string): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off" || mode === "shadow") return;
  const row = ctx.db.prepare("SELECT batch_id, round FROM f_grading_rounds WHERE ask_id = ?").get(askId) as { batch_id: string; round: number } | undefined;
  if (!row) return;
  const batch = ctx.pack.gradings.batch(row.batch_id);
  if (batch?.state !== "open" || !batch.gradings.some((g) => g.state === "draft")) return;
  const last = roundsOf(ctx, batch.id).filter((r) => r.askId !== undefined).at(-1);
  if (last?.round !== row.round) return;
  if (ctx.clock.now().getTime() > reviewTimes(settingsOf(ctx, batch.classId), batch.isoWeek).bqlAt.getTime() + REASK_MS) return;
  await sendRound(ctx, batch, last.kind);
}

// --- approving --------------------------------------------------------------------------------------------------------------

const ALREADY: Bi = { vi: "Lượt bài này đã được duyệt rồi ạ.", en: "This batch was already approved." };

/**
 * Approves a class's batch for `by` (the GV through the batch's approval, or BQL or the GV with `grading.approve`). The
 * batch must have been sent for real; an approval of an older round counts for nothing; work graded after the last round
 * was sent is never approved unseen (the batch is sent again). Unsure items need "ok hết" (`acceptUnsure`) or a decision;
 * work with no graded item needs a score of the GV's own. Returns what to tell the person.
 */
export async function approveNow(ctx: Ctx, batchId: string, by: string, o: { acceptUnsure: boolean; round?: number; reopen?: boolean }): Promise<Bi> {
  const batch = ctx.pack.gradings.batch(batchId);
  if (!batch) return { vi: "{{Me}} không tìm thấy lượt bài này.", en: "I cannot find this batch." };
  if (batch.state === "approved") return ALREADY;
  const last = roundsOf(ctx, batchId).filter((r) => r.askId !== undefined).at(-1);
  const span = weekSpan(batch.isoWeek);
  if (!last) {
    return {
      vi: `Lượt bài lớp ${batch.classId} tuần ${span.from}–${span.to} chưa được gửi giáo viên duyệt nên {{me}} chưa duyệt gì.`,
      en: `The ${batch.classId} batch for ${span.from}–${span.to} has not been sent for approval yet, so nothing was approved.`,
    };
  }
  if (o.round !== undefined && o.round !== last.round) {
    return {
      vi: `{{Me}} đã gửi bản mới hơn của lượt bài này (${last.askCode ?? "#A"}), nên lời duyệt bản cũ không có tác dụng. {{You}} duyệt bản mới nhất giúp {{me}}.`,
      en: `I sent a newer version of this batch (${last.askCode ?? "#A"}), so approving the old one has no effect. Please approve the latest version.`,
    };
  }
  const unseen = batch.gradings.filter((g) => g.state === "draft" && !last.gradingIds.includes(g.id));
  if (unseen.length > 0) {
    const sent = await sendRound(ctx, batch, "late");
    const names = unseen.map((g) => nameOf(ctx, g.studentId)).join(", ");
    return {
      vi: `Có bài {{me}} chấm xong sau khi gửi lượt bài: ${names}. {{Me}} đã gửi lại cả lượt (${sent?.askCode ?? "#A"}) để {{you}} xem và duyệt bản đó; chưa duyệt gì.`,
      en: `Some work was graded after I sent the batch: ${names}. I sent the whole batch again (${sent?.askCode ?? "#A"}) to see and approve; nothing was approved yet.`,
    };
  }
  const r = ctx.pack.gradings.approve(batchId, by, { acceptUnsure: o.acceptUnsure });
  // Refused through the batch's own approval: that "ok" closed it, so a new one opens at once (no pages sent again) and the
  // reminder, the Monday report and a later "ok" all have a live code to answer.
  const again = !r.ok && o.reopen === true ? await reopened(ctx, batch, last.kind) : { vi: "", en: "" };
  if (!r.ok && r.reason === "unsure") {
    const who = batch.gradings.filter((g) => g.state === "draft" && g.unsure > 0).map((g) => `${nameOf(ctx, g.studentId)} (${g.unsure})`).join(", ");
    return {
      vi: `Còn ${r.unsure} câu {{me}} đọc chưa chắc: ${who}. {{You}} quyết từng câu (ví dụ “Minh câu 3 đúng”), hoặc trả lời “ok hết” để tính theo cách {{me}} đọc; chưa duyệt gì.${again.vi}`,
      en: `${r.unsure} answers are still unsure: ${who}. Decide each one (e.g. “Minh câu 3 đúng”), or reply “ok hết” to count them as I read them; nothing was approved yet.${again.en}`,
    };
  }
  if (!r.ok) {
    const names = r.gradingIds.map((id) => ctx.pack.gradings.get(id)).filter((g): g is Grading => g !== undefined).map((g) => nameOf(ctx, g.studentId));
    const first = names[0] ?? "An";
    return {
      vi: `Bài của ${names.join(", ")} chưa có câu nào chấm được nên chưa có điểm. {{You}} cho điểm (ví dụ “cho ${first} 8”) hoặc quyết các câu dấu ?; chưa duyệt gì.${again.vi}`,
      en: `${names.join(", ")}'s work has no item graded, so no score. Give a score (e.g. “cho ${first} 8”) or decide the items marked ?; nothing was approved yet.${again.en}`,
    };
  }
  const approved = r.batch.gradings.filter((g) => g.state === "approved");
  const held = r.batch.gradings.filter((g) => g.state === "held").map((g) => nameOf(ctx, g.studentId));
  const list = (lang: "vi" | "en"): string => approved.map((g) => `${nameOf(ctx, g.studentId)} ${scoreText(g.score, lang)}`).join(", ");
  const none = noFamilyNames(ctx, approved);
  const sent = approved.length > none.length;
  return {
    vi: `Đã duyệt lượt bài lớp ${batch.classId} tuần ${span.from}–${span.to}: ${approved.length} bài (${list("vi")}).${sent ? " {{Me}} gửi bài cho gia đình từng bạn ngay (ban đêm thì sáng mai)." : ""}${none.length > 0 ? ` Chưa có nhóm gia đình đã xác nhận nên chỉ ghi điểm, không gửi bài: ${none.join(", ")}.` : ""}${held.length > 0 ? ` Bài {{you}} chấm tay: ${held.join(", ")}.` : ""}`,
    en: `Approved the ${batch.classId} batch for ${span.from}–${span.to}: ${approved.length} pieces of work (${list("en")}).${sent ? " I am sending each student's work to their family now (at night, in the morning)." : ""}${none.length > 0 ? ` No confirmed family group, so the score is recorded and nothing is sent: ${none.join(", ")}.` : ""}${held.length > 0 ? ` Graded by hand: ${held.join(", ")}.` : ""}`,
  };
}

/** A new round of a batch whose approval an "ok" closed without approving it: what to tell the GV about its code. */
async function reopened(ctx: Ctx, batch: Batch, kind: "week" | "late"): Promise<Bi> {
  const fresh = ctx.pack.gradings.batch(batch.id);
  const r = fresh ? await sendRound(ctx, fresh, kind) : undefined;
  const how = `“duyệt bài chấm lớp ${batch.classId}”`;
  if (r?.askCode === undefined) return { vi: ` Khi xong, {{you}} nhắn ${how} để duyệt.`, en: ` When done, send ${how} to approve.` };
  return {
    vi: ` {{Me}} đã mở lại lượt bài (${r.askCode}): khi xong, {{you}} trả lời “${r.askCode} ok” hoặc nhắn ${how}.`,
    en: ` I opened the batch again (${r.askCode}): when done, reply “${r.askCode} ok” or send ${how}.`,
  };
}

// --- the steps ------------------------------------------------------------------------------------------------------------

/** Sunday `batchAt`: each open batch of the week with work not shown yet goes to the GV; with none, who waits (if anyone). */
async function batchStep(ctx: Ctx, cls: ClassRecord, week: string, set: GradingSettings, now: Date): Promise<void> {
  const t = reviewTimes(set, week);
  const ledger = ledgerOf(ctx);
  const key = `${FEATURE_ID}:batch:${cls.id}:${week}`;
  if (ledger.claim(key, { dueAt: t.batchAt, until: t.bqlAt, now }) !== "run") return;
  try {
    let sent = 0;
    for (const b of ctx.pack.gradings.batchesOf(cls.id, week).filter((x) => x.state === "open" && !isSilent(ctx, x.id))) {
      const seen = shownIn(ctx, b.id);
      if (b.gradings.some((g) => g.state === "draft" && !seen.has(g.id)) && (await sendRound(ctx, b, "week"))) sent++;
    }
    const gv = ctx.pack.people.gvOf(cls.id);
    const waiting = waitingLine(ctx, cls.id);
    if (sent === 0 && waiting && gv !== undefined) {
      const span = weekSpan(week);
      const b: Bi = { vi: `Bài workbook lớp ${cls.id} tuần ${span.from}–${span.to}: chưa có bài nào chấm xong. ${waiting.vi}`, en: `Workbook of ${cls.id}, week ${span.from}–${span.to}: no work graded yet. ${waiting.en}` };
      ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { priority: 1, idempotencyKey: `${FEATURE_ID}:waiting:${cls.id}:${week}` });
    }
    ledger.finish(key, "done", `${sent} batch(es) sent`);
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** Every day at `lateBatchAt`: work graded after its week's batch went out (or was missed) goes to the GV, when there is any. */
async function lateStep(ctx: Ctx, cls: ClassRecord, set: GradingSettings, now: Date): Promise<void> {
  const day = vnDay(now);
  const dueAt = atTime(day, set.lateBatchAt);
  if (now.getTime() < dueAt.getTime()) return;
  const ledger = ledgerOf(ctx);
  const key = `${FEATURE_ID}:late:${cls.id}:${day}`;
  if (ledger.claim(key, { dueAt, until: new Date(dueAt.getTime() + LATE_WINDOW_MS), now }) !== "run") return;
  try {
    let sent = 0;
    for (const b of ctx.pack.gradings.openBatches(cls.id)) {
      if (now.getTime() < reviewTimes(set, b.isoWeek).batchAt.getTime()) continue; // the week's own batch comes first
      if (isSilent(ctx, b.id)) continue; // made while the level drafted: never sent
      const seen = shownIn(ctx, b.id);
      if (b.gradings.some((g) => g.state === "draft" && !seen.has(g.id)) && (await sendRound(ctx, b, "late"))) sent++;
    }
    ledger.finish(key, "done", `${sent} late batch(es) sent`);
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** The week's batches still waiting for the GV's approval, each with its latest real round. */
function waitingRounds(ctx: Ctx, classId: string, week: string): { batch: Batch; first: Round; last: Round }[] {
  return ctx.pack.gradings
    .batchesOf(classId, week)
    .filter((b) => b.state === "open" && b.gradings.some((g) => g.state === "draft"))
    .flatMap((batch) => {
      const real = roundsOf(ctx, batch.id).filter((r) => r.askId !== undefined);
      const first = real[0];
      const last = real.at(-1);
      return first && last ? [{ batch, first, last }] : [];
    });
}

/** Sunday `reminderAt`: the GV is reminded of a batch still waiting, with its code. */
function reminderStep(ctx: Ctx, cls: ClassRecord, week: string, set: GradingSettings, now: Date): void {
  const t = reviewTimes(set, week);
  const ledger = ledgerOf(ctx);
  const key = `${FEATURE_ID}:reminder:${cls.id}:${week}`;
  if (ledger.claim(key, { dueAt: t.reminderAt, until: t.bqlAt, now }) !== "run") return;
  try {
    const span = weekSpan(week);
    let n = 0;
    for (const { last } of waitingRounds(ctx, cls.id, week)) {
      if (last.gvId === undefined || last.sentAt.getTime() >= t.reminderAt.getTime()) continue;
      const b = ctx.templates.both("batch-reminder", { classId: cls.id, ...span, code: last.askCode ?? "#A", bqlAt: set.bqlAt });
      ctx.send({ threadId: last.gvId, threadKind: "user", ...biText(b) }, { priority: 1, idempotencyKey: `${key}:${last.batchId}` });
      n++;
    }
    ledger.finish(key, "done", n === 0 ? "nothing waiting" : `${n} reminder(s)`);
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/**
 * Monday `bqlAt`: a batch of the week still open is reported to BQL once (who may approve it with `grading.approve`), and a
 * fact is noted for the GV under Điều 19 b when they were asked before the reminder (no amount; BQL decides in Phase 4).
 */
function bqlStep(ctx: Ctx, cls: ClassRecord, week: string, set: GradingSettings, now: Date): void {
  const t = reviewTimes(set, week);
  const ledger = ledgerOf(ctx);
  const key = `${FEATURE_ID}:bql:${cls.id}:${week}`;
  if (ledger.claim(key, { dueAt: t.bqlAt, until: new Date(t.bqlAt.getTime() + 12 * HOUR), now }) !== "run") return;
  try {
    const open = waitingRounds(ctx, cls.id, week);
    if (open.length === 0) {
      ledger.finish(key, "done", "nothing open");
      return;
    }
    const span = weekSpan(week);
    const codes = open.map((o) => o.last.askCode ?? "#A").join(", ");
    const count = open.reduce((n, o) => n + o.batch.gradings.filter((g) => g.state === "draft").length, 0);
    ctx.pack.alert({
      level: "warn",
      key: `grading-batch-open:${cls.id}:${week}`,
      titleVi: `Bài chấm lớp ${cls.id} tuần ${span.from}–${span.to} chưa được giáo viên duyệt`,
      detailVi: `${count} bài workbook Vinh đã chấm (${codes}) vẫn chờ giáo viên duyệt lúc ${set.bqlAt} thứ 2, nên chưa có bài nào gửi lại cho học sinh. Ban quản lý có thể nhắc giáo viên, hoặc tự duyệt bằng cách nhắn “duyệt bài chấm lớp ${cls.id}” (thêm “hết” để tính cả các câu chưa chắc theo cách Vinh đọc).`,
      titleEn: `The graded work of ${cls.id} for ${span.from}–${span.to} is not approved by the GV`,
      detailEn: `${count} workbook pieces Vinh graded (${codes}) were still waiting for the GV's approval at Monday ${set.bqlAt}, so nothing has gone back to the students. The management can remind the GV, or approve it by sending “duyệt bài chấm lớp ${cls.id}” (add “hết” to count unsure answers as Vinh read them).`,
    });
    const gv = open[0]?.first.gvId;
    if (gv !== undefined && open.some((o) => o.first.sentAt.getTime() <= t.reminderAt.getTime())) {
      ctx.pack.lapses.observe({
        personId: gv,
        classId: cls.id,
        rule: REVIEW_RULE,
        subjectKey: `grading-review:${cls.id}:${week}`,
        evidence: `Bài chấm tuần ${span.from}–${span.to} chưa được duyệt trước ${set.bqlAt} thứ 2 / The graded work of the week ${span.from}–${span.to} was not approved by Monday ${set.bqlAt}`,
        coveredByBot: false,
        shadow: false,
      });
    }
    ledger.finish(key, "done", "reported");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/**
 * Once a minute, for each active class whose TA is the bot: the Sunday batch, reminder and Monday report of this week and
 * last week, and today's late batch. The ledger runs each step once and skips one whose window closed. In trial mode only
 * the batches run (as drafts): there is no approval to remind anyone of. A class whose level drafts (`gate.ts`) is skipped
 * once live, its open batches marked silent.
 */
export async function reviewTick(ctx: Ctx): Promise<void> {
  const mode: Mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  const weeks = [...new Set([isoWeekVn(new Date(now.getTime() - 7 * DAY)), isoWeekVn(now)])];
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    if (cls.ta !== "bot") continue;
    // The level drafts (its eval set has not passed): the class is graded silently, nothing goes to its GV.
    if (silentNow(ctx, cls.id)) {
      markSilent(ctx, cls.id);
      continue;
    }
    const set = settingsOf(ctx, cls.id);
    const steps: [string, () => unknown][] = [];
    for (const week of weeks) {
      const t = reviewTimes(set, week);
      if (now.getTime() < t.batchAt.getTime() || now.getTime() >= t.bqlAt.getTime() + SKIP_LOOKBACK_MS) continue;
      steps.push([`batch ${week}`, () => batchStep(ctx, cls, week, set, now)]);
      if (mode !== "shadow") steps.push([`reminder ${week}`, () => reminderStep(ctx, cls, week, set, now)], [`bql ${week}`, () => bqlStep(ctx, cls, week, set, now)]);
    }
    steps.push(["late", () => lateStep(ctx, cls, set, now)]);
    for (const [name, run] of steps) {
      try {
        await run();
      } catch (err) {
        ctx.log.error({ classId: cls.id, step: name, err: msgOf(err) }, "grading review step failed");
      }
    }
  }
}


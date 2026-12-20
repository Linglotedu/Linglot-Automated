import type { Bi } from "@linglot/core";
import { accuracyLine, evalPasses, evalText, type LevelAccuracy } from "../../src/domain/accuracy.js";
import { levelOf } from "../../src/domain/classes.js";
import { FEATURE_ID, modeOf, type Ctx } from "./engine.js";
import type { GradingSettings } from "./settings.js";

/**
 * The level gate (Phase 3 plan, Task 9; feature design §5.1 "Accuracy loop"). A level is `drafting` until its eval set
 * (`grading-eval`) passes `grading.gate`; while it drafts, its classes are graded silently even in `confirm`: no batch goes
 * to the GV, so nothing is approved or returned. A batch made while drafting stays silent after the level passes (its work
 * is weeks old; the GV graded it by hand meanwhile). In trial mode nothing is sent anyway, so the batches are drafted as
 * usual for Tri to read. The §5.1 gate (items and scores over four weeks) is told to BQL once per level; it changes nothing.
 */

const gateSettings = (ctx: Ctx): GradingSettings["gate"] => ctx.settings.get<GradingSettings>().gate;

/** True when the class's level passed its eval set (a class with no level never does). */
export function levelOpen(ctx: Ctx, classId: string): boolean {
  const level = levelOf(classId);
  return level !== undefined && evalPasses(ctx.pack.accuracy.evals.of(level), gateSettings(ctx));
}

/** True when the class's work is graded silently now: its level drafts and the feature is past trial mode. */
export function silentNow(ctx: Ctx, classId: string): boolean {
  return modeOf(ctx) !== "shadow" && modeOf(ctx) !== "off" && !levelOpen(ctx, classId);
}

/** Marks the class's open batches as silent (made while its level drafted): they are never sent to the GV. */
export function markSilent(ctx: Ctx, classId: string): void {
  const at = ctx.clock.now().toISOString();
  for (const b of ctx.pack.gradings.openBatches(classId)) {
    ctx.db.prepare("INSERT OR IGNORE INTO f_grading_silent (batch_id, class_id, iso_week, level, at) VALUES (?, ?, ?, ?, ?)").run(b.id, classId, b.isoWeek, levelOf(classId) ?? null, at);
  }
}

export const isSilent = (ctx: Pick<Ctx, "db">, batchId: string): boolean => ctx.db.prepare("SELECT 1 FROM f_grading_silent WHERE batch_id = ?").get(batchId) !== undefined;

/** Why a class's grading does not reach its GV (its level drafts), for `grading.status`; undefined when it does. */
export function draftingReason(ctx: Ctx, classId: string): Bi | undefined {
  if (levelOpen(ctx, classId)) return undefined;
  const level = levelOf(classId);
  const ev = evalText(level === undefined ? undefined : ctx.pack.accuracy.evals.of(level), gateSettings(ctx));
  const trial = modeOf(ctx) === "shadow";
  return {
    vi: `Trình độ ${level ?? "?"} đang chấm thử: ${ev.vi}, nên ${trial ? "khi bật chấm thật " : ""}bài chấm chưa gửi giáo viên và gia đình.`,
    en: `Level ${level ?? "?"} is drafting: ${ev.en}, so ${trial ? "once grading is switched on " : ""}graded work does not go to the GV or families yet.`,
  };
}

/** The levels to report: of the active classes the bot grades, of approved work, and of eval results. */
function levelsOf(ctx: Ctx, acc: readonly LevelAccuracy[]): string[] {
  const from = [
    ...ctx.pack.classes
      .list({ status: "active" })
      .filter((c) => c.ta === "bot")
      .map((c) => levelOf(c.id)),
    ...acc.map((a) => a.level),
    ...ctx.pack.accuracy.evals.all().map((r) => r.level),
  ];
  return [...new Set(from.filter((l): l is string => l !== undefined && l !== "?"))].sort();
}

/** One line per level (only `only` when given): agreement over four weeks, the eval set, the §5.1 gate. */
export function accuracyLines(ctx: Ctx, only?: ReadonlySet<string>): Bi[] {
  const acc = ctx.pack.accuracy.levels();
  const g = gateSettings(ctx);
  return levelsOf(ctx, acc)
    .filter((l) => only === undefined || only.has(l))
    .map((l) => accuracyLine(l, acc.find((a) => a.level === l), ctx.pack.accuracy.evals.of(l), g));
}

/** Once per level, when the §5.1 gate is first reached: BQL is told (an alert); review stays on every batch (T-7). */
export function tellReviewGate(ctx: Ctx): void {
  if (modeOf(ctx) === "off") return;
  for (const a of ctx.pack.accuracy.levels()) {
    if (!a.reviewGateReached) continue;
    if (ctx.db.prepare("INSERT OR IGNORE INTO f_grading_gate_told (level, at) VALUES (?, ?)").run(a.level, ctx.clock.now().toISOString()).changes === 0) continue;
    const line = accuracyLine(a.level, a, ctx.pack.accuracy.evals.of(a.level), gateSettings(ctx));
    ctx.pack.alert({
      level: "info",
      key: `${FEATURE_ID}-gate:${a.level}`,
      titleVi: `Chấm bài trình độ ${a.level} đạt ngưỡng chính xác §5.1`,
      detailVi: `${line.vi} Đây chỉ là báo tin: giáo viên vẫn duyệt mọi lượt bài; bớt duyệt là việc ban quản lý quyết sau (T-7).`,
      titleEn: `Grading of level ${a.level} reached the §5.1 accuracy gate`,
      detailEn: `${line.en} This is for information only: the GV still approves every batch; reducing review is a later decision of the management (T-7).`,
    });
  }
}

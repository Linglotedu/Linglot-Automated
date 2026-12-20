import type { Bi } from "@linglot/core";
import { accuracyLine, evalPasses, evalText } from "../../src/domain/accuracy.js";
import { levelOf } from "../../src/domain/classes.js";
import { modeOf, type Ctx } from "./engine.js";
import type { GradingSettings } from "./settings.js";

/**
 * The level gate (BS-1 §8, "kiểm tra độ chính xác"). Until a level's eval set (`grading-eval`) passes `grading.gate`, its work is
 * marked silently: the pages stay drafts, nothing goes to the teachers and no mark is recorded, whatever the feature's mode.
 * Work marked before the level passed stays a draft after it (the teacher marked it meanwhile).
 */

const gateSettings = (ctx: Ctx): GradingSettings["gate"] => ctx.settings.get<GradingSettings>().gate;

/** True when the class's level passed its eval set (a class with no level never does). */
export function levelOpen(ctx: Ctx, classId: string): boolean {
  const level = levelOf(classId);
  return level !== undefined && evalPasses(ctx.pack.accuracy.evals.of(level), gateSettings(ctx));
}

/** Why a class's marked work does not reach its teachers (its level drafts), for `grading.status`; undefined when it does. */
export function draftingReason(ctx: Ctx, classId: string): Bi | undefined {
  if (levelOpen(ctx, classId)) return undefined;
  const level = levelOf(classId);
  const ev = evalText(level === undefined ? undefined : ctx.pack.accuracy.evals.of(level), gateSettings(ctx));
  const trial = modeOf(ctx) === "shadow";
  return {
    vi: `Trình độ ${level ?? "?"} đang chấm thử: ${ev.vi}, nên ${trial ? "khi bật chấm thật " : ""}{{me}} chưa gửi bài chấm cho thầy cô; thầy cô vẫn chấm như trước.`,
    en: `Level ${level ?? "?"} is drafting: ${ev.en}, so ${trial ? "once marking is switched on " : ""}the marked pages do not go to the teachers yet; they mark as before.`,
  };
}

/** One line per level (only `only` when given): the teachers' agreement over four weeks, and the eval set. */
export function accuracyLines(ctx: Ctx, only?: ReadonlySet<string>): Bi[] {
  const acc = ctx.pack.accuracy.levels();
  const from = [...ctx.pack.classes.list({ status: "active" }).map((c) => levelOf(c.id)), ...acc.map((a) => a.level), ...ctx.pack.accuracy.evals.all().map((r) => r.level)];
  return [...new Set(from.filter((l): l is string => l !== undefined && l !== "?"))]
    .sort()
    .filter((l) => only === undefined || only.has(l))
    .map((l) => accuracyLine(l, acc.find((a) => a.level === l), ctx.pack.accuracy.evals.of(l), gateSettings(ctx)));
}

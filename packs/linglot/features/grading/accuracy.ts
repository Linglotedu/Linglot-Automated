import type { Bi } from "@linglot/core";
import { accuracyLine } from "../../src/domain/accuracy.js";
import { levelOf } from "../../src/domain/classes.js";
import type { Ctx } from "./engine.js";

/** One line per level (only `only` when given): the teachers' agreement over four weeks, and the eval set's result when it was run. */
export function accuracyLines(ctx: Ctx, only?: ReadonlySet<string>): Bi[] {
  const acc = ctx.pack.accuracy.levels();
  const from = [...ctx.pack.classes.list({ status: "active" }).map((c) => levelOf(c.id)), ...acc.map((a) => a.level), ...ctx.pack.accuracy.evals.all().map((r) => r.level)];
  return [...new Set(from.filter((l): l is string => l !== undefined && l !== "?"))]
    .sort()
    .filter((l) => only === undefined || only.has(l))
    .map((l) => accuracyLine(l, acc.find((a) => a.level === l), ctx.pack.accuracy.evals.of(l)));
}

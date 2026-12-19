import { askIfNeverAsked, collectTick, openClasses, runSteps, type Ctx } from "./engine.js";
import { corrections } from "./corrections.js";
import { sundaySteps } from "./post.js";

/**
 * Once a minute: the Thursday ask, the Friday reminder and the Saturday draft; then, for each class, the GV's corrections of
 * the draft and the steps of Sunday morning (the post, the GV's reminder, BQL's decision and the 10:00 check). The step ledger
 * runs each step once and skips one whose window closed, so a short catch-up is enough.
 */
export async function tick(ctx: Ctx): Promise<void> {
  await collectTick(ctx);
  for (const { cls, step } of openClasses(ctx)) {
    await runSteps(ctx, cls, step.week, [
      ["late-ask", () => askIfNeverAsked(ctx, cls, step)],
      ["corrections", () => corrections(ctx, cls, step)],
      ["sunday", () => sundaySteps(ctx, cls, step)],
    ]);
  }
}

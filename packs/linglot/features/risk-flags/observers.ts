import type { Observer } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { onReport, onScore, onWeekClosed, onWorkMarked, type Ctx } from "./engine.js";

function observer<K extends keyof LinglotEvents>(id: string, on: K, run: (ctx: Ctx, e: LinglotEvents[K]) => void): Observer {
  return {
    id,
    on,
    handle(c, e) {
      run(c as Ctx, e as LinglotEvents[K]);
      return Promise.resolve();
    },
  };
}

/** The rules run on the facts as they arrive: a lesson report (absences), a week closing, a score, marked work. */
export const riskFlagsObservers: Observer[] = [
  observer("flags-report", "report.received", onReport),
  observer("flags-week", "week.closed", onWeekClosed),
  observer("flags-score", "score.recorded", onScore),
  observer("flags-gradings", "grading.sent", onWorkMarked),
];

import type { Observer } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { onGradingDrafted, onScore, onWeekClosed, type Ctx } from "./engine.js";

/** The rotation turn follows grading (held out of the batch), the GV's scores (done) and the week closing (a fact if not done). */
export const classWatchObservers: Observer[] = [
  {
    id: "rotation-hold",
    on: "grading.drafted",
    handle(c, e) {
      onGradingDrafted(c as Ctx, e as LinglotEvents["grading.drafted"]);
      return Promise.resolve();
    },
  },
  {
    id: "rotation-score",
    on: "score.recorded",
    handle(c, e) {
      onScore(c as Ctx, e as LinglotEvents["score.recorded"]);
      return Promise.resolve();
    },
  },
  {
    id: "rotation-week",
    on: "week.closed",
    handle(c, e) {
      onWeekClosed(c as Ctx, e as LinglotEvents["week.closed"]);
      return Promise.resolve();
    },
  },
];

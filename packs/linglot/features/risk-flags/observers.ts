import type { Observer } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { onReport, onScore, onWeekClosed, onWorkMarked, type Ctx } from "./engine.js";

/** The rules run on the facts as they arrive: a lesson report (absences), a week closing, a score, marked work. */
export const riskFlagsObservers: Observer[] = [
  {
    id: "flags-report",
    on: "report.received",
    handle(c, e) {
      onReport(c as Ctx, e as LinglotEvents["report.received"]);
      return Promise.resolve();
    },
  },
  {
    id: "flags-week",
    on: "week.closed",
    handle(c, e) {
      onWeekClosed(c as Ctx, e as LinglotEvents["week.closed"]);
      return Promise.resolve();
    },
  },
  {
    id: "flags-score",
    on: "score.recorded",
    handle(c, e) {
      onScore(c as Ctx, e as LinglotEvents["score.recorded"]);
      return Promise.resolve();
    },
  },
  {
    id: "flags-gradings",
    on: "grading.sent",
    handle(c, e) {
      onWorkMarked(c as Ctx, e as LinglotEvents["grading.sent"]);
      return Promise.resolve();
    },
  },
];

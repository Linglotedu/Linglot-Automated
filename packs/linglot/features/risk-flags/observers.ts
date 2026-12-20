import type { Observer } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { onBatchApproved, onReport, onScore, onWeekClosed, type Ctx } from "./engine.js";

/** The rules run on the facts as they arrive: a lesson report (absences), a week closing, a score, a batch of gradings. */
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
    on: "batch.approved",
    handle(c, e) {
      onBatchApproved(c as Ctx, e as LinglotEvents["batch.approved"]);
      return Promise.resolve();
    },
  },
];

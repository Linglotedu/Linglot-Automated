import type { Observer } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { onSaturdayLesson, onStatsFriday, type Ctx } from "./engine.js";

export const nudgesObservers: Observer[] = [
  {
    id: "stats-friday",
    on: "stats.friday",
    handle(c, e) {
      return onStatsFriday(c as Ctx, e as LinglotEvents["stats.friday"]);
    },
  },
  {
    id: "saturday-report",
    on: "report.received",
    handle(c, e) {
      return onSaturdayLesson(c as Ctx, (e as LinglotEvents["report.received"]).classId);
    },
  },
  {
    id: "saturday-workbook",
    on: "assignment.created",
    filter: (e) => (e as LinglotEvents["assignment.created"]).kind === "workbook",
    handle(c, e) {
      return onSaturdayLesson(c as Ctx, (e as LinglotEvents["assignment.created"]).classId);
    },
  },
];

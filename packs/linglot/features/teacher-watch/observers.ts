import type { IncomingEvent, Observer } from "@linglot/core";
import { onMessage, type Ctx } from "./engine.js";
import { onReportMessage } from "./report.js";

const groupText = (e: IncomingEvent): boolean => e.kind === "message" && e.threadKind === "group" && typeof e.text === "string";

export const teacherWatchObservers: Observer[] = [
  {
    // A Zoom link from a staff member of the class in its main group, on a lesson day.
    id: "link-seen",
    on: "message.received",
    filter: groupText,
    handle(c, e: IncomingEvent) {
      onMessage(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    // A lesson report from a staff member of the class in its main group, after a lesson.
    id: "report-seen",
    on: "message.received",
    filter: groupText,
    handle(c, e: IncomingEvent) {
      return onReportMessage(c as Ctx, e);
    },
  },
];

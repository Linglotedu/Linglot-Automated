import type { IncomingEvent, Observer } from "@linglot/core";
import { onLink, onSendLate, type Ctx } from "./engine.js";
import { onTeacherEvent } from "./follow-up.js";
import { onReportMessage } from "./report.js";

const groupMessage = (e: IncomingEvent): boolean => e.kind === "message" && e.threadKind === "group";

export const teacherWatchObservers: Observer[] = [
  {
    // A lesson link from a staff member of the class in its main group, on a lesson day.
    id: "link-seen",
    on: "message.received",
    filter: groupMessage,
    handle(c, e: IncomingEvent) {
      onLink(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    // A lesson report, or its recording link sent apart, from a staff member of the class in its main group.
    id: "report-seen",
    on: "message.received",
    filter: groupMessage,
    handle(c, e: IncomingEvent) {
      return onReportMessage(c as Ctx, e);
    },
  },
  {
    // A heart or a word from a teacher in the class's teacher group: what was asked of them is seen.
    id: "teacher-saw",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" || e.kind === "reaction",
    handle(c, e: IncomingEvent) {
      onTeacherEvent(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    id: "too-late",
    on: "send.late",
    handle(c, e: { outboxId: string }) {
      onSendLate(c as Ctx, e);
      return Promise.resolve();
    },
  },
];

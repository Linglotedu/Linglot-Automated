import type { IncomingEvent, Observer } from "@linglot/core";
import { onLink, onSendLate, type Ctx } from "./engine.js";
import { onTeacherEvent } from "./follow-up.js";
import { onReportMessage } from "./report.js";

const groupMessage = (e: IncomingEvent): boolean => e.kind === "message" && e.threadKind === "group";

function observer<E>(id: string, on: string, run: (ctx: Ctx, e: E) => unknown, filter?: (e: IncomingEvent) => boolean): Observer {
  return {
    id,
    on,
    ...(filter ? { filter } : {}),
    async handle(c, e) {
      await run(c as Ctx, e as E);
    },
  };
}

export const teacherWatchObservers: Observer[] = [
  // A lesson link from a staff member of the class in its main group, on a lesson day.
  observer("link-seen", "message.received", onLink, groupMessage),
  // A lesson report, or its recording link sent apart, from a staff member of the class in its main group.
  observer("report-seen", "message.received", onReportMessage, groupMessage),
  // A heart or a word from a teacher in the class's teacher group: what was asked of them is seen.
  observer("teacher-saw", "message.received", onTeacherEvent, (e) => e.kind === "message" || e.kind === "reaction"),
  observer("too-late", "send.late", onSendLate),
];

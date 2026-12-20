import type { IncomingEvent, Observer } from "@linglot/core";
import { FEATURE_ID, type Ctx } from "./engine.js";
import { onTeacherMessage } from "./exams.js";

export const testCyclesObservers: Observer[] = [
  {
    // A teacher's answer about an exam in the class's teacher group, without a tag.
    id: "exam-answer",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && typeof e.text === "string",
    handle(c, e: IncomingEvent) {
      onTeacherMessage(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    // A question still queued in the evening ("dừng gửi", an outage) speaks of days that have moved on: dropped, not sent late.
    id: "too-late",
    on: "send.late",
    handle(c, e: { outboxId: string }) {
      (c as Ctx).pack.cancelQueued(e.outboxId, FEATURE_ID, "past its day: not sent");
      return Promise.resolve();
    },
  },
];

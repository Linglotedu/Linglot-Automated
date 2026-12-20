import type { IncomingEvent, Observer, WorkflowResult } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { noteQuote } from "./corrections.js";
import { modeOf, onKeyApproved, onRecorded, type Ctx } from "./engine.js";
import { onDispute } from "./family.js";
import { onAskExpired } from "./review.js";

export const gradingObservers: Observer[] = [
  {
    // Homework recorded: queued, and graded by the tick once its burst of photos is over.
    id: "recorded",
    on: "submission.recorded",
    handle(c, e) {
      onRecorded(c as Ctx, e as LinglotEvents["submission.recorded"]);
      return Promise.resolve();
    },
  },
  {
    // A key approved or fixed: waiting work goes on at the next tick, and drafts of that page are graded again.
    id: "key-approved",
    on: "key.approved",
    handle(c, e) {
      onKeyApproved(c as Ctx, e as LinglotEvents["key.approved"]);
      return Promise.resolve();
    },
  },
  {
    // A direct message that replies to a page image Vinh sent: the command written in it is about that page's student.
    // Observers run before the message's command, so the binding is there when the command runs.
    id: "page-reply",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "user" && e.fromSelf !== true && e.quote !== undefined,
    handle(c, e: IncomingEvent) {
      const ctx = c as Ctx;
      if (modeOf(ctx) !== "off" && e.quote) noteQuote(ctx, { msgId: e.msgId, senderId: e.senderId, threadId: e.threadId, quotedMsgId: e.quote.msgId, at: e.at });
      return Promise.resolve();
    },
  },
  {
    // A family disputes returned work (family.notice, kind dispute): the GV gets that page, the item it names recorded.
    id: "dispute",
    on: "notice.added",
    handle(c, e) {
      return onDispute(c as Ctx, e as LinglotEvents["notice.added"]);
    },
  },
  {
    // A batch's approval expired while the batch still waits: the GV is asked again with a new code.
    id: "batch-expired",
    on: "workflow.finished",
    filter: (e: WorkflowResult) => e.outcome === "expired",
    handle(c, e: WorkflowResult) {
      return onAskExpired(c as Ctx, e.workflowId);
    },
  },
];

import type { IncomingEvent, Observer } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { noteQuote } from "./corrections.js";
import { modeOf, onKeyApproved, onRecorded, type Ctx } from "./engine.js";
import { onDispute } from "./family.js";
import { noteCaption, onStaffPicture } from "./flow.js";
import { onFamilyWords } from "./questions.js";
import { noteSet } from "./work.js";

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
    // A key approved or fixed: waiting work goes on at the next tick, and work on that page not passed on yet is graded again.
    id: "key-approved",
    on: "key.approved",
    handle(c, e) {
      onKeyApproved(c as Ctx, e as LinglotEvents["key.approved"]);
      return Promise.resolve();
    },
  },
  {
    // A teacher corrected a key Vinh solved himself: the same.
    id: "solved-changed",
    on: "solved.changed",
    handle(c, e) {
      onKeyApproved(c as Ctx, e as LinglotEvents["solved.changed"]);
      return Promise.resolve();
    },
  },
  {
    // A reply to a page image in a teacher group or a direct message binds the command written in it to that page's student.
    // Observers run before the message's command, so the binding is there when the command runs.
    id: "page-reply",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.fromSelf !== true && e.quote !== undefined,
    handle(c, e: IncomingEvent) {
      const ctx = c as Ctx;
      if (modeOf(ctx) === "off" || !e.quote || (e.threadKind === "group" && ctx.directory.group(e.threadId)?.kind !== "teachers")) return Promise.resolve();
      noteQuote(ctx, { msgId: e.msgId, senderId: e.senderId, threadId: e.threadId, quotedMsgId: e.quote.msgId, at: e.at });
      return Promise.resolve();
    },
  },
  {
    // A family disputes returned work (family.notice, kind dispute): the teachers get that page, the item it names recorded.
    id: "dispute",
    on: "notice.added",
    handle(c, e) {
      return onDispute(c as Ctx, e as LinglotEvents["notice.added"]);
    },
  },
  {
    // The main group: the Workbook pages a teacher sets. A student's private group: what they answer about an unclear answer, and a picture from a teacher (the marked work passed on).
    id: "groups",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && e.fromSelf !== true,
    handle(c, e: IncomingEvent) {
      const ctx = c as Ctx;
      if (modeOf(ctx) === "off") return Promise.resolve();
      noteSet(ctx, e);
      onStaffPicture(ctx, e);
      noteCaption(ctx, e);
      onFamilyWords(ctx, e);
      return Promise.resolve();
    },
  },
];

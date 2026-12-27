import type { IncomingEvent, Observer } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import type { LinglotEvents } from "../../src/domain/events.js";
import { noteQuote } from "./corrections.js";
import { modeOf, onKeyApproved, onRecorded, type Ctx } from "./engine.js";
import { onDispute } from "./family.js";
import { noteCaption, onStaffPicture } from "./flow.js";
import { onFamilyWords } from "./questions.js";
import { onUnmarked } from "./unmarked.js";
import { noteSet } from "./work.js";

/** An observer whose work is done at once. */
function observe<E>(id: string, on: string, run: (ctx: Ctx, e: E) => void, filter?: (e: E) => boolean): Observer {
  return {
    id,
    on,
    ...(filter ? { filter } : {}),
    handle(c, e) {
      run(c as Ctx, e as E);
      return Promise.resolve();
    },
  };
}

export const gradingObservers: Observer[] = [
  // Homework recorded: queued, and graded by the tick once its burst of photos is over.
  observe("recorded", "submission.recorded", onRecorded),
  // Last week's table waits for Workbooks nobody marked: he marks them.
  observe("unmarked", "work.unmarked", onUnmarked),
  // A key approved or fixed: waiting work goes on at the next tick, and work on that page not passed on yet is graded again.
  observe("key-approved", "key.approved", onKeyApproved),
  // A teacher corrected a key Vinh solved himself: the same.
  observe("solved-changed", "solved.changed", onKeyApproved),
  // A reply to a page image in a teacher group or a direct message binds the command written in it to that page's student.
  // Observers run before the message's command, so the binding is there when the command runs.
  observe(
    "page-reply",
    "message.received",
    (ctx, e: IncomingEvent) => {
      if (modeOf(ctx) === "off" || !e.quote || (e.threadKind === "group" && ctx.directory.group(e.threadId)?.kind !== "teachers")) return;
      noteQuote(ctx, { msgId: e.msgId, senderId: e.senderId, threadId: e.threadId, quotedMsgId: e.quote.msgId, at: e.at });
    },
    (e) => e.kind === "message" && e.fromSelf !== true && e.quote !== undefined,
  ),
  {
    // A family disputes returned work (family.notice, kind dispute): the teachers get that page, the item it names recorded.
    id: "dispute",
    on: "notice.added",
    handle(c, e) {
      return onDispute(c as Ctx, e as LinglotEvents["notice.added"]);
    },
  },
  // The main group: the Workbook pages a teacher sets. A student's private group: what they answer about an unclear answer, and a picture from a teacher (the marked work passed on).
  observe(
    "groups",
    "message.received",
    (ctx, e: IncomingEvent) => {
      if (modeOf(ctx) === "off") return;
      noteSet(ctx, e);
      // Not waited for: a look at a picture takes seconds, and the next messages are not held up by it.
      onStaffPicture(ctx, e).catch((err: unknown) => ctx.log.error({ err: msgOf(err), thread: e.threadId }, "a teacher's picture was not handled"));
      noteCaption(ctx, e);
      onFamilyWords(ctx, e);
    },
    (e) => e.kind === "message" && e.threadKind === "group" && e.fromSelf !== true,
  ),
];

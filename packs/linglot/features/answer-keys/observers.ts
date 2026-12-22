import type { IncomingEvent, Observer } from "@linglot/core";
import { closeAsks, onAssigned, onMainMessage, onMissing, onReport } from "./ask.js";
import { onMessage, type Ctx } from "./engine.js";
import { onTeacherMedia } from "./files.js";
import { noteNoKey } from "./no-key.js";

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

/** A message in a group from somebody else. */
const inGroup = (e: IncomingEvent): boolean => e.kind === "message" && e.threadKind === "group" && e.fromSelf !== true;

export const answerKeysObservers: Observer[] = [
  // A photo or file from someone who may add keys: kept for "đáp án trang 24" in the same or the next message.
  observe("photo", "message.received", onMessage, (e) => e.kind === "message" && e.attachments.length > 0),
  // In a teacher group that was asked for a key, a photo or file is read as the key without any command, and "không có đáp án" is heard.
  observe(
    "key-in-group",
    "message.received",
    (ctx, e: IncomingEvent) => {
      onTeacherMedia(ctx, e);
      noteNoKey(ctx, e);
    },
    inGroup,
  ),
  // Workbook pages set in the main group, in the lesson report or in the plan: a page with no key is asked for at once.
  observe("set-in-main", "message.received", onMainMessage, (e) => inGroup(e) && (e.text ?? "") !== ""),
  observe("set-in-report", "report.received", onReport),
  observe("set-in-plan", "assignment.created", onAssigned),
  // Marking met a page with no approved key, or a class with no book.
  observe("missing", "key.missing", onMissing),
  // A key came: the request for it is done as soon as it is there.
  observe("came", "key.approved", closeAsks),
];

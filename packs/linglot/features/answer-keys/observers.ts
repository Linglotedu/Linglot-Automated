import type { IncomingEvent, Observer } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { closeAsks, onAssigned, onMainMessage, onMissing, onReport } from "./ask.js";
import { onMessage, type Ctx } from "./engine.js";
import { onTeacherMedia } from "./files.js";
import { noteNoKey } from "./no-key.js";

export const answerKeysObservers: Observer[] = [
  {
    // A photo or file from someone who may add keys: kept for "đáp án trang 24" in the same or the next message.
    id: "photo",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.attachments.length > 0,
    handle(c, e: IncomingEvent) {
      onMessage(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    // In a teacher group that was asked for a key, a photo or file is read as the key without any command, and "không có đáp án" is heard.
    id: "key-in-group",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && e.fromSelf !== true,
    handle(c, e: IncomingEvent) {
      onTeacherMedia(c as Ctx, e);
      noteNoKey(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    // Workbook pages set in the main group, in the lesson report or in the plan: a page with no key is asked for at once.
    id: "set-in-main",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && e.fromSelf !== true && (e.text ?? "") !== "",
    handle(c, e: IncomingEvent) {
      onMainMessage(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    id: "set-in-report",
    on: "report.received",
    handle(c, e) {
      onReport(c as Ctx, e as LinglotEvents["report.received"]);
      return Promise.resolve();
    },
  },
  {
    id: "set-in-plan",
    on: "assignment.created",
    handle(c, e) {
      onAssigned(c as Ctx, e as LinglotEvents["assignment.created"]);
      return Promise.resolve();
    },
  },
  {
    // Marking met a page with no approved key, or a class with no book.
    id: "missing",
    on: "key.missing",
    handle(c, e) {
      onMissing(c as Ctx, e as LinglotEvents["key.missing"]);
      return Promise.resolve();
    },
  },
  {
    // A key came: the request for it is done as soon as it is there.
    id: "came",
    on: "key.approved",
    handle(c) {
      closeAsks(c as Ctx);
      return Promise.resolve();
    },
  },
];

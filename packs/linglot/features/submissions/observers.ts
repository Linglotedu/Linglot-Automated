import type { IncomingEvent, Observer } from "@linglot/core";
import { filesOf, onBookAnswer, onMedia, type Ctx } from "./engine.js";

export const submissionsObservers: Observer[] = [
  {
    id: "media",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && e.fromSelf !== true && filesOf(e).length > 0,
    handle(c, e: IncomingEvent) {
      onMedia(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    // Words without a file: kept for the photos around them, and maybe the answer to "which book is it?".
    id: "book-answer",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && e.fromSelf !== true && filesOf(e).length === 0 && (e.text ?? "") !== "",
    handle(c, e: IncomingEvent) {
      onBookAnswer(c as Ctx, e);
      return Promise.resolve();
    },
  },
];

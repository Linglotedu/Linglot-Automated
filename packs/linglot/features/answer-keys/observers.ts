import type { IncomingEvent, Observer } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { onMessage, onMissing, type Ctx } from "./engine.js";

export const answerKeysObservers: Observer[] = [
  {
    // A photo from someone who may add keys: kept for "đáp án trang 24" in the same or the next message.
    id: "photo",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.attachments.length > 0,
    handle(c, e: IncomingEvent) {
      onMessage(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    // Grading met a page with no approved key, or a class with no book: asked in the GV's next daily message.
    id: "missing",
    on: "key.missing",
    handle(c, e) {
      onMissing(c as Ctx, e as LinglotEvents["key.missing"]);
      return Promise.resolve();
    },
  },
];

import type { IncomingEvent, Observer } from "@linglot/core";
import { onMessage, type Ctx } from "./engine.js";

export const teacherWatchObservers: Observer[] = [
  {
    // A Zoom link from a staff member of the class in its main group, on a lesson day.
    id: "link-seen",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && typeof e.text === "string",
    handle(c, e: IncomingEvent) {
      onMessage(c as Ctx, e);
      return Promise.resolve();
    },
  },
];

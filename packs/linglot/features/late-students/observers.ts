import type { IncomingEvent, Observer } from "@linglot/core";
import { onMessage, type Ctx } from "./engine.js";

export const lateStudentsObservers: Observer[] = [
  {
    id: "attendance-lines",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && typeof e.text === "string",
    handle(c, e: IncomingEvent) {
      return onMessage(c as Ctx, e);
    },
  },
];

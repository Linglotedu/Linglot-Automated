import type { IncomingEvent, Observer } from "@linglot/core";
import { onMessage, type Ctx } from "./engine.js";

export const resultsImportObservers: Observer[] = [
  {
    // A picture, a file, a pasted table or a short "k12" / "web" from staff in the operations group: kept for the tick to read.
    id: "message",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message",
    handle(c, e: IncomingEvent) {
      onMessage(c as Ctx, e);
      return Promise.resolve();
    },
  },
];

import type { IncomingEvent, Observer } from "@linglot/core";
import { onMessage, type Ctx } from "./engine.js";

export const weeklyPlanObservers: Observer[] = [
  {
    // Supplementary work from the class's GV in a direct message, between the Thursday ask and the Saturday draft.
    id: "material",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "user",
    handle(c, e: IncomingEvent) {
      onMessage(c as Ctx, e);
      return Promise.resolve();
    },
  },
];

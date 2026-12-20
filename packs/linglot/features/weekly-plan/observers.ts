import type { IncomingEvent, Observer } from "@linglot/core";
import type { Ctx } from "./engine.js";
import { onMainGroup } from "./posted.js";

export const weeklyPlanObservers: Observer[] = [
  {
    // The teachers post the week's plan in the main group: their task is done, and the post is compared with the file once.
    id: "plan-posted",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group",
    handle(c, e: IncomingEvent) {
      onMainGroup(c as Ctx, e);
      return Promise.resolve();
    },
  },
];

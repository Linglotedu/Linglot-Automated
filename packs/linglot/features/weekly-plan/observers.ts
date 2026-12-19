import type { IncomingEvent, Observer } from "@linglot/core";
import { onCorrectionMessage } from "./corrections.js";
import { onMessage, type Ctx } from "./engine.js";
import { onGroupText, onSendLate } from "./post.js";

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
  {
    // The GV's words about the draft they were asked to approve (a correction), after the Saturday draft.
    id: "correction",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "user",
    handle(c, e: IncomingEvent) {
      onCorrectionMessage(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    // A staff member of the class posted the week's plan by hand, from Saturday 18:00 on: the bot does not post its own.
    id: "plan-by-person",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && typeof e.text === "string",
    handle(c, e: IncomingEvent) {
      onGroupText(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    // A plan post still queued after its deadline (the bot or Zalo was down) is dropped before it is sent.
    id: "plan-late",
    on: "send.late",
    handle(c, e: { outboxId: string }) {
      onSendLate(c as Ctx, e);
      return Promise.resolve();
    },
  },
];

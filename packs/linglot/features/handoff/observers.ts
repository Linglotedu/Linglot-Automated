import type { IncomingEvent, Observer } from "@linglot/core";
import { onLead, onMessage, type Ctx } from "./engine.js";

export const handoffObservers: Observer[] = [
  {
    // A family member's question in a confirmed family or class group starts the parent-response watch.
    id: "watch",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && e.fromSelf !== true,
    handle(c, e: IncomingEvent) {
      onMessage(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    // lead.notice: a stranger's direct message (only while the setting `handoff.leads` is on).
    id: "lead.notice",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "user" && e.fromSelf !== true,
    handle(c, e: IncomingEvent) {
      onLead(c as Ctx, e);
      return Promise.resolve();
    },
  },
];

import type { CoreEvents, IncomingEvent, Observer } from "@linglot/core";
import { rerouteOpenCases } from "../../src/conversation/handoff.js";
import type { LinglotEvents } from "../../src/domain/events.js";
import { onMessage, onNeedsPerson, type Ctx } from "./engine.js";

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
    // A class's GV or TA changed: its open cases go to the people who work for it now (scenarios §8.E).
    id: "reroute",
    on: "class.changed",
    filter: (e) => (e as LinglotEvents["class.changed"]).fields.some((f) => f === "gvId" || f === "ta"),
    handle(c, e) {
      rerouteOpenCases(c as Ctx, (e as LinglotEvents["class.changed"]).classId);
      return Promise.resolve();
    },
  },
  {
    // Fees, a refund, a change of class, a complaint: the question itself goes to the operations group, and its answer back.
    id: "needs-person",
    on: "family.needs-person",
    handle(c, e) {
      onNeedsPerson(c as Ctx, e as CoreEvents["family.needs-person"]);
      return Promise.resolve();
    },
  },
];

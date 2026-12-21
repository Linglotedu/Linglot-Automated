import type { IncomingEvent, Observer } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { onPicture, onScore, onWeekClosed, type Ctx } from "./engine.js";

/** The turn is done when the teacher's marked picture or mark comes; a week that closes with it undone is a fact for the management. */
export const handMarkedObservers: Observer[] = [
  {
    id: "mark-entered",
    on: "score.recorded",
    handle(c, e) {
      onScore(c as Ctx, e as LinglotEvents["score.recorded"]);
      return Promise.resolve();
    },
  },
  {
    id: "marked-picture",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && e.fromSelf !== true,
    handle(c, e: IncomingEvent) {
      onPicture(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    id: "week-closed",
    on: "week.closed",
    handle(c, e) {
      onWeekClosed(c as Ctx, e as LinglotEvents["week.closed"]);
      return Promise.resolve();
    },
  },
];

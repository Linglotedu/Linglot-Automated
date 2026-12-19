import type { AlertEvent, Observer } from "@linglot/core";
import { noteFailed, noteSkipped, type Ctx } from "./engine.js";

/**
 * Direct messages to staff that did not get through, for the daily reachability check. Internal facts only, so they are
 * recorded in every mode but off (the host does not call observers of a feature that is off).
 */
export const staffObservers: Observer[] = [
  {
    id: "dm-skipped",
    on: "send.skipped",
    handle(c, e: { outboxId: string; reason: string }) {
      noteSkipped(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    // A send that failed for good is announced only by its alert.
    id: "dm-failed",
    on: "alert.raised",
    filter: (e: AlertEvent) => e.key.startsWith("send-failed:"),
    handle(c, e: AlertEvent) {
      noteFailed(c as Ctx, e);
      return Promise.resolve();
    },
  },
];

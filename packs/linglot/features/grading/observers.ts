import type { Observer } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { onKeyApproved, onRecorded, type Ctx } from "./engine.js";

export const gradingObservers: Observer[] = [
  {
    // Homework recorded: queued, and graded by the tick once its burst of photos is over.
    id: "recorded",
    on: "submission.recorded",
    handle(c, e) {
      onRecorded(c as Ctx, e as LinglotEvents["submission.recorded"]);
      return Promise.resolve();
    },
  },
  {
    // A key approved or fixed: waiting work goes on at the next tick, and drafts of that page are graded again.
    id: "key-approved",
    on: "key.approved",
    handle(c, e) {
      onKeyApproved(c as Ctx, e as LinglotEvents["key.approved"]);
      return Promise.resolve();
    },
  },
];

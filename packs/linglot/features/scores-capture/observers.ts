import type { Observer } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { onScreenshot, type Ctx } from "./engine.js";

export const scoresCaptureObservers: Observer[] = [
  {
    // A TAK12 or shadowing result screenshot from the submissions feature: kept for the next tick to read.
    id: "screenshot",
    on: "screenshot.received",
    handle(c, e) {
      onScreenshot(c as Ctx, e as LinglotEvents["screenshot.received"]);
      return Promise.resolve();
    },
  },
];

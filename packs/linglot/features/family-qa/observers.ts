import type { Observer } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { onStatsPosted, type Ctx } from "./engine.js";

export const familyQaObservers: Observer[] = [
  {
    // The week's stats reached the main group: from now on families may be told those scores.
    id: "stats-posted",
    on: "stats.posted",
    handle(c, e) {
      onStatsPosted(c as Ctx, e as LinglotEvents["stats.posted"]);
      return Promise.resolve();
    },
  },
];

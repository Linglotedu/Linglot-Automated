import type { IncomingEvent, Observer } from "@linglot/core";
import type { LinglotEvents } from "../../src/domain/events.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { watched, type Ctx } from "./engine.js";
import { onSendLate } from "./send.js";
import { keep, take } from "./take.js";

/** The week's statistics are in the class's main group, posted by Vinh or by a teacher: known without looking at them. */
function onStatsPosted(ctx: Ctx, e: LinglotEvents["stats.posted"]): void {
  const threadId = watched(ctx).find((w) => w.classId === e.classId)?.groupIds[0];
  if (threadId !== undefined) keep(ctx, { msgId: `stats:${e.classId}:${e.isoWeek}`, threadId, senderId: e.by, at: new Date(e.at) }, { kind: "results", date: mondayOfIsoWeek(e.isoWeek) });
}

export const postCheckObservers: Observer[] = [
  {
    id: "posted",
    on: "message.received",
    handle(c, e: IncomingEvent) {
      take(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    id: "stats-posted",
    on: "stats.posted",
    handle(c, e) {
      onStatsPosted(c as Ctx, e as LinglotEvents["stats.posted"]);
      return Promise.resolve();
    },
  },
  {
    id: "table-late",
    on: "send.late",
    handle(c, e: { outboxId: string }) {
      onSendLate(c as Ctx, e.outboxId);
      return Promise.resolve();
    },
  },
];

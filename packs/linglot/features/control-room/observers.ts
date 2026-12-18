import type { IncomingEvent, Observer } from "@linglot/core";
import { noteControlRoom, noteJoiners, type Ctx } from "./engine.js";

export const OBSERVERS = { firstRoles: "first-roles", joiners: "joiners" } as const;

export const controlRoomObservers: Observer[] = [
  {
    // The registry announces that it classified a group; only the pinned control group counts.
    id: OBSERVERS.firstRoles,
    on: "group.classified",
    handle(c, e: { groupId: string }) {
      const ctx = c as Ctx;
      if (e.groupId === ctx.pack.pinned().controlGroupId) noteControlRoom(ctx);
      return Promise.resolve();
    },
  },
  {
    id: OBSERVERS.joiners,
    on: "group.changed",
    filter: (e: IncomingEvent) => e.groupEvent?.type === "member_joined",
    async handle(c, e: IncomingEvent) {
      const ctx = c as Ctx;
      if (e.threadId !== ctx.pack.pinned().controlGroupId) return;
      await noteJoiners(ctx, e.groupEvent?.memberIds ?? []);
    },
  },
];

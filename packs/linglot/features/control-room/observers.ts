import type { IncomingEvent, Observer } from "@linglot/core";
import { grantFirstRoles, noteJoiners, type Ctx } from "./engine.js";

export const OBSERVERS = { firstRoles: "first-roles", joiners: "joiners" } as const;

export const controlRoomObservers: Observer[] = [
  {
    // The registry announces that it classified a group; only the pinned control group counts.
    id: OBSERVERS.firstRoles,
    on: "group.classified",
    async handle(c, e: { groupId: string }) {
      const ctx = c as Ctx;
      if (e.groupId !== ctx.pack.pinned().controlGroupId) return;
      await grantFirstRoles(ctx);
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

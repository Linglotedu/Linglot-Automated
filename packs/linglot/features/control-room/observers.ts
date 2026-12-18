import { foldVi, stripLeadingName, type IncomingEvent, type Observer } from "@linglot/core";
import { grantFirstRoles, noteJoiners, REFUSAL_VI, type Ctx } from "./engine.js";
import { controlRoomIntents } from "./intents.js";

export const OBSERVERS = { firstRoles: "first-roles", joiners: "joiners", refusals: "refusals" } as const;

const NAMES = ["linglot", "bot"];

/** True when the text is one of this feature's commands, with or without a leading "Linglot,". */
export function looksLikeCommand(text: string): boolean {
  return [text, stripLeadingName(text, NAMES)].some((t) => {
    const f = foldVi(t);
    return controlRoomIntents.some((i) => i.patterns.some((p) => p.test(f)));
  });
}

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
  {
    // Someone without the BQL or admin role asks for one of the commands: a polite no, without repeating what they wrote.
    id: OBSERVERS.refusals,
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && !e.fromSelf && (e.text ?? "") !== "",
    handle(c, e: IncomingEvent) {
      const ctx = c as Ctx;
      const pin = ctx.pack.pinned();
      const inRoom = e.threadId === pin.controlGroupId || e.threadId === pin.testGroupId;
      // A direct message from someone with no role at all is archived silently (M3).
      const knownDm = e.threadKind === "user" && ctx.directory.rolesOf(e.senderId).length > 0;
      if (!inRoom && !knownDm) return Promise.resolve();
      if (ctx.directory.hasRole(e.senderId, "bql") || ctx.directory.hasRole(e.senderId, "admin")) return Promise.resolve();
      if (!looksLikeCommand(e.text ?? "")) return Promise.resolve();
      ctx.send({ threadId: e.threadId, threadKind: e.threadKind, text: REFUSAL_VI, quote: e.ref }, { idempotencyKey: `control-refusal:${e.msgId}` });
      return Promise.resolve();
    },
  },
];

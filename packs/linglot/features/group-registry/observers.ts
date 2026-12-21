import type { ChannelStatus, IncomingEvent, Observer } from "@linglot/core";
import { onUnknownWriter } from "./groups.js";
import { changeMembers, classifyOne, keepMembers, recheckDoubtful } from "./classify.js";
import { answerPending, modeOf, refreshMembers, storeOf, syncGroups, type Ctx } from "./engine.js";

/** The ids of the observers, for the admin page and tests. */
export const OBSERVERS = { reclassify: "reclassify", answers: "answers", unknownWriter: "unknown-writer", unknownGroup: "unknown-group", syncOnConnect: "sync-on-connect" } as const;

/** A reconnect within this long of the last sync does not sync again (a flapping connection must not hammer Zalo). */
const CONNECT_SYNC_GAP_MS = 10 * 60_000;

/** Zalo's list is read again: the account is in a group nobody has told him about. At most once a minute. */
async function lookAgain(ctx: Ctx): Promise<void> {
  const last = storeOf(ctx).getState("last_sync");
  if (modeOf(ctx) === "off" || ctx.pack.busy.has("sync") || (last !== undefined && ctx.clock.now().getTime() - new Date(last).getTime() < 60_000)) return;
  ctx.pack.busy.add("sync");
  try {
    const out = await syncGroups(ctx);
    if (!("skipped" in out)) ctx.log.info({ total: out.total, created: out.created }, "group sync for a new group done");
  } catch (err) {
    ctx.log.warn({ err: err instanceof Error ? err.message : String(err) }, "group sync for a new group failed");
  } finally {
    ctx.pack.busy.delete("sync");
  }
}

export const registryObservers: Observer[] = [
  {
    // Right after a sign-in (or a reconnect) the registry reads the groups at once: until it has, the admin page cannot
    // tell a class group from the control group (B1), and the 10-minute job may be up to 10 minutes away.
    id: OBSERVERS.syncOnConnect,
    on: "channel.status",
    filter: (s: ChannelStatus) => s.connected,
    async handle(c) {
      const ctx = c as Ctx;
      if (modeOf(ctx) === "off" || ctx.pack.busy.has("sync")) return;
      const last = storeOf(ctx).getState("last_sync");
      if (last !== undefined && ctx.clock.now().getTime() - new Date(last).getTime() < CONNECT_SYNC_GAP_MS) return;
      ctx.pack.busy.add("sync");
      try {
        const out = await syncGroups(ctx);
        if ("skipped" in out) ctx.log.info({ why: out.skipped.en }, "group sync after sign-in postponed");
        else ctx.log.info({ total: out.total, created: out.created }, "group sync after sign-in done");
      } catch (err) {
        ctx.log.warn({ err: err instanceof Error ? err.message : String(err) }, "group sync after sign-in failed");
      } finally {
        ctx.pack.busy.delete("sync");
      }
    },
  },
  {
    // Core has already recorded the rename, member change or removal (M12); the registry re-reads what it means.
    id: OBSERVERS.reclassify,
    on: "group.changed",
    async handle(c, e: IncomingEvent) {
      const ctx = c as Ctx;
      const type = e.groupEvent?.type;
      if (type === undefined) return;
      if (type === "self_removed") {
        ctx.directory.setGroupActive(e.threadId, false);
        storeOf(ctx).close(e.threadId, "closed", ctx.clock.now());
        return;
      }
      const group = ctx.directory.group(e.threadId);
      if (!group) return lookAgain(ctx);
      if (type === "created" && !group.active) ctx.directory.setGroupActive(e.threadId, true); // taken out once, and added again
      if (type === "renamed" || type === "created") {
        if (type === "created" && e.groupEvent?.memberIds !== undefined) changeMembers(ctx, e.threadId, e.groupEvent.memberIds, true);
        classifyOne(ctx, group);
        if (type === "created" && ctx.directory.group(e.threadId)?.confirmed === false && !["unknown", "control", "test"].includes(ctx.directory.group(e.threadId)?.kind ?? "")) {
          // A new class group is ready at once when a teacher is in it: this one group's members are read, nothing else.
          try {
            keepMembers(ctx, e.threadId, (await ctx.pack.channel.groupMembers(e.threadId)).filter((m) => !m.isSelf).map((m) => m.id));
          } catch (err) {
            ctx.log.info({ err: err instanceof Error ? err.message : String(err) }, "members of a new group not readable yet");
          }
        }
        recheckDoubtful(ctx);
        return;
      }
      if (e.groupEvent?.memberIds !== undefined) {
        changeMembers(ctx, e.threadId, e.groupEvent.memberIds, type === "member_joined");
        if (!group.confirmed) classifyOne(ctx, group);
      }
      // member_joined / member_left: roles in private groups follow who is there now
      if (group.kind === "private") {
        const studentName = group.subjectId ? ctx.pack.students.get(group.subjectId)?.name : undefined;
        if (studentName) await refreshMembers(ctx, group, studentName);
      }
    },
  },
  {
    // Somebody writes in a group he does not know: he was added while nobody told him.
    id: OBSERVERS.unknownGroup,
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group",
    async handle(c, e: IncomingEvent) {
      const ctx = c as Ctx;
      if (!ctx.directory.group(e.threadId)?.active) await lookAgain(ctx);
    },
  },
  {
    // Someone nobody has placed writes in a family's group: who are they?
    id: OBSERVERS.unknownWriter,
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group",
    handle(c, e: IncomingEvent) {
      const ctx = c as Ctx;
      if (modeOf(ctx) !== "shadow") onUnknownWriter(ctx, e);
      return Promise.resolve();
    },
  },
  {
    // "#G7 đúng" / "#G7 sai" / "#G7 là <tên>" (or "correct" / "wrong" / "is <name>") in the control room.
    id: OBSERVERS.answers,
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && /#g\d/iu.test(e.text ?? ""),
    handle(c, e: IncomingEvent) {
      const ctx = c as Ctx;
      // In shadow the question was only a draft: an answer to it changes nothing.
      if (modeOf(ctx) === "shadow") {
        ctx.log.info({ msgId: e.msgId }, "answer ignored: the feature is in shadow mode");
        return Promise.resolve();
      }
      const reply = answerPending(ctx, e);
      if (reply !== undefined) ctx.send({ threadId: e.threadId, threadKind: "group", text: reply.vi, textEn: reply.en, quote: e.ref }, { idempotencyKey: `registry-answer:${e.msgId}` });
      return Promise.resolve();
    },
  },
];

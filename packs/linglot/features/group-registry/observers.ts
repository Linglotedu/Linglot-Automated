import type { ChannelStatus, IncomingEvent, Observer } from "@linglot/core";
import { isOneToOne } from "../../src/class-id.js";
import { msgOf } from "../../src/common.js";
import type { LinglotEvents } from "../../src/domain/events.js";
import { onUnknownWriter } from "./groups.js";
import { changeMembers, classifyOne, readMembers, recheckDoubtful, takeLearner } from "./classify.js";
import { readUnplaced } from "./read-names.js";
import { answerPending, modeOf, refreshMembers, storeOf, syncQuietly, type Ctx } from "./engine.js";

/** The ids of the observers, for the admin page and tests. */
export const OBSERVERS = { reclassify: "reclassify", answers: "answers", unknownWriter: "unknown-writer", teacherWriter: "teacher-writer", unknownGroup: "unknown-group", syncOnConnect: "sync-on-connect", learner: "learner" } as const;

/** A reconnect within this long of the last sync does not sync again (a flapping connection must not hammer Zalo). */
const CONNECT_SYNC_GAP_MS = 10 * 60_000;

/** The groups are read again, unless the last time was less than `gapMs` ago. */
async function syncAfter(ctx: Ctx, gapMs: number, failed: string): Promise<Awaited<ReturnType<typeof syncQuietly>>> {
  const last = storeOf(ctx).getState("last_sync");
  if (modeOf(ctx) === "off" || (last !== undefined && ctx.clock.now().getTime() - new Date(last).getTime() < gapMs)) return undefined;
  return syncQuietly(ctx, failed);
}

/** Zalo's list is read again: the account is in a group nobody has told him about. At most once a minute. */
async function lookAgain(ctx: Ctx): Promise<void> {
  const out = await syncAfter(ctx, 60_000, "group sync for a new group failed");
  if (out && !("skipped" in out)) ctx.log.info({ total: out.total, created: out.created }, "group sync for a new group done");
}

export const registryObservers: Observer[] = [
  {
    // Right after a sign-in (or a reconnect) the registry reads the groups at once: until it has, the admin page cannot
    // tell a class group from the control group, and the 10-minute job may be up to 10 minutes away.
    id: OBSERVERS.syncOnConnect,
    on: "channel.status",
    filter: (s: ChannelStatus) => s.connected,
    async handle(c) {
      const ctx = c as Ctx;
      const out = await syncAfter(ctx, CONNECT_SYNC_GAP_MS, "group sync after sign-in failed");
      if (!out) return;
      if ("skipped" in out) ctx.log.info({ why: out.skipped.en }, "group sync after sign-in postponed");
      else ctx.log.info({ total: out.total, created: out.created }, "group sync after sign-in done");
    },
  },
  {
    // Core has already recorded the rename, member change or removal; the registry re-reads what it means.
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
        const now = ctx.directory.group(e.threadId);
        if (type === "created" && now?.confirmed === false && !["unknown", "control", "test"].includes(now.kind)) {
          // A new class group is ready at once when a teacher is in it: this one group's members are read, nothing else.
          try {
            await readMembers(ctx, e.threadId);
          } catch (err) {
            ctx.log.info({ err: msgOf(err) }, "members of a new group not readable yet");
          }
        }
        await readUnplaced(ctx);
        recheckDoubtful(ctx);
        return;
      }
      if (e.groupEvent?.memberIds !== undefined) {
        changeMembers(ctx, e.threadId, e.groupEvent.memberIds, type === "member_joined");
        if (!group.confirmed) classifyOne(ctx, group);
      }
      // member_joined / member_left: roles in a family's group follow who is there now
      if (group.kind === "private" || group.kind === "one_to_one") {
        const studentName = group.subjectId ? ctx.pack.students.get(group.subjectId)?.name : undefined;
        if (studentName) await refreshMembers(ctx, group, studentName);
      }
    },
  },
  {
    // A class of one learner is on record now: its student and its groups.
    id: OBSERVERS.learner,
    on: "class.changed",
    filter: (e: LinglotEvents["class.changed"]) => e.fields.includes("created") && isOneToOne(e.classId),
    handle(c, e: LinglotEvents["class.changed"]) {
      takeLearner(c as Ctx, e.classId, e.by);
      return Promise.resolve();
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
    // Whoever writes in a teacher group is in it, though the list kept of it may be older: they hold the teacher's role at once.
    id: OBSERVERS.teacherWriter,
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && e.fromSelf !== true,
    handle(c, e: IncomingEvent) {
      const ctx = c as Ctx;
      if (ctx.directory.group(e.threadId)?.kind === "teachers" && !ctx.pack.people.membersOf(e.threadId).some((m) => m.id === e.senderId)) changeMembers(ctx, e.threadId, [e.senderId], true);
      return Promise.resolve();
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

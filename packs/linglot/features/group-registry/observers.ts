import type { IncomingEvent, Observer } from "@linglot/core";
import { answerPending, classifyOne, modeOf, refreshMembers, storeOf, type Ctx } from "./engine.js";

/** The ids of the observers, for the admin page and tests. */
export const OBSERVERS = { reclassify: "reclassify", answers: "answers" } as const;

export const registryObservers: Observer[] = [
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
      if (!group) return;
      if (type === "renamed" || type === "created") {
        classifyOne(ctx, group);
        return;
      }
      // member_joined / member_left: roles in private groups follow who is there now
      if (group.kind === "private") {
        const studentName = group.subjectId ? ctx.pack.students.get(group.subjectId)?.name : undefined;
        if (studentName) await refreshMembers(ctx, group, studentName);
      }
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

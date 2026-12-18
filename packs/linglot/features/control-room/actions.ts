import { randomUUID } from "node:crypto";
import { z } from "zod";
import { defineAction } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { answer, FEATURE_ID, placeAllowed, previewText, render, resolveTargets, sentTodayText, statusText, targetsAllowed, TRIAL_REFUSAL_VI, WRONG_PLACE_VI, type Ctx } from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());
const PERMISSION = ["role:bql", "role:admin"] as const;

const needCtx = (c: { feature?: unknown }): Ctx => {
  if (!c.feature) throw new Error("The action ran without its feature context");
  return c.feature as Ctx;
};

export const statusAction = defineAction({
  id: "control.status",
  feature: FEATURE_ID,
  args: z.object({ nonce }),
  permission: [...PERMISSION],
  idempotencyKey: (a) => a.nonce,
  run(actx) {
    const ctx = needCtx(actx);
    if (!placeAllowed(ctx, actx.requester)) return Promise.resolve(answer(actx, WRONG_PLACE_VI));
    return Promise.resolve(answer(actx, statusText(ctx)));
  },
});

export const sentTodayAction = defineAction({
  id: "control.sentToday",
  feature: FEATURE_ID,
  args: z.object({ classId: zClassId.optional(), nonce }),
  permission: [...PERMISSION],
  idempotencyKey: (a) => `${a.classId ?? "all"}:${a.nonce}`,
  run(actx, a) {
    const ctx = needCtx(actx);
    if (!placeAllowed(ctx, actx.requester)) return Promise.resolve(answer(actx, WRONG_PLACE_VI));
    return Promise.resolve(answer(actx, sentTodayText(ctx, a.classId)));
  },
});

export const helpAction = defineAction({
  id: "control.help",
  feature: FEATURE_ID,
  args: z.object({ nonce }),
  permission: [...PERMISSION],
  idempotencyKey: (a) => a.nonce,
  run(actx) {
    const ctx = needCtx(actx);
    if (!placeAllowed(ctx, actx.requester)) return Promise.resolve(answer(actx, WRONG_PLACE_VI));
    return Promise.resolve(answer(actx, render(ctx, "control-help", {})));
  },
});

/**
 * Step one of a broadcast: works out the groups and shows the preview. Nothing is queued. The preview goes to the control
 * room as an approval (`#A`); `control.broadcastSend` is what runs once it is approved.
 */
export const broadcastAction = defineAction({
  id: "control.broadcast",
  feature: FEATURE_ID,
  args: z.object({ targets: z.string().min(1).max(300), text: z.string().min(1).max(4000), nonce }),
  permission: [...PERMISSION],
  idempotencyKey: (a) => a.nonce,
  async run(actx, a) {
    const ctx = needCtx(actx);
    if (!placeAllowed(ctx, actx.requester)) return answer(actx, WRONG_PLACE_VI);
    const found = resolveTargets(ctx, a.targets);
    if (!found.ok) return answer(actx, found.reasonVi);
    const previewVi = previewText(ctx, found, a.text);
    // In shadow the preview is only shown as a draft: no approval is opened and nothing can be sent.
    if (actx.mode === "shadow") return answer(actx, `${previewVi}\n(Chế độ thử: chưa xin duyệt và chưa gửi gì.)`);
    const out = await ctx.pack.run({
      action: "control.broadcastSend", args: { threadIds: found.threadIds, text: a.text, previewVi, nonce: a.nonce }, requester: actx.requester, reason: actx.reason,
    });
    if (out.status === "awaiting_confirmation") return { messageVi: `Mình đã đưa bản xem trước vào nhóm điều hành, chờ duyệt (${out.askCode ?? "#A"}).`, data: { askCode: out.askCode } };
    return { messageVi: out.messageVi ?? "Chưa gửi được tin này." };
  },
});

/** Step two: runs only after the preview was approved (in every mode, M22), and only for the groups the setting allows. */
export const broadcastSendAction = defineAction({
  id: "control.broadcastSend",
  feature: FEATURE_ID,
  args: z.object({ threadIds: z.array(z.string().min(1)).min(1).max(300), text: z.string().min(1).max(4000), previewVi: z.string().min(1), nonce }),
  permission: [...PERMISSION],
  idempotencyKey: (a) => a.nonce,
  requiresApproval: { role: "bql" },
  describeVi: (a) => a.previewVi,
  run(actx, a) {
    const ctx = needCtx(actx);
    const r = actx.requester;
    const pin = ctx.pack.pinned();
    // The people who should hear how it went: the control room and wherever the command was given.
    const where = [...new Set([pin.controlGroupId, r.kind === "person" ? r.threadId : undefined].filter((t): t is string => t !== undefined))];
    const tell = (text: string): void => {
      for (const t of where) actx.send({ threadId: t, threadKind: "group", text });
    };
    if (actx.mode === "shadow") return Promise.resolve({ messageVi: "(Chế độ thử) Chưa gửi gì." });
    if (!targetsAllowed(ctx, a.threadIds)) {
      tell(TRIAL_REFUSAL_VI);
      return Promise.resolve({ messageVi: TRIAL_REFUSAL_VI, data: { refused: true } });
    }
    // Safe to run twice: the same command never makes a second broadcast.
    if (ctx.db.prepare("SELECT 1 FROM f_control_room_broadcasts WHERE nonce = ?").get(a.nonce)) return Promise.resolve({ messageVi: "Tin này đã được gửi đi rồi." });
    const by = r.kind === "person" ? r.zaloId : r.kind;
    const b = ctx.broadcast.create({ threadIds: a.threadIds, message: { text: a.text }, requestedBy: by });
    // The preview was approved by the control room: that is the confirmation a broadcast to many groups needs.
    if (b.needsConfirmation) ctx.pack.broadcasts.confirm(b.id, by);
    ctx.db
      .prepare("INSERT INTO f_control_room_broadcasts (broadcast_id, nonce, reply_threads, created_at) VALUES (?, ?, ?, ?)")
      .run(b.id, a.nonce, JSON.stringify(where), ctx.clock.now().toISOString());
    return Promise.resolve({ messageVi: `Đang gửi tin tới ${a.threadIds.length} nhóm.`, data: { broadcastId: b.id } });
  },
});

export const controlRoomActions = [statusAction, sentTodayAction, broadcastAction, broadcastSendAction, helpAction];

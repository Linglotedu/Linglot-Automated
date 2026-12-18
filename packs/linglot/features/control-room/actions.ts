import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, biText, defineAction, type Bi } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import {
  alreadyStarted, answer, cancelHeld, FEATURE_ID, holdIfLate, placeAllowed, preview, REFUSAL, render, resolveTargets, sentTodayText, startBroadcast, statusText, targetsAllowed,
  threadKindOf, TRIAL_REFUSAL, viewOf, WRONG_PLACE, type Ctx, type ReplyTo,
} from "./engine.js";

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
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx) {
    const ctx = needCtx(actx);
    if (!placeAllowed(ctx, actx.requester)) return Promise.resolve(answer(actx, WRONG_PLACE));
    return Promise.resolve(answer(actx, statusText(ctx)));
  },
});

export const sentTodayAction = defineAction({
  id: "control.sentToday",
  feature: FEATURE_ID,
  args: z.object({ classId: zClassId.optional(), nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  idempotencyKey: (a) => `${a.classId ?? "all"}:${a.nonce}`,
  run(actx, a) {
    const ctx = needCtx(actx);
    if (!placeAllowed(ctx, actx.requester)) return Promise.resolve(answer(actx, WRONG_PLACE));
    return Promise.resolve(answer(actx, sentTodayText(ctx, a.classId)));
  },
});

export const helpAction = defineAction({
  id: "control.help",
  feature: FEATURE_ID,
  args: z.object({ nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx) {
    const ctx = needCtx(actx);
    if (!placeAllowed(ctx, actx.requester)) return Promise.resolve(answer(actx, WRONG_PLACE));
    return Promise.resolve(answer(actx, render(ctx, "help", {})));
  },
});

/** What anyone else gets for one of the commands above: a polite no that never repeats what they wrote. */
export const refuseAction = defineAction({
  id: "control.refuse",
  feature: FEATURE_ID,
  args: z.object({ nonce }),
  permission: ["everyone"],
  hiddenFromHelp: true,
  addressedOnly: true,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run: (actx) => Promise.resolve(answer(actx, REFUSAL)),
});

export const cancelHeldAction = defineAction({
  id: "control.cancelHeld",
  feature: FEATURE_ID,
  args: z.object({ nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx) {
    const ctx = needCtx(actx);
    if (!placeAllowed(ctx, actx.requester)) return Promise.resolve(answer(actx, WRONG_PLACE));
    // In shadow nothing may change: the answer only says how many there are.
    const n = cancelHeld(ctx, actx.mode !== "shadow");
    const text: Bi = n === 0 ? { vi: "Không có tin nào đang được giữ.", en: "No message is being held." }
      : actx.mode === "shadow" ? { vi: `(Chế độ thử) Đang giữ ${n} tin; chưa hủy gì.`, en: `(Trial mode) ${n} message(s) held; nothing cancelled.` }
      : { vi: `Đã hủy ${n} tin đang giữ.`, en: `Cancelled ${n} held message(s).` };
    return Promise.resolve(answer(actx, text));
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
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a) {
    const ctx = needCtx(actx);
    if (!placeAllowed(ctx, actx.requester)) return answer(actx, WRONG_PLACE);
    const found = resolveTargets(ctx, a.targets);
    if (!found.ok) return answer(actx, found.reason);
    // In shadow the preview is only shown as a draft: no approval is opened and nothing can be sent.
    if (actx.mode === "shadow") {
      const p = preview(viewOf(ctx), found.threadIds, a.text);
      return answer(actx, { vi: `${p.vi}\n(Chế độ thử: chưa xin duyệt và chưa gửi gì.)`, en: `${p.en}\n(Trial mode: no approval asked and nothing sent.)` });
    }
    const out = await ctx.pack.run({
      action: "control.broadcastSend", args: { threadIds: found.threadIds, text: a.text, nonce: a.nonce }, requester: actx.requester, reason: actx.reason,
    });
    if (out.status === "awaiting_confirmation") {
      const code = out.askCode ?? "#A";
      return { ...biMessage({ vi: `Mình đã đưa bản xem trước vào nhóm điều hành, chờ duyệt (${code}).`, en: `I have put the preview in the control group, waiting for approval (${code}).` }), data: { askCode: out.askCode } };
    }
    if (out.messageVi !== undefined) return { messageVi: out.messageVi, ...(out.messageEn !== undefined ? { messageEn: out.messageEn } : {}) };
    return biMessage({ vi: "Chưa gửi được tin này.", en: "This message could not be sent." });
  },
});

/**
 * Step two, reached only through `control.broadcast`: runs after the preview was approved (in every mode, M22). The approval
 * text is built from these very groups; the place and the groups are checked again here.
 */
export const broadcastSendAction = defineAction({
  id: "control.broadcastSend",
  feature: FEATURE_ID,
  args: z.object({ threadIds: z.array(z.string().min(1)).min(1).max(300), text: z.string().min(1).max(4000), nonce }),
  permission: [...PERMISSION],
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: { role: "bql" },
  describeVi: (a, view) => preview(view, a.threadIds, a.text).vi,
  describeEn: (a, view) => preview(view, a.threadIds, a.text).en,
  run(actx, a) {
    const ctx = needCtx(actx);
    const r = actx.requester;
    const pin = ctx.pack.pinned();
    // The people who should hear how it went: the control room and wherever the command was given (a DM stays a DM).
    const where: ReplyTo[] = [
      ...(pin.controlGroupId !== undefined ? [{ threadId: pin.controlGroupId, threadKind: "group" as const }] : []),
      ...(r.kind === "person" && r.threadId !== pin.controlGroupId ? [{ threadId: r.threadId, threadKind: threadKindOf(r) }] : []),
    ];
    const tell = (text: Bi): void => {
      for (const w of where) actx.send({ ...w, ...biText(text) });
    };
    if (actx.mode === "shadow") return Promise.resolve(biMessage({ vi: "(Chế độ thử) Chưa gửi gì.", en: "(Trial mode) Nothing sent." }));
    if (!placeAllowed(ctx, r)) return Promise.resolve(biMessage(WRONG_PLACE));
    if (!targetsAllowed(ctx, a.threadIds)) {
      tell(TRIAL_REFUSAL);
      return Promise.resolve({ ...biMessage(TRIAL_REFUSAL), data: { refused: true } });
    }
    // Safe to run twice: the same command never makes a second broadcast.
    if (alreadyStarted(ctx, a.nonce)) return Promise.resolve(biMessage({ vi: "Tin này đã được gửi đi rồi.", en: "This message has already been sent." }));
    const by = r.kind === "person" ? r.zaloId : r.kind;
    const approver = actx.approvedBy ?? by;
    const job = { threadIds: a.threadIds, text: a.text, nonce: a.nonce, by, approver, where };
    // The estimate is made now, at approval time, not when the preview was shown.
    const releaseAt = holdIfLate(ctx, job);
    if (releaseAt) {
      tell(render(ctx, "broadcast-held", {}));
      return Promise.resolve({ ...biMessage({ vi: "Tin được giữ tới sáng mai.", en: "The message is held until tomorrow morning." }), data: { heldUntil: releaseAt.toISOString() } });
    }
    const id = startBroadcast(ctx, job);
    return Promise.resolve({ ...biMessage({ vi: `Đang gửi tin tới ${a.threadIds.length} nhóm.`, en: `Sending the message to ${a.threadIds.length} group(s).` }), data: { broadcastId: id } });
  },
});

export const controlRoomActions = [statusAction, sentTodayAction, broadcastAction, broadcastSendAction, helpAction, refuseAction, cancelHeldAction];

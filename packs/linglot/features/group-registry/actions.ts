import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { defineAction } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { applyRosterRows, controlRoom, FEATURE_ID, importRoster, listUnmatched, syncGroups, vnDay, type Ctx } from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());

const needCtx = (c: { feature?: unknown }): Ctx => {
  if (!c.feature) throw new Error("The action ran without its feature context");
  return c.feature as Ctx;
};

/** Guards the sync so the job and a command never run it together. */
async function exclusive<T>(ctx: Ctx, name: string, busyVi: string, fn: () => Promise<T>): Promise<T | string> {
  if (ctx.pack.busy.has(name)) return busyVi;
  ctx.pack.busy.add(name);
  try {
    return await fn();
  } finally {
    ctx.pack.busy.delete(name);
  }
}

export const syncAction = defineAction({
  id: "registry.sync",
  feature: FEATURE_ID,
  args: z.object({ nonce }),
  permission: ["scheduler", "role:bql", "role:staff"],
  idempotencyKey: (a) => a.nonce,
  describeVi: () => "Đồng bộ danh sách nhóm Zalo",
  async run(actx) {
    const ctx = needCtx(actx);
    const out = await exclusive(ctx, "sync", "Đang đồng bộ nhóm rồi, bạn đợi một chút nhé.", () => syncGroups(ctx));
    if (typeof out === "string") return { messageVi: out };
    if ("skipped" in out) return { messageVi: `Chưa đồng bộ được: ${out.skipped}.`, data: out };
    return { messageVi: ctx.templates.render("registry-sync", out), data: out };
  },
});

export const listUnmatchedAction = defineAction({
  id: "registry.listUnmatched",
  feature: FEATURE_ID,
  args: z.object({ nonce }),
  permission: ["role:bql", "role:staff"],
  idempotencyKey: (a) => a.nonce,
  run: (actx) => Promise.resolve({ messageVi: listUnmatched(needCtx(actx)) }),
});

export const importRosterAction = defineAction({
  id: "registry.importRoster",
  feature: FEATURE_ID,
  args: z.object({ classId: zClassId, nonce }),
  permission: ["scheduler", "role:bql"],
  scope: (a) => a.classId,
  idempotencyKey: (a) => `${a.classId}:${a.nonce}`,
  describeVi: (a) => `Nhập danh sách lớp ${a.classId}`,
  async run(actx, a) {
    const ctx = needCtx(actx);
    const out = await exclusive(ctx, `roster:${a.classId}`, `Đang nhập danh sách lớp ${a.classId} rồi.`, async () => {
      const r = await importRoster(ctx, a.classId);
      if (r.status !== "needs-approval") return r.messageVi;
      // A later import changes students: it goes to the control room for approval, never to anywhere else.
      if (controlRoom(ctx, `duyệt thay đổi danh sách lớp ${a.classId}`) === undefined) return `Danh sách lớp ${a.classId} có thay đổi nhưng chưa chọn nhóm điều hành nên mình chưa hỏi duyệt được.`;
      const o = await ctx.pack.run({
        action: "registry.applyRoster", args: { classId: a.classId, day: vnDay(ctx.clock.now()), rows: r.rows, summaryVi: r.summaryVi }, requester: actx.requester, reason: `roster import ${a.classId}`,
      });
      return o.messageVi ?? r.messageVi;
    });
    return { messageVi: out };
  },
});

export const applyRosterAction = defineAction({
  id: "registry.applyRoster",
  feature: FEATURE_ID,
  args: z.object({ classId: zClassId, day: z.string().min(1), rows: z.array(z.object({ name: z.string().min(1), row: z.number().int().min(1) })).min(1), summaryVi: z.string().min(1) }),
  permission: ["scheduler", "role:bql"],
  scope: (a) => a.classId,
  idempotencyKey: (a) => `${a.classId}:${a.day}:${createHash("sha256").update(JSON.stringify(a.rows)).digest("hex").slice(0, 16)}`,
  // Approval applies in every mode (M22); the control room decides.
  requiresApproval: { role: "bql" },
  describeVi: (a) => `${a.summaryVi}\nDuyệt để cập nhật danh sách lớp ${a.classId}.`,
  run(actx, a) {
    const ctx = needCtx(actx);
    // In shadow the approval is skipped by the bus, so nothing may change: the change is only described.
    if (actx.mode === "shadow") return Promise.resolve({ messageVi: `(Chế độ thử) Chưa áp dụng thay đổi danh sách lớp ${a.classId}:\n${a.summaryVi}` });
    const done = applyRosterRows(ctx, a.classId, a.rows);
    return Promise.resolve({ messageVi: `Đã cập nhật danh sách lớp ${a.classId}: thêm ${done.added}, đổi tên ${done.renamed}, bỏ ${done.removed}.`, data: done });
  },
});

export const registryActions = [syncAction, listUnmatchedAction, importRosterAction, applyRosterAction];

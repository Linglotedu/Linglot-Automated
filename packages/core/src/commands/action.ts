import type { z } from "zod";
import type { FeatureCtx } from "../features/feature.js";
import type { OutgoingMessage } from "../channel/channel.js";
import type { EnqueueResult, Priority } from "../outbox/outbox.js";
import type { Logger } from "../log/logger.js";
import type { ActionResult, ApproverSpec, Mode, PermissionRule, Requester } from "./types.js";

export type ActionCtx = {
  /** "shadow" means: do not change anything real; `send` then stores drafts. */
  mode: Mode;
  requester: Requester;
  correlationId: string;
  reason: string;
  /** Queues a message through the outbox under this action's feature. The default idempotency key is derived from the action and its key. */
  send(m: OutgoingMessage, o?: { priority?: Priority; idempotencyKey?: string }): EnqueueResult;
  log: Pick<Logger, "info" | "warn" | "error">;
  /** The owning feature's context (its db, settings, templates and pack services). Set by the plugin host when it registers the action. */
  feature?: FeatureCtx;
};

export type ActionDef<A> = {
  id: string;
  feature: string;
  args: z.ZodType<A>;
  permission: PermissionRule[];
  /** The classId used by `role:x(own-class)` rules. */
  scope?: (a: A) => string | undefined;
  idempotencyKey: (a: A) => string;
  /** Who approves in confirm mode. Default: role bql. */
  approver?: (a: A) => ApproverSpec;
  /** Approval that applies in every mode, including auto. */
  requiresApproval?: ApproverSpec | ((a: A) => ApproverSpec);
  /** What the approver is shown. */
  describeVi?: (a: A) => string;
  /**
   * Does the work. When `ctx.mode === "shadow"` it must not change anything except through `ctx.send` (which then stores drafts):
   * `requiresApproval` is skipped in shadow mode on that assumption. It must also be safe to run twice apart from its sends,
   * because a crash between the run and the idempotency row lets the same command run again.
   */
  run: (ctx: ActionCtx, a: A) => Promise<ActionResult>;
};

export function defineAction<A>(d: ActionDef<A>): ActionDef<A> {
  return d;
}

/** An action of any argument type, as the bus stores it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyActionDef = ActionDef<any>;

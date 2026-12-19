import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, zTime, type ActionCtx, type ActionDef, type ActionResult } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";
import { LEVELS, type ClassLevel } from "../../src/domain/classes.js";
import {
  byOf, FEATURE_ID, grantScope, listText, mayAsk, needCtx, OPS, prepare, previewOf, scopeFromArgs, STAFF_ROLES, submit, tellApplied, type ChangeAction, type Ctx, type Op, type StaffRole,
} from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());
const PERMISSION = ["role:bql", "role:admin"] as const;
const BQL_APPROVES = { role: "bql" } as const;

/**
 * A change to who does what. Every change is approved by BQL in the control room, in confirm and in auto mode; the
 * approval text is the preview, built from the very arguments that will run. In shadow mode the reply is the same preview
 * marked "(Chế độ thử)" and nothing changes.
 */
function changeAction<A extends { nonce: string; classId?: string | undefined }>(o: { id: ChangeAction; args: z.ZodType<A>; apply: (ctx: Ctx, actx: ActionCtx, a: A) => void }): ActionDef<A> {
  return defineAction<A>({
    id: o.id,
    feature: FEATURE_ID,
    args: o.args,
    permission: [...PERMISSION],
    scope: (a) => a.classId,
    internal: true,
    idempotencyKey: (a) => a.nonce,
    requiresApproval: BQL_APPROVES,
    describeVi: (a, view) => previewOf(view.templates, o.id, a, "ask").vi,
    describeEn: (a, view) => previewOf(view.templates, o.id, a, "ask").en,
    run(actx, a): Promise<ActionResult> {
      const ctx = needCtx(actx);
      if (actx.mode === "shadow") return Promise.resolve(biMessage(previewOf(ctx.templates, o.id, a, "trial")));
      o.apply(ctx, actx, a);
      return Promise.resolve(tellApplied(ctx, actx, o.id, a));
    },
  });
}

const zRole = z.enum(STAFF_ROLES as [StaffRole, ...StaffRole[]]);
const zLevel = z.enum(LEVELS as [ClassLevel, ...ClassLevel[]]);
const roleArgs = z
  .object({
    zaloId: z.string().min(1).max(100),
    role: zRole,
    classId: zClassId.optional(),
    level: zLevel.optional(),
    name: z.string().max(100).optional(),
    nonce,
  })
  .refine((a) => a.classId === undefined || a.level === undefined, "a class or a level, not both");

/** The grant's scope: a class, a level (a role scoped to "B2" reaches every B2 class through `People.route`) or every class. */
const scopeOf = (a: { classId?: string | undefined; level?: ClassLevel | undefined }): { classId?: string } => {
  const g = grantScope(scopeFromArgs(a));
  return g === "" ? {} : { classId: g };
};

export const assignAction = changeAction({
  id: "staff.assign",
  args: roleArgs,
  apply(ctx, _actx, a) {
    ctx.directory.grantRole(a.zaloId, a.role, scopeOf(a));
  },
});

export const unassignAction = changeAction({
  id: "staff.unassign",
  args: roleArgs,
  apply(ctx, _actx, a) {
    ctx.directory.revokeRole(a.zaloId, a.role, scopeOf(a));
  },
});

export const setHoursAction = changeAction({
  id: "staff.setHours",
  args: z
    .object({
      zaloId: z.string().min(1).max(100),
      from: zTime,
      to: zTime,
      name: z.string().max(100).optional(),
      before: z.object({ from: zTime, to: zTime }).optional(),
      nonce,
    })
    .refine((a) => a.to > a.from, "the hours end before they start"),
  apply(ctx, actx, a) {
    ctx.pack.people.setHours(a.zaloId, a.from, a.to, byOf(actx.requester));
  },
});

/**
 * Step one of every typed change: checks who asks, finds the person by name and checks the data, then runs the change
 * action, which asks BQL for approval. Anyone may reach it so that a person without the right gets a polite answer
 * instead of silence; the change action checks the permission again.
 */
export const commandAction = defineAction({
  id: "staff.command",
  feature: FEATURE_ID,
  args: z.object({
    op: z.enum(OPS as [Op, ...Op[]]),
    role: zRole.optional(),
    scope: z.string().max(20).optional(),
    name: z.string().max(200).optional(),
    from: z.string().max(20).optional(),
    to: z.string().max(20).optional(),
    nonce,
  }),
  permission: ["everyone"],
  addressedOnly: true,
  hiddenFromHelp: true,
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a) {
    const ctx = needCtx(actx);
    const refused = mayAsk(ctx, actx.requester);
    if (refused) return biMessage(refused);
    const p = await prepare(ctx, a);
    if (!p.ok) return biMessage(p.reply);
    return submit(ctx, actx, p, a.nonce);
  },
});

/** "danh sách nhân viên (lớp B2.2)" / "staff list (class B2.2)": read-only, so it may run on a guess. */
export const listAction = defineAction({
  id: "staff.list",
  feature: FEATURE_ID,
  args: z.object({ classId: zClassId.optional(), nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  idempotencyKey: (a) => `${a.classId ?? "all"}:${a.nonce}`,
  async run(actx, a) {
    return biMessage(await listText(needCtx(actx), a.classId));
  },
});

export const staffActions = [commandAction, listAction, assignAction, unassignAction, setHoursAction];

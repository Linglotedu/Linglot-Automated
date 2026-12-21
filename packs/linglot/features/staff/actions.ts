import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, zTime, type ActionCtx, type ActionDef, type ActionResult } from "@linglot/core";
import { zClassId, zSaidClass } from "../../src/class-id.js";
import { notDone, staffTool } from "../../src/coping.js";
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
    foundIn: z.string().max(200).optional(),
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
      foundIn: z.string().max(200).optional(),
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
export const commandAction = staffTool(defineAction({
  id: "staff.command",
  feature: FEATURE_ID,
  description: {
    vi: "Vai trò và giờ làm của nhân viên trung tâm (ai dạy, ai trợ giảng một lớp thì class.request; ban quản lý duyệt trước khi đổi): giao hoặc bỏ chuyên môn một trình độ hay lớp (op assign/unassign, role chuyen_mon, scope như B2 hoặc B2.2), thêm hoặc bỏ nhân viên (role staff; “cho làm quản lý”, “vào ban quản lý” thì không làm được ở đây: anh Trí đặt ở trang Cài đặt, nói vậy), giờ làm (op hours, from, to bằng lời của họ: 8h, 9 rưỡi tối). name: tên người, nguyên văn như trong câu.",
    en: "Staff roles and working hours of the centre (who teaches or assists a class: class.request; the management approves before anything changes): give or remove the head of a level or class (op assign/unassign, role chuyen_mon, scope such as B2 or B2.2), add or remove a staff member (role staff), working hours (op hours, from, to such as 8h, 21h). name: the person's name, word for word as written.",
  },
  examples: [
    { vi: "Vinh ơi cho cô Hạnh làm chuyên môn B2 nhé", en: "make Ms Hanh head of B2" },
    { vi: "thêm cô Lan vào nhân viên giúp chị", en: "add Ms Lan as staff" },
    { vi: "cô Lan làm từ 8h đến 21h", en: "Ms Lan works 8:00 to 21:00" },
  ],
  grounded: ["scope"],
  reach: "system",
  args: z.object({
    op: z.enum(OPS as [Op, ...Op[]]),
    role: zRole.optional(),
    scope: z.string().max(40).optional(),
    name: z.string().max(200).optional(),
    from: z.string().max(20).optional(),
    to: z.string().max(20).optional(),
    nonce,
  }),
  permission: ["everyone"],
  addressedOnly: true,
  hiddenFromHelp: true,
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a) {
    const ctx = needCtx(actx);
    const refused = mayAsk(ctx, actx.requester);
    if (refused) return notDone(refused, { why: "người này không đổi được vai trò", keep: false });
    const p = await prepare(ctx, a);
    if (!p.ok) return p.result;
    return submit(ctx, actx, p, a.nonce);
  },
}));

/**
 * The same step for a request written in free words and for the guide: offered only to the management, so nobody else is
 * shown or offered it. The typed command keeps `staff.command`, which answers everyone else politely.
 */
// A role decides who may see and do things: said in a conversation it is asked back once, unlike what stays inside.
export const requestAction = defineAction({ ...commandAction, id: "staff.request", permission: [...PERMISSION], hiddenFromHelp: false, bookkeeping: false });

/** "danh sách nhân viên (lớp B2.2)" / "staff list (class B2.2)": read-only, so it may run on a guess. */
export const listAction = staffTool(defineAction({
  id: "staff.list",
  feature: FEATURE_ID,
  description: {
    vi: "Danh sách nhân viên với vai trò và giờ làm, của mọi lớp hoặc một lớp. Chỉ đọc. classId: mã lớp như B2.2 (bỏ trống để xem tất cả).",
    en: "Lists the staff with their roles and working hours, for every class or one class. Read-only. classId: a class code such as B2.2 (empty for everyone).",
  },
  examples: [
    { vi: "lớp B2.2 có những ai dạy", en: "who works on B2.2?" },
    { vi: "cho xem danh sách nhân viên", en: "show me the staff list" },
  ],
  readOnly: true,
  grounded: ["classId"],
  reach: "read",
  args: z.object({ classId: zSaidClass.optional(), nonce }),
  permission: [...PERMISSION],
  noConfirm: true,
  idempotencyKey: (a) => `${a.classId ?? "all"}:${a.nonce}`,
  async run(actx, a) {
    return biMessage(await listText(needCtx(actx), a.classId));
  },
}));

export const staffActions = [commandAction, requestAction, listAction, assignAction, unassignAction, setHoursAction];

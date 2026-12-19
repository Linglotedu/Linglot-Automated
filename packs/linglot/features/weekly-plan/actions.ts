import { z } from "zod";
import { biMessage, biText, defineAction, type ActionCtx, type ActionResult, type ActionView, type AnyActionDef, type Bi, type TemplatesPort } from "@linglot/core";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { planPostArgs, type PlanPostArgs } from "./args.js";
import { ddmmOf, renderPlan, withoutSupplementary } from "./draft.js";
import { dayTimeText, deadlineOf, FEATURE_ID, modeOf, POST_ACTION, POST_WITHOUT_SUPPLEMENTARY_ACTION, supplementaryOf, type Ctx } from "./engine.js";
import { postWeek } from "./post.js";
import type { WeeklyPlanSettings } from "./settings.js";

export { planPostArgs, type PlanPostArgs } from "./args.js";
export { deadlineOf } from "./engine.js";

function approvalData(a: PlanPostArgs, set: WeeklyPlanSettings): Record<string, unknown> {
  const monday = mondayOfIsoWeek(a.isoWeek);
  const deadline = deadlineOf(set, a.isoWeek);
  return {
    classId: a.classId,
    from: ddmmOf(monday),
    to: ddmmOf(addDays(monday, 6)),
    plan: { vi: renderPlan(a.plan, "vi"), en: renderPlan(a.plan, "en") },
    ...(a.changes ? { changes: a.changes } : {}),
    count: a.withSupplementary ? a.supplementaryCount : 0,
    texts: a.withSupplementary ? a.supplementaryTexts : [],
    media: {
      vi: [a.supplementaryPhotos > 0 ? `${a.supplementaryPhotos} ảnh` : "", a.supplementaryFiles > 0 ? `${a.supplementaryFiles} tệp` : ""].filter(Boolean).join(", "),
      en: [a.supplementaryPhotos > 0 ? `${a.supplementaryPhotos} photo(s)` : "", a.supplementaryFiles > 0 ? `${a.supplementaryFiles} file(s)` : ""].filter(Boolean).join(", "),
    },
    postAt: dayTimeText(set.postAt),
    deadline: dayTimeText(set.deadline),
    deadlineDate: ddmmOf(vnDay(deadline)),
  };
}

/** What the GV is asked to approve, in both languages (a corrected draft shows what changed). */
export const approvalOf = (templates: TemplatesPort, a: PlanPostArgs, set: WeeklyPlanSettings): Bi => templates.both(a.changes ? "plan-corrected" : "plan-approval", approvalData(a, set));

const viewSettings = (view: ActionView, classId: string): WeeklyPlanSettings => view.settings.effective<WeeklyPlanSettings>(FEATURE_ID, classId);

const LATE: Bi = {
  vi: "Kế hoạch tuần này đã quá hạn duyệt nên Linglot không đăng. Nhờ trợ giảng hoặc ban quản lý đăng kế hoạch lên nhóm chính bằng tay.",
  en: "The deadline to approve this week's plan has passed, so Linglot is not posting it. Ask the TA or the management to post the plan in the main group by hand.",
};
const DONE: Bi = {
  vi: "Đã duyệt kế hoạch tuần. Linglot sẽ đăng vào nhóm chính của lớp đúng giờ.",
  en: "The weekly plan is approved. Linglot will post it in the class's main group on time.",
};
const KEPT: Bi = {
  vi: "Kế hoạch tuần này đã được đăng hoặc đã đóng, nên Linglot không thay đổi gì.",
  en: "This week's plan has already been posted or closed, so Linglot changed nothing.",
};
const SUPERSEDED: Bi = {
  vi: "Bản kế hoạch này đã được thay bằng bản sửa mới hơn nên lời duyệt này không có tác dụng. Thầy/cô duyệt bản mới nhất (ghi mã #A… của bản đó).",
  en: "This plan was replaced by a newer corrected one, so this approval has no effect. Please approve the latest version (write its #A… code).",
};

/** The round the GV is being asked about now (a corrected draft supersedes the one before it). */
function currentNonce(ctx: Ctx, classId: string, isoWeek: string): string | undefined {
  return (ctx.db.prepare("SELECT nonce FROM f_weekly_plan_rounds WHERE class_id = ? AND iso_week = ?").get(classId, isoWeek) as { nonce: string } | undefined)?.nonce;
}

/**
 * `plan.post`: in shadow, the approval and the post as drafts (the GV is never asked, nothing is posted, the week stays
 * `drafting`). After the GV's approval: the week is stored as `approved` with the plan and the supplementary work, unless
 * the Sunday deadline has passed (then nothing is stored and the GV is told); an approval of a draft that a correction
 * replaced counts for nothing. When the approval comes inside the posting window (08:00 to 10:00 on Sunday) the plan is
 * posted at once, by the same step the tick runs (it runs once).
 */
export async function planPost(actx: ActionCtx, a: PlanPostArgs): Promise<ActionResult> {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("plan.post needs its feature context");
  const set = ctx.settings.get<WeeklyPlanSettings>(a.classId);
  const items = a.withSupplementary ? supplementaryOf(ctx, a.classId, a.isoWeek) : [];
  if (actx.mode === "shadow") {
    const approval = approvalOf(ctx.templates, a, set);
    actx.send({ threadId: a.gvId, threadKind: "user", ...biText(approval) }, { priority: 1, idempotencyKey: `${FEATURE_ID}:approval-draft:${a.classId}:${a.isoWeek}:${a.nonce}` });
    const main = ctx.pack.classes.mainGroupOf(a.classId);
    if (main.ok) {
      const post = ctx.templates.both("plan-post", { plan: { vi: renderPlan(a.plan, "vi"), en: renderPlan(a.plan, "en") } });
      actx.send({ threadId: main.groupId, threadKind: "group", ...biText(post) }, { priority: 0, idempotencyKey: `${FEATURE_ID}:plan-draft:${a.classId}:${a.isoWeek}:${a.nonce}` });
      items.forEach((item, i) => {
        const text = item.text ?? "";
        const label =
          item.kind === "text"
            ? { vi: text, en: text }
            : { vi: `[${item.kind === "photo" ? "Ảnh" : "Tệp"} bổ trợ ${i + 1}${text === "" ? "" : `: ${text}`}]`, en: `[Supplementary ${item.kind === "photo" ? "photo" : "file"} ${i + 1}${text === "" ? "" : `: ${text}`}]` };
        actx.send({ threadId: main.groupId, threadKind: "group", text: label.vi, textEn: label.en }, { priority: 0, idempotencyKey: `${FEATURE_ID}:plan-draft:${a.classId}:${a.isoWeek}:${a.nonce}:${i + 1}` });
      });
    }
    return biMessage(approval);
  }
  const reply = (what: string, b: Bi): ActionResult => {
    actx.send({ threadId: a.gvId, threadKind: "user", ...biText(b) }, { priority: 1, idempotencyKey: `${FEATURE_ID}:${what}:${a.classId}:${a.isoWeek}:${a.nonce}` });
    return biMessage(b);
  };
  const now = ctx.clock.now();
  if (now.getTime() >= deadlineOf(set, a.isoWeek).getTime()) return reply("late", LATE);
  const week = ctx.pack.weeks.get(a.classId, a.isoWeek);
  if (week && (week.status === "posted" || week.status === "closed" || week.status === "skipped")) return reply("kept", KEPT);
  const current = currentNonce(ctx, a.classId, a.isoWeek);
  if (current !== undefined && current !== a.nonce) return reply("superseded", SUPERSEDED);
  const by = actx.approvedBy ?? a.gvId;
  ctx.pack.weeks.upsert(a.classId, a.isoWeek, { planText: renderPlan(a.plan, "vi"), supplementary: items, planApprovedBy: by, status: "approved" }, FEATURE_ID);
  ctx.pack.emit("week.plan.approved", { classId: a.classId, isoWeek: a.isoWeek, by });
  const out = reply("approved", DONE);
  const cls = ctx.pack.classes.get(a.classId);
  if (cls) await postWeek(ctx, cls, a.isoWeek, modeOf(ctx));
  return out;
}

/**
 * `plan.post`: started only by the tick, which puts the class's GV and the drafted plan in the args. The GV approves it in
 * every mode but shadow (Điều 15, asked once: the approver and the required approval are the same person, never BQL too).
 */
export const planPostAction = defineAction({
  id: POST_ACTION,
  feature: FEATURE_ID,
  args: planPostArgs,
  permission: ["scheduler"],
  internal: true,
  idempotencyKey: (a) => `${a.classId}:${a.isoWeek}:${a.nonce}`,
  approver: (a) => ({ zaloIds: [a.gvId] }),
  requiresApproval: (a) => ({ zaloIds: [a.gvId] }),
  describeVi: (a, view) => approvalOf(view.templates, a, viewSettings(view, a.classId)).vi,
  describeEn: (a, view) => approvalOf(view.templates, a, viewSettings(view, a.classId)).en,
  run: (actx, a) => planPost(actx, a),
});

export const planPostWithoutSupplementaryArgs = z.object({
  classId: z.string().min(1),
  isoWeek: z.string().regex(/^\d{4}-W\d{2}$/u),
  /** The plan BQL is shown (put here by the tick); the post itself is rendered from the stored draft. */
  plan: z.object({ vi: z.string(), en: z.string() }).default({ vi: "", en: "" }),
});
type WithoutArgs = z.infer<typeof planPostWithoutSupplementaryArgs>;

const bqlDecisionOf = (templates: TemplatesPort, a: WithoutArgs, set: WeeklyPlanSettings): Bi => {
  const monday = mondayOfIsoWeek(a.isoWeek);
  return templates.both("plan-bql-decision", {
    classId: a.classId,
    from: ddmmOf(monday),
    to: ddmmOf(addDays(monday, 6)),
    plan: a.plan,
    deadline: dayTimeText(set.deadline),
    deadlineDate: ddmmOf(vnDay(deadlineOf(set, a.isoWeek))),
  });
};

const BQL_LATE: Bi = {
  vi: "Đã quá hạn đăng kế hoạch tuần (Chủ nhật 10:00) nên Linglot không đăng. Nhờ trợ giảng hoặc ban quản lý đăng bằng tay.",
  en: "The deadline to post the weekly plan (Sunday 10:00) has passed, so Linglot is not posting it. Ask the TA or the management to post it by hand.",
};
const BQL_KEPT: Bi = {
  vi: "Kế hoạch tuần này đã được giáo viên duyệt, đăng hoặc đã đóng, nên Linglot không thay đổi gì.",
  en: "This week's plan was already approved by the GV, posted or closed, so Linglot changed nothing.",
};
const BQL_DONE: Bi = {
  vi: "Đã duyệt. Linglot đăng bản kế hoạch tuần vào nhóm chính của lớp, không kèm bài bổ trợ.",
  en: "Approved. Linglot posts the weekly plan in the class's main group, without the supplementary work.",
};

/**
 * `plan.postWithoutSupplementary`: BQL's decision at 09:30 when the GV has not approved. After BQL's approval the plan
 * text alone is stored as approved (never the supplementary work, which only the GV may approve, Điều 15) and posted at
 * once. Nothing happens after the Sunday deadline, or when the GV approved or the plan was posted meanwhile.
 */
export const planPostWithoutSupplementaryAction = defineAction({
  id: POST_WITHOUT_SUPPLEMENTARY_ACTION,
  feature: FEATURE_ID,
  args: planPostWithoutSupplementaryArgs,
  permission: ["scheduler"],
  internal: true,
  idempotencyKey: (a) => `${a.classId}:${a.isoWeek}`,
  requiresApproval: { role: "bql" },
  describeVi: (a, view) => bqlDecisionOf(view.templates, a, viewSettings(view, a.classId)).vi,
  describeEn: (a, view) => bqlDecisionOf(view.templates, a, viewSettings(view, a.classId)).en,
  run: async (actx, a) => {
    const ctx = actx.feature as Ctx | undefined;
    if (!ctx) throw new Error("plan.postWithoutSupplementary needs its feature context");
    if (actx.mode === "shadow") return biMessage(BQL_KEPT);
    const set = ctx.settings.get<WeeklyPlanSettings>(a.classId);
    if (ctx.clock.now().getTime() >= deadlineOf(set, a.isoWeek).getTime()) return biMessage(BQL_LATE);
    const week = ctx.pack.weeks.get(a.classId, a.isoWeek);
    const round = ctx.db.prepare("SELECT args_json FROM f_weekly_plan_rounds WHERE class_id = ? AND iso_week = ?").get(a.classId, a.isoWeek) as { args_json: string } | undefined;
    if (!round || !week || week.status !== "drafting") return biMessage(BQL_KEPT);
    const plan = withoutSupplementary(planPostArgs.parse(JSON.parse(round.args_json)).plan);
    const by = actx.approvedBy ?? "bql";
    ctx.pack.weeks.upsert(a.classId, a.isoWeek, { planText: renderPlan(plan, "vi"), supplementary: [], planApprovedBy: by, status: "approved" }, FEATURE_ID);
    ctx.pack.emit("week.plan.approved", { classId: a.classId, isoWeek: a.isoWeek, by });
    const cls = ctx.pack.classes.get(a.classId);
    if (cls) await postWeek(ctx, cls, a.isoWeek, modeOf(ctx));
    return biMessage(BQL_DONE);
  },
});

export const weeklyPlanActions: AnyActionDef[] = [planPostAction, planPostWithoutSupplementaryAction];

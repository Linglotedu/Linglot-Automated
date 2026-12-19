import { z } from "zod";
import { biMessage, biText, defineAction, type ActionCtx, type ActionResult, type ActionView, type AnyActionDef, type Bi, type TemplatesPort } from "@linglot/core";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { ddmmOf, renderPlan } from "./draft.js";
import { dayTimeText, FEATURE_ID, POST_ACTION, supplementaryOf, whenOf, type Ctx } from "./engine.js";
import type { WeeklyPlanSettings } from "./settings.js";
import { addDays, vnDay } from "../../src/domain/calendar.js";

const bi = z.object({ vi: z.string(), en: z.string() });

/** The plan the GV is asked to approve, worked out by the tick; the approval text and the run read only this. */
const planSchema = z.object({
  header: z.string(),
  days: z.array(z.object({ label: bi, tasks: z.array(z.string()) })),
  assignments: z.array(
    z.object({
      kind: z.enum(["workbook", "k12", "shadowing", "summary", "notebook", "supplementary", "test"]),
      title: z.string(),
      dueAt: z.string(),
      sessionId: z.string().optional(),
    }),
  ),
});

export const planPostArgs = z.object({
  classId: z.string().min(1),
  isoWeek: z.string().regex(/^\d{4}-W\d{2}$/u),
  /** The class's GV, put here by the tick (People.gvOf): no person can choose who approves. */
  gvId: z.string().min(1),
  withSupplementary: z.boolean(),
  /** The draft round: "1" for the first, a later one for each corrected draft. */
  nonce: z.string().min(1),
  /** How many supplementary items the GV is shown (the items themselves are read when the plan is approved). */
  supplementaryCount: z.number().int().min(0),
  /** The text items the GV is shown, word for word, and how many photos and files come with them. */
  supplementaryTexts: z.array(z.string()).default([]),
  supplementaryPhotos: z.number().int().min(0).default(0),
  supplementaryFiles: z.number().int().min(0).default(0),
  plan: planSchema,
});
export type PlanPostArgs = z.infer<typeof planPostArgs>;

/** The Sunday deadline of the week's approval (setting `deadline`): nothing is posted after it. */
export function deadlineOf(set: WeeklyPlanSettings, isoWeek: string): Date {
  return whenOf(mondayOfIsoWeek(isoWeek), set.deadline);
}

function approvalData(a: PlanPostArgs, set: WeeklyPlanSettings): Record<string, unknown> {
  const monday = mondayOfIsoWeek(a.isoWeek);
  const deadline = deadlineOf(set, a.isoWeek);
  return {
    classId: a.classId,
    from: ddmmOf(monday),
    to: ddmmOf(addDays(monday, 6)),
    plan: { vi: renderPlan(a.plan, "vi"), en: renderPlan(a.plan, "en") },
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

/** What the GV is asked to approve, in both languages. */
export const approvalOf = (templates: TemplatesPort, a: PlanPostArgs, set: WeeklyPlanSettings): Bi => templates.both("plan-approval", approvalData(a, set));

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

/**
 * `plan.post`: in shadow, the approval and the post as drafts (the GV is never asked, nothing is posted, the week stays
 * `drafting`). After the GV's approval: the week is stored as `approved` with the plan and the supplementary work, unless
 * the Sunday deadline has passed (then nothing is stored and the GV is told); the post itself is the `post` step's (Task 10).
 */
export function planPost(actx: ActionCtx, a: PlanPostArgs): ActionResult {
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
  const by = actx.approvedBy ?? a.gvId;
  ctx.pack.weeks.upsert(a.classId, a.isoWeek, { planText: renderPlan(a.plan, "vi"), supplementary: items, planApprovedBy: by, status: "approved" }, FEATURE_ID);
  ctx.pack.emit("week.plan.approved", { classId: a.classId, isoWeek: a.isoWeek, by });
  return reply("approved", DONE);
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
  run: (actx, a) => Promise.resolve(planPost(actx, a)),
});

export const weeklyPlanActions: AnyActionDef[] = [planPostAction];

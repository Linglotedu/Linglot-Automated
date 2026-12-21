import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult, type AnyActionDef } from "@linglot/core";
import { notDone, staffTool } from "../../src/coping.js";
import { buildReport, FEATURE_ID, periodOf, renderReport, staffNames, type Ctx } from "./engine.js";

const nonce = z.string().min(1).default(() => randomUUID());

function needCtx(actx: ActionCtx): Ctx {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("monthly-report actions need their feature context");
  return ctx;
}

const args = z.object({
  /** 1…12; with no year, the latest such month that is not in the future. */
  month: z.number().int().min(1).max(12).optional(),
  year: z.number().int().min(2024).max(2100).optional(),
  /** "this": this month up to now; "last": the month before (also what no words mean). */
  which: z.enum(["this", "last"]).optional(),
  nonce,
});
type Args = z.infer<typeof args>;

/** The report of a month, for the management only (it names people and counts lapses): a read of recorded facts, never an amount. */
export const reportMonthlyAction = staffTool(defineAction({
  id: "report.monthly",
  feature: FEATURE_ID,
  description: {
    vi: "Báo cáo tháng cho ban quản lý (Điều 17, 18): mỗi giáo viên có bao nhiêu buổi dạy và hủy, việc trễ (đã xác nhận và chờ xác nhận), duyệt bài nhanh hay chậm, lượt chấm tay, đợt kiểm tra, học viên được theo dõi, tin phụ huynh còn chờ; rồi tổng của trung tâm và phần trăm giới hạn AI đã dùng. Chỉ đọc, không có số tiền. month: số tháng 1 đến 12 nếu người hỏi nói (“tháng 11”); year: năm nếu có; which: “this” cho tháng này đến hôm nay, “last” cho tháng trước (bỏ trống nếu không nói gì).",
    en: "The monthly report for the management (Điều 17, 18): per GV the lessons held and cancelled, late items (confirmed and pending), how fast grading was approved, test cycles, students followed, parent messages still waiting; then the centre's totals and the percentage of the AI limit used. Read-only, never an amount of money. month: 1 to 12 when the asker says it (“November”); year: the year when given; which: “this” for this month so far, “last” for last month (leave empty when they say nothing).",
  },
  examples: [
    { vi: "Báo cáo tháng 11", en: "monthly report for November" },
    { vi: "báo cáo tháng này đến hôm nay", en: "the report for this month so far" },
  ],
  readOnly: true,
  reach: "system",
  args,
  permission: ["role:bql", "role:admin"],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  async run(actx, a: Args): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const now = ctx.clock.now();
    const asked = periodOf(now, { ...(a.month !== undefined ? { month: a.month } : {}), ...(a.year !== undefined ? { year: a.year } : {}), ...(a.which !== undefined ? { which: a.which } : {}) });
    if (!asked.ok) return notDone(asked.reason, { why: "tháng này chưa tới", need: "tháng đã qua hoặc tháng này" });
    return biMessage(renderReport(ctx, buildReport(ctx, asked.period, await staffNames(ctx))));
  },
}));

export const monthlyReportActions: AnyActionDef[] = [reportMonthlyAction];

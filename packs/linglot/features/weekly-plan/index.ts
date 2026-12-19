import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { weeklyPlanActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { weeklyPlanJobs } from "./jobs.js";
import { weeklyPlanMigrations } from "./migrations.js";
import { weeklyPlanObservers } from "./observers.js";
import { WEEKLY_PLAN_DEFAULTS, weeklyPlanSettingsSchema } from "./settings.js";

export { WEEKLY_PLAN_DEFAULTS, weeklyPlanSettingsSchema, type WeeklyPlanSettings } from "./settings.js";
export { buildPlan, renderPlan, type NewAssignment, type Plan, type PlanDay } from "./draft.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "plan-post.md")));


/**
 * The weekly plan: on Thursday the GV is asked for supplementary work, on Saturday the plan is drafted from the class's
 * lessons and sent to the GV for approval (Điều 15). Posting it on Sunday is the next part.
 */
export const weeklyPlan = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Kế hoạch tuần", en: "Weekly plan" },
  description: {
    vi: "Mỗi tuần, tối thứ 5 Linglot nhắn riêng giáo viên hỏi tuần sau lớp có bài bổ trợ không (gửi chữ, ảnh hoặc tệp, hoặc trả lời \"không có\"; tối thứ 6 nhắc lại nếu chưa có gì). Chiều thứ 7 Linglot soạn kế hoạch tuần của lớp từ các buổi học (hạn nộp K12, Workbook và hạn thứ 7) và gửi giáo viên duyệt; không có giáo viên duyệt thì không có gì được đăng. Tính năng này không bao giờ chạy cao hơn mức \"cần duyệt\".",
    en: "Each week, on Thursday evening Linglot messages the GV to ask whether next week's class has supplementary work (text, photos or files, or reply \"none\"; a reminder on Friday evening when nothing came). On Saturday afternoon Linglot drafts the class's weekly plan from its lessons (K12 and Workbook due dates and the Saturday deadline) and sends it to the GV for approval; without the GV's approval nothing is posted. This feature never runs above the \"needs approval\" mode.",
  },
  source: ["Điều 13.1", "Điều 15", "Quy trình trợ giảng 2"],
  defaultMode: "shadow",
  // Điều 15: the GV approves what is posted in a main group, every week; never fully automatic.
  maxMode: "confirm",
  settings: {
    schema: weeklyPlanSettingsSchema,
    defaults: WEEKLY_PLAN_DEFAULTS,
    fields: {
      "askAt.weekday": { labelVi: "Thứ hỏi giáo viên về bài bổ trợ (1 = thứ 2 … 6 = thứ 7, 7 = Chủ nhật)", labelEn: "Weekday the GV is asked for supplementary work (1 = Monday … 7 = Sunday)", edit: "page" },
      "askAt.at": { labelVi: "Giờ hỏi giáo viên về bài bổ trợ", labelEn: "Time the GV is asked for supplementary work", edit: "page" },
      "askReminderAt.weekday": { labelVi: "Thứ nhắc lại giáo viên (1 = thứ 2 … 6 = thứ 7, 7 = Chủ nhật)", labelEn: "Weekday of the reminder to the GV (1 = Monday … 7 = Sunday)", edit: "page" },
      "askReminderAt.at": { labelVi: "Giờ nhắc lại giáo viên về bài bổ trợ", labelEn: "Time of the reminder to the GV", edit: "page" },
      "draftAt.weekday": { labelVi: "Thứ soạn kế hoạch gửi giáo viên duyệt (1 = thứ 2 … 6 = thứ 7, 7 = Chủ nhật)", labelEn: "Weekday the plan is drafted for the GV (1 = Monday … 7 = Sunday)", edit: "page" },
      "draftAt.at": { labelVi: "Giờ soạn kế hoạch gửi giáo viên duyệt", labelEn: "Time the plan is drafted for the GV", edit: "page" },
      "deadline.weekday": { labelVi: "Thứ hết hạn duyệt kế hoạch (1 = thứ 2 … 6 = thứ 7, 7 = Chủ nhật)", labelEn: "Weekday the approval closes (1 = Monday … 7 = Sunday)", edit: "page" },
      "deadline.at": { labelVi: "Giờ hết hạn duyệt kế hoạch (sau giờ này không đăng nữa)", labelEn: "Time the approval closes (nothing is posted after it)", edit: "page" },
      saturdayDeadline: { labelVi: "Giờ hết hạn nộp bài tối thứ 7", labelEn: "Time of the Saturday homework deadline", edit: "page" },
    },
  },
  actions: weeklyPlanActions,
  observers: weeklyPlanObservers,
  jobs: weeklyPlanJobs,
  intents: [],
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: weeklyPlanMigrations,
});

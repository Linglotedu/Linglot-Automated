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

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "plan-ready.md")));

/**
 * The class file and the weekly plan: the KẾ HOẠCH tab is read every 10 minutes and gives the class its lessons,
 * homework and exams; on Sunday 08:00 the new week is copied from the last normal one and the teachers are invited to look at it
 * and post it. What looks wrong in the file is asked once in the class's teacher group. Nothing is posted to a main group.
 */
export const weeklyPlan = defineFeature({
  id: FEATURE_ID,
  version: "2.0.0",
  title: { vi: "Kế hoạch tuần", en: "Weekly plan" },
  description: {
    vi: "Vinh đọc tab KẾ HOẠCH trong file của từng lớp (10 phút một lần) để biết ngày nào học, mấy giờ, nộp bài gì, và làm theo đúng những gì thầy cô ghi. 8h sáng Chủ nhật Vinh lên kế hoạch tuần mới: chép theo tuần học bình thường gần nhất, số buổi và số tuần cộng 1, ngày theo lịch thật, rồi nhắn nhóm giáo viên của lớp kèm link để thầy cô xem, sửa và đăng trước 13h30; tuần có ngày lễ thì hỏi lớp có nghỉ không, chưa thấy đăng thì nhắc. Chỗ nào trong file ghi sai, thay đổi bất thường hay khác bản đã đăng thì Vinh hỏi nhóm giáo viên một lần. Lịch đổi qua tin nhắn thì Vinh theo ngay và tự sửa đúng ô của buổi đó trong KẾ HOẠCH; ngoài ra Vinh không đè lên ô thầy cô đã ghi, và không đăng kế hoạch vào nhóm chính.",
    en: "Vinh reads the KẾ HOẠCH tab in each class's file (every 10 minutes) for the days and hours of the lessons and the homework due, and follows just what the teachers write. On Sunday at 08:00 he makes the plan of the new week: a copy of the last normal week, the lesson and week numbers one higher, the dates by the real timetable; he sends the class's teachers' group the link to look at it, change it and post it before 13:30. In a week with a holiday he asks whether the class is off; while it is not posted he reminds them. What looks wrong or unusual in the file, or differs from the plan that was posted, he asks the teachers' group about once. A lesson changed in the chat counts at once, and he corrects that lesson's cell; otherwise he never writes over a teacher's cell, and he does not post the plan in the main group.",
  },
  source: ["BS-1"],
  secrets: ["GOOGLE_SA_JSON"],
  hosts: ["oauth2.googleapis.com", "sheets.googleapis.com"],
  defaultMode: "shadow",
  settings: {
    schema: weeklyPlanSettingsSchema,
    defaults: WEEKLY_PLAN_DEFAULTS,
    fields: {
      "copyAt.weekday": { labelVi: "Thứ lên kế hoạch tuần mới (1 = thứ 2 … 6 = thứ 7, 7 = Chủ nhật)", labelEn: "Weekday the new week's plan is made (1 = Monday … 7 = Sunday)", edit: "page" },
      "copyAt.at": { labelVi: "Giờ lên kế hoạch tuần mới", labelEn: "Time the new week's plan is made", edit: "page" },
      postBefore: { labelVi: "Giờ thầy cô cần đăng kế hoạch lên nhóm chính", labelEn: "Time by which the teachers post the plan in the main group", edit: "page" },
      readEveryMinutes: { labelVi: "Số phút giữa hai lần đọc file của một lớp", labelEn: "Minutes between two readings of a class's file", edit: "page" },
      askFrom: { labelVi: "Hỏi thầy cô về file từ giờ", labelEn: "Questions about the file are asked from", edit: "page" },
      askUntil: { labelVi: "Hỏi thầy cô về file đến giờ", labelEn: "Questions about the file are asked until", edit: "page" },
      oddHours: { labelVi: "Đổi giờ học quá mấy tiếng thì hỏi lại thầy cô", labelEn: "Hours a lesson may move before the teachers are asked", edit: "page" },
      saturdayDeadline: { labelVi: "Giờ hết hạn nộp bài tối thứ 7", labelEn: "Time of the Saturday homework deadline", edit: "page" },
    },
  },
  actions: weeklyPlanActions,
  observers: weeklyPlanObservers,
  jobs: weeklyPlanJobs,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: weeklyPlanMigrations,
});

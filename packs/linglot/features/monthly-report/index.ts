import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { monthlyReportActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { monthlyReportIntents } from "./intents.js";
import { monthlyReportJobs } from "./jobs.js";
import { monthlyReportMigrations } from "./migrations.js";
import { MONTHLY_REPORT_DEFAULTS, monthlyReportSettingsSchema } from "./settings.js";

export { MONTHLY_REPORT_DEFAULTS, monthlyReportSettingsSchema, type MonthlyReportSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "report.md")));

/**
 * Monthly report (feature architecture §6.7; Phase 4 plan, Task 7): on the 1st at 08:00 the control group gets last month's
 * numbers per GV and for the centre, written by a template from recorded facts, never by a model and never with an amount of
 * money. It writes only to the control group, so it starts in auto.
 */
export const monthlyReport = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Báo cáo tháng", en: "Monthly report" },
  description: {
    vi: "Ngày mùng 1 lúc 08:00, nhóm điều hành nhận báo cáo tháng trước (Điều 17, 18): mỗi giáo viên có bao nhiêu buổi dạy và hủy, việc trễ (đã xác nhận và chờ xác nhận), duyệt bài, lượt chấm tay, đợt kiểm tra, học viên được theo dõi, tin phụ huynh còn chờ; rồi tổng của trung tâm và phần trăm giới hạn AI đã dùng. Chỉ có số liệu đã ghi nhận, không có số tiền. “Đạt đầu ra” chưa tính. Ban quản lý cũng hỏi được: “báo cáo tháng 11”.",
    en: "On the 1st at 08:00 the control group gets last month's report (Điều 17, 18): per GV the lessons held and cancelled, late items (confirmed and pending), grading approved, test cycles, students followed, parent messages still waiting; then the centre's totals and the percentage of the AI limit used. Only recorded facts, never an amount of money. “Đạt đầu ra” is not counted yet. The management can also ask: “monthly report for November”.",
  },
  source: ["Điều 17", "Điều 18"],
  defaultMode: "shadow", // BS-1: not part of the operating requirements: drafts only, nothing is sent until someone switches it on
  managementOnly: true,
  settings: {
    schema: monthlyReportSettingsSchema,
    defaults: MONTHLY_REPORT_DEFAULTS,
    fields: {
      day: { labelVi: "Ngày trong tháng gửi báo cáo tháng trước (1 đến 28)", labelEn: "Day of the month the last month's report is sent (1 to 28)", edit: "page" },
      at: { labelVi: "Giờ gửi báo cáo tháng", labelEn: "Time of the monthly report", edit: "page" },
      until: { labelVi: "Quá giờ này thì không gửi báo cáo tháng nữa", labelEn: "No monthly report after this time", edit: "page" },
    },
  },
  actions: monthlyReportActions,
  jobs: monthlyReportJobs,
  intents: monthlyReportIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: monthlyReportMigrations,
});

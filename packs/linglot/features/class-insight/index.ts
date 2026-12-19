import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { classInsightActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { classInsightIntents } from "./intents.js";
import { classInsightJobs } from "./jobs.js";
import { classInsightMigrations } from "./migrations.js";
import { CLASS_INSIGHT_DEFAULTS, classInsightSettingsSchema } from "./settings.js";

export { CLASS_INSIGHT_DEFAULTS, classInsightSettingsSchema, type ClassInsightSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "brief.md")));

/**
 * What staff and the management ask about the weeks (feature architecture §4.8; scenarios §3, §5, §6, §8.D): which classes
 * are behind and why, one class's week, the whole week in a few lines, the pre-class brief (also sent to the GV by direct
 * message 30 minutes before each lesson), and a reminder to a GV about what waits on them. Everything is read from the
 * pack's data and the other features' facts; nothing reaches a family.
 */
export const classInsight = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Tình hình lớp và ghi chú trước buổi học", en: "Class insight and pre-class brief" },
  description: {
    vi: "Trả lời ban quản lý, chuyên môn và giáo viên về tình hình các lớp: lớp nào đang chậm và vì sao (dưới 70 % bài đã nộp, chưa có kế hoạch tuần, thống kê chưa duyệt, việc làm muộn, phụ huynh đang chờ), tuần này của một lớp, tóm tắt tuần của cả trung tâm. 30 phút trước mỗi buổi học, giáo viên nhận tin riêng ghi chú trước buổi học: thống kê tuần trước, bạn cần khen, bạn còn thiếu bài, bạn có bài về nhà cao hơn hẳn bài kiểm tra (để hỏi thêm), học viên mới; buổi bị huỷ thì không gửi. Ban quản lý có thể nhờ Vinh nhắn riêng giáo viên nhắc việc đang chờ (đọc lại trước khi gửi). Không gửi gì cho gia đình.",
    en: "Answers the management, chuyên môn and teachers about the classes: which classes are behind and why (below 70 % of homework handed in, no weekly plan, stats not approved, steps done late, parents waiting), one class's week, a summary of the whole centre's week. 30 minutes before each lesson the GV gets a private pre-class brief: last week's stats, who to praise, who is missing work, students whose homework is far above their latest test (to ask about), new students; a cancelled lesson gets none. The management can ask Vinh to message a GV privately about what waits on them (read back before it goes). Nothing goes to families.",
  },
  source: ["Quy trình giáo viên 2", "Điều 7.1", "Điều 12.2", "Điều 12.3", "Điều 16"],
  defaultMode: "shadow",
  settings: {
    schema: classInsightSettingsSchema,
    defaults: CLASS_INSIGHT_DEFAULTS,
    fields: {
      "progress.behindBelow": { labelVi: "Lớp “đang chậm” khi phần bài đã nộp dưới mức này (0.7 = 70 %)", labelEn: "A class is “behind” below this share of homework handed in (0.7 = 70 %)", edit: "page" },
      "progress.horizonDays": { labelVi: "Tính cả bài sắp đến hạn trong số ngày này", labelEn: "Also count homework due within this many days", edit: "page" },
      "brief.minutesBefore": { labelVi: "Gửi ghi chú trước buổi học cho giáo viên trước buổi học bao nhiêu phút", labelEn: "Minutes before a lesson the GV gets the pre-class brief", edit: "page" },
      "brief.newStudentWeeks": { labelVi: "Học viên mới trong số tuần đầu này", labelEn: "Students count as new for this many weeks", edit: "page" },
      "brief.aboveGap": { labelVi: "Hỏi giáo viên khi K12 cao hơn bài kiểm tra gần nhất từ mức này (0.4 = 40 điểm phần trăm)", labelEn: "Ask the GV when K12 is this far above the latest test (0.4 = 40 percentage points)", edit: "page" },
      "brief.testWeeks": { labelVi: "Tìm điểm bài kiểm tra gần nhất trong số tuần này", labelEn: "Weeks to look back for the latest test score", edit: "page" },
    },
  },
  actions: classInsightActions,
  jobs: classInsightJobs,
  intents: classInsightIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: classInsightMigrations,
});

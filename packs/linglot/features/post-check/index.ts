import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { postCheckActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { postCheckJobs } from "./jobs.js";
import { postCheckMigrations } from "./migrations.js";
import { postCheckObservers } from "./observers.js";
import { POST_CHECK_DEFAULTS, postCheckSettingsSchema } from "./settings.js";

export { POST_CHECK_DEFAULTS, postCheckSettingsSchema, type PostCheckSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "table.md")));

/**
 * The weekly check of the main groups (BS-9). He notes what the staff of every class post in its main group and when (their words go
 * after a week), and twice a week gives the management one table: the extra homework and plans on Sunday, the statistics and lesson
 * reports on Monday. Teachers hear nothing from it.
 */
export const postCheck = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Kiểm tra nhóm chính hằng tuần", en: "Weekly check of the main groups" },
  description: {
    vi: "Vinh ghi nhận giáo viên của mọi lớp đưa gì lên nhóm chính, lúc nào (nội dung chỉ giữ 7 ngày để tra lỗi), rồi gửi nhóm điều hành một bảng: 11:10 Chủ nhật về bài tập bổ trợ và kế hoạch tuần, 13:10 thứ 2 về thống kê bài tập, báo cáo buổi học và record. Lớp nào còn thiếu thì 20:00 cùng ngày kiểm tra lại một lần. Ban quản lý hỏi lúc nào cũng được. Vinh không nhắc và không tag giáo viên.",
    en: "Vinh notes what the teachers of every class post in its main group, and when (the content is kept for 7 days only, to trace a fault), and sends the operations group one table: on Sunday at 11:10 the extra homework and weekly plans, on Monday at 13:10 the homework statistics, lesson reports and recordings. When a class has something missing he checks once more at 20:00 that day. The management can ask at any time. He reminds and tags no teacher.",
  },
  source: ["BS-9"],
  defaultMode: "auto",
  managementOnly: true,
  settings: {
    schema: postCheckSettingsSchema,
    defaults: POST_CHECK_DEFAULTS,
    fields: {
      "homework.weekday": { labelVi: "Hạn đưa bài tập bổ trợ và kế hoạch tuần: thứ (1 = thứ 2 … 7 = Chủ nhật)", labelEn: "Limit of the extra homework and the weekly plan: weekday (1 = Monday … 7 = Sunday)", edit: "page" },
      "homework.by": { labelVi: "Hạn đưa bài tập bổ trợ và kế hoạch tuần: giờ", labelEn: "Limit of the extra homework and the weekly plan: time", edit: "page" },
      "results.weekday": { labelVi: "Hạn đưa thống kê bài tập của tuần trước: thứ (1 = thứ 2 … 7 = Chủ nhật)", labelEn: "Limit of last week's homework statistics: weekday (1 = Monday … 7 = Sunday)", edit: "page" },
      "results.by": { labelVi: "Hạn đưa thống kê bài tập của tuần trước: giờ", labelEn: "Limit of last week's homework statistics: time", edit: "page" },
      afterMinutes: { labelVi: "Gửi bảng kiểm tra sau hạn bao nhiêu phút", labelEn: "Minutes after the limit at which the table is sent", edit: "page" },
      again: { labelVi: "Giờ kiểm tra lại trong ngày khi còn lớp thiếu", labelEn: "Time of the second check of the day when a class has something missing", edit: "page" },
      "report.onTimeHours": { labelVi: "Báo cáo buổi học là kịp thời trong bao nhiêu giờ sau buổi học", labelEn: "Hours after the lesson within which its report is on time", edit: "page" },
      "report.fairHours": { labelVi: "Báo cáo buổi học là tương đối kịp thời trong bao nhiêu giờ sau buổi học", labelEn: "Hours after the lesson within which its report is fairly on time", edit: "page" },
    },
  },
  actions: postCheckActions,
  observers: postCheckObservers,
  jobs: postCheckJobs,
  intents: [],
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: postCheckMigrations,
});

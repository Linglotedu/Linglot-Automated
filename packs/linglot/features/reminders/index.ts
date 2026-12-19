import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { remindersActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { remindersJobs } from "./jobs.js";
import { remindersMigrations } from "./migrations.js";
import { remindersObservers } from "./observers.js";
import { REMINDERS_DEFAULTS, remindersSettingsSchema } from "./settings.js";

export { REMINDERS_DEFAULTS, remindersSettingsSchema, type RemindersSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "reminder-deadline.md")));

/**
 * Reminders in a class's main group: on Saturday afternoon the homework deadline with what the week's plan required (Điều 14.2),
 * and, for a new class only, the evening before each lesson and an hour before it (Quy trình giáo viên 5). Each post is skipped when a
 * person already did it or its time has passed, and goes only to a class that has exactly one main group.
 */
export const reminders = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Nhắc hạn nộp bài và buổi học", en: "Homework and lesson reminders" },
  description: {
    vi: "Chiều thứ 7 (17:00) Linglot nhắc nhóm chính của từng lớp hạn cuối nộp bài, kèm các bài kế hoạch tuần đã yêu cầu nếu kế hoạch đã được đăng. Với lớp mới (bắt đầu chưa quá 4 tuần), 20:00 tối trước buổi học Linglot nhắc lớp ngày mai có học, và 1 tiếng trước giờ học nhắc buổi học sắp bắt đầu. Nếu một người trong ban của lớp đã tự nhắc thì Linglot không nhắc nữa; quá giờ đóng (20:00, 21:00) thì bỏ, không nhắc muộn; buổi học bị hủy hoặc đổi giờ không được nhắc theo giờ cũ. Lớp không có đúng một nhóm chính thì không đăng gì và báo ban quản lý.",
    en: "On Saturday afternoon (17:00) Linglot reminds each class's main group of the homework deadline, listing what the week's plan required once the plan was posted. For a new class (started no more than 4 weeks ago) it reminds the class at 20:00 the evening before a lesson that there is a lesson tomorrow, and an hour before it that the lesson starts soon. If a staff member of the class already posted the reminder, Linglot does not; past the closing time (20:00, 21:00) it does not post late; a cancelled or moved lesson is not reminded at its old time. A class without exactly one main group gets nothing and the management is told.",
  },
  source: ["Điều 14.2", "Quy trình trợ giảng 5", "Quy trình giáo viên 5"],
  defaultMode: "shadow",
  settings: {
    schema: remindersSettingsSchema,
    defaults: REMINDERS_DEFAULTS,
    fields: {
      "deadlineAt.weekday": { labelVi: "Thứ nhắc hạn cuối nộp bài (1 = thứ 2 … 6 = thứ 7, 7 = Chủ nhật)", labelEn: "Weekday of the homework deadline reminder (1 = Monday … 7 = Sunday)", edit: "page" },
      "deadlineAt.at": { labelVi: "Giờ nhắc hạn cuối nộp bài", labelEn: "Time of the homework deadline reminder", edit: "page" },
      deadlineUntil: { labelVi: "Giờ hết hạn nhắc hạn cuối nộp bài (sau giờ này không nhắc nữa)", labelEn: "Time the deadline reminder closes (nothing is posted after it)", edit: "page" },
      newClassWeeks: { labelVi: "Số tuần kể từ ngày bắt đầu lớp vẫn được nhắc buổi học (lớp mới)", labelEn: "Weeks after a class starts during which its lessons are reminded (new class)", edit: "page" },
      dayBeforeAt: { labelVi: "Giờ nhắc buổi học ngày mai (tối hôm trước)", labelEn: "Time of the evening-before lesson reminder", edit: "page" },
      dayBeforeUntil: { labelVi: "Giờ hết hạn nhắc buổi học ngày mai", labelEn: "Time the evening-before reminder closes", edit: "page" },
      soonBeforeMin: { labelVi: "Số phút trước giờ học nhắc buổi học sắp bắt đầu", labelEn: "Minutes before the lesson when the starts-soon reminder is posted", edit: "page" },
    },
  },
  actions: remindersActions,
  observers: remindersObservers,
  jobs: remindersJobs,
  intents: [],
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: remindersMigrations,
});

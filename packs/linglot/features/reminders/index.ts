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
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "reminder-session-soon.md")));

/**
 * One line in a class's main group 30 minutes before every lesson (BS-1 §6, §13). Skipped once the lesson has started, and
 * only for a class that has exactly one confirmed main group.
 */
export const reminders = defineFeature({
  id: FEATURE_ID,
  version: "2.0.0",
  title: { vi: "Nhắc lịch học", en: "Lesson reminders" },
  description: {
    vi: "Trước mỗi buổi học 30 phút, Vinh nhắc nhóm chính của lớp một câu: “Các em nhớ lịch học hôm nay nhé!”. Buổi đã hủy, đã đổi giờ hoặc nằm trong đợt nghỉ thì không nhắc; đã đến giờ học thì không nhắc muộn. Lớp không có đúng một nhóm chính đã xác nhận thì không đăng gì và báo ban quản lý.",
    en: "Thirty minutes before every lesson Vinh reminds the class's main group in one line. A cancelled or moved lesson, or one inside a break, gets no reminder, and nothing is posted once the lesson has started. A class without exactly one confirmed main group gets nothing and the management is told.",
  },
  source: ["BS-1"],
  defaultMode: "shadow",
  settings: {
    schema: remindersSettingsSchema,
    defaults: REMINDERS_DEFAULTS,
    fields: {
      soonBeforeMin: { labelVi: "Số phút trước giờ học thì nhắc lớp", labelEn: "Minutes before the lesson when the class is reminded", edit: "page" },
    },
  },
  actions: remindersActions,
  observers: remindersObservers,
  jobs: remindersJobs,
  intents: [],
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: remindersMigrations,
});

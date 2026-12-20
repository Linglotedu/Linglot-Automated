import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { classWatchActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { classWatchIntents } from "./intents.js";
import { classWatchJobs } from "./jobs.js";
import { classWatchMigrations } from "./migrations.js";
import { classWatchObservers } from "./observers.js";
import { CLASS_WATCH_DEFAULTS, classWatchSettingsSchema } from "./settings.js";

export { CLASS_WATCH_DEFAULTS, classWatchSettingsSchema, type ClassWatchSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "rotation.md")));

/**
 * Class watch (feature architecture §6.4, §6.5; Phase 4 plan, Task 3): the GV's weekly hand-graded turn (Điều 7.4: one
 * student a week in turn, new students first, paused students skipped; Phase 3's grading holds that student's work out
 * of the batch; a turn not done when the week closes is a fact for BQL) and the first two weeks of new students (Điều
 * 7.5, 12.3: one line a day to the GV). Everything goes to staff.
 */
export const classWatch = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Lượt chấm tay và học viên mới", en: "Hand-graded turn and new students" },
  description: {
    vi: "Sáng thứ 2 lúc 08:00, giáo viên nhận tin riêng tên học viên tuần này mình chấm tay thay trợ giảng (Điều 7.4): lần lượt từng bạn, bạn mới trước, bạn đang tạm dừng thì bỏ qua; bài của bạn đó không vào lượt duyệt. Nhập điểm cho bạn đó hoặc nhắn “đã chấm Minh rồi” là xong; tuần khóa mà chưa xong thì ghi nhận cho ban quản lý (trừ khi bạn đó không nộp gì). Học viên mới trong 2 tuần đầu (Điều 7.5, 12.3): mỗi tối 20:00 giáo viên nhận một tin: đã nộp bài chưa, gia đình đã nhắn chưa, buổi gần nhất có đi học không; ngày không có học viên mới thì không gửi.",
    en: "On Monday at 08:00 the GV gets a direct message naming this week's student to grade by hand instead of the TA (Điều 7.4): each student in turn, new students first, paused students skipped; that student's work stays out of the batch. Entering their score or saying “I graded Minh” marks it done; a turn not done when the week closes is a fact for the management (unless the student handed in nothing). New students in their first two weeks (Điều 7.5, 12.3): at 20:00 each day the GV gets one message: work handed in, the family writing, the last lesson attended; nothing on a day with no new student.",
  },
  source: ["Điều 7.4", "Điều 7.5", "Điều 12.3"],
  defaultMode: "shadow",
  settings: {
    schema: classWatchSettingsSchema,
    defaults: CLASS_WATCH_DEFAULTS,
    fields: {
      "rotation.weekday": { labelVi: "Ngày báo lượt chấm tay (1 = thứ 2 … 7 = chủ nhật)", labelEn: "Day of the hand-graded turn message (1 = Monday … 7 = Sunday)", edit: "page" },
      "rotation.at": { labelVi: "Giờ báo lượt chấm tay", labelEn: "Time of the hand-graded turn message", edit: "page" },
      "rotation.until": { labelVi: "Quá giờ này thì không báo lượt nữa", labelEn: "No turn message after this time", edit: "page" },
      "rotation.newDays": { labelVi: "Học viên mới được chọn trước trong bấy nhiêu ngày đầu", labelEn: "New students are picked first for this many days", edit: "page" },
      "rotation.lapse": { labelVi: "Tuần khóa mà chưa chấm xong lượt thì ghi nhận cho ban quản lý", labelEn: "A turn not done when the week closes is a fact for the management", edit: "page" },
      "newStudents.days": { labelVi: "Theo dõi học viên mới trong bấy nhiêu ngày", labelEn: "Days new students are followed", edit: "page" },
      "newStudents.at": { labelVi: "Giờ gửi tin học viên mới cho giáo viên", labelEn: "Time of the new-students message", edit: "page" },
      "newStudents.until": { labelVi: "Quá giờ này thì không gửi tin học viên mới", labelEn: "No new-students message after this time", edit: "page" },
    },
  },
  actions: classWatchActions,
  observers: classWatchObservers,
  jobs: classWatchJobs,
  intents: classWatchIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: classWatchMigrations,
});

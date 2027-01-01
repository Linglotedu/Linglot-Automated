import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { handMarkedActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { handMarkedJobs } from "./jobs.js";
import { handMarkedMigrations } from "./migrations.js";
import { handMarkedObservers } from "./observers.js";
import { HAND_MARKED_DEFAULTS, handMarkedSettingsSchema } from "./settings.js";

export { HAND_MARKED_DEFAULTS, handMarkedSettingsSchema, type HandMarkedSettings } from "./settings.js";
export { HandMarked } from "./store.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "announce.md")));

/**
 * Each week the class's teacher marks one or two students' Workbook by hand (Điều 7.4), in rotation, new students first. Vinh tells
 * the teacher group on Monday whose it is, and counts it done when the teacher's marked pictures or marks come.
 */
export const handMarked = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Giáo viên chấm tay mỗi tuần", en: "Weekly hand marking" },
  description: {
    vi: "Mỗi tuần giáo viên tự chấm tay Workbook của một bạn trong lớp (có thể hai), lần lượt từng bạn, bạn mới trước, bạn tạm dừng thì bỏ qua (Điều 7.4). Sáng thứ 2 Vinh nhắn trong nhóm giáo viên của lớp, gắn tên giáo viên chính, nói tuần này là bạn nào. Giáo viên gửi ảnh bài đã chấm vào nhóm riêng của bạn đó hoặc nhập điểm thì Vinh ghi là xong; bài đã nộp mà chưa chấm thì Vinh nhắc trong tin chấm bài tối thứ 7. Giáo viên hoặc ban quản lý nói “tuần này chị chấm bạn Minh” để đổi. Bật thêm cài đặt thì tuần khóa mà chưa chấm được ghi một việc cho ban quản lý.",
    en: "Each week the teacher marks one student's Workbook by hand (or two), in turn, new students first, paused students skipped (Điều 7.4). On Monday morning Vinh tells the class's teachers' group, tagging the main teacher, who it is this week. When the teacher sends the marked pages to that student's private group or enters the score, Vinh notes it as done; work that was handed in and is not marked is asked for in the reminder of Saturday evening. The teacher or the management says “this week I mark Minh” to change it. With a setting switched on, a week that closes without it is recorded for the management.",
  },
  source: ["Điều 7.4"],
  defaultMode: "shadow",
  settings: {
    schema: handMarkedSettingsSchema,
    defaults: HAND_MARKED_DEFAULTS,
    fields: {
      perWeek: { labelVi: "Số bạn giáo viên chấm tay mỗi tuần", labelEn: "Students the teacher marks by hand each week", edit: "page" },
      weekday: { labelVi: "Ngày báo bạn chấm tay (1 = thứ 2 … 7 = chủ nhật)", labelEn: "Day of the hand-marking message (1 = Monday … 7 = Sunday)", edit: "page" },
      at: { labelVi: "Giờ báo bạn chấm tay", labelEn: "Time of the hand-marking message", edit: "page" },
      until: { labelVi: "Quá giờ này thì không báo nữa", labelEn: "No message after this time", edit: "page" },
      newDays: { labelVi: "Học viên mới được chọn trước trong bấy nhiêu ngày đầu", labelEn: "New students are picked first for this many days", edit: "page" },
      lapse: { labelVi: "Tuần khóa mà chưa chấm tay thì ghi nhận cho ban quản lý", labelEn: "A week that closes without the hand marking is a fact for the management", edit: "page" },
    },
  },
  actions: handMarkedActions,
  observers: handMarkedObservers,
  jobs: handMarkedJobs,
  intents: [],
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: handMarkedMigrations,
});

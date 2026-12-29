import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";
import { teacherWatchJobs } from "./jobs.js";
import { teacherWatchMigrations } from "./migrations.js";
import { teacherWatchObservers } from "./observers.js";
import { WATCH_DEFAULTS, watchSettingsSchema } from "./settings.js";

export { WATCH_DEFAULTS, watchSettingsSchema, type WatchSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "watch-link-nudge.md")));

/**
 * Reminds a class's teachers, in their own group, of what a lesson and a week need of them: the lesson link, the report and its
 * recording, the class file, the marking; and follows up everything any feature asked of a teacher (`teacherTasks`).
 */
export const teacherWatch = defineFeature({
  id: FEATURE_ID,
  version: "2.0.0",
  title: { vi: "Nhắc việc giáo viên", en: "Teacher reminders" },
  description: {
    vi: "Vinh nhắc trong nhóm giáo viên của từng lớp, gắn thẻ người phụ trách: 5 phút trước giờ học chưa có link phòng học; 1 giờ sau buổi học chưa có báo cáo; báo cáo thiếu link record, sai ngày hoặc sai số buổi; sáng hôm sau file lớp chưa có báo cáo hay điểm danh; 21:30 thứ 7 còn bài chưa chấm. Sau 1 giờ chưa thấy thả tim hay trả lời thì hỏi đã nhận được tin chưa; việc chưa làm thì nhắc lại sau 8 giờ, thêm 2 giờ nữa thì báo nhóm vận hành. Không nhắc lại từ 22:30 đến 7:00. Link và báo cáo muộn vẫn được ghi lại cho ban quản lý.",
    en: "Vinh reminds each class's teachers in their own group, tagging the one responsible: no lesson link 5 minutes before the lesson; no report 1 hour after it; a report without its recording link, or with a wrong date or lesson number; the class file without the report or the attendance the next morning; work still unmarked on Saturday at 21:30. With no heart or reply after 1 hour he asks whether the message was seen; work still undone is asked for again after 8 hours, and 2 hours later the operations group is told. Nothing is repeated from 22:30 to 07:00. Late links and reports are still noted for the management.",
  },
  source: ["BS-1", "Quy trình giáo viên 1", "Quy trình giáo viên 3", "Quy trình giáo viên 7", "Điều 22", "Điều 19"],
  defaultMode: "shadow",
  // The morning check reads the class sheets; it never writes them.
  secrets: ["GOOGLE_SA_JSON"],
  hosts: ["oauth2.googleapis.com", "sheets.googleapis.com"],
  settings: {
    schema: watchSettingsSchema,
    defaults: WATCH_DEFAULTS,
    fields: {
      linkAlertBeforeMin: { labelVi: "Số phút trước giờ học nhắc giáo viên khi chưa có link phòng học", labelEn: "Minutes before the lesson when the teachers are reminded if there is no lesson link", edit: "page" },
      "beforeLesson.min": { labelVi: "Số phút trước giờ học nhắc giáo viên trong nhóm giáo viên", labelEn: "Minutes before the lesson when the teacher is reminded in the teachers' group", edit: "page" },
      "beforeLesson.every": { labelVi: "Nhắc giáo viên trước mọi buổi dạy (tắt: chỉ buổi có học viên mới, lớp mới)", labelEn: "Remind the teacher before every lesson (off: only of a new student or class)", edit: "page" },
      "beforeLesson.first": { labelVi: "Số buổi đầu nhắc giáo viên theo dõi học viên mới, lớp mới (0 = không nhắc)", labelEn: "First lessons in which a new student or class is watched (0 = none)", edit: "page" },
      reportNudgeAfterMin: { labelVi: "Số phút sau buổi học nhắc giáo viên gửi báo cáo", labelEn: "Minutes after the lesson when the teachers are reminded of the report", edit: "page" },
      reportLateAfterMin: { labelVi: "Số phút sau buổi học thì báo cáo tính là muộn (ghi lại cho ban quản lý)", labelEn: "Minutes after the lesson when the report counts as late (noted for the management)", edit: "page" },
      recordingWaitMin: { labelVi: "Số phút chờ link record sau khi báo cáo lên nhóm", labelEn: "Minutes to wait for the recording link after the report", edit: "page" },
      "markingAt.weekday": { labelVi: "Thứ nhắc giáo viên chấm bài (1 = thứ 2 … 6 = thứ 7, 7 = Chủ nhật)", labelEn: "Weekday of the marking reminder (1 = Monday … 7 = Sunday)", edit: "page" },
      "markingAt.at": { labelVi: "Giờ nhắc giáo viên chấm bài", labelEn: "Time of the marking reminder", edit: "page" },
      sheetCheckAt: { labelVi: "Giờ kiểm tra file lớp mỗi sáng", labelEn: "Time the class files are checked each morning", edit: "page" },
      seenAfterMin: { labelVi: "Số phút chưa thả tim hoặc trả lời thì hỏi đã nhận được tin chưa", labelEn: "Minutes without a heart or a reply before asking whether the message was seen", edit: "page" },
      remindAfterMin: { labelVi: "Số phút sau khi nhờ mà việc chưa làm thì nhắc lại", labelEn: "Minutes after the request when undone work is asked for again", edit: "page" },
      escalateAfterMin: { labelVi: "Số phút sau lần nhắc lại thì báo nhóm vận hành", labelEn: "Minutes after that reminder when the operations group is told", edit: "page" },
      asked: { labelVi: "Zalo của người được nhắc thay giáo viên chính (đặt riêng cho lớp)", labelEn: "Zalo id of the person asked in the main teacher's place (set for one class)", edit: "readonly" },
      quietFrom: { labelVi: "Không nhắc lại giáo viên từ giờ này", labelEn: "Nothing is repeated to teachers from this time", edit: "page" },
      quietUntil: { labelVi: "Được nhắc lại giáo viên từ giờ này", labelEn: "Teachers may be reminded again from this time", edit: "page" },
    },
  },
  actions: [],
  observers: teacherWatchObservers,
  jobs: teacherWatchJobs,
  intents: [],
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: teacherWatchMigrations,
});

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
    vi: "Vinh nhắc trong nhóm giáo viên của từng lớp, gắn thẻ người phụ trách. Trước mỗi buổi học 15 phút: nhắc chuẩn bị vào lớp, kèm bạn nào đã xin nghỉ; 5 phút trước giờ học chưa có link phòng học (Zoom) thì nhắc gửi. Sau buổi học 1 giờ chưa có báo cáo, báo cáo thiếu link record, sai ngày hoặc sai số buổi, hay sáng hôm sau file lớp chưa có báo cáo, điểm danh thì nhắc; 21:30 thứ 7 nhắc bài thầy cô còn chưa chấm. Lớp có học viên mới: gửi giáo viên các bước đón bạn (chào, gửi tài liệu và file sách, buổi đầu giữ lại 5 phút để hướng dẫn nộp bài), nhắc để ý bạn đó 3 buổi đầu, rồi hỏi ai học chính thức; lớp mới mở thì để ý cả lớp 3 buổi đầu. Sau 1 giờ chưa ai thả tim hay trả lời thì hỏi đã nhận được tin chưa; việc chưa làm thì nhắc lại sau 8 giờ, thêm 2 giờ nữa thì báo nhóm vận hành. Không nhắc lại từ 22:30 đến 7:00.",
    en: "Vinh reminds each class's teachers in their own group, tagging the one responsible. 15 minutes before every lesson: that it is about to start, and who asked to be away; no lesson link (Zoom) 5 minutes before it is asked for. No report 1 hour after the lesson, a report without its recording link or with a wrong date or lesson number, or the class file without report and attendance the next morning: he reminds; on Saturday at 21:30 of work the teachers have not marked. A new student in the class: he sends the teacher the steps (welcome, materials and book files, 5 minutes after the first lesson on how to hand in), has them watch the student for three lessons and then asks who stays; of a newly opened class the whole class is watched. With no heart or reply after 1 hour he asks whether the message was seen; work still undone is asked for again after 8 hours, and 2 hours later the operations group is told. Nothing is repeated from 22:30 to 07:00.",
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

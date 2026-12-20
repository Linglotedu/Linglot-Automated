import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";
import { teacherWatchActions } from "./actions.js";
import { teacherWatchIntents } from "./intents.js";
import { teacherWatchJobs } from "./jobs.js";
import { teacherWatchMigrations } from "./migrations.js";
import { teacherWatchObservers } from "./observers.js";
import { WATCH_DEFAULTS, watchSettingsSchema } from "./settings.js";

export { WATCH_DEFAULTS, watchSettingsSchema, type WatchSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "watch-link-nudge.md")));

/**
 * Watches the GV's steps around each lesson: the Zoom link (T−15 DM, T−5 alert), the lesson report with the Workbook
 * (end + 2 h DM, end + 3 h fact), with facts for BQL, and the next morning the class sheet (GV-7: offer to fill on "ok").
 */
export const teacherWatch = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Theo dõi việc của giáo viên", en: "Teacher checks" },
  description: {
    vi: "Xem GV đã gửi link phòng học vào nhóm chính trước giờ học chưa (15 phút trước chưa có thì nhắn riêng GV, 5 phút trước vẫn chưa có thì báo ban quản lý) và đã gửi báo cáo buổi học kèm Workbook chưa (2 giờ sau buổi học chưa có thì nhắn riêng GV; thiếu link record, Workbook hay dòng chưa đọc được thì nhắn GV một tin). Sáng hôm sau, bảng tính lớp thiếu khối báo cáo hay điểm danh của buổi học thì Linglot hỏi GV có muốn điền giúp từ báo cáo không, và chỉ ghi khi GV trả lời \"ok\". Việc làm muộn được ghi lại để ban quản lý xem.",
    en: "Checks that the GV posted the lesson link in the main group before the lesson (none 15 minutes before: a direct message to the GV; still none 5 minutes before: the management is alerted) and the lesson report with the Workbook after it (none 2 hours after the lesson: a direct message to the GV; a missing recording link, Workbook or unreadable line: one message to the GV). The next morning, when the class sheet lacks the lesson's report block or attendance, Linglot offers the GV to fill it from the report and writes only on the GV's \"ok\". Late steps are noted for the management.",
  },
  source: ["Quy trình giáo viên 1", "Quy trình giáo viên 3", "Quy trình giáo viên 4", "Quy trình giáo viên 7", "Điều 22", "Điều 19"],
  defaultMode: "shadow",
  // The morning sheet check reads the class sheets, and writes them after the GV's "ok" (GV-7).
  secrets: ["GOOGLE_SA_JSON"],
  hosts: ["oauth2.googleapis.com", "sheets.googleapis.com"],
  settings: {
    schema: watchSettingsSchema,
    defaults: WATCH_DEFAULTS,
    fields: {
      linkNudgeBeforeMin: { labelVi: "Số phút trước giờ học nhắn riêng GV khi chưa có link phòng học", labelEn: "Minutes before the lesson when the GV is messaged if there is no lesson link", edit: "page" },
      linkAlertBeforeMin: { labelVi: "Số phút trước giờ học báo ban quản lý khi vẫn chưa có link phòng học", labelEn: "Minutes before the lesson when the management is alerted if there is still no lesson link", edit: "page" },
      // Read-only until cô Hà answers F-8 (a fixed Zoom link per class): it sends to a main group.
      postFixedLinkAtT5: { labelVi: "Gửi link phòng học cố định của lớp vào nhóm chính khi GV chưa gửi", labelEn: "Post the class's fixed lesson link to the main group when the GV has not", edit: "readonly" },
      reportNudgeAfterMin: { labelVi: "Số phút sau giờ học nhắc GV gửi báo cáo buổi học", labelEn: "Minutes after the lesson when the GV is reminded of the lesson report", edit: "page" },
      reportLateAfterMin: { labelVi: "Số phút sau giờ học thì báo cáo buổi học tính là muộn", labelEn: "Minutes after the lesson when the lesson report counts as late", edit: "page" },
      sheetCheckAt: { labelVi: "Giờ kiểm tra bảng tính lớp mỗi sáng", labelEn: "Time the class sheets are checked each morning", edit: "page" },
    },
  },
  actions: teacherWatchActions,
  observers: teacherWatchObservers,
  jobs: teacherWatchJobs,
  intents: teacherWatchIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: teacherWatchMigrations,
});

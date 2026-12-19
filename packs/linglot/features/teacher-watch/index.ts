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

/** Watches the GV's steps around each lesson: the Zoom link (T−15 DM to the GV, T−5 alert to BQL), with facts for BQL. */
export const teacherWatch = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Theo dõi việc của giáo viên", en: "Teacher checks" },
  description: {
    vi: "Xem GV đã gửi link Zoom vào nhóm chính trước giờ học chưa: 15 phút trước giờ học chưa có thì nhắn riêng GV, 5 phút trước vẫn chưa có thì báo ban quản lý; link gửi muộn được ghi lại để ban quản lý xem.",
    en: "Checks that the GV posted the Zoom link in the main group before the lesson: none 15 minutes before, the GV gets a direct message; still none 5 minutes before, the management is alerted; a late link is noted for the management.",
  },
  source: ["Quy trình giáo viên 1", "Điều 22"],
  defaultMode: "shadow",
  settings: {
    schema: watchSettingsSchema,
    defaults: WATCH_DEFAULTS,
    fields: {
      linkNudgeBeforeMin: { labelVi: "Số phút trước giờ học nhắn riêng GV khi chưa có link Zoom", labelEn: "Minutes before the lesson when the GV is messaged if there is no Zoom link", edit: "page" },
      linkAlertBeforeMin: { labelVi: "Số phút trước giờ học báo ban quản lý khi vẫn chưa có link Zoom", labelEn: "Minutes before the lesson when the management is alerted if there is still no Zoom link", edit: "page" },
      // Read-only until cô Hà answers F-8 (a fixed Zoom link per class): it sends to a main group.
      postFixedLinkAtT5: { labelVi: "Gửi link Zoom cố định của lớp vào nhóm chính khi GV chưa gửi", labelEn: "Post the class's fixed Zoom link to the main group when the GV has not", edit: "readonly" },
      reportNudgeAfterMin: { labelVi: "Số phút sau giờ học nhắc GV gửi báo cáo buổi học", labelEn: "Minutes after the lesson when the GV is reminded of the lesson report", edit: "page" },
      reportLateAfterMin: { labelVi: "Số phút sau giờ học thì báo cáo buổi học tính là muộn", labelEn: "Minutes after the lesson when the lesson report counts as late", edit: "page" },
      sheetCheckAt: { labelVi: "Giờ kiểm tra bảng tính lớp mỗi sáng", labelEn: "Time the class sheets are checked each morning", edit: "page" },
    },
  },
  actions: [],
  observers: teacherWatchObservers,
  jobs: teacherWatchJobs,
  intents: [],
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: teacherWatchMigrations,
});

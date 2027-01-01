import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { timetableActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { timetableIntents } from "./intents.js";
import { timetableJobs } from "./jobs.js";
import { timetableMigrations } from "./migrations.js";
import { TIMETABLE_DEFAULTS, timetableSettingsSchema } from "./settings.js";

export { TIMETABLE_DEFAULTS, timetableSettingsSchema, type TimetableSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "timetable-preview.md")));

/** Classes and their timetables: lesson times, cancelled lessons, breaks, GV, TA, Zoom link and sheet, by approved command. */
export const classesTimetable = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Lịch học các lớp", en: "Class timetables" },
  description: {
    vi: "Giữ lịch học của từng lớp (giờ học, buổi nghỉ, đợt nghỉ, GV, TA, link phòng học) theo lời ban quản lý (giáo viên của lớp thì hủy hay dời được từng buổi), đổi là có hiệu lực ngay và tự sửa tab KẾ HOẠCH cho khớp (không phải giáo viên của lớp đổi thì báo nhóm giáo viên), và lập sẵn các buổi học 14 ngày tới.",
    en: "Keeps each class's timetable (lesson times, cancelled lessons, breaks, GV, TA, lesson link) as the management says (the class's teacher may call off or move a single lesson); a change counts at once and the KẾ HOẠCH tab is corrected to match (the teachers' group is told when somebody else than its teacher changed it). Lays out the sessions of the next 14 days.",
  },
  source: ["Điều 10.1", "Điều 8"],
  defaultMode: "shadow",
  settings: {
    schema: timetableSettingsSchema,
    defaults: TIMETABLE_DEFAULTS,
    fields: {
      generateAt: { labelVi: "Giờ lập lịch các buổi học mỗi đêm", labelEn: "Time the coming sessions are laid out each night", edit: "page" },
      ownTab: { labelVi: "Tên tab riêng của Vinh trong file theo dõi của lớp", labelEn: "Name of Vinh's own tab in a class's file", edit: "page" },
      writePeopleTabs: { labelVi: "Cho Vinh ghi vào các tab của giáo viên trong file lớp (KẾ HOẠCH, danh sách); không đè lên ô người ta đã gõ", labelEn: "Let Vinh write in the teachers' tabs of the class's file (KẾ HOẠCH, the student list)", edit: "confirm" },
    },
  },
  actions: timetableActions,
  observers: [],
  jobs: timetableJobs,
  intents: timetableIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: timetableMigrations,
});

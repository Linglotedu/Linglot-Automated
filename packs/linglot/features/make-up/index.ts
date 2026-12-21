import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { makeUpActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { makeUpIntents } from "./intents.js";
import { makeUpJobs } from "./jobs.js";
import { makeUpMigrations } from "./migrations.js";
import { makeUpObservers } from "./observers.js";
import { MAKE_UP_DEFAULTS, makeUpSettingsSchema } from "./settings.js";

export { MAKE_UP_DEFAULTS, makeUpSettingsSchema, type MakeUpSettings } from "./settings.js";
export { FEATURE_ID } from "./engine.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "ask.md")));

/**
 * Children who were not in class (BS-1 §12, §14). Two lessons missed in a row: the management is asked how many make-up lessons to
 * give; only their order reaches the teachers, who are reminded until the lessons are given. Every absent child gets the recording,
 * the content and the homework in their own private group. A child ill with no end: the teachers are asked whether they are back.
 */
export const makeUp = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Em vắng và kèm bù", en: "Absent students and make-up lessons" },
  description: {
    vi: "Học sinh nghỉ 2 buổi liền (theo báo cáo, tab DANH SÁCH hoặc tin của gia đình) thì Vinh hỏi nhóm vận hành, kèm nội dung từng buổi và số buổi kèm đề xuất. Cô Hà hoặc cô Hiền chốt số buổi thì Vinh mới giao nhóm giáo viên của lớp, rồi nhắc vào thứ 2 và 3 ngày một lần cho đến khi giáo viên báo đã kèm xong. Nghỉ 1 buổi thì không hỏi. Sáng hôm sau buổi học, em vắng nhận link record, nội dung và bài về nhà trong nhóm riêng đã bật. Em nghỉ ốm quá 7 ngày thì Vinh hỏi nhóm giáo viên em đi học lại chưa.",
    en: "A student who missed two lessons in a row (by the report, the DANH SÁCH tab or a family's message) is put to the operations group, with what each lesson was about and a proposed number of make-up lessons. Only once the management gives the number does Vinh ask the class's teacher group, and he reminds them on Mondays and every 3 days until the lessons are given. One absence is never asked about. The morning after a lesson, an absent child gets the recording, the content and the homework in their switched-on private group. After 7 days of illness Vinh asks the teacher group whether the child is back.",
  },
  source: ["BS-1"],
  defaultMode: "shadow",
  settings: {
    schema: makeUpSettingsSchema,
    defaults: MAKE_UP_DEFAULTS,
    fields: {
      absences: { labelVi: "Nghỉ liền mấy buổi thì đề xuất kèm bù", labelEn: "Lessons missed in a row before a make-up lesson is proposed", edit: "page" },
      checkAt: { labelVi: "Giờ xem điểm danh mỗi sáng", labelEn: "Time of the daily look at the attendance", edit: "page" },
      remindAt: { labelVi: "Giờ nhắc các buổi kèm chưa dạy", labelEn: "Time of the reminder about make-up lessons not given", edit: "page" },
      remindEveryDays: { labelVi: "Nhắc lại buổi kèm chưa dạy sau mấy ngày (ngoài sáng thứ 2)", labelEn: "Days between reminders about lessons not given (besides Monday)", edit: "page" },
      lessonAt: { labelVi: "Giờ gửi record và bài cho em vắng, hôm sau buổi học", labelEn: "Time an absent child is sent the lesson, the day after", edit: "page" },
      backEveryDays: { labelVi: "Em nghỉ ốm bao nhiêu ngày thì hỏi giáo viên em đi học lại chưa", labelEn: "Days of illness after which the teachers are asked whether the child is back", edit: "page" },
    },
  },
  actions: makeUpActions,
  observers: makeUpObservers,
  jobs: makeUpJobs,
  intents: makeUpIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: makeUpMigrations,
});

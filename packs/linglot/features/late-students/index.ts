import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { lateStudentsActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { lateStudentsJobs } from "./jobs.js";
import { lateStudentsMigrations } from "./migrations.js";
import { lateStudentsObservers } from "./observers.js";
import { LATE_STUDENTS_DEFAULTS, lateStudentsSettingsSchema } from "./settings.js";

export { FEATURE_ID } from "./engine.js";
export { LATE_STUDENTS_DEFAULTS, lateStudentsSettingsSchema, type LateStudentsSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "late-notify.md")));

/**
 * Understands (the model reads them) what teachers write about absent and late students in GV LINGLOT ONLINE (and writes nothing there) and tells the absent or late child at once, in their
 * own private group, with today's room link. Stops when the child joins; a reason from the family, or 10 minutes of silence, goes to the
 * class's teacher group; a name it is not sure of is asked there, never guessed.
 */
export const lateStudents = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Nhắc học sinh vắng, vào muộn", en: "Late and absent students" },
  description: {
    vi: "Giáo viên báo em vắng hoặc vào muộn trong nhóm GV LINGLOT ONLINE hoặc nhóm giáo viên của lớp (ví dụ \"B2.11 vắng Minh ạ\") thì Linglot nhắn ngay vào nhóm riêng của em đó, kèm link học hôm nay. Linglot chỉ đọc nhóm GV LINGLOT ONLINE, không bao giờ viết vào đó. Em có phép hoặc đã vào rồi thì không nhắn. Em hoặc gia đình trả lời lý do, hoặc 10 phút không ai trả lời, thì Linglot báo nhóm giáo viên của lớp; trả lời sau đó vẫn được chuyển. Tên không chắc (hai bạn cùng tên, hoặc không thấy trong lớp) thì hỏi nhóm giáo viên, không đoán. Trước giờ học 15 phút, Linglot báo nhóm giáo viên những bạn đã xin nghỉ. Chỉ nhắn nhóm riêng đã bật.",
    en: "When a teacher reports a student absent or late in GV LINGLOT ONLINE or in the class's teacher group (for example \"B2.11 vắng Minh ạ\"), Linglot writes at once in that student's private group with today's lesson link. It only reads GV LINGLOT ONLINE and never writes there. A student with leave, or one who has joined, is not written to. If the student or family answers with a reason, or nobody answers in 10 minutes, Linglot tells the class's teacher group; a later answer is passed on too. A name it is not sure of (two students with the same name, or none in the class) is asked in the teacher group, never guessed. 15 minutes before a lesson it tells the teacher group who asked to be away. It writes only to private groups that are switched on.",
  },
  source: ["BS-1"],
  defaultMode: "shadow",
  settings: {
    schema: lateStudentsSettingsSchema,
    defaults: LATE_STUDENTS_DEFAULTS,
    fields: {
      startsBeforeMin: { labelVi: "Số phút trước giờ học mà tin báo vắng, muộn của giáo viên bắt đầu được tính", labelEn: "Minutes before the lesson from which a teacher's absence or late message counts", edit: "page" },
      silenceMin: { labelVi: "Số phút không ai trả lời hay vào lớp thì báo nhóm giáo viên", labelEn: "Minutes without an answer or the student joining before the teacher group is told", edit: "page" },
      maxAgeMin: { labelVi: "Tin báo cũ hơn số phút này (bot tắt máy lúc đó) thì bỏ qua", labelEn: "A message older than this many minutes (the bot was down) is ignored", edit: "page" },
    },
  },
  actions: lateStudentsActions,
  observers: lateStudentsObservers,
  jobs: lateStudentsJobs,
  intents: [],
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: lateStudentsMigrations,
});

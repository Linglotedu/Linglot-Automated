import { defineFeature } from "@linglot/core";
import { scoresCaptureActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { scoresCaptureIntents } from "./intents.js";
import { scoresCaptureJobs } from "./jobs.js";
import { scoresCaptureMigrations } from "./migrations.js";
import { scoresCaptureObservers } from "./observers.js";
import { SCORES_CAPTURE_DEFAULTS, scoresCaptureSettingsSchema } from "./settings.js";

export { SCORES_CAPTURE_DEFAULTS, scoresCaptureSettingsSchema, type ScoresCaptureSettings } from "./settings.js";

/**
 * Scores of the week (feature design §4.2): TAK12 and shadowing result screenshots handed over by `submissions` are read
 * by the vision tier; what cannot be read is never a guess: the result list of the site, or the teacher, gives it. The class's
 * GV or TA types other scores ("Shadowing B2.2: Minh 95, An 80"), read back with the full names found on the class list before
 * they are saved.
 */
export const scoresCapture = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Ghi điểm bài tập", en: "Homework scores" },
  description: {
    vi: "Khi học viên gửi ảnh kết quả K12 (TAK12) hoặc Shadowing, Linglot đọc điểm trong ảnh và ghi lại để làm thống kê thứ 2 (TAK12 đúng 18/20 là Rất tốt). Ảnh không đọc được thì không đoán: chờ bảng kết quả trên trang, hoặc giáo viên điền. Giáo viên, trợ giảng gõ điểm như “Shadowing B2.2: Minh 95, An 80”; Linglot tìm tên trong danh sách lớp, đọc lại họ tên đầy đủ qua tin nhắn riêng và chỉ ghi sau khi được trả lời “ok”; tên không rõ thì hỏi lại.",
    en: "When a student sends a K12 (TAK12) or shadowing result screenshot, Linglot reads the score and keeps it for Monday's stats (18/20 in TAK12 is Rất tốt). A screenshot it cannot read is never guessed: the site's own result list, or the teacher, gives the score. Teachers and TAs type scores such as “Shadowing B2.2: Minh 95, An 80”; Linglot finds each name on the class list, reads the full names back by direct message and records them only after “ok”; an unclear name is asked.",
  },
  source: ["BS-1", "Điều 14.4", "Điều 16", "Quy trình trợ giảng 7"],
  defaultMode: "shadow",
  settings: {
    schema: scoresCaptureSettingsSchema,
    defaults: SCORES_CAPTURE_DEFAULTS,
    fields: {
      visionPages: { labelVi: "Số ảnh kết quả tối đa AI đọc cho mỗi lần nộp", labelEn: "Most result screenshots the AI reads per submission", edit: "page" },
    },
  },
  actions: scoresCaptureActions,
  observers: scoresCaptureObservers,
  jobs: scoresCaptureJobs,
  intents: scoresCaptureIntents,
  migrations: scoresCaptureMigrations,
});

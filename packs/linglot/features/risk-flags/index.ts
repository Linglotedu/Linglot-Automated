import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { riskFlagsActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { riskFlagsIntents } from "./intents.js";
import { riskFlagsJobs } from "./jobs.js";
import { riskFlagsMigrations } from "./migrations.js";
import { riskFlagsObservers } from "./observers.js";
import { RISK_FLAGS_DEFAULTS, riskFlagsSettingsSchema } from "./settings.js";

export { RISK_FLAGS_DEFAULTS, riskFlagsSettingsSchema, type RiskFlagsSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "flag-bql.md")));

/**
 * Risk flags: rules in code over what is recorded (absences from lesson reports, work
 * handed in, scores) raise a flag with dated evidence and the article. The operations group hears of the new ones of all
 * classes in one message. Whether homework was the student's own is a question for the class's teacher group, with what Vinh saw
 * and no verdict. Nothing of it ever reaches a family.
 */
export const riskFlags = defineFeature({
  id: FEATURE_ID,
  version: "2.0.0",
  title: { vi: "Theo dõi học viên cần chú ý", en: "Students to watch" },
  description: {
    vi: "Vinh tự phát hiện học viên cần chú ý từ dữ liệu đã có: vắng 3 trong 4 buổi gần nhất, 2 tuần thiếu bài, điểm Workbook hoặc mức K12 đi xuống 3 tuần liền, cả tuần không nộp bài (tuần sau vẫn không nộp thì báo lại một lần). Các bạn mới cần chú ý của mọi lớp được báo chung trong một tin vào nhóm vận hành, kèm sự việc có ngày; không bao giờ có lời nhận xét như “kém”. Bài về nhà cao hơn hẳn trên lớp thì Vinh hỏi nhóm giáo viên của lớp, nêu điều đã thấy và không kết luận. Gia đình và học viên không bao giờ thấy những tin này. (Vắng 2 buổi liền: xem tính năng Kèm bù.)",
    en: "Vinh spots students who need attention from the data already there: absent from 3 of the last 4 sessions, work missing two weeks, Workbook marks or K12 levels going down three weeks in a row, nothing handed in for a week (told once more when the next week is empty too). The operations group hears of the new ones of all classes in one message, with dated facts; never a label such as “weak”. Homework far above class work is asked about in the class's teacher group, with what he saw and no conclusion. Families and students never see any of it. (Two sessions missed in a row: see Make-up lessons.)",
  },
  source: ["BS-1", "Điều 3.2", "Điều 7.1", "Điều 11.5", "Điều 12.2"],
  defaultMode: "shadow",
  settings: {
    schema: riskFlagsSettingsSchema,
    defaults: RISK_FLAGS_DEFAULTS,
    fields: {
      window: { labelVi: "Số tuần gần nhất được xét", labelEn: "Weeks looked back over", edit: "page" },
      "absent.lastSessions": { labelVi: "Xét bao nhiêu buổi học gần nhất khi đếm buổi vắng", labelEn: "Recent sessions looked at for absences", edit: "page" },
      "absent.min": { labelVi: "Vắng từ bấy nhiêu buổi thì báo", labelEn: "Absences that raise a flag", edit: "page" },
      "absent.countExcused": { labelVi: "Buổi nghỉ gia đình đã báo vẫn tính", labelEn: "Absences the family told us about still count", edit: "page" },
      "missingWork.min": { labelVi: "Thiếu bài từ bấy nhiêu tuần thì báo", labelEn: "Weeks with work missing that raise a flag", edit: "page" },
      "missingWork.excuseNotices": { labelVi: "Tuần gia đình đã xin phép hoặc xin gia hạn thì không tính", labelEn: "A week the family excused or asked for more time does not count", edit: "page" },
      "falling.weeks": { labelVi: "Điểm đi xuống bấy nhiêu tuần liền thì báo", labelEn: "Weeks in a row going down that raise a flag", edit: "page" },
      "falling.minDrop": { labelVi: "Workbook giảm tổng cộng ít nhất (điểm)", labelEn: "Least total fall of the Workbook mark (points)", edit: "page" },
      "falling.minLevels": { labelVi: "K12 giảm tổng cộng ít nhất (mức)", labelEn: "Least total fall of the K12 level (levels)", edit: "page" },
      "checkOwnWork.gapSteps": { labelVi: "Hỏi giáo viên khi bài về nhà cao hơn trên lớp từ bấy nhiêu mức (trên 4 mức)", labelEn: "Ask the GV when homework is this many steps (of four) above class work", edit: "page" },
      autoCloseWeeks: { labelVi: "Tự bỏ theo dõi sau bấy nhiêu tuần liền ổn", labelEn: "Stop watching by itself after this many good weeks in a row", edit: "page" },
    },
  },
  actions: riskFlagsActions,
  observers: riskFlagsObservers,
  jobs: riskFlagsJobs,
  intents: riskFlagsIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: riskFlagsMigrations,
});

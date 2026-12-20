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
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "flag-gv.md")));

/**
 * Risk flags (feature architecture §6.1; Phase 4 plan, Task 2): rules in code over what Phases 1–3 record (absences from
 * lesson reports, work handed in, scores, gradings) raise a flag with dated evidence and the article; the class's GV gets a
 * direct message and BQL one line in the control group at once (Điều 12.2). A week with nothing handed in gets one neutral
 * reminder in the student's private group the next evening (Điều 11.5), never naming a flag; still nothing a week later is
 * told again. Flags never reach a family or the staff group.
 */
export const riskFlags = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Theo dõi học viên cần chú ý", en: "Students to watch" },
  description: {
    vi: "Vinh tự phát hiện học viên cần chú ý từ dữ liệu đã có: vắng 2 trong 4 buổi gần nhất, 2 tuần thiếu bài, điểm Workbook hoặc mức K12 đi xuống 3 tuần liền, cả tuần không nộp bài, bài về nhà cao hơn hẳn trên lớp hoặc giống hệt bài bạn khác. Mỗi lần có học viên mới cần chú ý, giáo viên của lớp nhận tin riêng và ban quản lý nhận một dòng trong nhóm điều hành, kèm sự việc có ngày và điều quy chế; không bao giờ có lời nhận xét như “kém”. Tuần không nộp bài: tối thứ 2 Vinh nhắc nhẹ trong nhóm riêng của học viên (không nhắc đến theo dõi), trừ khi giáo viên báo đã nhắc; tuần sau vẫn không nộp thì báo lại giáo viên và ban quản lý. Gia đình không bao giờ thấy cờ theo dõi.",
    en: "Vinh spots students who need attention from the data already there: absent from 2 of the last 4 sessions, work missing two weeks, Workbook marks or K12 levels going down three weeks in a row, nothing handed in for a week, homework far above class work or the same as another student's. For each new one, the class's GV gets a direct message and the management one line in the control group, with dated facts and the article; never a label such as “weak”. A week with nothing handed in: on Monday evening Vinh sends a gentle reminder in the student's private group (never mentioning any watch), unless the GV says they reminded the student; still nothing the next week, the GV and the management are told again. Families never see a flag.",
  },
  source: ["Điều 3.2", "Điều 7.1", "Điều 11.5", "Điều 12.2"],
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
      "noHomework.remindAt": { labelVi: "Giờ nhắc nhẹ tối thứ 2 sau tuần không nộp bài", labelEn: "Time of the gentle Monday reminder after a week with nothing handed in", edit: "page" },
      "noHomework.remindUntil": { labelVi: "Quá giờ này thì không nhắc nữa", labelEn: "No reminder after this time", edit: "page" },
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

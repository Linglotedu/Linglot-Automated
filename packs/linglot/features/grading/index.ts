import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { annotateSelfTest } from "../../src/grading/annotate.js";
import { pagesSelfTest } from "../../src/media/pages.js";
import { FEATURE_ID } from "./engine.js";
import { gradingJobs } from "./jobs.js";
import { gradingMigrations } from "./migrations.js";
import { gradingObservers } from "./observers.js";
import { GRADING_DEFAULTS, gradingSettingsSchema } from "./settings.js";

export { GRADING_DEFAULTS, gradingSettingsSchema, type GradingSettings } from "./settings.js";
export { budgetWaitingLine, commentOf, drawGrading, waitingOf } from "./engine.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "page-problem.md")));

/**
 * Grading (feature design §5.1 steps 1–5; Phase 3 plan, Tasks 5 and 6). Workbook homework of a class whose TA is the bot is
 * read page by page by the vision tier (the assignment's book pages and their keys' exercises as the only options),
 * scored in code against the approved keys and stored as a draft in the class's weekly batch for the GV. Unsure readings
 * are never wrong; a page matched to no key page waits for the GV ("trang?"); work with no key waits for it; when the
 * month's grading budget is used up the work waits and BQL is told once a day. Late work is graded and marked late.
 * Each grading gets a short comment from the facts only, checked in code (else the template comment), and its pages can
 * be drawn with red marks (`drawGrading`) for the GV's review or the return.
 */
export const grading = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Chấm bài workbook", en: "Workbook grading" },
  description: {
    vi: "Bài workbook học sinh gửi (lớp có trợ giảng là Vinh) được đọc từng trang và chấm bằng đáp án giáo viên đã duyệt; câu đọc không chắc thì để giáo viên quyết, không bao giờ tính sai. Bài chấm xong nằm trong lượt chờ giáo viên duyệt của lớp, chưa gửi gì cho học sinh. Thiếu đáp án thì chờ; hết ngân sách AI tháng dành cho chấm bài thì chờ và báo ban quản lý mỗi ngày một lần.",
    en: "Workbook homework students send (in classes whose assistant is Vinh) is read page by page and scored against the keys the teacher approved; an answer read without certainty is left for the teacher, never marked wrong. Graded work waits in the class's batch for the teacher's approval; nothing goes to the student yet. Work with no key waits for it; when the month's AI budget for grading is used up, work waits and the management is told once a day.",
  },
  source: ["Điều 11.3", "Điều 14.3"],
  defaultMode: "shadow",
  // Phase 3: the GV approves every batch; grading never runs on its own (plan, Global Constraints).
  maxMode: "confirm",
  settings: {
    schema: gradingSettingsSchema,
    defaults: GRADING_DEFAULTS,
    fields: {
      unsureBelow: { labelVi: "Độ chắc chắn tối thiểu khi đọc một câu (dưới mức này thì để giáo viên quyết)", labelEn: "Least certainty when reading an answer (below it the teacher decides)", edit: "confirm" },
      maxPdfPages: { labelVi: "Số trang tối đa được chấm của một tệp PDF", labelEn: "Most pages graded in one PDF", edit: "page" },
      strictSpelling: { labelVi: "Chấm đúng chính tả tuyệt đối (tắt: cho phép sai một chữ cái ở từ dài từ 5 chữ)", labelEn: "Strict spelling (off: one wrong letter allowed in a word of five letters or more)", edit: "confirm" },
      commentVoice: {
        labelVi: "Giọng nhận xét trên bài: của giáo viên (cô/em) hay của Vinh",
        labelEn: "Voice of the comment on the work: the teacher's or Vinh's",
        edit: "page",
        optionsVi: { teacher: "Giáo viên", persona: "Vinh" },
        optionsEn: { teacher: "Teacher", persona: "Vinh" },
      },
    },
  },
  observers: gradingObservers,
  jobs: gradingJobs,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: gradingMigrations,
  // Draws a sample photo and PDF and makes pages of them, then draws red marks with the embedded font: a machine whose
  // image or PDF library does not load, or a release without the font, fails self-test.
  selfTest: async () => {
    await pagesSelfTest();
    await annotateSelfTest();
  },
});

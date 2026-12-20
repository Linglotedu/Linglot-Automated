import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { annotateSelfTest } from "../../src/grading/annotate.js";
import { pagesSelfTest } from "../../src/media/pages.js";
import { gradingActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { gradingIntents } from "./intents.js";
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
 * be drawn with red marks (`drawGrading`) for the GV's review or the return. Review (Task 7): on Sunday the week's work goes
 * to the GV as one batch to approve (late work daily), with a reminder on Sunday evening and a report to BQL on Monday
 * morning; the GV corrects by conversation, each change read back before it is made. Returns (Task 8): approved work goes to
 * each student's confirmed family group outside quiet hours with its score recorded; families ask about their own child's
 * returned work (`grading.mine`); a dispute shows the GV the page, and a correction of returned work is sent again once.
 * Accuracy (Task 9): the GV's agreement per level (`grading.accuracy`, a Monday line in the morning message) and the level
 * gate (`gate.ts`): a level drafts, graded silently, until its eval set (`grading-eval`) passes.
 */
export const grading = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Chấm bài workbook", en: "Workbook grading" },
  description: {
    vi: "Bài workbook học sinh gửi (lớp có trợ giảng là Vinh) được đọc từng trang và chấm bằng đáp án giáo viên đã duyệt; câu đọc không chắc thì để giáo viên quyết, không bao giờ tính sai. Sáng Chủ nhật (08:00) Vinh gửi giáo viên của lớp, qua tin nhắn riêng, lượt bài cả tuần: một tin tóm tắt (từng bạn, điểm, câu chưa chắc, nộp muộn, bạn nào chờ đáp án hay chờ ngân sách) rồi ảnh bài đã đánh dấu đỏ. Giáo viên trả lời “ok” để duyệt, “ok hết” để tính cả câu chưa chắc theo cách Vinh đọc, hoặc nhắn sửa (“Minh câu 3 đúng, câu 5 sai; An 8,5”, “Nhận xét của Minh: …”, “Bài Minh để chị chấm tay”); mỗi lần sửa Vinh đọc lại với điểm mới và chờ “ok”. Bài nộp muộn chấm xong thì 18:00 gửi thêm. 20:00 Chủ nhật chưa duyệt thì nhắc; 11:00 thứ 2 vẫn chưa duyệt thì báo ban quản lý (ban quản lý duyệt thay được) và ghi nhận cho giáo viên. Duyệt xong thì Vinh gửi bài đã đánh dấu kèm điểm và nhận xét vào nhóm riêng của gia đình từng bạn (ban đêm thì chờ sáng) và ghi điểm cho thống kê tuần; bạn chưa có nhóm gia đình đã xác nhận thì chỉ ghi điểm. Học sinh, phụ huynh hỏi điểm hay hỏi một câu trong nhóm của mình thì Vinh trả lời về bài của chính con (đáp án chỉ cho câu sai của bài đã gửi về); gia đình nói chấm sai thì giáo viên nhận trang bài đó, sửa thì Vinh gửi lại bài cho gia đình. Thiếu đáp án thì chờ; hết ngân sách AI tháng dành cho chấm bài thì chờ và báo ban quản lý mỗi ngày một lần. Mỗi trình độ chỉ chấm thử (không gửi giáo viên, không gửi gia đình) cho đến khi bộ chấm thử của trình độ đó đạt (lệnh grading-eval trên máy PC); ban quản lý và chuyên môn hỏi được độ chính xác theo trình độ, sáng thứ 2 tin buổi sáng có các số này.",
    en: "Workbook homework students send (in classes whose assistant is Vinh) is read page by page and scored against the keys the teacher approved; an answer read without certainty is left for the teacher, never marked wrong. On Sunday morning (08:00) Vinh sends the class's GV, by direct message, the week's batch: one summary (each student, score, unsure answers, late work, who waits for a key or the budget) then the pages marked in red. The GV replies “ok” to approve, “ok hết” to count unsure answers as Vinh read them, or writes corrections (“Minh câu 3 đúng, câu 5 sai; An 8,5”, “Nhận xét của Minh: …”, “Bài Minh để chị chấm tay”); each change is read back with the new scores and made after “ok”. Late work graded later goes at 18:00. Not approved by Sunday 20:00: a reminder; still not by Monday 11:00: the management is told (and may approve) and it is noted for the GV. Once approved, Vinh sends each student's marked pages with the score and the comment to the family's own group (at night, in the morning) and records the score for the weekly stats; a student with no confirmed family group gets the score recorded only. A student or parent asking in their group about the score or one item hears about their own child's work only (a key only for a wrong item of returned work); a family that says an item was graded wrong has that page sent to the GV, and a correction is sent to the family again. Work with no key waits for it; when the month's AI budget for grading is used up, work waits and the management is told once a day. Each level is graded only as a trial (nothing to the GV or families) until its eval set passes (the grading-eval command on the PC); the management and heads of level can ask how accurate grading is per level, and the Monday morning message carries the numbers.",
  },
  source: ["Điều 11.3", "Điều 14.3", "Điều 19 b"],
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
      batchAt: { labelVi: "Giờ gửi giáo viên lượt bài chấm cả tuần (Chủ nhật)", labelEn: "Time the week's graded batch goes to the GV (Sunday)", edit: "page" },
      reminderAt: { labelVi: "Giờ nhắc giáo viên duyệt lượt bài chấm (Chủ nhật)", labelEn: "Time the GV is reminded to approve the batch (Sunday)", edit: "page" },
      bqlAt: { labelVi: "Giờ báo ban quản lý khi lượt bài chấm chưa được duyệt (thứ 2)", labelEn: "Time the management is told the batch is not approved (Monday)", edit: "page" },
      lateBatchAt: { labelVi: "Giờ gửi giáo viên lượt bài nộp muộn mỗi ngày (nếu có)", labelEn: "Daily time a late batch goes to the GV (when there is one)", edit: "page" },
      imagesPerMessage: { labelVi: "Số ảnh bài chấm tối đa trong một tin gửi giáo viên", labelEn: "Most page images in one message to the GV", edit: "page" },
      "gate.evalItems": { labelVi: "Chấm thử theo trình độ: phần câu khớp tối thiểu của bộ chấm thử (0.95 = 95 %)", labelEn: "Level trial: least share of items the eval set must agree on (0.95 = 95 %)", edit: "confirm" },
      "gate.evalPages": { labelVi: "Chấm thử theo trình độ: số trang tối thiểu của bộ chấm thử", labelEn: "Level trial: least number of eval-set pages", edit: "confirm" },
      commentVoice: {
        labelVi: "Giọng nhận xét trên bài: của Vinh (thầy/em) hay của giáo viên lớp (cô/em)",
        labelEn: "Voice of the comment on the work: Vinh's or the class teacher's",
        edit: "page",
        optionsVi: { teacher: "Giáo viên", persona: "Vinh" },
        optionsEn: { teacher: "Teacher", persona: "Vinh" },
      },
    },
  },
  actions: gradingActions,
  intents: gradingIntents,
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

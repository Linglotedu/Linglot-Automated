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
export { waitingOf } from "./engine.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "page-problem.md")));

/**
 * Marking Workbooks (BS-1 §8). What a student sends is read page by page by the vision tier (the pages that were set and their
 * keys' exercises as the only options) and scored in code against the approved keys; only open questions are read for meaning by a
 * model. 30 minutes after the last photo, answer or key the marked pages go to the class's teacher group and the mark is recorded
 * (`flow.ts`); the teacher passes them on, and only then the family may hear the mark. An answer that cannot be read is asked of
 * the student (`questions.ts`); a page the teachers have no key of is solved (`solve.ts`); a piece a colleague shows in a chat is marked there
 * (`here.ts`); teachers correct by reply (`corrections.ts`).
 */
export const grading = defineFeature({
  id: FEATURE_ID,
  version: "2.0.0",
  title: { vi: "Chấm bài workbook", en: "Workbook grading" },
  description: {
    vi: "Vinh chấm bài Workbook học sinh gửi vào nhóm riêng theo đáp án của sách, thầy cô sửa được: 30 phút sau ảnh cuối (hoặc sau khi có đáp án, sau khi em trả lời) thì gửi ảnh bài đã chấm bút đỏ kèm điểm vào nhóm giáo viên của lớp và ghi điểm. Thầy cô xem rồi chuyển vào nhóm riêng cho em; Vinh không tự gửi. Sau 2 giờ chưa thấy ảnh trong nhóm riêng thì Vinh nhắc một lần, nêu tên các em chưa được trả bài. Câu nào Vinh cũng tự chấm đúng hay sai; câu chưa chắc thì Vinh nêu trong tin gửi thầy cô, trên ảnh không ghi gì. Lớp nào Vinh trả lời gia đình thì chữ không đọc được Vinh hỏi lại em đúng câu đó, chờ 12 giờ. Sửa thì trả lời vào ảnh: “câu 3 đúng, câu 5 sai”, Vinh sửa và gửi ảnh mới. Trình độ nào chưa đạt bộ chấm thử (98 % số câu trên ít nhất 30 trang) thì chỉ chấm thử, không gửi gì, thầy cô vẫn chấm như trước. Thầy cô nói trang nào không có đáp án thì Vinh tự giải rồi chấm và nói rõ như vậy. Nhân viên gửi ảnh hoặc PDF vào chat và nhắn “chấm bài này” thì Vinh chấm ngay, gửi lại ảnh tại đó, không ghi điểm. Gia đình chỉ được nghe điểm sau khi thầy cô đã chuyển bài.",
    en: "Vinh marks the Workbook pages students send in their private groups against the book's answers, which teachers can correct: 30 minutes after the last photo (or the key, or the student's answer) the pages marked in red go to the class's teacher group with the mark, which is recorded. A teacher looks and passes them on to the student's private group; Vinh never does. With no picture there after 2 hours he reminds the teachers once, naming the students who wait. He marks every answer right or wrong himself; the ones he is not sure of are named in the message to the teachers, and nothing on the picture shows it. In a class where he answers families he asks the student about writing he cannot read, that one answer, and waits 12 hours. To correct, reply to the picture: “câu 3 đúng, câu 5 sai”; Vinh changes it and sends the new picture. A level that has not passed its trial set (98 % of items on at least 30 pages) is marked only as a trial: nothing is sent and the teachers mark as before. When the teachers say a page has no key, he solves it himself, marks with that and says so. Staff can send a photo or PDF in a chat and write “chấm bài này”: he marks it at once and sends the pages back there, with no score recorded. Families hear a mark only after a teacher passed the work on.",
  },
  source: ["BS-1", "BS-7", "Điều 11.3", "Điều 14.3"],
  defaultMode: "shadow",
  settings: {
    schema: gradingSettingsSchema,
    defaults: GRADING_DEFAULTS,
    fields: {
      unsureBelow: { labelVi: "Độ chắc chắn tối thiểu khi đọc một câu (dưới mức này vẫn chấm, và nêu câu đó cho giáo viên)", labelEn: "Least certainty when reading an answer (below it the answer is still marked, and the teachers are told which one)", edit: "confirm" },
      maxPdfPages: { labelVi: "Số trang tối đa được chấm của một tệp PDF", labelEn: "Most pages graded in one PDF", edit: "page" },
      strictSpelling: { labelVi: "Chấm đúng chính tả tuyệt đối (tắt: cho phép sai một chữ cái ở từ dài từ 5 chữ)", labelEn: "Strict spelling (off: one wrong letter allowed in a word of five letters or more)", edit: "confirm" },
      sendAfterMin: { labelVi: "Số phút sau ảnh cuối, câu trả lời của em hoặc đáp án thì gửi bài đã chấm vào nhóm giáo viên", labelEn: "Minutes after the last photo, the student's answer or the key when the marked work goes to the teacher group", edit: "page" },
      returnReminderAfterMin: { labelVi: "Số phút thầy cô chưa chuyển bài cho học sinh thì nhắc", labelEn: "Minutes without the work passed on to the student before the teachers are reminded", edit: "page" },
      childAnswerHours: { labelVi: "Số giờ chờ học sinh trả lời câu hỏi lại (hết giờ thì gửi giáo viên như đã chấm)", labelEn: "Hours to wait for the student's answer about unclear writing (then the work goes to the teachers as marked)", edit: "page" },
      testPages: { labelVi: "Số trang đã chấm giữ lại lâu dài, không kèm tên, để thử mô hình khác (0 = không giữ)", labelEn: "Marked pages kept for good, without a name, to try other models on (0 = none)", edit: "page" },
      commentVoice: {
        labelVi: "Dòng nhận xét dưới bài đã chấm: Vinh không viết (giáo viên tự viết), Vinh viết và xưng thầy, hay Vinh viết giọng giáo viên lớp",
        labelEn: "The comment under marked work: Vinh writes none (the teacher does), Vinh writes one as himself, or one in the class teacher's voice",
        edit: "page",
        optionsVi: { none: "Vinh không viết", persona: "Vinh viết", teacher: "Vinh viết giọng giáo viên" },
        optionsEn: { none: "Vinh writes none", persona: "Vinh writes it", teacher: "In the teacher's voice" },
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

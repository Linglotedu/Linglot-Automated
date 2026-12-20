import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { testCyclesActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { testCyclesIntents } from "./intents.js";
import { testCyclesJobs } from "./jobs.js";
import { testCyclesMigrations } from "./migrations.js";
import { TEST_CYCLES_DEFAULTS, testCyclesSettingsSchema } from "./settings.js";

export { TEST_CYCLES_DEFAULTS, testCyclesSettingsSchema, type TestCyclesSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "before.md")));

/**
 * Test cycles (feature architecture §6.3; Phase 4 plan, Task 4): the midterm and final of each class's cycle (Quy trình giáo
 * viên 6, Điều 8, 18). The GV is told two sessions before each test; three days after one, once, if scores are missing; a week
 * after the cycle's last test BQL gets one line with the tests held and the scores and comments entered. Everything goes to
 * staff or the management; families get nothing.
 */
export const testCycles = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Bài kiểm tra giữa kỳ và cuối kỳ", en: "Midterm and final tests" },
  description: {
    vi: "Mỗi khóa có bài kiểm tra giữa kỳ (mặc định giữa khóa, làm tròn lên: buổi 13 của 26, buổi 10 của 20) và cuối kỳ (buổi cuối). Trước mỗi bài kiểm tra 2 buổi, giáo viên nhận tin riêng để chuẩn bị. Sau bài kiểm tra 3 ngày mà còn học viên chưa có điểm, giáo viên được nhắc một lần, kèm tên các bạn còn thiếu. Một tuần sau bài cuối khóa, ban quản lý nhận một dòng trong nhóm điều hành: đã kiểm tra mấy lần, điểm và nhận xét nhập đủ chưa (Điều 8, 18). Hỏi được “B2.2 khi nào thi giữa kỳ”, “lớp nào chưa nhập điểm thi”. Gia đình không nhận gì.",
    en: "Each course has a midterm (by default the middle, rounded up: session 13 of 26, 10 of 20) and a final (the last session). Two sessions before each test the GV gets a direct message to prepare. Three days after a test, if some students still have no score, the GV is reminded once, with the names. A week after the course's last test the management gets one line in the control group: tests held, scores and comments entered or not (Điều 8, 18). Ask “when is the midterm for B2.2” or “which classes have not entered test scores”. Families get nothing.",
  },
  source: ["Điều 8.2", "Quy trình giáo viên 6", "Điều 18"],
  defaultMode: "shadow",
  settings: {
    schema: testCyclesSettingsSchema,
    defaults: TEST_CYCLES_DEFAULTS,
    fields: {
      midtermAt: { labelVi: "Bài giữa kỳ ở buổi thứ (0 = giữa khóa, làm tròn lên)", labelEn: "Midterm at session number (0 = middle of the course, rounded up)", edit: "page" },
      tellBefore: { labelVi: "Báo giáo viên trước bài kiểm tra mấy buổi", labelEn: "Sessions before a test the GV is told", edit: "page" },
      tellMinutesBefore: { labelVi: "Báo trước giờ học đó bao nhiêu phút", labelEn: "Minutes before that session the GV is told", edit: "page" },
      remindAfterDays: { labelVi: "Nhắc nhập điểm sau bài kiểm tra mấy ngày", labelEn: "Days after a test to remind about missing scores", edit: "page" },
      remindAt: { labelVi: "Giờ nhắc nhập điểm và gửi dòng cuối khóa", labelEn: "Time of the reminder and of the end-of-course line", edit: "page" },
      reportAfterDays: { labelVi: "Gửi dòng cuối khóa cho ban quản lý sau bài cuối mấy ngày", labelEn: "Days after the last test the management gets the line", edit: "page" },
    },
  },
  actions: testCyclesActions,
  observers: [],
  jobs: testCyclesJobs,
  intents: testCyclesIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: testCyclesMigrations,
});

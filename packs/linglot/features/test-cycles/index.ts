import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { testCyclesActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { testCyclesIntents } from "./intents.js";
import { testCyclesJobs } from "./jobs.js";
import { testCyclesMigrations } from "./migrations.js";
import { testCyclesObservers } from "./observers.js";
import { TEST_CYCLES_DEFAULTS, testCyclesSettingsSchema } from "./settings.js";

export { TEST_CYCLES_DEFAULTS, testCyclesSettingsSchema, type TestCyclesSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "exam-ask.md")));

/**
 * The milestones of each class's course: its midterm, its final and the fees of the next course. The Monday of the week
 * before an exam the class's teacher group is asked whether it is then; the paper is reminded about and asked for; from the last
 * session but one the operations group is reminded of the fees until they are in. Families get nothing.
 */
export const testCycles = defineFeature({
  id: FEATURE_ID,
  version: "2.0.0",
  title: { vi: "Lịch thi và thu học phí", en: "Exams and fees" },
  description: {
    vi: "Trước tuần thi giữa kỳ, cuối kỳ một tuần, sáng thứ 2 Vinh hỏi nhóm giáo viên của lớp: tuần sau thi luôn hay dời? Giáo viên trả lời “thi luôn”, “buổi 14”, “tuần sau nữa” hay “chưa biết” thì Vinh ghi lại và nhắc theo đúng lịch đó; kế hoạch trong file ghi ngày thi thì Vinh theo kế hoạch. Sau đó Vinh nhắc chuẩn bị đề (thi ở buổi cuối khóa thì nhắc sớm hơn một tuần) và hỏi lại đề xong chưa. Từ buổi áp chót của khóa (buổi 23 của 24), nhóm vận hành được nhắc thu học phí đợt tiếp theo, 5 ngày một lần cho đến khi có người nhắn “B1.9 đã thu xong”. Gia đình không nhận gì, học phí chỉ nói trong nhóm vận hành.",
    en: "On the Monday of the week before a midterm or final, Vinh asks the class's teacher group: next week as planned, or later? The teacher answers “as planned”, “session 14”, “the week after” or “not known yet”, and the reminders follow that; when the plan in the class file names the day, the plan is followed. Then he reminds them to prepare the paper (a week earlier for an exam in the last session) and asks whether it is ready. From the last session but one (23 of 24) the operations group is reminded of the next fees every 5 days until somebody says “the fees of B1.9 are in”. Families get nothing, and fees are only spoken of in the operations group.",
  },
  source: ["BS-1", "Điều 8.2", "Quy trình giáo viên 6", "Điều 18"],
  defaultMode: "shadow",
  settings: {
    schema: testCyclesSettingsSchema,
    defaults: TEST_CYCLES_DEFAULTS,
    fields: {
      midtermAt: { labelVi: "Thi giữa kỳ ở buổi thứ mấy, khi chưa ai nói (0 = giữa khóa: buổi 12 của 24)", labelEn: "Midterm at session number, while nobody says otherwise (0 = middle of the course: 12 of 24)", edit: "page" },
      finalAt: { labelVi: "Thi cuối kỳ ở buổi thứ mấy, khi chưa ai nói (0 = buổi cuối khóa)", labelEn: "Final at session number, while nobody says otherwise (0 = the last session)", edit: "page" },
      askAt: { labelVi: "Giờ hỏi lịch thi, nhắc làm đề và nhắc thu học phí", labelEn: "Time of the exam questions, the paper reminders and the fee reminders", edit: "page" },
      feesAt: { labelVi: "Nhắc thu học phí đợt tiếp theo từ buổi thứ mấy (0 = buổi áp chót: 23 của 24)", labelEn: "Session from which the next fees are reminded about (0 = the last but one: 23 of 24)", edit: "page" },
      feesTo: { labelVi: "Nhắc thu học phí riêng cho một người của ban quản lý (mã Zalo; để trống = nhóm vận hành). Bảo Vinh bằng lời dễ hơn", labelEn: "The fee reminders go to one member of the management alone (Zalo id; empty = the operations group). Telling Vinh is easier", edit: "page" },
      feesEveryDays: { labelVi: "Nhắc lại thu học phí sau mấy ngày", labelEn: "Days between two fee reminders", edit: "page" },
    },
  },
  actions: testCyclesActions,
  observers: testCyclesObservers,
  jobs: testCyclesJobs,
  intents: testCyclesIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: testCyclesMigrations,
});

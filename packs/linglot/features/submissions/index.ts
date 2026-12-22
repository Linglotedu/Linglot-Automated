import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { submissionsActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { submissionsIntents } from "./intents.js";
import { submissionsJobs } from "./jobs.js";
import { submissionsMigrations } from "./migrations.js";
import { submissionsObservers } from "./observers.js";
import { SUBMISSIONS_DEFAULTS, submissionsSettingsSchema } from "./settings.js";

export { SUBMISSIONS_DEFAULTS, submissionsSettingsSchema, type SubmissionsSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "unreadable.md")));

/**
 * Homework arriving in the family groups: photos and files from a student's side become
 * submissions (one per assignment in a burst), recognised by the vision tier, with the rules as the first reading and the fallback, acknowledged with 👍. The class's
 * GV or TA records work the bot did not see, counts late work on time or gives more time; staff ask who is missing work.
 */
export const submissions = defineFeature({
  id: FEATURE_ID,
  version: "1.1.0",
  title: { vi: "Nhận bài nộp", en: "Homework received" },
  description: {
    vi: "Khi học viên hoặc phụ huynh gửi ảnh, file hoặc link bài tập vào nhóm riêng (hoặc nhóm chính) của lớp, Linglot ghi nhận là bài nộp của học viên đó (các ảnh gửi liền nhau trong 2 phút được xem cùng nhau, kèm lời nhắn quanh đó; mỗi bài trong đó ghi riêng), tự nhận ra là bài nào (Workbook, K12, Shadowing, vở ghi...) và thả 👍. Ảnh không đọc được thì nhắn một câu nhờ chụp lại. Không rõ là vở ghi hay vở chữa bài thì hỏi em; vở sạch đẹp thì khen một câu trong nhóm riêng. Em báo đã làm xong TAK12, bài trên web thì ghi lại để thôi hỏi. Bài sau hạn thứ 7 được ghi là nộp muộn; sau 20h Chủ nhật tính là không làm. Giáo viên, trợ giảng ghi nhận bài nhận qua tin riêng, tính đúng hạn hoặc gia hạn; nhân viên hỏi được lớp nào ai chưa nộp. Nhóm riêng chưa được xác nhận thì chỉ ghi để theo dõi, không thả cảm xúc, không nhắn gì.",
    en: "When a student or parent sends homework photos, files or links to the student's private group (or the class main group), Linglot records them as that student's submissions (photos within 2 minutes of each other are looked at together with the words around them, and each piece among them is recorded on its own), works out which assignment each is (Workbook, K12, Shadowing, notebook...) and reacts 👍. An unreadable page gets one line asking for a clearer photo. When it is not clear which book a photo shows, the student is asked; a neat book gets one kind line in the private group. A student's word that TAK12 or web work is done is noted, so the questions stop. Work after the Saturday deadline is recorded as late; after Sunday 20:00 it counts as not done. Teachers and TAs record work received privately, count it on time or give more time; staff can ask who has not handed in. A private group nobody has confirmed is only tracked internally: no reaction, no message.",
  },
  source: ["Điều 14", "Quy trình trợ giảng 3", "Quy trình trợ giảng 6", "BS-1"],
  defaultMode: "shadow",
  settings: {
    schema: submissionsSettingsSchema,
    defaults: SUBMISSIONS_DEFAULTS,
    fields: {
      burstMinutes: { labelVi: "Số phút giữa các ảnh vẫn tính là cùng một đợt gửi", labelEn: "Minutes between photos that still count as one burst", edit: "page" },
      minConfidence: { labelVi: "Độ chắc chắn tối thiểu (0–1) để tự xếp bài; thấp hơn thì nhờ AI xem ảnh", labelEn: "Least certainty (0–1) to place work by rules; below it the AI looks at the photos", edit: "page" },
      visionPages: { labelVi: "Số trang tối đa AI xem cho mỗi đợt gửi", labelEn: "Most pages the AI looks at per burst", edit: "page" },
      praiseNeat: { labelVi: "Khen vở ghi, vở chữa bài sạch đẹp trong nhóm riêng của học viên", labelEn: "Praise a neat notebook or corrections book in the student's private group", edit: "page" },
      neatConfidence: { labelVi: "Độ chắc chắn tối thiểu (0–1) để khen vở sạch đẹp", labelEn: "Least certainty (0–1) before a book is praised as neat", edit: "page" },
    },
  },
  actions: submissionsActions,
  observers: submissionsObservers,
  jobs: submissionsJobs,
  intents: submissionsIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: submissionsMigrations,
});

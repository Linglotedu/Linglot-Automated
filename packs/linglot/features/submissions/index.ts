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
 * submissions (one per assignment in a burst), recognised by the look tier, with the rules as the first reading and the fallback, acknowledged with 👍. The class's
 * GV or TA records work the bot did not see, counts late work on time or gives more time; staff ask who is missing work.
 */
export const submissions = defineFeature({
  id: FEATURE_ID,
  version: "1.1.0",
  title: { vi: "Nhận bài nộp", en: "Homework received" },
  description: {
    vi: "Học viên hoặc phụ huynh gửi ảnh, file hoặc link bài tập vào nhóm riêng (hoặc nhóm chính) của lớp thì Vinh ghi nhận là bài nộp của học viên đó (các ảnh gửi liền nhau trong 2 phút được xem cùng nhau, kèm lời nhắn quanh đó; mỗi bài trong đó ghi riêng), tự nhận ra là bài nào (Workbook, K12, Shadowing, vở ghi...) và thả 👍. Ảnh không đọc được thì báo nhóm giáo viên để nhờ bạn chụp lại. Em báo đã làm xong TAK12, bài trên web thì ghi lại để thôi hỏi; gia đình bảo bảng thống kê ghi sai thì chuyển cho giáo viên xem. Bài sau hạn thứ 7 được ghi là nộp muộn; sau 20h Chủ nhật tính là không làm. Giáo viên, trợ giảng ghi nhận bài nhận qua tin riêng, tính đúng hạn hoặc gia hạn; nhân viên hỏi được lớp nào ai chưa nộp. Nhóm riêng chưa được xác nhận thì chỉ ghi để theo dõi. Chỉ ở lớp được bật trả lời gia đình, Vinh mới tự nhờ chụp lại, hỏi đây là vở nào và khen vở đẹp.",
    en: "When a student or parent sends photos, files or links of homework to the student's private group (or the class's main group), Vinh records them as that student's work (photos sent within 2 minutes are looked at together, with what was written around them; each piece of work is recorded by itself), works out which work it is (Workbook, K12, Shadowing, notebook...) and reacts 👍. Of a page nobody can read the teachers' group is told, to have it taken again. Word that TAK12 or web work is done is noted, so that he stops asking; a family that says the table is wrong is passed to the teachers. After Saturday's deadline work is late; after Sunday 20:00 it counts as not done. Teachers and assistants record work they got privately, count it on time or give more time; staff can ask who has not handed in. A private group nobody confirmed is only tracked. Only in a class where he answers families does he ask them himself for a clearer photo or which book it is, and praise a neat one.",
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

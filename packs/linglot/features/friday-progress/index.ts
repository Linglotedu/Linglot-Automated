import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { fridayProgressActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { fridayProgressJobs } from "./jobs.js";
import { fridayProgressMigrations } from "./migrations.js";
import { fridayProgressObservers } from "./observers.js";
import { FRIDAY_PROGRESS_DEFAULTS, fridayProgressSettingsSchema } from "./settings.js";

export { FRIDAY_PROGRESS_DEFAULTS, fridayProgressSettingsSchema, type FridayProgressSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "table.md")));

const KIND_FIELD = (vi: string, en: string) => ({ labelVi: `Theo dõi ${vi} (cột trong bảng tạm thời, và tính là bài tập)`, labelEn: `Follow ${en} (a column of the provisional table, and counted as homework)`, edit: "page" as const });

/**
 * The provisional table (BS-1 §6, §10). On Friday at 20:30 each class's main group gets a picture of the week so far: the marks
 * already there, what was due and is surely not in, and blanks for what nobody knows yet. It needs no approval. A table a
 * staff member posted first counts instead. Each child's own list of missing work follows it (`stats.friday`).
 */
export const fridayProgress = defineFeature({
  id: FEATURE_ID,
  version: "2.0.0",
  title: { vi: "Thống kê tạm thời tối thứ 6", en: "Friday provisional table" },
  description: {
    vi: "20:30 tối thứ 6 Vinh đăng lên nhóm chính từng lớp ảnh bảng thống kê tạm thời của tuần: điểm đã có, bài đến hạn mà chưa nộp, còn chưa biết thì để trống. Không cần duyệt. Thầy cô của lớp đã tự đăng bảng thì Vinh không đăng nữa; quá 22:30 thì bỏ, không đăng muộn. Ngay sau đó em nào còn thiếu bài mà hôm đó chưa được nhắc thì nhận danh sách trong nhóm riêng.",
    en: "On Friday at 20:30 Vinh posts a picture of the week's provisional table in each class's main group: the marks already there, the work that was due and is not in, and blanks for what is not known yet. No approval is needed. If the class's teachers posted a table themselves, Vinh does not; after 22:30 it is skipped, never posted late. Right after it, each student with missing work who has not been reminded that day gets the list in the private group.",
  },
  source: ["BS-1", "Quy trình trợ giảng 4", "Điều 14.1"],
  secrets: ["GOOGLE_SA_JSON"],
  hosts: ["oauth2.googleapis.com", "sheets.googleapis.com"],
  defaultMode: "shadow",
  settings: {
    schema: fridayProgressSettingsSchema,
    defaults: FRIDAY_PROGRESS_DEFAULTS,
    fields: {
      "postAt.weekday": { labelVi: "Thứ đăng thống kê tạm thời (1 = thứ 2 … 5 = thứ 6, 7 = Chủ nhật)", labelEn: "Weekday of the provisional table (1 = Monday … 5 = Friday, 7 = Sunday)", edit: "page" },
      "postAt.at": { labelVi: "Giờ đăng thống kê tạm thời", labelEn: "Time of the provisional table", edit: "page" },
      until: { labelVi: "Giờ hết hạn đăng thống kê tạm thời (sau giờ này không đăng nữa)", labelEn: "Time the provisional table closes (nothing is posted after it)", edit: "page" },
      "kinds.workbook": KIND_FIELD("Workbook", "Workbook"),
      "kinds.k12": KIND_FIELD("K12", "K12"),
      "kinds.shadowing": KIND_FIELD("Shadowing", "Shadowing"),
      "kinds.summary": KIND_FIELD("Bài viết", "writing"),
      "kinds.notebook": KIND_FIELD("vở ghi", "the notebook"),
      "kinds.workbook_fix": KIND_FIELD("vở chữa Workbook", "Workbook corrections"),
      "kinds.writing_fix": KIND_FIELD("vở chữa bài viết", "writing corrections"),
      "kinds.supplementary": KIND_FIELD("bài bổ trợ", "supplementary work"),
      "kinds.test": KIND_FIELD("bài kiểm tra", "tests"),
    },
  },
  actions: fridayProgressActions,
  observers: fridayProgressObservers,
  jobs: fridayProgressJobs,
  intents: [],
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: fridayProgressMigrations,
});

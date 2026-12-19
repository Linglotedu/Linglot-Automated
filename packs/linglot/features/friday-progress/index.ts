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

const KIND_FIELD = (vi: string, en: string) => ({ labelVi: `Cột ${vi} trong bảng tiến độ (Vinh nhận được loại bài này)`, labelEn: `${en} column in the progress table (Vinh can see this kind arrive)`, edit: "page" as const });

/**
 * The Friday progress table (TA-4, Quy trình trợ giảng 4, Điều 14.1; feature architecture §4.4). On Friday at 19:00 each
 * class's main group gets the week's table: each student with ✅ or ❌ per assignment due by Saturday, "–" for a paused
 * student, no scores; only kinds Vinh can see arrive get a column, and students with everything received come first. The
 * class's GV approves it in confirm; a table a staff member of the class posted first is the step done by a person.
 */
export const fridayProgress = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Bảng tiến độ nộp bài thứ 6", en: "Friday progress table" },
  description: {
    vi: "Tối thứ 6 (19:00) Vinh đăng vào nhóm chính của từng lớp bảng tiến độ nộp bài của tuần: mỗi bạn một dòng, mỗi bài đến hạn trước hết thứ 7 một dấu ✅ (đã nhận) hoặc ❌ (chưa nhận), “–” cho bạn đang tạm dừng nhắc hoặc được gia hạn; không có điểm. Chỉ các loại bài Vinh nhận được mới có cột; các bạn đã nộp đủ đứng đầu. Ở chế độ “cần duyệt”, GV của lớp duyệt bảng trước khi đăng. Nếu trợ giảng hay GV của lớp đã tự đăng bảng trong nhóm chính thì Vinh không đăng nữa; quá 21:00 thì bỏ, không đăng muộn. Lớp không có đúng một nhóm chính thì không đăng gì và báo ban quản lý.",
    en: "On Friday evening (19:00) Vinh posts the week's homework progress table in each class's main group: one line per student, and for each assignment due by the end of Saturday a ✅ (received) or ❌ (not received), “–” for a student whose nudges are paused or who has an extension; no scores. Only kinds Vinh can see arrive get a column; students who handed in everything come first. In “confirm” mode the class's GV approves the table before it is posted. If the class's TA or GV already posted a table in the main group, Vinh does not; after 21:00 it is skipped, never posted late. A class without exactly one main group gets nothing and the management is told.",
  },
  source: ["Quy trình trợ giảng 4", "Điều 14.1"],
  defaultMode: "shadow",
  maxMode: "confirm",
  settings: {
    schema: fridayProgressSettingsSchema,
    defaults: FRIDAY_PROGRESS_DEFAULTS,
    fields: {
      "postAt.weekday": { labelVi: "Thứ đăng bảng tiến độ (1 = thứ 2 … 5 = thứ 6, 7 = Chủ nhật)", labelEn: "Weekday of the progress table (1 = Monday … 5 = Friday, 7 = Sunday)", edit: "page" },
      "postAt.at": { labelVi: "Giờ đăng bảng tiến độ", labelEn: "Time of the progress table", edit: "page" },
      until: { labelVi: "Giờ hết hạn đăng bảng tiến độ (sau giờ này không đăng nữa)", labelEn: "Time the progress table closes (nothing is posted after it)", edit: "page" },
      "kinds.workbook": KIND_FIELD("Workbook", "Workbook"),
      "kinds.k12": KIND_FIELD("K12", "K12"),
      "kinds.shadowing": KIND_FIELD("Shadowing", "Shadowing"),
      "kinds.summary": KIND_FIELD("Tóm tắt", "Summary"),
      "kinds.notebook": KIND_FIELD("Vở ghi", "Notebook"),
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

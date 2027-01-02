import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { classInsightActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { classInsightIntents } from "./intents.js";
import { classInsightMigrations } from "./migrations.js";
import { pinObservers } from "./pin.js";
import { CLASS_INSIGHT_DEFAULTS, classInsightSettingsSchema } from "./settings.js";

export { CLASS_INSIGHT_DEFAULTS, classInsightSettingsSchema, type ClassInsightSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "staff-remind.md")));

/**
 * What staff and the management ask about the weeks (feature architecture §4.8; scenarios §3, §5, §6, §8.D): which classes
 * are behind and why, one class's week, the whole week in a few lines, and a reminder to a GV about what waits on them. Everything is read from the
 * pack's data and the other features' facts; nothing reaches a family.
 */
export const classInsight = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Tình hình lớp", en: "Class insight" },
  description: {
    vi: "Trả lời ban quản lý, chuyên môn và giáo viên về tình hình các lớp: lớp nào đang chậm và vì sao (dưới 70 % bài đã nộp, chưa có kế hoạch tuần, thống kê chưa duyệt, việc làm muộn, phụ huynh đang chờ), tuần này của một lớp, tóm tắt tuần của cả trung tâm. Ban quản lý có thể nhờ Vinh nhắn riêng giáo viên nhắc việc đang chờ (đọc lại trước khi gửi). Nhờ ghim một lời trong nhóm giáo viên hay nhóm vận hành thì Vinh ghim lên đầu nhóm đó. Không gửi gì cho gia đình.",
    en: "Answers the management, chuyên môn and teachers about the classes: which classes are behind and why (below 70 % of homework handed in, no weekly plan, stats not approved, steps done late, parents waiting), one class's week, a summary of the whole centre's week. The management can ask Vinh to message a GV privately about what waits on them (read back before it goes). Asked to pin words in a teacher group or the operations group, Vinh pins them to the top of that group. Nothing goes to families.",
  },
  source: ["Điều 7.1", "Điều 12.2"],
  defaultMode: "shadow",
  settings: {
    schema: classInsightSettingsSchema,
    defaults: CLASS_INSIGHT_DEFAULTS,
    fields: {
      "progress.behindBelow": { labelVi: "Lớp “đang chậm” khi phần bài đã nộp dưới mức này (0.7 = 70 %)", labelEn: "A class is “behind” below this share of homework handed in (0.7 = 70 %)", edit: "page" },
      "progress.horizonDays": { labelVi: "Tính cả bài sắp đến hạn trong số ngày này", labelEn: "Also count homework due within this many days", edit: "page" },
    },
  },
  actions: classInsightActions,
  observers: pinObservers,
  intents: classInsightIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: classInsightMigrations,
});

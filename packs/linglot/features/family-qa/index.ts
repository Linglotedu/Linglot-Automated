import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { familyQaActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { familyQaMigrations } from "./migrations.js";
import { familyQaObservers } from "./observers.js";
import { FAMILY_QA_DEFAULTS, familyQaSettingsSchema } from "./settings.js";

export { FAMILY_QA_DEFAULTS, familyQaSettingsSchema, type FamilyQaSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "howto.md")));

const howtoLabel = (level: string) => ({
  labelVi: `Hướng dẫn nộp bài và file sách gửi gia đình lớp ${level} (để trống: Vinh nhờ người trả lời)`,
  labelEn: `How to hand in homework and the book files, told to families of ${level} classes (empty: Vinh asks a person)`,
  edit: "page" as const,
});

/**
 * Answers to families: a parent or student writes in their family's own group and Vinh answers from their child's record
 * (`child.open`, open before he reads the message) or with the management's how-to. The child comes from the confirmed
 * group, never from the words. What he writes is checked against the record.
 */
export const familyQa = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Trả lời gia đình (chỉ ở lớp được bật)", en: "Answers to families (only in classes switched on)" },
  description: {
    vi: "Mặc định Vinh không trả lời trong nhóm riêng, thầy cô trả lời. Lớp nào bật cài đặt “Vinh trả lời tin nhắn trong nhóm riêng” thì phụ huynh, học viên hỏi, Vinh trả lời từ dữ liệu: con đã nộp, còn thiếu bài gì; lịch học sắp tới; kế hoạch tuần đã đăng; cách nộp bài, file sách; điểm trong thống kê đã gửi nhóm lớp. Vinh chỉ nói điều có trong dữ liệu, không đoán, không hứa, không nói về bạn khác. Câu không gắn thẻ trong nhóm riêng được trả lời sau 5 phút nếu chưa có thầy cô trả lời.",
    en: "By default Vinh answers nobody in a private group; the teachers do. In a class where the setting “Vinh answers what families write in their own groups” is on, a parent or student who asks there is answered from the records: what the child handed in and still has to; the coming lessons; the posted weekly plan; how to hand in homework and the book files; the scores in stats already posted. Vinh states only what the records hold: no guesses, no promises, nothing about other students. An untagged question in a private group is answered after 5 minutes unless a teacher answered first.",
  },
  source: ["Điều 9.3", "Điều 10.2", "Điều 12.4", "Điều 14"],
  defaultMode: "shadow",
  settings: {
    schema: familyQaSettingsSchema,
    defaults: FAMILY_QA_DEFAULTS,
    fields: {
      "howto.A2": howtoLabel("A2"),
      "howto.B1": howtoLabel("B1"),
      "howto.B2": howtoLabel("B2"),
      "howto.C1": howtoLabel("C1"),
      "howto.IELTS": howtoLabel("IELTS"),
    },
  },
  actions: familyQaActions,
  observers: familyQaObservers,
  jobs: [],
  intents: [],
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: familyQaMigrations,
});

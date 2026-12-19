import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { nudgesActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { nudgesIntents } from "./intents.js";
import { nudgesJobs } from "./jobs.js";
import { nudgesMigrations } from "./migrations.js";
import { NUDGES_DEFAULTS, nudgesSettingsSchema } from "./settings.js";

export { NUDGES_DEFAULTS, nudgesSettingsSchema, type NudgesSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "nudge.md")));

const KIND_FIELD = (vi: string, en: string) => ({ labelVi: `Nhắc bài ${vi} (Vinh nhận được loại bài này)`, labelEn: `Nudge about ${en} (Vinh can see this kind arrive)`, edit: "page" as const });

/**
 * Nudges (TA-3, Quy trình trợ giảng 3, Điều 11.2; feature architecture §4.3; scenarios §3, §8.C). On Tuesday and Thursday
 * at 19:00 and Saturday at 17:00 each student with homework due within 3 days that nothing was received for gets one
 * message in the family's private group naming exactly what is missing. The same assignment is never named to a student
 * twice within 48 hours, a paused student is left alone, and only kinds Vinh can see arrive are named. Staff ask Vinh to
 * remind a whole class (the class group without names, plus the students' nudges, read back first), to nudge the student
 * of a family group they are in, and to pause or resume a student's nudges.
 */
export const nudges = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Nhắc học viên nộp bài", en: "Homework nudges" },
  description: {
    vi: "Tối thứ 3 và thứ 5 (19:00) và chiều thứ 7 (17:00), bạn nào còn bài sắp đến hạn (trong 3 ngày) mà Vinh chưa nhận được gì thì nhận một tin trong nhóm riêng của gia đình, nêu đúng bài còn thiếu và hạn nộp. Một bài không nhắc một bạn hai lần trong 48 giờ; bạn đang tạm dừng nhắc (ốm, đi xa) thì không nhắc; chỉ nhắc các loại bài Vinh nhận được. Thầy cô nhờ “nhắc lớp B2.2 nộp bài” thì Vinh đọc lại số bạn và tên các bạn, chờ “đúng” rồi nhắn nhóm lớp (không nêu tên) và nhắc riêng từng bạn; mỗi lớp một lần một ngày, trong giờ im lặng (mặc định 23:30–06:00) thì chờ đến hết giờ im lặng. Trong nhóm riêng của một bạn, thầy cô nói “nhắc bạn nộp bài” thì Vinh nhắc ngay. Thầy cô tạm dừng hay bỏ tạm dừng nhắc cho một bạn được.",
    en: "On Tuesday and Thursday evenings (19:00) and Saturday afternoon (17:00), each student with homework due soon (within 3 days) that Vinh has received nothing for gets one message in the family's private group naming exactly what is missing and when it is due. The same assignment is never named to a student twice within 48 hours; a student whose nudges are paused (ill, away) is left alone; only kinds Vinh can see arrive are named. When a teacher asks “remind B2.2 to hand in”, Vinh reads back how many students and who, waits for “ok”, then posts a reminder in the class group (no names) and nudges each student; once per class per day, and during quiet hours (23:30–06:00 by default) it waits until they end. In a student's family group, a teacher saying “remind him to hand in” gets the nudge sent at once. Teachers can pause and resume a student's nudges.",
  },
  source: ["Quy trình trợ giảng 3", "Điều 11.2", "Quy trình trợ giảng 5", "Điều 14.2"],
  defaultMode: "shadow",
  settings: {
    schema: nudgesSettingsSchema,
    defaults: NUDGES_DEFAULTS,
    fields: {
      withinDays: { labelVi: "Nhắc các bài đến hạn trong bao nhiêu ngày tới", labelEn: "Nudge about homework due within this many days", edit: "page" },
      repeatHours: { labelVi: "Không nhắc lại cùng một bài cho một bạn trong bao nhiêu giờ", labelEn: "Hours before the same assignment may be named to a student again", edit: "page" },
      "kinds.workbook": KIND_FIELD("Workbook", "Workbook"),
      "kinds.k12": KIND_FIELD("K12", "K12"),
      "kinds.shadowing": KIND_FIELD("Shadowing", "Shadowing"),
      "kinds.summary": KIND_FIELD("Tóm tắt", "Summary"),
      "kinds.notebook": KIND_FIELD("Vở ghi", "Notebook"),
      "kinds.supplementary": KIND_FIELD("bổ trợ", "supplementary work"),
      "kinds.test": KIND_FIELD("kiểm tra", "tests"),
    },
  },
  actions: nudgesActions,
  observers: [],
  jobs: nudgesJobs,
  intents: nudgesIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: nudgesMigrations,
});

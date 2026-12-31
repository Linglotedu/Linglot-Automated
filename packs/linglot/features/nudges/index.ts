import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { nudgesActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { nudgesIntents } from "./intents.js";
import { nudgesJobs } from "./jobs.js";
import { nudgesMigrations } from "./migrations.js";
import { nudgesObservers } from "./observers.js";
import { NUDGES_DEFAULTS, nudgesSettingsSchema } from "./settings.js";

export { NUDGES_DEFAULTS, nudgesSettingsSchema, type NudgesSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "nudge.md")));

const KIND_FIELD = (vi: string, en: string) => ({ labelVi: `Nhắc, hỏi bài ${vi}`, labelEn: `Ask about ${en}`, edit: "page" as const });
const AT = (vi: string, en: string) => ({ labelVi: `${vi}: giờ bắt đầu nhắn`, labelEn: `${en}: when the messages start`, edit: "page" as const });
const UNTIL = (vi: string, en: string) => ({ labelVi: `${vi}: quá giờ này thì thôi, không nhắn muộn`, labelEn: `${en}: dropped after this time, never sent late`, edit: "page" as const });

/**
 * Chasing homework in the private groups: Monday to Friday 19:30 one message per child with what is due today
 * or still missing, once a day; the list after the Friday table for those the day did not reach;
 * one message for all on Saturday; what is missing on Sunday. A child who is sick is left alone until a teacher says they
 * are back. Staff ask Vinh to remind a whole class or one child, and to pause or resume a child.
 */
export const nudges = defineFeature({
  id: FEATURE_ID,
  version: "2.0.0",
  title: { vi: "Nhắc học viên nộp bài", en: "Homework reminders" },
  description: {
    vi: "Nhắc bài trong nhóm riêng của từng bạn (trừ nhà đã tắt), mỗi lần một tin cho một bạn. Thứ 2 đến thứ 6 lúc 19:30: mỗi ngày một lần, một câu ngắn kể hết bài còn thiếu tới hôm nay. Tối thứ 6, ngay sau bảng tạm thời (không có bảng thì 21:00): chỉ bạn chưa được nhắc lúc 19:30. Bạn xin nộp muộn có lý do chính đáng thì 19:30 tối thứ 7 mới nhắc. 08:00 thứ 7: một tin chung. 09:00 chủ nhật: chỉ bạn còn thiếu. Lớp học tối thứ 7 được nhắc Workbook nộp trong chủ nhật. Bạn báo đã làm xong hoặc gửi bài thì Vinh thôi nhắc loại đó; bạn ốm thì thôi nhắc đến khi thầy cô báo bạn đi học lại. Thầy cô nhờ “nhắc lớp B2.2 nộp bài” thì Vinh đọc lại tên các bạn, chờ “đúng” rồi nhắn từng bạn.",
    en: "Homework reminders in the private group of each student (not where the family was switched off), one message per student each time. Monday to Friday at 19:30: once a day, one short line naming all that is missing up to today. Friday evening right after the provisional table (21:00 without one): only those not reminded at 19:30. A student with a good reason for late work is reminded only on Saturday at 19:30. Saturday 08:00: one message for all. Sunday 09:00: only those still missing something. A class taught on Saturday evening is told its Workbook is due on Sunday. Once a student reports the work or sends it, that kind is not asked about again; a sick student is left alone until a teacher says they are back. When a teacher asks “remind B2.2 to hand in”, Vinh reads back the names, waits for “ok”, then writes to each student.",
  },
  source: ["Quy trình trợ giảng 3", "Điều 11.2", "Quy trình trợ giảng 5", "Điều 14.2", "BS-1", "BS-4", "BS-5", "BS-6"],
  defaultMode: "shadow",
  settings: {
    schema: nudgesSettingsSchema,
    defaults: NUDGES_DEFAULTS,
    fields: {
      "daily.at": AT("Nhắc bài trong ngày (thứ 2 đến thứ 6)", "The day's homework (Monday to Friday)"),
      "daily.until": UNTIL("Nhắc bài trong ngày", "The day's homework"),
      "again.at": AT("Hỏi lại TAK12, bài trên web (thứ 2 đến thứ 5)", "Asking again about TAK12 and web work (Monday to Thursday)"),
      "again.until": UNTIL("Hỏi lại TAK12, bài trên web", "Asking again about TAK12 and web work"),
      "friday.at": { labelVi: "Bài còn thiếu tối thứ 6: muộn nhất mấy giờ, khi chưa có bảng tạm thời", labelEn: "Friday's missing list: the latest time, when there is no provisional table yet", edit: "page" },
      "friday.until": UNTIL("Bài còn thiếu tối thứ 6", "Friday's missing list"),
      "saturday.at": AT("Tin chung thứ 7", "Saturday's message to all"),
      "saturday.until": UNTIL("Tin chung thứ 7", "Saturday's message to all"),
      "sunday.at": AT("Bài còn thiếu sáng chủ nhật", "Sunday's missing list"),
      "sunday.until": UNTIL("Bài còn thiếu sáng chủ nhật", "Sunday's missing list"),
      saturdayClassFrom: { labelVi: "Buổi học thứ 7 bắt đầu từ giờ này thì Workbook nộp trong chủ nhật", labelEn: "A Saturday lesson from this time on has its Workbook due on Sunday", edit: "page" },
      nameSite: { labelVi: "Nhắc Workbook thì ghi cả địa chỉ trang bài tập (bật khi lớp đã được báo về trang)", labelEn: "A Workbook reminder names the homework site (once the class has been told about it)", edit: "page" },
      "kinds.workbook": KIND_FIELD("Workbook", "Workbook"),
      "kinds.k12": KIND_FIELD("TAK12", "TAK12"),
      "kinds.shadowing": KIND_FIELD("Shadowing", "Shadowing"),
      "kinds.summary": KIND_FIELD("Bài viết", "Writing"),
      "kinds.notebook": KIND_FIELD("Vở ghi", "Notebook"),
      "kinds.workbook_fix": KIND_FIELD("vở chữa Workbook", "Workbook corrections"),
      "kinds.writing_fix": KIND_FIELD("vở chữa bài viết", "writing corrections"),
      "kinds.supplementary": KIND_FIELD("bổ trợ", "supplementary work"),
      "kinds.test": KIND_FIELD("kiểm tra", "tests"),
    },
  },
  actions: nudgesActions,
  observers: nudgesObservers,
  jobs: nudgesJobs,
  intents: nudgesIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: nudgesMigrations,
});

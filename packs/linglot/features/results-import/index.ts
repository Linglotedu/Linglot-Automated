import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { resultsImportActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { resultsImportJobs } from "./jobs.js";
import { resultsImportMigrations } from "./migrations.js";
import { resultsImportObservers } from "./observers.js";
import { RESULTS_IMPORT_DEFAULTS, resultsImportSettingsSchema } from "./settings.js";

export { RESULTS_IMPORT_DEFAULTS, resultsImportSettingsSchema, type ResultsImportSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "ask.md")));

/**
 * Results from K12 and the LINGLOT web page. Vinh cannot open either site and keeps no password. Friday 19:30 (both), Sunday 20:00
 * (K12) and Monday 05:30 (the web page) he asks cô Hiền in the operations group, again every hour for two hours at most, and tells
 * cô Hà after the first. What the management or staff send there is read: screenshots of each class's list (look tier), a table pasted
 * into the message, a CSV file or an .xlsx file; an old .xls is not read, and Vinh says so. Names are matched to the class lists; a line he is not
 * sure of, a name that fits two children, a hand-in after Sunday 20:00 and a page of another week are never stored; a list recorded by
 * mistake is taken back at a colleague's word (`results.drop`).
 */
export const resultsImport = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Điểm từ K12 và web LINGLOT", en: "Results from K12 and the LINGLOT web page" },
  description: {
    vi: "Thứ sáu 19:30, Chủ nhật 20:00 và thứ hai 05:30, Vinh nhắc cô Hiền trong nhóm vận hành mở K12 và web LINGLOT rồi gửi kết quả (ảnh chụp, bảng dán hoặc file Excel, CSV); nhắc lại mỗi giờ, tối đa 2 giờ, và báo cô Hà khi đã 1 giờ chưa có. Vinh đối chiếu tên với danh sách lớp, bỏ dòng nộp sau 20:00 Chủ nhật, ghi điểm và báo lại số bạn của từng lớp cùng tên các bạn chưa xếp được. Dòng nào không chắc thì không ghi.",
    en: "On Friday 19:30, Sunday 20:00 and Monday 05:30 Vinh reminds cô Hiền in the operations group to open K12 and the LINGLOT web page and send the results (screenshots, a pasted table, an Excel or a CSV file); he repeats every hour for two hours at most and tells cô Hà after the first. He matches names to the class lists, leaves out hand-ins after Sunday 20:00, records the marks and tells how many children he took for each class and which names he could not place. A line he is not sure of is never stored.",
  },
  source: ["BS-1"],
  defaultMode: "shadow",
  settings: {
    schema: resultsImportSettingsSchema,
    defaults: RESULTS_IMPORT_DEFAULTS,
    fields: {
      fridayAt: { labelVi: "Thứ sáu: giờ nhắc lấy kết quả K12 và web", labelEn: "Friday: time to ask for K12 and web results", edit: "page" },
      sundayAt: { labelVi: "Chủ nhật: giờ nhắc lấy kết quả K12", labelEn: "Sunday: time to ask for K12 results", edit: "page" },
      mondayAt: { labelVi: "Thứ hai: giờ nhắc lấy điểm web LINGLOT của tuần trước", labelEn: "Monday: time to ask for last week's web results", edit: "page" },
      closesAt: { labelVi: "Chủ nhật: sau giờ này bài nộp không tính vào tuần", labelEn: "Sunday: hand-ins after this time do not count for the week", edit: "page" },
      repeatMinutes: { labelVi: "Số phút giữa hai lần nhắc khi chưa có kết quả", labelEn: "Minutes between reminders while nothing has come", edit: "page" },
      giveUpMinutes: { labelVi: "Sau bao nhiêu phút thì Vinh thôi nhắc", labelEn: "Minutes after which Vinh stops reminding", edit: "page" },
      ownerAfterMinutes: { labelVi: "Sau bao nhiêu phút chưa có thì báo cô Hà", labelEn: "Minutes without results before the owner is told", edit: "page" },
      coordinatorName: { labelVi: "Tên người được nhắc lấy kết quả (ví dụ cô Hiền)", labelEn: "Name of the person asked for the results", edit: "page" },
      ownerName: { labelVi: "Tên người được báo khi chưa có (ví dụ cô Hà)", labelEn: "Name of the person told when nothing has come", edit: "page" },
      coordinatorId: { labelVi: "Zalo của người được nhắc (để gắn thẻ)", labelEn: "Zalo id of the person asked (to tag them)", edit: "readonly" },
      ownerId: { labelVi: "Zalo của người được báo (để gắn thẻ)", labelEn: "Zalo id of the person told (to tag them)", edit: "readonly" },
      maxPictures: { labelVi: "Số ảnh tối đa đọc trong một tin", labelEn: "Most pictures read in one message", edit: "page" },
      maxFileKb: { labelVi: "Dung lượng tối đa của file Excel, CSV (KB)", labelEn: "Largest CSV file (KB)", edit: "page" },
      maxRows: { labelVi: "Số dòng tối đa của một bảng", labelEn: "Most rows in one table", edit: "page" },
      maxPasteChars: { labelVi: "Số ký tự tối đa của bảng dán", labelEn: "Most characters in a pasted table", edit: "page" },
    },
  },
  actions: resultsImportActions,
  observers: resultsImportObservers,
  jobs: resultsImportJobs,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: resultsImportMigrations,
});
